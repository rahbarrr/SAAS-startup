begin;

create table public.unplanned_stop_evidence (
  trip_id uuid not null,
  stop_id uuid not null,
  id uuid not null,
  storage_path text not null unique,
  file_type text not null check (file_type in ('image/jpeg', 'application/pdf')),
  caption text not null check (length(caption) between 1 and 500),
  confirmed_at timestamptz,
  primary key (trip_id, stop_id, id),
  foreign key (trip_id, stop_id) references public.trip_unplanned_stops(trip_id, id)
    on delete cascade
);

alter table public.unplanned_stop_evidence enable row level security;
alter table public.unplanned_stop_evidence force row level security;
revoke all on public.unplanned_stop_evidence from public, anon, authenticated;
grant select on public.unplanned_stop_evidence to authenticated;

-- Trip visibility and role/team scope must both hold for this attachment.
create function public.can_read_unplanned_stop(p_org_id uuid, p_trip_id uuid)
returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp
as $$
  select exists (
    select 1 from public.trips t
    join public.organization_members viewer on viewer.organization_id = t.organization_id
      and viewer.user_id = auth.uid() and viewer.status = 'active'
    where t.id = p_trip_id and t.organization_id = p_org_id and t.manager_assigned
      and (
        t.owner_user_id = viewer.user_id
        or viewer.role = 'admin'
        or (viewer.role = 'manager' and exists (
          select 1 from public.organization_members assignee
          where assignee.organization_id = t.organization_id
            and assignee.user_id = t.owner_user_id
            and assignee.manager_user_id = viewer.user_id
            and assignee.role = 'field_employee' and assignee.status = 'active'
        ))
      )
  );
$$;

revoke all on function public.can_read_unplanned_stop(uuid,uuid) from public, anon;
grant execute on function public.can_read_unplanned_stop(uuid,uuid) to authenticated;

alter policy unplanned_stops_visible_trip on public.trip_unplanned_stops
using (public.can_read_unplanned_stop(organization_id, trip_id));

create policy unplanned_stop_evidence_read on public.unplanned_stop_evidence
for select to authenticated using (
  confirmed_at is not null and exists (
    select 1 from public.trip_unplanned_stops s
    where s.trip_id = unplanned_stop_evidence.trip_id and s.id = unplanned_stop_evidence.stop_id
      and public.can_read_unplanned_stop(s.organization_id, s.trip_id)
  )
);

create function public.save_unplanned_stop_evidence(
  p_org_id uuid, p_trip_id uuid, p_stop_id uuid, p_evidence_id uuid,
  p_file_type text, p_caption text, p_confirm boolean
)
returns public.unplanned_stop_evidence
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
declare
  actor uuid := auth.uid();
  trip public.trips;
  attachment public.unplanned_stop_evidence;
begin
  select * into trip from public.trips
    where id = p_trip_id and organization_id = p_org_id and manager_assigned
      and owner_user_id = actor
    for update;
  if not found then
    raise exception 'Assigned trip unavailable' using errcode = '42501';
  end if;
  perform 1 from public.organization_members
    where organization_id = p_org_id and user_id = actor and role = 'field_employee'
      and status = 'active'
    for share;
  if not found or not exists (
    select 1 from public.trip_unplanned_stops
    where trip_id = p_trip_id and id = p_stop_id and captured_by = actor
  ) then
    raise exception 'Unplanned stop unavailable' using errcode = '42501';
  end if;

  select * into attachment from public.unplanned_stop_evidence
    where trip_id = p_trip_id and stop_id = p_stop_id and id = p_evidence_id;
  if found then
    if (attachment.file_type, attachment.caption) is distinct from (p_file_type, trim(p_caption)) then
      raise exception 'This evidence identifier is already in use' using errcode = '23505';
    end if;
    if attachment.confirmed_at is not null then
      return attachment;
    end if;
  end if;

  if trip.status not in ('in_progress', 'corrections_requested') then
    raise exception 'Evidence is locked in this trip state' using errcode = '40001';
  end if;

  if p_confirm or exists (
    select 1 from storage.objects o
    where o.bucket_id = 'visit-evidence' and o.name = attachment.storage_path
  ) then
    if not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'visit-evidence' and o.name = attachment.storage_path
    ) then
      raise exception 'Upload the evidence before confirming it' using errcode = '40001';
    end if;
    update public.unplanned_stop_evidence set confirmed_at = clock_timestamp()
      where trip_id = p_trip_id and stop_id = p_stop_id and id = p_evidence_id
      returning * into attachment;
  elsif attachment.id is null then
    insert into public.unplanned_stop_evidence (
      trip_id, stop_id, id, storage_path, file_type, caption
    ) values (
      p_trip_id, p_stop_id, p_evidence_id,
      format('unplanned/%s/%s/%s/%s.%s', p_org_id, p_trip_id, p_stop_id, p_evidence_id,
        case when p_file_type = 'image/jpeg' then 'jpg' else 'pdf' end),
      p_file_type, trim(p_caption)
    ) returning * into attachment;
  end if;
  return attachment;
end;
$$;

revoke all on function public.save_unplanned_stop_evidence(uuid,uuid,uuid,uuid,text,text,boolean)
  from public, anon;
grant execute on function public.save_unplanned_stop_evidence(uuid,uuid,uuid,uuid,text,text,boolean)
  to authenticated;

create function public.can_upload_unplanned_stop_evidence(p_path text)
returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp
as $$
  select exists (
    select 1 from public.unplanned_stop_evidence e
    join public.trip_unplanned_stops s on s.trip_id = e.trip_id and s.id = e.stop_id
    join public.trips t on t.id = s.trip_id and t.organization_id = s.organization_id
    join public.organization_members m on m.organization_id = t.organization_id
      and m.user_id = t.owner_user_id
    where e.storage_path = p_path and e.confirmed_at is null
      and s.captured_by = auth.uid() and t.owner_user_id = auth.uid()
      and t.status in ('in_progress', 'corrections_requested')
      and m.role = 'field_employee' and m.status = 'active'
  );
$$;

revoke all on function public.can_upload_unplanned_stop_evidence(text) from public, anon;
grant execute on function public.can_upload_unplanned_stop_evidence(text) to authenticated;

do $$
begin
  if to_regclass('storage.objects') is not null then
    create policy unplanned_stop_evidence_storage_insert on storage.objects
      for insert to authenticated with check (
        bucket_id = 'visit-evidence' and public.can_upload_unplanned_stop_evidence(name)
      );
    create policy unplanned_stop_evidence_storage_read on storage.objects
      for select to authenticated using (
        bucket_id = 'visit-evidence' and exists (
          select 1 from public.unplanned_stop_evidence e
          join public.trip_unplanned_stops s on s.trip_id = e.trip_id and s.id = e.stop_id
          where e.storage_path = storage.objects.name and e.confirmed_at is not null
            and public.can_read_unplanned_stop(s.organization_id, s.trip_id)
        )
      );
  end if;
end;
$$;

commit;
