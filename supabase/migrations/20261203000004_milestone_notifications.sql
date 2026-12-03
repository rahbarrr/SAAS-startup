alter type public.trip_audit_event_type add value if not exists 'store_checkin';
alter type public.trip_audit_event_type add value if not exists 'store_checkout';
alter type public.trip_audit_event_type add value if not exists 'stop_missed';
alter type public.trip_audit_event_type add value if not exists 'stop_delayed';
alter type public.trip_audit_event_type add value if not exists 'journey_recorded';

alter table public.trip_audit_events add column location_event_key text;
create unique index trip_location_notice_once on public.trip_audit_events(trip_id,location_event_key);
create policy authoritative_location_alerts on public.trip_audit_events as restrictive for insert to authenticated
with check (location_event_key is null and event_type::text not in ('store_checkin','store_checkout','stop_missed','stop_delayed','journey_recorded'));

create function public.record_location_workflow_notice() returns trigger language plpgsql security definer set search_path='' as $$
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
    note:=initcap(new.kind)||' · '||case new.source when 'verified_store_check_in' then 'verified destination store visit' else 'self-reported by traveler' end;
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
revoke all on function public.record_location_workflow_notice() from public,anon,authenticated;
create trigger visit_progress_notice after insert or update of checked_out_at on public.visits
for each row execute function public.record_location_workflow_notice();
create trigger journey_progress_notice after insert on public.trip_journey_milestones
for each row execute function public.record_location_workflow_notice();
create trigger skip_progress_notice after update of status on public.trip_stops
for each row execute function public.record_location_workflow_notice();

alter type public.trip_audit_event_type add value if not exists 'visit_upcoming';
create policy scheduled_alerts_are_server_only on public.trip_audit_events as restrictive
for insert to authenticated with check (event_type::text <> 'visit_upcoming');

-- Bounded, idempotent reconciliation on the existing pg_cron installation.
create function public.reconcile_trip_schedule_alerts() returns void language sql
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
$$;
revoke all on function public.reconcile_trip_schedule_alerts() from public,anon,authenticated;
do $$ begin
 if exists(select 1 from pg_extension where extname='pg_cron') then
   perform cron.schedule('fieldtrack-trip-schedule-alerts','*/5 * * * *','select public.reconcile_trip_schedule_alerts()');
 end if;
end $$;
