-- Opt in per decision so old API instances can keep their direct Expo sender
-- during rollout. Never enqueue from a caller-supplied audit insert.
create function public.decide_submitted_trip_with_push(
  p_org_id uuid,
  p_trip_id uuid,
  p_decision public.trip_status,
  p_expected_submitted_at timestamptz,
  p_queue_push boolean,
  p_note text default null,
  p_metadata jsonb default '{}'::jsonb
)
returns public.trips
language plpgsql security definer set search_path = ''
as $$
declare
  reviewer uuid := auth.uid();
  trip public.trips;
  clean_note text := nullif(trim(p_note), '');
  decision_event uuid;
begin
  if reviewer is null then
    raise exception 'Authentication required to decide a trip' using errcode = '28000';
  end if;
  if not public.has_active_org_role(p_org_id, array['admin', 'manager']::public.org_role[]) then
    raise exception 'Only an active manager or admin of the organization can decide a trip'
      using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('approved', 'changes_requested', 'rejected') then
    raise exception 'Invalid decision status' using errcode = '22023';
  end if;
  if p_decision in ('changes_requested', 'rejected') and coalesce(length(clean_note), 0) < 3 then
    raise exception 'A decision note of at least 3 characters is required when requesting changes or rejecting a trip'
      using errcode = '22023';
  end if;

  select * into trip from public.trips t
  where t.id = p_trip_id and t.organization_id = p_org_id for update;
  if not found then
    raise exception 'Trip not found in organization' using errcode = 'P0002';
  end if;
  if trip.owner_user_id = reviewer then
    raise exception 'Self-approval is forbidden: trip owner cannot approve or decide their own trip'
      using errcode = '42501';
  end if;
  if public.can_access_employee_record(p_org_id, trip.owner_user_id) is not true then
    raise exception 'Trip is outside the reviewer team' using errcode = '42501';
  end if;
  -- A returned trip may already be submitted again by the time we get the lock.
  if trip.status <> 'submitted' or (p_expected_submitted_at is not null
      and trip.submitted_at is distinct from p_expected_submitted_at) then
    raise exception 'Stale trip status: only submitted trips can be decided for the current submission'
      using errcode = '40001';
  end if;

  update public.trips t set status = p_decision, decided_by = reviewer,
    decided_at = clock_timestamp(), decision_note = clean_note
  where t.id = p_trip_id and t.organization_id = p_org_id and t.status = 'submitted'
  returning * into trip;
  if not found then
    raise exception 'Concurrent decision conflict' using errcode = '40001';
  end if;

  insert into public.trip_audit_events(
    organization_id, trip_id, actor_user_id, event_type, old_status, new_status, note, metadata, created_at
  ) values (
    p_org_id, p_trip_id, reviewer, ('trip_' || p_decision::text)::public.trip_audit_event_type,
    'submitted', p_decision, coalesce(clean_note, 'Trip approved by manager'),
    coalesce(p_metadata, '{}'::jsonb), clock_timestamp()
  ) returning id into decision_event;

  if p_queue_push then
    insert into public.trip_push_outbox(event_id, device_token, organization_id, user_id, registered_at)
    select decision_event, d.expo_token, d.organization_id, d.user_id, d.registered_at
    from public.mobile_push_devices d
    join public.organizations o on o.id = d.organization_id and o.status = 'active'
    join public.organization_members m on m.organization_id = d.organization_id
      and m.user_id = d.user_id and m.status = 'active'
    where d.organization_id = p_org_id and d.user_id = trip.owner_user_id
    on conflict (event_id, device_token) do nothing;
  end if;
  return trip;
end;
$$;

revoke all on function public.decide_submitted_trip_with_push(uuid,uuid,public.trip_status,timestamptz,boolean,text,jsonb)
  from public, anon, service_role;
grant execute on function public.decide_submitted_trip_with_push(uuid,uuid,public.trip_status,timestamptz,boolean,text,jsonb)
  to authenticated;

-- Retain the deployed signature and apply the same role and team checks.
create or replace function public.decide_submitted_trip(
  p_org_id uuid,
  p_trip_id uuid,
  p_decision public.trip_status,
  p_note text default null,
  p_metadata jsonb default '{}'::jsonb
)
returns public.trips
language sql security invoker set search_path = ''
as $$
  select public.decide_submitted_trip_with_push(
    p_org_id, p_trip_id, p_decision, null, false, p_note, p_metadata
  );
$$;
revoke all on function public.decide_submitted_trip(uuid,uuid,public.trip_status,text,jsonb)
  from public, anon, service_role;
grant execute on function public.decide_submitted_trip(uuid,uuid,public.trip_status,text,jsonb)
  to authenticated;
