begin;

alter table public.trips add column manager_assigned boolean not null default false;
update public.trips set manager_assigned=true where status='assigned';
alter table public.visits add column abandoned_at timestamptz;
drop index public.idx_visits_one_active_per_employee;
create unique index idx_visits_one_active_per_employee on public.visits(organization_id,employee_user_id)
  where status='in_progress' and abandoned_at is null;

create policy assigned_lifecycle_no_direct_update on public.trips as restrictive
for update to authenticated using (not manager_assigned) with check (not manager_assigned);
create policy assigned_lifecycle_no_direct_insert on public.trips as restrictive
for insert to authenticated with check (not manager_assigned);
create policy assigned_lifecycle_audit_rpc_only on public.trip_audit_events as restrictive
for insert to authenticated with check (event_type <> 'assigned_trip_action');
create policy assigned_stops_no_direct_update on public.trip_stops as restrictive
for update to authenticated using (not exists (
  select 1 from public.trips t where t.id=trip_stops.trip_id
    and t.organization_id=trip_stops.organization_id and t.manager_assigned
));
create policy assigned_visits_no_closed_update on public.visits as restrictive
for update to authenticated using (abandoned_at is null) with check (abandoned_at is null);

drop policy assigned_trip_team_read on public.trips;
create policy assigned_trip_team_read on public.trips as restrictive
for select to authenticated using (
  not manager_assigned or owner_user_id=auth.uid()
  or public.has_active_org_role(organization_id,array['admin']::public.org_role[])
  or (public.has_active_org_role(organization_id,array['manager']::public.org_role[]) and exists (
    select 1 from public.organization_members m where m.organization_id=trips.organization_id
      and m.user_id=trips.owner_user_id and m.manager_user_id=auth.uid()
      and m.role='field_employee' and m.status='active'
  ))
);

create function public.guard_assigned_trip_marker()
returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  if tg_op='UPDATE' and new.manager_assigned is distinct from old.manager_assigned then
    raise exception 'Trip workflow is immutable' using errcode='42501';
  end if;
  if new.status in ('assigned','submitted_for_review','corrections_requested','closed','cancelled')
      and not new.manager_assigned then
    raise exception 'State reserved for manager-assigned trips' using errcode='22023';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_assigned_trip_marker() from public,anon,authenticated;
create trigger guard_assigned_trip_marker before insert or update on public.trips
for each row execute function public.guard_assigned_trip_marker();

create or replace function public.assign_trip(p_org_id uuid, p_employee_id uuid, p_plan jsonb)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_manager uuid := auth.uid();
  v_trip_id uuid;
  v_stops jsonb := p_plan -> 'stops';
  v_count integer;
