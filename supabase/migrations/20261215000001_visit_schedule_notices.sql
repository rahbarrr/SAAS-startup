alter type public.trip_audit_event_type add value if not exists 'checkout_due';

alter policy scheduled_alerts_are_server_only on public.trip_audit_events
with check (event_type::text not in ('visit_upcoming', 'checkout_due'));

create or replace function public.record_location_workflow_notice() returns trigger language plpgsql security definer set search_path='' as $$
declare
  trip public.trips;
  stop public.trip_stops;
  kind text;
  event_key text;
  note text;
begin
  if tg_table_name='trip_journey_milestones' then
    select * into strict trip from public.trips where id=new.trip_id and organization_id=new.organization_id;
    kind:='journey_recorded';
    event_key:=new.id::text;
    note:=initcap(new.kind)||' · '||case new.source when 'verified_origin_exit' then 'GPS-verified origin boundary exit' when 'verified_store_check_in' then 'verified destination store visit' else 'self-reported by traveler' end;
  else
    if tg_table_name='trip_stops' then
      if new.status<>'skipped' or old.status=new.status then return new; end if;
      stop:=new;
      kind:='stop_missed';
    else
      select * into strict stop from public.trip_stops where id=new.trip_stop_id and organization_id=new.organization_id;
      if tg_op='INSERT' then
        if new.checked_in_at is null or new.verification_status is distinct from 'verified' then return new; end if;
        kind:='store_checkin';
      else
        if old.checked_out_at is not null or new.checked_out_at is null then return new; end if;
        kind:='store_checkout';
      end if;
    end if;
    select * into strict trip from public.trips where id=stop.trip_id and organization_id=stop.organization_id;
    event_key:=stop.id::text;
    note:='Stop '||stop.sequence_number;
    if kind='store_checkin' then
      if new.checked_in_at < stop.planned_at - interval '15 minutes' then
        note:=note||' · Ahead of schedule';
      end if;
    end if;
  end if;
  insert into public.trip_audit_events(organization_id,trip_id,actor_user_id,event_type,new_status,note,location_event_key)
  values(trip.organization_id,trip.id,coalesce(auth.uid(),trip.owner_user_id),kind::public.trip_audit_event_type,trip.status,note,kind||':'||event_key)
  on conflict (trip_id,location_event_key) do nothing;
  if kind='store_checkin' then
    if stop.planned_at is not null and new.checked_in_at > stop.planned_at + interval '15 minutes' then
      insert into public.trip_audit_events(organization_id,trip_id,actor_user_id,event_type,new_status,note,location_event_key)
      values(trip.organization_id,trip.id,trip.owner_user_id,'stop_delayed',trip.status,note,'stop_delayed:'||event_key)
      on conflict (trip_id,location_event_key) do nothing;
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.reconcile_trip_schedule_alerts() returns void language sql
security invoker set search_path='' as $$
  insert into public.trip_audit_events(organization_id,trip_id,actor_user_id,event_type,new_status,note,location_event_key)
  select t.organization_id,t.id,t.owner_user_id,a.kind::public.trip_audit_event_type,t.status,
    'Stop '||s.sequence_number,a.kind||':'||s.id
  from public.trip_stops s join public.trips t on t.id=s.trip_id and t.organization_id=s.organization_id
  cross join lateral (select case
    when t.status='completed' then 'stop_missed'
    when s.planned_at between now() and now()+interval '15 minutes' then 'visit_upcoming'
    when t.status='in_progress' and s.planned_at < now()-interval '15 minutes' then 'stop_delayed'
  end as kind) a
  where a.kind is not null and s.status='planned' and t.status in ('approved','in_progress','completed')
    and t.end_date >= current_date-1
    and not exists(select 1 from public.visits v where v.trip_stop_id=s.id and v.organization_id=t.organization_id and v.checked_in_at is not null)
  on conflict(trip_id,location_event_key) do nothing;

  insert into public.trip_audit_events(organization_id,trip_id,actor_user_id,event_type,new_status,note,location_event_key)
  select t.organization_id,t.id,t.owner_user_id,'checkout_due'::text::public.trip_audit_event_type,t.status,
    'Stop '||s.sequence_number||' · Planned service time reached','checkout_due:'||v.id
  from public.visits v
  join public.trip_stops s on s.id=v.trip_stop_id and s.organization_id=v.organization_id
  join public.trips t on t.id=s.trip_id and t.organization_id=s.organization_id
  where t.status='in_progress' and t.owner_user_id=v.employee_user_id
    and v.status='in_progress' and v.checked_out_at is null and v.verification_status='verified'
    and s.service_minutes is not null
    and v.checked_in_at + make_interval(mins => s.service_minutes) <= now()
  on conflict(trip_id,location_event_key) do nothing;
$$;

create or replace function public.enqueue_trip_progress_push() returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.trip_push_outbox(event_id,device_token,organization_id,user_id,registered_at)
  select new.id,d.expo_token,d.organization_id,d.user_id,d.registered_at
  from public.trips t
  join public.organization_members emp on emp.organization_id=t.organization_id and emp.user_id=t.owner_user_id and emp.status='active'
  join public.mobile_push_devices d on d.organization_id=t.organization_id
  join public.organization_members m on m.organization_id=d.organization_id and m.user_id=d.user_id and m.status='active'
  where t.id=new.trip_id and t.organization_id=new.organization_id and
    (m.user_id=t.owner_user_id or (new.event_type::text not in ('visit_upcoming','checkout_due') and
      (m.role='admin' or (m.role='manager' and (emp.manager_user_id=m.user_id or (emp.manager_user_id is null and emp.role='field_employee'))))))
  on conflict do nothing;
  return new;
end; $$;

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
    and (q.ticket_id is not null or e.event_type::text <> 'checkout_due' or (t.status='in_progress' and exists (
      select 1 from public.visits v
      where v.organization_id=t.organization_id and v.employee_user_id=t.owner_user_id
        and v.status='in_progress' and v.checked_out_at is null
        and e.location_event_key='checkout_due:'||v.id
    )))
    and (m.user_id=t.owner_user_id or (e.event_type::text not in ('visit_upcoming','checkout_due') and (m.role='admin' or
      (m.role='manager' and (emp.manager_user_id=m.user_id or (emp.manager_user_id is null and emp.role='field_employee'))))))
   order by q.next_attempt limit 50 for update of q skip locked
 )
 update public.trip_push_outbox q set attempts=q.attempts+case when q.ticket_id is null then 1 else 0 end,next_attempt=now()+interval '2 minutes'*(1+q.attempts)
 from eligible w where q.event_id=w.event_id and q.device_token=w.device_token
 returning q.event_id,q.device_token,q.attempts,q.ticket_id;
$$;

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
    and (e.event_type::text <> 'checkout_due' or (t.status='in_progress' and exists (
      select 1 from public.visits v
      where v.organization_id=t.organization_id and v.employee_user_id=t.owner_user_id
        and v.status='in_progress' and v.checked_out_at is null
        and e.location_event_key='checkout_due:'||v.id
    )))
    and (m.user_id=t.owner_user_id or (e.event_type::text not in ('visit_upcoming','checkout_due') and (m.role='admin' or
      (m.role='manager' and (emp.manager_user_id=m.user_id or (emp.manager_user_id is null and emp.role='field_employee'))))))
   order by q.next_attempt limit 50 for update of q skip locked
 )
 update public.trip_push_outbox q set attempts=q.attempts+1,next_attempt=now()+interval '2 minutes'*(1+q.attempts)
 from eligible w where q.event_id=w.event_id and q.device_token=w.device_token
 returning q.event_id,q.device_token,q.attempts;
$$;
