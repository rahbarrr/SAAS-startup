-- Converge fresh installations and production upgrades after the December sprint backfill.
-- Keep schedule-specific assignment reminders and verified visit checkout reminders.
begin;

create or replace function public.reconcile_trip_schedule_alerts()
returns void language sql security invoker set search_path = '' as $$
  insert into public.trip_audit_events
    (organization_id,trip_id,actor_user_id,event_type,new_status,note,location_event_key)
  select t.organization_id,t.id,t.owner_user_id,a.kind::public.trip_audit_event_type,t.status,
    'Stop '||s.sequence_number,a.kind||':'||s.id||
      case when a.kind = 'visit_upcoming' then ':'||extract(epoch from s.planned_at)::text else '' end
  from public.trip_stops s join public.trips t on t.id=s.trip_id and t.organization_id=s.organization_id
  cross join lateral (select case
    when t.status='completed' then 'stop_missed'
    when s.planned_at between now() and now()+interval '15 minutes' then 'visit_upcoming'
    when t.status='in_progress' and s.planned_at < now()-interval '15 minutes' then 'stop_delayed'
  end as kind) a
  where a.kind is not null and s.status='planned' and t.status in ('assigned','approved','in_progress','completed')
    and t.end_date >= current_date-1
    and not exists(select 1 from public.visits v where v.trip_stop_id=s.id and v.organization_id=t.organization_id and v.checked_in_at is not null)
    and not exists(select 1 from public.trip_audit_events previous
      where a.kind='visit_upcoming' and previous.trip_id=t.id
      and previous.location_event_key='visit_upcoming:'||s.id
      and previous.created_at between s.planned_at-interval '15 minutes' and s.planned_at)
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

commit;
