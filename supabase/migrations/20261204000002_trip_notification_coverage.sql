-- Keep existing trip audit rows as the notification source.
create or replace function public.enqueue_trip_progress_push() returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.trip_push_outbox(event_id,device_token,organization_id,user_id,registered_at)
  select new.id,d.expo_token,d.organization_id,d.user_id,d.registered_at
  from public.trips t
  join public.organizations org on org.id=t.organization_id and org.status='active'
  join public.organization_members emp on emp.organization_id=t.organization_id and emp.user_id=t.owner_user_id and emp.status='active'
  join public.mobile_push_devices d on d.organization_id=t.organization_id
  join public.organization_members m on m.organization_id=d.organization_id and m.user_id=d.user_id and m.status='active'
  where t.id=new.trip_id and t.organization_id=new.organization_id
    and (case when new.event_type::text in ('trip_submitted','trip_resubmitted') then m.user_id<>t.owner_user_id and (m.role='admin' or (m.role='manager' and emp.manager_user_id=m.user_id))
      when new.event_type::text in ('trip_approved','trip_rejected','trip_changes_requested','visit_upcoming','stop_ahead') then m.user_id=t.owner_user_id
      else m.user_id=t.owner_user_id or m.role='admin' or (m.role='manager' and (emp.manager_user_id=m.user_id or (emp.manager_user_id is null and emp.role='field_employee'))) end)
  on conflict do nothing;
  return new;
end; $$;
revoke all on function public.enqueue_trip_progress_push() from public,anon,authenticated;
drop trigger enqueue_trip_progress_push on public.trip_audit_events;
create trigger enqueue_trip_progress_push after insert on public.trip_audit_events
for each row when (new.location_event_key is not null or new.event_type in ('trip_submitted','trip_resubmitted','trip_approved','trip_rejected','trip_changes_requested','trip_started','trip_completed'))
execute function public.enqueue_trip_progress_push();

-- Decisions and start events must originate from authoritative server routines.
create policy push_lifecycle_server_only on public.trip_audit_events as restrictive for insert to authenticated
with check (event_type::text not in ('trip_approved','trip_rejected','trip_changes_requested','trip_started','stop_ahead'));

create function public.record_trip_started_notice() returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.trip_audit_events(organization_id,trip_id,actor_user_id,event_type,old_status,new_status,note,location_event_key)
  values(new.organization_id,new.id,coalesce(auth.uid(),new.owner_user_id),'trip_started',old.status,new.status,'Trip execution started','trip_started')
  on conflict (trip_id,location_event_key) do nothing;
  return new;
end; $$;
revoke all on function public.record_trip_started_notice() from public,anon,authenticated;
create trigger record_trip_started_notice after update of status on public.trips
for each row when (old.status='approved' and new.status='in_progress')
execute function public.record_trip_started_notice();

create function public.record_early_visit_notice() returns trigger language plpgsql security definer set search_path='' as $$
declare stop public.trip_stops; trip public.trips;
begin
  if new.checked_in_at is null or new.verification_status is distinct from 'verified' then return new; end if;
  select * into strict stop from public.trip_stops where id=new.trip_stop_id and organization_id=new.organization_id;
  if stop.planned_at is null or new.checked_in_at >= stop.planned_at - interval '15 minutes' then return new; end if;
  select * into strict trip from public.trips where id=stop.trip_id and organization_id=new.organization_id;
  insert into public.trip_audit_events(organization_id,trip_id,actor_user_id,event_type,new_status,note,location_event_key)
  values(trip.organization_id,trip.id,trip.owner_user_id,'stop_ahead',trip.status,
    'Stop '||stop.sequence_number||' · '||floor(extract(epoch from (stop.planned_at-new.checked_in_at))/60)::text||' minutes early',
    'stop_ahead:'||stop.id)
  on conflict (trip_id,location_event_key) do nothing;
  return new;
end; $$;
revoke all on function public.record_early_visit_notice() from public,anon,authenticated;
create trigger early_visit_notice after insert on public.visits for each row execute function public.record_early_visit_notice();

