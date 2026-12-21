begin;

create table public.trip_follow_ups (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  trip_id uuid not null,
  visit_id uuid not null references public.visits(id) on delete cascade,
  description text not null check (length(trim(description)) between 3 and 1000),
  due_date date not null check (isfinite(due_date)),
  owner_user_id uuid not null references auth.users(id),
  created_by uuid not null references auth.users(id),
  resolved_at timestamptz,
  resolved_by uuid references auth.users(id),
  created_at timestamptz not null default clock_timestamp(),
  foreign key (trip_id, organization_id) references public.trips(id, organization_id) on delete cascade
);

create table public.trip_expenses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  trip_id uuid not null,
  visit_id uuid not null references public.visits(id) on delete cascade,
  receipt_id uuid not null unique references public.visit_evidence(id),
  replacement_path text,
  amount_minor integer not null check (amount_minor between 1 and 100000000),
  currency text not null check (currency in ('INR', 'USD', 'EUR', 'GBP')),
  category text not null check (category in ('transport', 'food', 'lodging', 'other')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'correction_requested')),
  revision uuid not null default gen_random_uuid(),
  history jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default clock_timestamp(),
  foreign key (trip_id, organization_id) references public.trips(id, organization_id) on delete cascade
);

create index trip_follow_ups_trip_idx on public.trip_follow_ups(trip_id);
create index trip_expenses_trip_idx on public.trip_expenses(trip_id);

alter table public.trip_follow_ups enable row level security;
alter table public.trip_follow_ups force row level security;
alter table public.trip_expenses enable row level security;
alter table public.trip_expenses force row level security;
revoke all on public.trip_follow_ups, public.trip_expenses from public, anon, authenticated;
grant select on public.trip_follow_ups, public.trip_expenses to authenticated;

create policy trip_follow_ups_read on public.trip_follow_ups for select to authenticated
using (
  public.can_read_unplanned_stop(organization_id, trip_id)
  or (owner_user_id = auth.uid()
      and public.has_active_org_role(organization_id, array['field_employee']::public.org_role[]))
);
create policy trip_expenses_read on public.trip_expenses for select to authenticated
using (public.can_read_unplanned_stop(organization_id, trip_id));

create function public.record_trip_review_item(p_org_id uuid, p_trip_id uuid, p_input jsonb)
returns uuid
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
declare
  actor uuid := auth.uid();
  trip public.trips;
  action text := p_input ->> 'action';
  item_id uuid := (p_input ->> 'id')::uuid;
  target_visit_id uuid := (p_input ->> 'visitId')::uuid;
  target_receipt_id uuid := (p_input ->> 'receiptId')::uuid;
  new_owner uuid := (p_input ->> 'ownerId')::uuid;
  expense public.trip_expenses;
  follow_up public.trip_follow_ups;
  employee_action boolean := action in ('create_follow_up', 'submit_expense', 'resubmit_expense');
  replacement_path_value text;
  replacement_id uuid := (p_input ->> 'replacementId')::uuid;
  decision_note text := nullif(trim(p_input ->> 'note'), '');