begin
  -- Lock both memberships so changes to team or role cannot race this write.
  perform 1 from public.organization_members
   where organization_id = p_org_id and user_id = v_manager
     and role = 'manager' and status = 'active' for share;
  if not found then
    raise exception 'Only an active manager can assign trips' using errcode = '42501';
  end if;

  perform 1 from public.organization_members
   where organization_id = p_org_id and user_id = p_employee_id
     and role = 'field_employee' and status = 'active'
     and manager_user_id = v_manager for share;
  if not found then
    raise exception 'Select an active employee on your assigned team' using errcode = '42501';
  end if;

  if jsonb_typeof(v_stops) is distinct from 'array' then
    raise exception 'Provide an ordered list of stops' using errcode = '22023';
  end if;
  v_count := jsonb_array_length(v_stops);
  if v_count not between 1 and 50
     or (select count(distinct (stop ->> 'storeId')::uuid)
         from jsonb_array_elements(v_stops) as entries(stop)) <> v_count then
    raise exception 'Provide 1 to 50 distinct stops' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(v_stops) as entries(stop)
    where not exists (
      select 1 from public.stores
      where id = (stop ->> 'storeId')::uuid and organization_id = p_org_id and active
    )
  ) then
    raise exception 'Each stop must use an active store in this workspace' using errcode = '22023';
  end if;

  insert into public.trips (
    organization_id, owner_user_id, title, start_date, end_date, purpose,
    start_location, destination_city, travel_mode, origin_latitude, origin_longitude, status, manager_assigned
  ) values (
    p_org_id, p_employee_id, trim(p_plan ->> 'title'),
    (p_plan ->> 'startDate')::date, (p_plan ->> 'endDate')::date,
    coalesce(p_plan ->> 'purpose', ''), p_plan ->> 'startLocation',
    p_plan ->> 'destinationCity', p_plan ->> 'travelMode',
    (p_plan #>> '{origin,latitude}')::double precision,
    (p_plan #>> '{origin,longitude}')::double precision, 'assigned', true
  ) returning id into v_trip_id;

  insert into public.trip_stops (
    organization_id, trip_id, store_id, sequence_number, planned_at, service_minutes
  )
  select p_org_id, v_trip_id, (stop ->> 'storeId')::uuid, position::integer,
    (stop ->> 'plannedAt')::timestamptz, (stop ->> 'serviceMinutes')::integer
  from jsonb_array_elements(v_stops) with ordinality as entries(stop, position);

  insert into public.trip_audit_events (
    organization_id, trip_id, actor_user_id, event_type, new_status, metadata
  ) values (
    p_org_id, v_trip_id, v_manager, 'trip_assigned', 'assigned',
    jsonb_build_object('source', 'rpc', 'stop_count', v_count)
  );
  return v_trip_id;
end;
$$;

create or replace function public.check_in_trip_stop(
  p_org_id uuid,
  p_trip_stop_id uuid,
  p_idempotency_key text default null,
  p_lat double precision default null,
  p_lng double precision default null,
  p_accuracy_m double precision default null,
  p_location_status text default 'unavailable',
  p_source text default 'manual',
  p_device_timestamp timestamptz default null,
  p_radius_m double precision default null,
  p_verification_status text default 'verified',
  p_verification_notes text default null
)
returns public.visits
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller_uid uuid := auth.uid();
  v_stop public.trip_stops;
  v_trip public.trips;
  v_existing public.visits;
  v_created public.visits;
  v_clean_idem text := nullif(trim(coalesce(p_idempotency_key, '')), '');
begin
  if v_caller_uid is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if not public.is_active_org_member(p_org_id) then
    raise exception 'Active organization membership required' using errcode = '42501';
  end if;

  select *
    into v_stop
    from public.trip_stops s
   where s.id = p_trip_stop_id
     and s.organization_id = p_org_id
     for update;

  if not found then
    raise exception 'Trip stop not found in organization' using errcode = 'P0002';
  end if;

  select *
    into v_trip
    from public.trips t
   where t.id = v_stop.trip_id
     and t.organization_id = p_org_id
     for update;

  if v_trip.owner_user_id <> v_caller_uid then
    raise exception 'Only the assigned trip owner employee can check in to this trip stop'
      using errcode = '42501';
  end if;

  if v_trip.status not in ('approved', 'in_progress') then
    raise exception 'Cannot check in to a stop unless its parent trip is approved or in_progress (current status: %)', v_trip.status
      using errcode = '40001';
  end if;

  select *
    into v_existing
    from public.visits v
   where v.trip_stop_id = p_trip_stop_id
     and v.organization_id = p_org_id;

  if found then
    if v_clean_idem is not null
       and v_existing.check_in_idempotency_key = v_clean_idem
       and v_existing.employee_user_id = v_caller_uid then
      return v_existing;
    end if;

    raise exception 'Duplicate check-in: a visit has already been started for this stop'
      using errcode = '23505';
  end if;

  if exists (
    select 1
      from public.visits v
     where v.organization_id = p_org_id
       and v.employee_user_id = v_caller_uid
       and v.status = 'in_progress' and v.abandoned_at is null
       and v.trip_stop_id <> p_trip_stop_id
  ) then
    raise exception 'Another visit is already in progress for this employee'
      using errcode = '40001';
  end if;

  if v_trip.status = 'approved' then
    update public.trips t
       set status = 'in_progress'
     where t.id = v_trip.id
       and t.organization_id = p_org_id;
  end if;

  insert into public.visits (
    organization_id,
    trip_stop_id,
    employee_user_id,
    checked_in_at,
    check_in_lat,
    check_in_lng,
    check_in_accuracy_m,
    check_in_location_status,
    check_in_idempotency_key,
    check_in_source,
    check_in_device_timestamp,
    geofence_radius_meters,
    verification_status,
    verification_notes,
    status
  ) values (
    p_org_id,
    p_trip_stop_id,
    v_caller_uid,
    clock_timestamp(),
    p_lat,
    p_lng,
    p_accuracy_m,
    coalesce(p_location_status, 'unavailable'),
    v_clean_idem,
    coalesce(p_source, 'manual'),
    p_device_timestamp,
    p_radius_m,
    coalesce(p_verification_status, 'verified'),
    p_verification_notes,
    'in_progress'
  )
  returning * into v_created;

  insert into public.visit_checklist_items (
    organization_id,
    visit_id,
    question_key,
    label,
    answer_type,
    required
  ) values
    (p_org_id, v_created.id, 'shelf_planogram_compliant', 'Primary shelf display matches current planogram', 'boolean', true),
    (p_org_id, v_created.id, 'promo_signage_visible', 'Promotional price tags and POS signage are visible', 'boolean', true),
    (p_org_id, v_created.id, 'out_of_stock_count', 'Number of out-of-stock SKUs observed', 'number', false)
  on conflict (visit_id, question_key) do nothing;

  return v_created;
end;
$$;

create or replace function public.check_out_visit(
  p_org_id uuid,
  p_visit_id uuid,
  p_notes text default null,
  p_idempotency_key text default null,
  p_lat double precision default null,
  p_lng double precision default null,
  p_accuracy_m double precision default null,
  p_location_status text default 'unavailable',
  p_source text default 'manual',
  p_device_timestamp timestamptz default null,
  p_verification_status text default null,
  p_verification_notes text default null
)
returns public.visits
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller_uid uuid := auth.uid();
  v_visit public.visits;
  v_updated public.visits;
  v_stop public.trip_stops;
  v_trip public.trips;
  v_remaining_planned integer;
  v_total_stops integer;
  v_clean_idem text := nullif(trim(coalesce(p_idempotency_key, '')), '');
begin
  if v_caller_uid is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if not public.is_active_org_member(p_org_id) then
    raise exception 'Active organization membership required' using errcode = '42501';
  end if;

  select t.* into v_trip from public.trips t join public.trip_stops s
    on s.trip_id=t.id and s.organization_id=t.organization_id
    join public.visits locked_visit on locked_visit.trip_stop_id=s.id and locked_visit.organization_id=s.organization_id
    where locked_visit.id=p_visit_id and t.organization_id=p_org_id for update of t;

  select *
    into v_visit
    from public.visits v
   where v.id = p_visit_id
     and v.organization_id = p_org_id
     for update;

  if not found then
    raise exception 'Visit not found in organization' using errcode = 'P0002';
  end if;

  if v_visit.employee_user_id <> v_caller_uid then
    raise exception 'Only the assigned visit employee can check out this visit'
      using errcode = '42501';
  end if;

  if v_visit.status = 'submitted'
     and v_clean_idem is not null
     and v_visit.check_out_idempotency_key = v_clean_idem then
    return v_visit;
  end if;

  if v_trip.manager_assigned and v_trip.status <> 'in_progress' then
    raise exception 'Trip is no longer active' using errcode='40001';
  end if;

  if v_visit.status <> 'in_progress' then
    raise exception 'Visit is already in % status and cannot be checked out again', v_visit.status
      using errcode = '40001';
  end if;

  update public.visits v
     set status = 'submitted',
         checked_out_at = clock_timestamp(),
         notes = coalesce(p_notes, v.notes),
         check_out_lat = p_lat,
         check_out_lng = p_lng,
         check_out_accuracy_m = p_accuracy_m,
         check_out_location_status = coalesce(p_location_status, 'unavailable'),
         check_out_idempotency_key = v_clean_idem,
         check_out_source = coalesce(p_source, v.check_out_source),
         check_out_device_timestamp = coalesce(p_device_timestamp, v.check_out_device_timestamp),
         verification_status = case when v_trip.manager_assigned then v.verification_status else coalesce(p_verification_status, v.verification_status) end,
         verification_notes = coalesce(p_verification_notes, v.verification_notes)
   where v.id = p_visit_id
     and v.organization_id = p_org_id
     and v.status = 'in_progress' and v.abandoned_at is null
  returning * into v_updated;

  update public.trip_stops s
     set status = 'visited'
   where s.id = v_visit.trip_stop_id
     and s.organization_id = p_org_id
  returning * into v_stop;

  select *
    into v_trip
    from public.trips t
   where t.id = v_stop.trip_id
     and t.organization_id = p_org_id
     for update;

  select count(*)::integer,
         count(*) filter (where s.status = 'planned')::integer
    into v_total_stops, v_remaining_planned
    from public.trip_stops s
   where s.organization_id = p_org_id
     and s.trip_id = v_trip.id;

  if not v_trip.manager_assigned and v_total_stops > 0 and v_remaining_planned = 0 and v_trip.status in ('approved', 'in_progress') then
    update public.trips
       set status = 'completed'
     where id = v_trip.id
       and organization_id = p_org_id;

    insert into public.trip_audit_events (
      organization_id,
      trip_id,
      actor_user_id,
      event_type,
      old_status,
      new_status,
      note,
      metadata,
      created_at
    ) values (
      p_org_id,
      v_trip.id,
      v_caller_uid,
      'trip_completed',
      v_trip.status,
      'completed',
      'All planned trip stops checked out',
      jsonb_build_object('source', 'rpc', 'stop_count', v_total_stops),
      clock_timestamp()
    );
  end if;

  return v_updated;
end;
$$;

create or replace function public.validate_visit_checkin_geofence()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_lat double precision;
  v_lng double precision;
  v_radius double precision;
  v_enabled boolean;
  v_distance double precision;
begin
  -- Trusted seed/import operations have no end-user auth context.
  if auth.uid() is null then
    return new;
  end if;

  if new.check_in_location_status in ('unavailable','permission_denied')
     and new.check_in_source = 'manual'
     and length(trim(coalesce(new.verification_notes,''))) between 3 and 1000
     and exists (
       select 1 from public.trip_stops s join public.trips t
         on t.id=s.trip_id and t.organization_id=s.organization_id
       where s.id=new.trip_stop_id and t.organization_id=new.organization_id
         and t.owner_user_id=auth.uid() and t.manager_assigned and t.status='in_progress'
     ) then
    new.verification_status := 'pending_review';
    new.check_in_lat := null;
    new.check_in_lng := null;
    new.check_in_accuracy_m := null;
    new.geofence_radius_meters := null;
    new.checked_in_at := v_now;
    return new;
  end if;

  if new.check_in_location_status is distinct from 'captured_unverified'
     or new.check_in_lat is null or new.check_in_lng is null
     or not (new.check_in_lat between -90 and 90 and new.check_in_lng between -180 and 180) then
    raise exception using errcode = '22023', message = 'A device location is required to check in.';
  end if;

  if new.check_in_device_timestamp is null
     or new.check_in_device_timestamp < v_now - interval '60 seconds'
     or new.check_in_device_timestamp > v_now + interval '10 seconds' then
    raise exception using errcode = '22023', message = 'The location reading is stale or has an invalid timestamp. Get a fresh GPS reading.';
  end if;

  if new.check_in_accuracy_m is null or not (new.check_in_accuracy_m between 0 and 50) then
    raise exception using errcode = '22023', message = 'GPS accuracy must be 50 metres or better. Get a fresh GPS reading.';
  end if;

  select coalesce(g.latitude, s.latitude), coalesce(g.longitude, s.longitude),
         coalesce(g.radius_m, 150), coalesce(g.enabled, true)
    into v_lat, v_lng, v_radius, v_enabled
    from public.trip_stops ts
    join public.stores s on s.id = ts.store_id and s.organization_id = ts.organization_id
    left join public.store_geofences g on g.store_id = s.id and g.org_id = s.organization_id
   where ts.id = new.trip_stop_id and ts.organization_id = new.organization_id;

  if not found or not v_enabled or v_lat is null or v_lng is null then
    raise exception using errcode = '22023', message = 'This store has no enabled geofence. Contact your workspace administrator.';
  end if;

  v_distance := 12742000 * asin(sqrt(least(1,
    power(sin(radians(new.check_in_lat - v_lat) / 2), 2) +
    cos(radians(v_lat)) * cos(radians(new.check_in_lat)) *
    power(sin(radians(new.check_in_lng - v_lng) / 2), 2)
  )));
  if v_distance > v_radius then
    raise exception using errcode = '22023', message = 'You are outside this store’s geofence. Move closer and get a fresh GPS reading.';
  end if;

  new.checked_in_at := v_now;
  new.geofence_radius_meters := v_radius;
  new.verification_status := 'verified';
  new.verification_notes := null;
  return new;
end;
$$;

create or replace function public.enforce_trip_stops_mutation_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_trip_status public.trip_status;
  v_assigned boolean;
begin
  if new.organization_id <> old.organization_id
     or new.trip_id <> old.trip_id then
    raise exception 'trip_stops organization_id and trip_id are immutable'
      using errcode = '42501';
  end if;

  select t.status, t.manager_assigned
    into v_trip_status, v_assigned
    from public.trips t
   where t.id = new.trip_id
     and t.organization_id = new.organization_id;

  -- If the parent trip is outside editable planning states ('draft', 'changes_requested'),
  -- only `status` may transition (e.g., 'planned' -> 'visited' via check_out_visit RPC).
  if v_trip_status not in ('draft', 'changes_requested') then
    if new.store_id is distinct from old.store_id
       or new.sequence_number is distinct from old.sequence_number
       or (new.planned_at is distinct from old.planned_at and not (
         v_assigned and v_trip_status='in_progress' and old.status='planned' and new.status='planned'
       )) then
      raise exception 'Planned stop store, sequence, and schedule cannot be modified while trip is in % status without reopening the trip for approval', v_trip_status
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

create or replace function public.enforce_visit_lifecycle_invariants()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_trip_id uuid;
  v_trip_status public.trip_status;
  v_trip_owner uuid;
  v_incomplete_required_count integer;
  v_caller_uid uuid := auth.uid();
begin
  if tg_op = 'INSERT' then
    select s.trip_id, t.status, t.owner_user_id
      into v_trip_id, v_trip_status, v_trip_owner
      from public.trip_stops s
      join public.trips t
        on t.id = s.trip_id
       and t.organization_id = s.organization_id
     where s.id = new.trip_stop_id
       and s.organization_id = new.organization_id;

    if not found then
      raise exception 'Trip stop not found in organization'
        using errcode = 'P0002';
    end if;

    if v_trip_status not in ('approved', 'in_progress') then
      raise exception 'Cannot check in to a stop unless its parent trip is approved or in_progress (current trip status: %)', v_trip_status
        using errcode = '22023';
    end if;

    if new.employee_user_id <> v_trip_owner then
      raise exception 'Only the assigned trip owner employee can check in to this trip stop'
        using errcode = '42501';
    end if;

    if v_caller_uid is not null and new.employee_user_id <> v_caller_uid then
      raise exception 'Authenticated user must match visit employee_user_id'
        using errcode = '42501';
    end if;

    if new.status <> 'in_progress' or new.checked_out_at is not null then
      raise exception 'New visits must start in in_progress status without a checkout timestamp'
        using errcode = '22023';
    end if;

    new.checked_in_at := coalesce(new.checked_in_at, clock_timestamp());
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if new.abandoned_at is distinct from old.abandoned_at then
      if old.abandoned_at is null and new.abandoned_at is not null and old.status='in_progress'
        and (to_jsonb(new)-'abandoned_at'-'updated_at')=(to_jsonb(old)-'abandoned_at'-'updated_at')
        and public.has_active_org_role(old.organization_id,array['manager']::public.org_role[])
        and exists (
          select 1 from public.trip_stops s
          join public.trips t on t.id=s.trip_id and t.organization_id=s.organization_id
          join public.organization_members m on m.organization_id=t.organization_id and m.user_id=t.owner_user_id
          where s.id=old.trip_stop_id and s.organization_id=old.organization_id
            and t.manager_assigned and t.status='in_progress'
            and m.manager_user_id=v_caller_uid and m.status='active' and m.role='field_employee'
        ) then
        return new;
      end if;
      raise exception 'Visit abandonment can only be recorded by its trip cancellation' using errcode='42501';
    end if;

    if new.organization_id <> old.organization_id
       or new.trip_stop_id <> old.trip_stop_id
       or new.employee_user_id <> old.employee_user_id then
      raise exception 'Visit organization_id, trip_stop_id, and employee_user_id are immutable'
        using errcode = '42501';
    end if;

    -- Check-in timestamp and initial check-in telemetry are immutable once recorded
    if old.checked_in_at is not null and new.checked_in_at is distinct from old.checked_in_at then
      raise exception 'Visit checked_in_at timestamp is immutable once recorded'
        using errcode = '22023';
    end if;

    if new.check_in_lat is distinct from old.check_in_lat
       or new.check_in_lng is distinct from old.check_in_lng
       or new.check_in_accuracy_m is distinct from old.check_in_accuracy_m
       or new.check_in_location_status is distinct from old.check_in_location_status
       or new.check_in_idempotency_key is distinct from old.check_in_idempotency_key
       or new.check_in_source is distinct from old.check_in_source
       or new.check_in_device_timestamp is distinct from old.check_in_device_timestamp
       or new.geofence_radius_meters is distinct from old.geofence_radius_meters then
      raise exception 'Visit check-in telemetry, source, and idempotency key are immutable once recorded'
        using errcode = '22023';
    end if;

    if old.status in ('submitted', 'reviewed') then
      -- Only allow an active manager/admin (who is NOT the visit employee) to transition 'submitted' -> 'reviewed'
      if not (old.status = 'submitted' and new.status = 'reviewed') then
        raise exception 'Visit in % status is locked and cannot be modified', old.status
          using errcode = '22023';
      end if;

      if v_caller_uid is not null then
        if old.employee_user_id = v_caller_uid then
          raise exception 'Self-review is forbidden: visit employee cannot mark their own visit as reviewed'
            using errcode = '42501';
        end if;

        if not public.has_active_org_role(
          new.organization_id,
          array['admin', 'manager']::public.org_role[]
        ) then
          raise exception 'Only an active manager or admin can mark a submitted visit as reviewed'
            using errcode = '42501';
        end if;
      end if;

      -- Historical checkout timestamps, coordinates, sources, and employee field notes cannot be altered during review
      if new.checked_out_at is distinct from old.checked_out_at
         or new.check_out_lat is distinct from old.check_out_lat
         or new.check_out_lng is distinct from old.check_out_lng
         or new.check_out_accuracy_m is distinct from old.check_out_accuracy_m
         or new.check_out_location_status is distinct from old.check_out_location_status
         or new.check_out_idempotency_key is distinct from old.check_out_idempotency_key
         or new.check_out_source is distinct from old.check_out_source
         or new.check_out_device_timestamp is distinct from old.check_out_device_timestamp
         or new.notes is distinct from old.notes then
        raise exception 'Submitted visit timestamps, location telemetry, and employee notes are immutable during review'
          using errcode = '22023';
      end if;

      return new;
    end if;

    -- Prevent another employee or manager from editing an in_progress visit or checking it out
    if v_caller_uid is not null
       and old.status = 'in_progress'
       and old.employee_user_id <> v_caller_uid then
      raise exception 'Only the assigned visit employee can edit or check out this visit'
        using errcode = '42501';
    end if;

    -- Checkout transition ('in_progress' -> 'submitted')
    if old.status = 'in_progress' and new.status = 'submitted' then
      if old.checked_in_at is null then
        raise exception 'Cannot check out a visit before check-in'
          using errcode = '22023';
      end if;

      select count(*)::integer
        into v_incomplete_required_count
        from public.visit_checklist_items c
       where c.organization_id = new.organization_id
         and c.visit_id = new.id
         and c.required = true
         and c.completed_at is null;

      if v_incomplete_required_count > 0 then
        raise exception 'Cannot check out while % required checklist item(s) remain incomplete', v_incomplete_required_count
          using errcode = '22023';
      end if;

      new.checked_out_at := coalesce(new.checked_out_at, clock_timestamp());
    end if;

    return new;
  end if;

  return new;
end;
$$;

create function public.advance_assigned_trip(
  p_org_id uuid,p_trip_id uuid,p_action text,p_expected_updated_at timestamptz,
  p_note text default null,p_plan jsonb default null
)
returns public.trips language plpgsql security definer set search_path=public,pg_temp as $$
declare
  actor uuid := auth.uid();
  trip public.trips;
  result public.trips;
  next_status public.trip_status;
  note text := nullif(trim(p_note),'');
  stops jsonb := p_plan->'stops';
begin
  select * into trip from public.trips
  where id=p_trip_id and organization_id=p_org_id and manager_assigned for update;
  if not found or actor is null then
    raise exception 'Assigned trip unavailable' using errcode='42501';
  end if;
  if p_action in ('start','submit','resubmit') then
    perform 1 from public.organization_members where organization_id=p_org_id
      and user_id=actor and role='field_employee' and status='active' for share;
    if not found or actor<>trip.owner_user_id then
      raise exception 'Only the assigned employee can perform this action' using errcode='42501';
    end if;
  elsif p_action in ('edit','update_active','cancel','request_corrections','close') then
    perform 1 from public.organization_members where organization_id=p_org_id
      and user_id=actor and role='manager' and status='active' for share;
    if not found then raise exception 'Manager required' using errcode='42501'; end if;
    perform 1 from public.organization_members where organization_id=p_org_id
      and user_id=trip.owner_user_id and manager_user_id=actor
      and role='field_employee' and status='active' for share;
    if not found then raise exception 'Trip outside your assigned team' using errcode='42501'; end if;
  else
    raise exception 'Unknown trip action' using errcode='22023';
  end if;
  if trip.updated_at is distinct from p_expected_updated_at then
    raise exception 'The trip changed. Refresh and try again.' using errcode='40001';
  end if;
  if length(note)>1000 or (p_action in ('cancel','update_active','request_corrections','resubmit') and coalesce(length(note),0)<3) then
    raise exception 'Provide a note of 3 to 1000 characters' using errcode='22023';
  end if;
  next_status := case
    when p_action='edit' and trip.status='assigned' then 'assigned'
    when p_action='start' and trip.status='assigned' then 'in_progress'
    when p_action='update_active' and trip.status='in_progress' then 'in_progress'
    when p_action='cancel' and trip.status in ('assigned','in_progress') then 'cancelled'
    when p_action='submit' and trip.status='in_progress' then 'submitted_for_review'
    when p_action='request_corrections' and trip.status='submitted_for_review' then 'corrections_requested'
    when p_action='resubmit' and trip.status='corrections_requested' then 'submitted_for_review'
    when p_action='close' and trip.status='submitted_for_review' then 'closed'
    else null end;
  if next_status is null then raise exception 'Action unavailable in this state' using errcode='40001'; end if;
  if p_action in ('submit','resubmit','close') and (
    not exists (select 1 from public.trip_stops where organization_id=p_org_id and trip_id=p_trip_id)
    or exists (
      select 1 from public.trip_stops s where s.organization_id=p_org_id and s.trip_id=p_trip_id
      and (s.status<>'visited' or not exists (
        select 1 from public.visits v
        join public.visit_evidence e on e.visit_id=v.id and e.organization_id=v.organization_id
        join storage.objects o on o.bucket_id='visit-evidence' and o.name=e.storage_path
        where v.trip_stop_id=s.id and v.organization_id=p_org_id and v.status in ('submitted','reviewed')
      ))
    )
  ) then raise exception 'Complete all stops and synchronize their evidence first' using errcode='40001'; end if;
  if p_action='close' and coalesce(length(note),0)<3 and exists (
    select 1 from public.visits v join public.trip_stops s on s.id=v.trip_stop_id and s.organization_id=v.organization_id
    where s.trip_id=p_trip_id and s.organization_id=p_org_id and v.verification_status<>'verified'
  ) then raise exception 'Describe how you reviewed the unverified visits' using errcode='22023'; end if;

  if p_action='edit' then
    if jsonb_typeof(stops) is distinct from 'array' then
      raise exception 'Provide ordered stops' using errcode='22023';
    end if;
    if jsonb_array_length(stops) not between 1 and 50
      or (select count(distinct (entry->>'storeId')::uuid) from jsonb_array_elements(stops) entry)<>jsonb_array_length(stops)
      or exists (select 1 from jsonb_array_elements(stops) entry where not exists (
        select 1 from public.stores where id=(entry->>'storeId')::uuid and organization_id=p_org_id and active
      )) then raise exception 'Provide 1 to 50 distinct active stores' using errcode='22023'; end if;
    update public.trips set title=trim(p_plan->>'title'), purpose=coalesce(p_plan->>'purpose',''),
      start_date=(p_plan->>'startDate')::date, end_date=(p_plan->>'endDate')::date,
      start_location=p_plan->>'startLocation', destination_city=p_plan->>'destinationCity',
      travel_mode=p_plan->>'travelMode', origin_latitude=(p_plan#>>'{origin,latitude}')::double precision,
      origin_longitude=(p_plan#>>'{origin,longitude}')::double precision
      where id=p_trip_id returning * into result;
    delete from public.trip_stops where trip_id=p_trip_id and organization_id=p_org_id;
    insert into public.trip_stops(organization_id,trip_id,store_id,sequence_number,planned_at,service_minutes)
      select p_org_id,p_trip_id,(entry->>'storeId')::uuid,position::integer,
        (entry->>'plannedAt')::timestamptz,(entry->>'serviceMinutes')::integer
      from jsonb_array_elements(stops) with ordinality entries(entry,position);
  else
    if p_action='update_active' and p_plan is not null then
      update public.trip_stops set planned_at=(p_plan->>'plannedAt')::timestamptz
      where id=(p_plan->>'stopId')::uuid and trip_id=p_trip_id and organization_id=p_org_id
        and status='planned' and not exists (select 1 from public.visits v where v.trip_stop_id=trip_stops.id);
      if not found then raise exception 'Select an unstarted stop' using errcode='40001'; end if;
    end if;
    if p_action='cancel' then
      update public.visits v set abandoned_at=clock_timestamp() from public.trip_stops s
      where v.trip_stop_id=s.id and v.organization_id=p_org_id and s.organization_id=p_org_id
        and s.trip_id=p_trip_id and v.status='in_progress' and v.abandoned_at is null;
    end if;
    update public.trips set status=next_status,
      submitted_at=case when next_status='submitted_for_review' then clock_timestamp() else submitted_at end
      where id=p_trip_id returning * into result;
  end if;
  if next_status in ('submitted_for_review','cancelled','closed') then
    update public.trip_tracking_sessions set status='stopped',ended_at=clock_timestamp()
      where org_id=p_org_id and trip_id=p_trip_id and status='active';
  end if;
  insert into public.trip_audit_events(organization_id,trip_id,actor_user_id,event_type,old_status,new_status,note,metadata)
    values(p_org_id,p_trip_id,actor,'assigned_trip_action',trip.status,next_status,note,
      jsonb_build_object('source','rpc','reason_code',p_action));
  return result;
end;
$$;
revoke all on function public.advance_assigned_trip(uuid,uuid,text,timestamptz,text,jsonb) from public,anon;
grant execute on function public.advance_assigned_trip(uuid,uuid,text,timestamptz,text,jsonb) to authenticated;

commit;
