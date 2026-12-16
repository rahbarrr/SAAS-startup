-- Submission and its audit insert are separate requests. Only an actual owner
-- transition can authorize one matching audit row, even if submitted_at is reused.
alter table public.trips add column pending_review_event public.trip_audit_event_type;

create function public.track_trip_review_request() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  new.pending_review_event := null;
  if tg_op = 'INSERT' then return new; end if;
  if new.status = 'submitted' and old.status in ('draft', 'changes_requested')
      and new.owner_user_id = auth.uid() and (
        select bool_and(s.active) from public.trip_stops ts
        join public.stores s on s.organization_id = ts.organization_id and s.id = ts.store_id
        where ts.organization_id = new.organization_id and ts.trip_id = new.id
      ) then
    new.pending_review_event := case old.status
      when 'draft' then 'trip_submitted'::public.trip_audit_event_type
      else 'trip_resubmitted'::public.trip_audit_event_type end;
  elsif old.status = 'submitted' and new.status <> 'submitted' then
    -- Retire the entire round, including tickets that could request a retry.
    delete from public.trip_push_outbox q using public.trip_audit_events e
    where q.event_id = e.id and e.organization_id = old.organization_id
      and e.trip_id = old.id and e.event_type in ('trip_submitted','trip_resubmitted');
  end if;
  return new;
end;
$$;
revoke all on function public.track_trip_review_request() from public,anon,authenticated,service_role;
create trigger track_trip_review_request before insert or update of status,pending_review_event
on public.trips for each row execute function public.track_trip_review_request();

create function public.enqueue_trip_review_request() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  -- Seed imports have no authenticated submitter and must never send alerts.
  if auth.uid() is null then return new; end if;
  -- This conditional update takes the same row lock as a decision. It cannot
  -- mint another request because it does not transition the trip status.
  update public.trips t set pending_review_event = null
  where t.id = new.trip_id and t.organization_id = new.organization_id
    and t.owner_user_id = auth.uid() and new.actor_user_id = t.owner_user_id
    and t.status = 'submitted' and new.new_status = 'submitted'
    and t.pending_review_event = new.event_type
    and new.old_status = case new.event_type
      when 'trip_submitted' then 'draft'::public.trip_status
      else 'changes_requested'::public.trip_status end;
  if not found then
    raise exception 'No matching pending trip submission' using errcode = '42501';
  end if;

  insert into public.trip_push_outbox(event_id,device_token,organization_id,user_id,registered_at)
  select new.id,d.expo_token,d.organization_id,d.user_id,d.registered_at
  from public.organization_members emp
  join public.organizations org on org.id = emp.organization_id and org.status = 'active'
  join public.organization_members m on m.organization_id = emp.organization_id and m.status = 'active'
  join public.mobile_push_devices d on d.organization_id = m.organization_id and d.user_id = m.user_id
  where emp.organization_id = new.organization_id and emp.user_id = new.actor_user_id
    and emp.status = 'active' and m.user_id <> emp.user_id
    and (m.role = 'admin' or (m.role = 'manager' and
      (emp.manager_user_id = m.user_id or (emp.manager_user_id is null and emp.role = 'field_employee'))))
  on conflict do nothing;
  return new;
end;
$$;
revoke all on function public.enqueue_trip_review_request() from public,anon,authenticated,service_role;
create trigger enqueue_trip_review_request after insert on public.trip_audit_events
for each row when (new.event_type in ('trip_submitted','trip_resubmitted'))
execute function public.enqueue_trip_review_request();

-- Only verified check-in can announce the first stop. A bare status update or
-- a client-provided audit entry cannot manufacture a start notification.
create policy trip_start_is_server_only on public.trip_audit_events as restrictive
for insert to authenticated with check (event_type <> 'trip_started');
create function public.record_verified_trip_start() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into public.trip_audit_events(
    organization_id,trip_id,actor_user_id,event_type,old_status,new_status,location_event_key
  )
  select t.organization_id,t.id,t.owner_user_id,'trip_started','approved','in_progress','trip_started'
  from public.trips t
  where t.id = new.trip_id and t.organization_id = new.organization_id
    and t.status = 'in_progress' and t.owner_user_id = auth.uid()
    and not exists (
      select 1 from public.trip_audit_events e
      where e.organization_id = t.organization_id and e.trip_id = t.id
        and e.id <> new.id and e.event_type in ('store_checkin','trip_started')
    )
  on conflict (trip_id,location_event_key) do nothing;
  return new;
end;
$$;
revoke all on function public.record_verified_trip_start() from public,anon,authenticated,service_role;
create trigger record_verified_trip_start after insert on public.trip_audit_events
for each row when (new.event_type = 'store_checkin' and new.location_event_key is not null)
execute function public.record_verified_trip_start();