begin
  select * into trip from public.trips
    where id = p_trip_id and organization_id = p_org_id and manager_assigned for update;
  if not found or actor is null then
    raise exception 'Assigned trip unavailable' using errcode = '42501';
  end if;

  if employee_action then
    if trip.owner_user_id <> actor then
      raise exception 'Only the assigned employee can perform this action' using errcode = '42501';
    end if;
    perform 1 from public.organization_members where organization_id = p_org_id
      and user_id = actor and role = 'field_employee' and status = 'active' for share;
    if not found then
      raise exception 'Active employee required' using errcode = '42501';
    end if;
  elsif action in ('resolve_follow_up', 'reassign_follow_up', 'approve_expense', 'request_expense_correction') then
    perform 1 from public.organization_members where organization_id = p_org_id
      and user_id = actor and role = 'manager' and status = 'active' for share;
    if not found then
      raise exception 'Active manager required' using errcode = '42501';
    end if;
    perform 1 from public.organization_members where organization_id = p_org_id
      and user_id = trip.owner_user_id and manager_user_id = actor
      and role = 'field_employee' and status = 'active' for share;
    if not found then
      raise exception 'Trip outside your assigned team' using errcode = '42501';
    end if;
  else
    raise exception 'Unknown trip review action' using errcode = '22023';
  end if;

  if action in ('create_follow_up', 'submit_expense') and trip.status not in
      ('in_progress', 'submitted_for_review', 'corrections_requested') then
    raise exception 'This trip cannot accept new review items' using errcode = '40001';
  end if;

  if action = 'create_follow_up' then
    if not exists (
      select 1 from public.visits v
      join public.trip_stops s on s.id = v.trip_stop_id and s.organization_id = v.organization_id
      where v.id = target_visit_id and v.organization_id = p_org_id and s.trip_id = p_trip_id
        and v.employee_user_id = actor and v.abandoned_at is null
    ) then
      raise exception 'Visit unavailable on this trip' using errcode = '42501';
    end if;
    insert into public.trip_follow_ups (organization_id, trip_id, visit_id, description, due_date, owner_user_id, created_by)
      values (p_org_id, p_trip_id, target_visit_id, trim(p_input ->> 'description'), (p_input ->> 'dueDate')::date, actor, actor)
      returning id into item_id;
  elsif action in ('resolve_follow_up', 'reassign_follow_up') then
    select * into follow_up from public.trip_follow_ups f where f.id = item_id and f.trip_id = p_trip_id;
    if not found or follow_up.resolved_at is not null then
      raise exception 'This follow-up is no longer open' using errcode = '40001';
    end if;
    if action = 'resolve_follow_up' then
      update public.trip_follow_ups set resolved_at = clock_timestamp(), resolved_by = actor where id = item_id;
    else
      perform 1 from public.organization_members where organization_id = p_org_id
        and user_id = new_owner and manager_user_id = actor and role = 'field_employee' and status = 'active' for share;
      if not found then
        raise exception 'Choose an active employee on your team' using errcode = '42501';
      end if;
      update public.trip_follow_ups set owner_user_id = new_owner where id = item_id;
    end if;
  elsif action in ('submit_expense', 'resubmit_expense') then
    if action = 'resubmit_expense' then
      select * into expense from public.trip_expenses e where e.id = item_id and e.trip_id = p_trip_id;
      if not found or expense.status <> 'correction_requested'
        or expense.revision is distinct from (p_input ->> 'expectedRevision')::uuid then
        raise exception 'Expense changed. Refresh and try again' using errcode = '40001';
      end if;
      target_visit_id := expense.visit_id;
      if replacement_id is null and target_receipt_id is null and expense.replacement_path is null then
        target_receipt_id := expense.receipt_id;
      end if;
    end if;
    if replacement_id is not null and target_receipt_id is not null then
      raise exception 'Choose only one receipt' using errcode = '22023';
    end if;
    if action = 'resubmit_expense' and replacement_id is not null then
      replacement_path_value := format('expense-receipts/%s/%s/%s', p_org_id, item_id, replacement_id);
      if not exists (
        select 1 from storage.objects o
        where o.bucket_id = 'visit-evidence' and o.name = replacement_path_value
      ) then
        raise exception 'Upload the replacement receipt before resubmitting' using errcode = '22023';
      end if;
    elsif not (action = 'resubmit_expense' and target_receipt_id is null and expense.replacement_path is not null)
      and not exists (
      select 1 from public.visit_evidence e
      join public.visits v on v.id = e.visit_id and v.organization_id = e.organization_id
      join public.trip_stops s on s.id = v.trip_stop_id and s.organization_id = v.organization_id
      join storage.objects o on o.bucket_id = 'visit-evidence' and o.name = e.storage_path
      where e.id = target_receipt_id and e.organization_id = p_org_id and e.visit_id = target_visit_id
        and s.trip_id = p_trip_id and e.uploaded_by = actor and v.employee_user_id = actor
        and v.abandoned_at is null
    ) then
      raise exception 'Choose a synchronized receipt from this visit' using errcode = '22023';
    end if;
    if action = 'submit_expense' then
      insert into public.trip_expenses (organization_id, trip_id, visit_id, receipt_id, amount_minor, currency, category)
        values (p_org_id, p_trip_id, target_visit_id, target_receipt_id, (p_input ->> 'amountMinor')::integer,
                p_input ->> 'currency', p_input ->> 'category')
        returning id into item_id;
    else
      update public.trip_expenses set
        receipt_id = coalesce(target_receipt_id, expense.receipt_id),
        replacement_path = case when target_receipt_id is not null then null
          else coalesce(replacement_path_value, expense.replacement_path) end,
        amount_minor = (p_input ->> 'amountMinor')::integer,
        currency = p_input ->> 'currency',
        category = p_input ->> 'category',
        status = 'pending', revision = gen_random_uuid(),
        history = history || jsonb_build_array(jsonb_build_object(
          'action', action, 'actor', actor, 'at', clock_timestamp(),
          'previousAmountMinor', expense.amount_minor, 'previousCurrency', expense.currency,
          'previousCategory', expense.category, 'previousReceiptId', expense.receipt_id,
          'previousReplacementPath', expense.replacement_path
        ))
        where id = item_id;
    end if;
  else
    select * into expense from public.trip_expenses e where e.id = item_id and e.trip_id = p_trip_id;
    if not found or expense.status <> 'pending'
      or expense.revision is distinct from (p_input ->> 'expectedRevision')::uuid then
      raise exception 'Expense changed. Refresh and try again' using errcode = '40001';
    end if;
    if length(decision_note) > 1000 or
      (action = 'request_expense_correction' and coalesce(length(decision_note), 0) < 3) then
      raise exception 'Provide a correction reason between 3 and 1000 characters' using errcode = '22023';
    end if;
    update public.trip_expenses set
      status = case when action = 'approve_expense' then 'approved' else 'correction_requested' end,
      revision = gen_random_uuid(),
      history = history || jsonb_build_array(jsonb_build_object(
        'action', action, 'actor', actor, 'at', clock_timestamp(), 'note', decision_note
      ))
      where id = item_id;
  end if;
  return item_id;
