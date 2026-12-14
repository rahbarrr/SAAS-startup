begin;

create table public.follow_up_notifications (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  follow_up_id uuid not null references public.trip_follow_ups(id) on delete cascade,
  recipient_user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default clock_timestamp(),
  read_at timestamptz,
  unique (follow_up_id, recipient_user_id)
);

create index follow_up_notifications_recipient_idx
  on public.follow_up_notifications (organization_id, recipient_user_id, created_at desc);
alter table public.follow_up_notifications enable row level security;
alter table public.follow_up_notifications force row level security;
revoke all on public.follow_up_notifications from public, anon, authenticated;
grant select, update (read_at) on public.follow_up_notifications to authenticated;

create policy follow_up_notification_recipient_read on public.follow_up_notifications
for select to authenticated using (
  recipient_user_id = auth.uid()
  and public.has_active_org_role(organization_id, array['field_employee']::public.org_role[])
);
create policy follow_up_notification_recipient_ack on public.follow_up_notifications
for update to authenticated using (
  recipient_user_id = auth.uid()
  and public.has_active_org_role(organization_id, array['field_employee']::public.org_role[])
) with check (
  recipient_user_id = auth.uid()
  and public.has_active_org_role(organization_id, array['field_employee']::public.org_role[])
);

create function public.deliver_follow_up_assignment()
returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
begin
  if new.resolved_at is not null then
    delete from public.follow_up_notifications where follow_up_id = new.id;
    return new;
  end if;
  if tg_op = 'UPDATE' and new.owner_user_id is not distinct from old.owner_user_id then
    return new;
  end if;
  delete from public.follow_up_notifications where follow_up_id = new.id
    and recipient_user_id <> new.owner_user_id;
  insert into public.follow_up_notifications (organization_id, follow_up_id, recipient_user_id)
    values (new.organization_id, new.id, new.owner_user_id)
    on conflict (follow_up_id, recipient_user_id) do nothing;
  return new;
end;
$$;

revoke all on function public.deliver_follow_up_assignment() from public, anon, authenticated;
create trigger notify_follow_up_assignment after insert or update of owner_user_id, resolved_at on public.trip_follow_ups
for each row execute function public.deliver_follow_up_assignment();

alter type public.trip_audit_event_type add value if not exists 'visit_needs_verification';
create policy unverified_visit_alerts_server_only on public.trip_audit_events as restrictive
for insert to authenticated with check (event_type::text <> 'visit_needs_verification');

create function public.record_unverified_visit_alert()
returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
begin
  if new.verification_status is distinct from 'pending_review' then
    return new;
  end if;
  insert into public.trip_audit_events
    (organization_id, trip_id, actor_user_id, event_type, new_status, note, location_event_key)
  select t.organization_id, t.id, new.employee_user_id, 'visit_needs_verification',
    t.status, 'Stop ' || s.sequence_number, 'visit_needs_verification:' || new.id
  from public.trip_stops s join public.trips t
    on t.id = s.trip_id and t.organization_id = s.organization_id
  where s.id = new.trip_stop_id and s.organization_id = new.organization_id and t.manager_assigned
  on conflict (trip_id, location_event_key) do nothing;
  return new;
end;
$$;

revoke all on function public.record_unverified_visit_alert() from public, anon, authenticated;
create trigger notify_unverified_visit after insert on public.visits
for each row execute function public.record_unverified_visit_alert();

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
$$;

commit;
