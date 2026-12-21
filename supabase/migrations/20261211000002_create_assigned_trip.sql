begin;

create or replace function public.enforce_trip_workflow_and_decision_rules()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_decider_role public.org_role;
  v_decider_status public.membership_status;
  v_caller_uid uuid := auth.uid();
begin
  if tg_op = 'UPDATE' then
    if new.organization_id <> old.organization_id or new.owner_user_id <> old.owner_user_id then
      raise exception 'Trip organization_id and owner_user_id cannot be reassigned'
        using errcode = '42501';
    end if;
  end if;

  if tg_op = 'INSERT' then
    if new.status not in ('draft', 'submitted', 'assigned') then
      raise exception 'New trips must be created in draft, submitted, or assigned status'
        using errcode = '22023';
    end if;
    if new.decided_by is not null or new.decided_at is not null then
      raise exception 'New trips cannot be inserted with a pre-populated decision'
        using errcode = '22023';
    end if;
    if new.status = 'submitted' and new.submitted_at is null then
      new.submitted_at := now();
    end if;
    return new;
  end if;

  -- Prevent invalid status jumps on UPDATE
  if old.status = 'rejected' and new.status <> 'rejected' then
    raise exception 'Rejected trips are final and cannot transition to %', new.status
      using errcode = '22023';
  end if;

  if old.status = 'completed' and new.status <> 'completed' then
    raise exception 'Completed trips cannot be modified'
      using errcode = '22023';
  end if;

  -- Editing an approved trip resets it to 'draft' and clears prior approval fields
  if old.status = 'approved' and new.status = 'draft' then
    new.submitted_at := null;
    new.decided_by := null;
    new.decided_at := null;
    new.decision_note := null;
    return new;
  end if;

  -- When transitioning into a manager decision state ('approved', 'rejected', 'changes_requested')
  if new.status in ('approved', 'rejected', 'changes_requested')
     and (old.status is distinct from new.status) then

    if old.status <> 'submitted' then
      raise exception 'Only submitted trips can be approved, rejected, or sent back for changes (current status: %)', old.status
        using errcode = '22023';
    end if;

    if new.decided_by is null and v_caller_uid is not null then
      new.decided_by := v_caller_uid;
    end if;

    if new.decided_by is null then
      raise exception 'decided_by is required when deciding a submitted trip'
        using errcode = '22023';
    end if;

    if v_caller_uid is not null and new.decided_by <> v_caller_uid then
      raise exception 'decided_by must match the authenticated reviewer'
        using errcode = '42501';
    end if;

    if new.decided_by = new.owner_user_id then
      raise exception 'Self-approval is forbidden: trip owner cannot approve or decide their own trip'
        using errcode = '42501';
    end if;

    select m.role, m.status
      into v_decider_role, v_decider_status
      from public.organization_members m
     where m.organization_id = new.organization_id
       and m.user_id = new.decided_by;

    if v_decider_status is distinct from 'active'
       or v_decider_role not in ('admin', 'manager') then
      raise exception 'Only an active manager or admin of the organization can decide a trip'
        using errcode = '42501';
    end if;

    if new.decided_at is null then
      new.decided_at := now();
    end if;
  end if;

  -- When an owner submits a draft or changes_requested trip
  if new.status = 'submitted' and old.status in ('draft', 'changes_requested') then
    new.submitted_at := coalesce(new.submitted_at, now());
    new.decided_by := null;
    new.decided_at := null;
    new.decision_note := null;
  elsif new.status = 'submitted' and old.status = 'submitted' then
    -- Prevent duplicate submission when already submitted
    if new.submitted_at is distinct from old.submitted_at then
      raise exception 'Trip is already submitted for approval'
        using errcode = '22023';
    end if;
  end if;

  return new;
end;
$$;

-- Restrict reads for new assignments without changing historical trip policies.
create policy assigned_trip_team_read on public.trips as restrictive
for select to authenticated using (
  status <> 'assigned' or owner_user_id = auth.uid()
  or public.has_active_org_role(organization_id, array['admin']::public.org_role[])
  or exists (
    select 1 from public.organization_members employee
    where employee.organization_id = trips.organization_id
      and employee.user_id = trips.owner_user_id
      and employee.manager_user_id = auth.uid()
      and employee.role = 'field_employee' and employee.status = 'active'
  )
);

-- Only the assignment RPC may create an assignment audit event.
create policy trip_assignment_audit_rpc_only on public.trip_audit_events as restrictive
for insert to authenticated with check (event_type <> 'trip_assigned');

create function public.assign_trip(p_org_id uuid, p_employee_id uuid, p_plan jsonb)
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
    start_location, destination_city, travel_mode, origin_latitude, origin_longitude, status
  ) values (
    p_org_id, p_employee_id, trim(p_plan ->> 'title'),
    (p_plan ->> 'startDate')::date, (p_plan ->> 'endDate')::date,
    coalesce(p_plan ->> 'purpose', ''), p_plan ->> 'startLocation',
    p_plan ->> 'destinationCity', p_plan ->> 'travelMode',
    (p_plan #>> '{origin,latitude}')::double precision,
    (p_plan #>> '{origin,longitude}')::double precision, 'assigned'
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

revoke all on function public.assign_trip(uuid, uuid, jsonb) from public, anon;
grant execute on function public.assign_trip(uuid, uuid, jsonb) to authenticated;

commit;