create or replace function public.claim_trip_push_work() returns table(event_id uuid,device_token text,attempts integer,ticket_id text)
language sql security invoker set search_path='' as $$
 with eligible as (
   select q.event_id,q.device_token from public.trip_push_outbox q
   join public.mobile_push_devices d on d.expo_token=q.device_token and d.organization_id=q.organization_id
     and d.user_id=q.user_id and d.registered_at=q.registered_at
   join public.trip_audit_events e on e.id=q.event_id
   join public.trips t on t.id=e.trip_id and t.organization_id=q.organization_id
   join public.organizations org on org.id=q.organization_id and org.status='active'
   join public.organization_members emp on emp.organization_id=q.organization_id and emp.user_id=t.owner_user_id and emp.status='active'
   join public.organization_members m on m.organization_id=q.organization_id and m.user_id=q.user_id and m.status='active'
   where q.next_attempt<=now() and ((q.ticket_id is null and q.attempts<5 and q.created_at>now()-interval '1 hour') or (q.ticket_id is not null and q.created_at>now()-interval '1 day'))
    and (case when e.event_type::text in ('trip_submitted','trip_resubmitted') then m.user_id<>t.owner_user_id and (m.role='admin' or (m.role='manager' and emp.manager_user_id=m.user_id))
      when e.event_type::text in ('trip_approved','trip_rejected','trip_changes_requested','visit_upcoming','stop_ahead') then m.user_id=t.owner_user_id
      else m.user_id=t.owner_user_id or m.role='admin' or (m.role='manager' and (emp.manager_user_id=m.user_id or (emp.manager_user_id is null and emp.role='field_employee'))) end)
   order by q.next_attempt limit 50 for update of q skip locked
 )
 update public.trip_push_outbox q set attempts=q.attempts+case when q.ticket_id is null then 1 else 0 end,next_attempt=now()+interval '2 minutes'*(1+q.attempts)
 from eligible w where q.event_id=w.event_id and q.device_token=w.device_token
 returning q.event_id,q.device_token,q.attempts,q.ticket_id;
$$;
revoke all on function public.claim_trip_push_work() from public,anon,authenticated;
grant execute on function public.claim_trip_push_work() to service_role;


create or replace function public.claim_trip_progress_push() returns table(event_id uuid,device_token text,attempts integer)
language sql security invoker set search_path='' as $$
 with eligible as (
   select q.event_id,q.device_token from public.trip_push_outbox q
   join public.mobile_push_devices d on d.expo_token=q.device_token and d.organization_id=q.organization_id
     and d.user_id=q.user_id and d.registered_at=q.registered_at
   join public.trip_audit_events e on e.id=q.event_id
   join public.trips t on t.id=e.trip_id and t.organization_id=q.organization_id
   join public.organizations org on org.id=q.organization_id and org.status='active'
   join public.organization_members emp on emp.organization_id=q.organization_id and emp.user_id=t.owner_user_id and emp.status='active'
   join public.organization_members m on m.organization_id=q.organization_id and m.user_id=q.user_id and m.status='active'
   where q.ticket_id is null and q.next_attempt<=now() and q.attempts<5 and q.created_at>now()-interval '1 hour'
    and (case when e.event_type::text in ('trip_submitted','trip_resubmitted') then m.user_id<>t.owner_user_id and (m.role='admin' or (m.role='manager' and emp.manager_user_id=m.user_id))
      when e.event_type::text in ('trip_approved','trip_rejected','trip_changes_requested','visit_upcoming','stop_ahead') then m.user_id=t.owner_user_id
      else m.user_id=t.owner_user_id or m.role='admin' or (m.role='manager' and (emp.manager_user_id=m.user_id or (emp.manager_user_id is null and emp.role='field_employee'))) end)
   order by q.next_attempt limit 50 for update of q skip locked
 )
 update public.trip_push_outbox q set attempts=q.attempts+1,next_attempt=now()+interval '2 minutes'*(1+q.attempts)
 from eligible w where q.event_id=w.event_id and q.device_token=w.device_token
 returning q.event_id,q.device_token,q.attempts;
$$;


-- Preserve registration generation for routine token refreshes so pending deliveries survive.
create function public.register_mobile_push_device(p_token text,p_org uuid,p_user uuid) returns void
language sql security invoker set search_path='' as $$
  insert into public.mobile_push_devices(expo_token,organization_id,user_id,registered_at)
  values(p_token,p_org,p_user,now())
  on conflict(expo_token) do update set organization_id=excluded.organization_id,
    user_id=excluded.user_id,registered_at=excluded.registered_at
  where mobile_push_devices.organization_id is distinct from excluded.organization_id
     or mobile_push_devices.user_id is distinct from excluded.user_id;
$$;
revoke all on function public.register_mobile_push_device(text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.register_mobile_push_device(text,uuid,uuid) to service_role;

-- Only revoke the exact device generation associated with the failed push.
create function public.revoke_failed_push_device(p_event uuid,p_token text) returns void
language sql security invoker set search_path='' as $$
  delete from public.mobile_push_devices d using public.trip_push_outbox q
  where q.event_id=p_event and q.device_token=p_token and d.expo_token=q.device_token
    and d.organization_id=q.organization_id and d.user_id=q.user_id and d.registered_at=q.registered_at;
$$;
revoke all on function public.revoke_failed_push_device(uuid,text) from public,anon,authenticated;
grant execute on function public.revoke_failed_push_device(uuid,text) to service_role;
