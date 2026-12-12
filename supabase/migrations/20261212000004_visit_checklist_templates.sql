begin;

create table public.visit_checklist_templates (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  manager_user_id uuid not null references auth.users(id) on delete cascade,
  revision uuid not null default gen_random_uuid(),
  items jsonb not null,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (organization_id, manager_user_id)
);

alter table public.visit_checklist_templates enable row level security;
alter table public.visit_checklist_templates force row level security;
revoke all on public.visit_checklist_templates from public, anon, authenticated;
grant select on public.visit_checklist_templates to authenticated;

create policy manager_reads_own_visit_checklist on public.visit_checklist_templates
for select to authenticated using (
  manager_user_id = auth.uid()
  and public.has_active_org_role(organization_id, array['manager']::public.org_role[])
);

create function public.save_visit_checklist_template(
  p_org_id uuid, p_expected_revision uuid, p_items jsonb
)
returns public.visit_checklist_templates
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
declare
  actor uuid := auth.uid();
  template public.visit_checklist_templates;
begin
  -- Serialize publications by this manager and block concurrent membership changes.
  perform 1 from public.organization_members
    where organization_id = p_org_id and user_id = actor
      and role = 'manager' and status = 'active'
    for update;
  if not found then
    raise exception 'Active workspace manager required' using errcode = '42501';
  end if;

  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'Provide an array of checklist items' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) not between 1 and 30 or exists (
    select 1 from jsonb_array_elements(p_items) item
    where jsonb_typeof(item -> 'label') is distinct from 'string'
      or length(trim(item ->> 'label')) not between 1 and 240
      or coalesce(item ->> 'answerType', '') not in ('boolean', 'number', 'text')
      or jsonb_typeof(item -> 'required') is distinct from 'boolean'
  ) then
    raise exception 'Provide 1 to 30 valid checklist items' using errcode = '22023';
  end if;

  select * into template from public.visit_checklist_templates
    where organization_id = p_org_id and manager_user_id = actor;
  if template.revision is distinct from p_expected_revision then
    raise exception 'The checklist changed. Reload and try again' using errcode = '40001';
  end if;

  insert into public.visit_checklist_templates (organization_id, manager_user_id, items)
    values (p_org_id, actor, p_items)
  on conflict (organization_id, manager_user_id) do update
    set items = excluded.items, revision = excluded.revision, updated_at = excluded.updated_at
  returning * into template;
  return template;
end;
$$;

revoke all on function public.save_visit_checklist_template(uuid,uuid,jsonb) from public, anon;
grant execute on function public.save_visit_checklist_template(uuid,uuid,jsonb) to authenticated;

create function public.snapshot_visit_checklist(
  p_org_id uuid, p_visit_id uuid, p_employee_id uuid, p_manager_assigned boolean
)
returns void language plpgsql set search_path = pg_catalog, pg_temp
as $$
declare
  template public.visit_checklist_templates;
begin
  if p_manager_assigned then
    select c.* into template
      from public.organization_members employee
      join public.organization_members manager on manager.organization_id = employee.organization_id
        and manager.user_id = employee.manager_user_id
        and manager.role = 'manager' and manager.status = 'active'
      join public.visit_checklist_templates c on c.organization_id = manager.organization_id
        and c.manager_user_id = manager.user_id
      where employee.organization_id = p_org_id and employee.user_id = p_employee_id
        and employee.role = 'field_employee' and employee.status = 'active';
  end if;

  if template.revision is null then
    insert into public.visit_checklist_items (
      organization_id, visit_id, question_key, label, answer_type, required
    ) values
      (p_org_id, p_visit_id, 'shelf_planogram_compliant', 'Primary shelf display matches current planogram', 'boolean', true),
      (p_org_id, p_visit_id, 'promo_signage_visible', 'Promotional price tags and POS signage are visible', 'boolean', true),
      (p_org_id, p_visit_id, 'out_of_stock_count', 'Number of out-of-stock SKUs observed', 'number', false);
  else
    insert into public.visit_checklist_items (
      organization_id, visit_id, question_key, label, answer_type, required, created_at
    )
    select p_org_id, p_visit_id, replace(template.revision::text, '-', '') || '_' || position,
      trim(item ->> 'label'), (item ->> 'answerType')::public.checklist_answer_type,
      (item ->> 'required')::boolean, statement_timestamp() + position * interval '1 microsecond'
    from jsonb_array_elements(template.items) with ordinality as entry(item, position);
  end if;
end;
$$;

create function public.guard_visit_checklist_definition()
returns trigger language plpgsql set search_path = pg_catalog, pg_temp
as $$
begin
  if old.question_key ~ '^[0-9a-f]{32}_[0-9]+$' and
    (old.organization_id, old.visit_id, old.question_key, old.label, old.answer_type, old.required)
    is distinct from
    (new.organization_id, new.visit_id, new.question_key, new.label, new.answer_type, new.required) then
    raise exception 'Visit checklist definitions are immutable' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_visit_checklist_definition() from public, anon, authenticated;
create trigger guard_visit_checklist_definition before update on public.visit_checklist_items
for each row execute function public.guard_visit_checklist_definition();

revoke all on function public.snapshot_visit_checklist(uuid,uuid,uuid,boolean)
  from public, anon, authenticated;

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

  perform public.snapshot_visit_checklist(p_org_id, v_created.id, v_caller_uid, v_trip.manager_assigned);

  return v_created;
end;
$$;

commit;
