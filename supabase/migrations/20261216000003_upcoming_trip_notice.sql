-- Trips have date-only UTC ranges. Remind the traveler on the preceding UTC day,
-- even when their first stop has no time. Stop reminders run independently.
alter type public.trip_audit_event_type add value if not exists 'trip_upcoming';
alter policy scheduled_alerts_are_server_only on public.trip_audit_events
with check (event_type::text not in ('trip_upcoming','visit_upcoming','checkout_due'));

create function public.remind_upcoming_trips() returns void
language sql security invoker set search_path='' as $$
  with upcoming as (
    select t.* from public.trips t
    join public.organizations org on org.id=t.organization_id and org.status='active'
    join public.organization_members m on m.organization_id=t.organization_id
      and m.user_id=t.owner_user_id and m.status='active'
    where t.status='approved' and t.start_date=(now() at time zone 'UTC')::date+1
      and not exists (
        select 1 from public.trip_audit_events e where e.trip_id=t.id
          and e.location_event_key='trip_upcoming:'||to_char(t.start_date,'YYYY-MM-DD')
      )
    for share of t skip locked
  )
  insert into public.trip_audit_events(organization_id,trip_id,actor_user_id,event_type,new_status,note,location_event_key)
  select organization_id,id,owner_user_id,'trip_upcoming'::text::public.trip_audit_event_type,status,
    'Starts '||to_char(start_date,'YYYY-MM-DD')||' UTC','trip_upcoming:'||to_char(start_date,'YYYY-MM-DD')
  from upcoming on conflict(trip_id,location_event_key) do nothing;
$$;
revoke all on function public.remind_upcoming_trips() from public,anon,authenticated,service_role;

create or replace function public.enqueue_trip_progress_push() returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.trip_push_outbox(event_id,device_token,organization_id,user_id,registered_at)
  select new.id,d.expo_token,d.organization_id,d.user_id,d.registered_at
  from public.trips t
  join public.organization_members emp on emp.organization_id=t.organization_id and emp.user_id=t.owner_user_id and emp.status='active'
  join public.mobile_push_devices d on d.organization_id=t.organization_id
  join public.organization_members m on m.organization_id=d.organization_id and m.user_id=d.user_id and m.status='active'
  where t.id=new.trip_id and t.organization_id=new.organization_id and
    (m.user_id=t.owner_user_id or (new.event_type::text not in ('trip_upcoming','visit_upcoming','checkout_due') and
      (m.role='admin' or (m.role='manager' and (emp.manager_user_id=m.user_id or (emp.manager_user_id is null and emp.role='field_employee'))))))
  on conflict do nothing;
  return new;
end; $$;

create function public.cancel_upcoming_trip_push() returns trigger language plpgsql security definer set search_path='' as $$
begin
  delete from public.trip_push_outbox q using public.trip_audit_events e
  where e.trip_id=old.id and e.organization_id=old.organization_id
    and e.location_event_key='trip_upcoming:'||to_char(old.start_date,'YYYY-MM-DD')
    and q.event_id=e.id;
  return new;
end; $$;
revoke all on function public.cancel_upcoming_trip_push() from public,anon,authenticated;
create trigger cancel_upcoming_trip_push after update of status,start_date on public.trips
for each row when (old.status='approved' and (old.status<>new.status or old.start_date<>new.start_date))
execute function public.cancel_upcoming_trip_push();

do $$ begin
  if exists(select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('fieldtrack-upcoming-trips','7 * * * *','select public.remind_upcoming_trips()');
  end if;
end $$;