end;
$$;

revoke all on function public.record_trip_review_item(uuid,uuid,jsonb) from public, anon;
grant execute on function public.record_trip_review_item(uuid,uuid,jsonb) to authenticated;

create function public.can_upload_expense_replacement(p_path text)
returns boolean language sql stable security definer set search_path = pg_catalog, pg_temp
as $$
  select exists (
    select 1 from public.trip_expenses e
    join public.trips t on t.id = e.trip_id and t.organization_id = e.organization_id
    join public.organization_members m on m.organization_id = t.organization_id and m.user_id = t.owner_user_id
    where p_path = format('expense-receipts/%s/%s/%s', e.organization_id, e.id, split_part(p_path, '/', 4))
      and split_part(p_path, '/', 4) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      and t.manager_assigned and t.owner_user_id = auth.uid() and m.status = 'active'
      and m.role = 'field_employee' and e.status = 'correction_requested'
  );
$$;

revoke all on function public.can_upload_expense_replacement(text) from public, anon;
grant execute on function public.can_upload_expense_replacement(text) to authenticated;

do $$
begin
  if to_regclass('storage.objects') is not null then
    create policy expense_replacement_storage_insert on storage.objects
      for insert to authenticated with check (
        bucket_id = 'visit-evidence' and public.can_upload_expense_replacement(name)
      );
    create policy expense_replacement_storage_read on storage.objects
      for select to authenticated using (
        bucket_id = 'visit-evidence' and exists (
          select 1 from public.trip_expenses e where e.replacement_path = storage.objects.name
            and public.can_read_unplanned_stop(e.organization_id, e.trip_id)
        )
      );
  end if;
end;
$$;

create function public.preview_assigned_visit_checklist(p_org_id uuid, p_trip_id uuid)
returns jsonb
language sql stable security definer set search_path = pg_catalog, pg_temp
as $$
  select jsonb_agg(jsonb_build_object(
    'questionKey', replace(template.revision::text, '-', '') || '_' || entry.position,
    'label', trim(entry.item ->> 'label'),
    'answerType', entry.item ->> 'answerType',
    'required', (entry.item ->> 'required')::boolean
  ) order by entry.position)
  from public.trips trip
  join public.organization_members employee on employee.organization_id = trip.organization_id
    and employee.user_id = trip.owner_user_id and employee.role = 'field_employee' and employee.status = 'active'
  join public.organization_members manager on manager.organization_id = employee.organization_id
    and manager.user_id = employee.manager_user_id and manager.role = 'manager' and manager.status = 'active'
  join public.visit_checklist_templates template on template.organization_id = manager.organization_id
    and template.manager_user_id = manager.user_id
  cross join lateral jsonb_array_elements(template.items) with ordinality as entry(item, position)
  where trip.organization_id = p_org_id and trip.id = p_trip_id and trip.manager_assigned
    and trip.owner_user_id = auth.uid();
$$;

revoke all on function public.preview_assigned_visit_checklist(uuid,uuid) from public, anon;
grant execute on function public.preview_assigned_visit_checklist(uuid,uuid) to authenticated;

commit;
