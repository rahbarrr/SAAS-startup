alter table public.trips
  add column origin_latitude double precision,
  add column origin_longitude double precision,
  add constraint trip_origin_coordinate_pair check (
    (origin_latitude is null and origin_longitude is null) or
    (origin_latitude is not null and origin_longitude is not null and
     origin_latitude between -90 and 90 and origin_longitude between -180 and 180)
  );

create function public.guard_approved_trip_origin() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.status not in ('draft','changes_requested') and
     row(new.origin_latitude,new.origin_longitude) is distinct from row(old.origin_latitude,old.origin_longitude) then
    raise exception 'Reopen the trip before changing its origin boundary' using errcode='42501';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_approved_trip_origin() from public,anon,authenticated;
create trigger guard_approved_trip_origin before update of origin_latitude,origin_longitude on public.trips
for each row execute function public.guard_approved_trip_origin();

alter table public.trip_journey_milestones
  add constraint journey_source_with_verified_departure check (source in ('self_reported','verified_store_check_in','verified_origin_exit')),
  add constraint journey_evidence_with_verified_departure check (
    (source='self_reported' and visit_id is null) or
    (source='verified_store_check_in' and kind='arrival' and visit_id is not null) or
    (source='verified_origin_exit' and kind='departure' and visit_id is null)
  );
-- The replacement constraints preserve the original evidence rules and add the origin-exit source.
alter table public.trip_journey_milestones
  drop constraint trip_journey_milestones_source_check,
  drop constraint trip_journey_milestones_check;

create function public.record_verified_origin_exit(p_org_id uuid,p_trip_id uuid,p_fixes jsonb)
returns public.trip_journey_milestones language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  trip public.trips;
  milestone public.trip_journey_milestones;
  fix record;
  distance_m double precision;
  previous_time timestamptz;
  first_outside timestamptz;
  accepted_at timestamptz := clock_timestamp();
begin
  if actor is null or not public.is_active_org_member(p_org_id) then
    raise exception 'An active workspace membership is required.' using errcode='42501';
  end if;
  select * into trip from public.trips where id=p_trip_id and organization_id=p_org_id and owner_user_id=actor for update;
  if not found then raise exception 'Only the assigned traveler can verify departure.' using errcode='42501'; end if;

  select * into milestone from public.trip_journey_milestones
  where trip_id=p_trip_id and organization_id=p_org_id and kind='departure'
  order by occurred_at limit 1;
  if found then return milestone; end if;
  if trip.status not in ('approved','in_progress') or trip.origin_latitude is null
     or trip.travel_mode is null or trip.travel_mode not in ('car','bus')
     or lower(trim(trip.start_location))=lower(trim(trip.destination_city))
     or exists (select 1 from public.trip_journey_milestones where trip_id=p_trip_id and kind='arrival')
     or trip.start_date > (accepted_at at time zone 'UTC')::date+1
     or trip.end_date < (accepted_at at time zone 'UTC')::date-1 then
    raise exception 'A current road trip with an approved origin is required.' using errcode='22023';
  end if;
  if jsonb_typeof(p_fixes) is distinct from 'array' or jsonb_array_length(p_fixes) <> 3 then
    raise exception 'An inside reading and two outside readings are required.' using errcode='22023';
  end if;
  for fix in
    select sample.ord, (sample.value->>'latitude')::double precision as latitude,
      (sample.value->>'longitude')::double precision as longitude,
      (sample.value->>'accuracy')::double precision as accuracy,
      (sample.value->>'capturedAt')::timestamptz as captured_at
    from jsonb_array_elements(p_fixes) with ordinality as sample(value,ord) order by sample.ord
  loop
    if (fix.latitude between -90 and 90) is not true or (fix.longitude between -180 and 180) is not true
       or (fix.accuracy > 0 and fix.accuracy <= 30) is not true
       or (fix.captured_at between accepted_at-interval '15 minutes' and accepted_at+interval '5 seconds') is not true
       or (previous_time is not null and fix.captured_at <= previous_time) then
      raise exception 'Recent, ordered and accurate GPS readings are required.' using errcode='22023';
    end if;
    distance_m := 12742000 * asin(sqrt(least(1,
      sin(radians(fix.latitude-trip.origin_latitude)/2)^2 +
      cos(radians(trip.origin_latitude))*cos(radians(fix.latitude))*
      sin(radians(fix.longitude-trip.origin_longitude)/2)^2)));
    if (fix.ord=1 and distance_m+fix.accuracy>150) or
       (fix.ord>1 and distance_m-fix.accuracy<150) then
      raise exception 'The readings do not establish an origin boundary exit.' using errcode='22023';
    end if;
    if fix.ord=2 then first_outside:=fix.captured_at; end if;
    previous_time:=fix.captured_at;
  end loop;
  if previous_time-first_outside not between interval '30 seconds' and interval '2 minutes' then
    raise exception 'Two outside readings at least 30 seconds apart are required.' using errcode='22023';
  end if;

  -- Only the milestone is retained. These device samples are never persisted.
  insert into public.trip_journey_milestones(organization_id,trip_id,actor_user_id,kind,source,place_label,occurred_at)
  values(p_org_id,p_trip_id,actor,'departure','verified_origin_exit',trim(trip.start_location),previous_time)
  returning * into milestone;
  return milestone;
end;
$$;
revoke all on function public.record_verified_origin_exit(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.record_verified_origin_exit(uuid,uuid,jsonb) to authenticated;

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
