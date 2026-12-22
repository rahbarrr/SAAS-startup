begin;

create table public.trip_unplanned_stops (
  id uuid not null,
  organization_id uuid not null,
  trip_id uuid not null,
  name text not null check (length(trim(name)) between 1 and 120),
  category text not null check (category in ('customer', 'hotel', 'restaurant', 'transport', 'other')),
  reason text not null check (length(trim(reason)) between 3 and 1000),
  captured_by uuid not null references auth.users(id),
  device_recorded_at timestamptz not null,
  received_at timestamptz not null default clock_timestamp(),
  primary key (trip_id, id),
  foreign key (trip_id, organization_id)
    references public.trips(id, organization_id) on delete cascade
);

alter table public.trip_unplanned_stops enable row level security;
alter table public.trip_unplanned_stops force row level security;
revoke all on public.trip_unplanned_stops from public, anon, authenticated;
grant select on public.trip_unplanned_stops to authenticated;

create policy unplanned_stops_visible_trip on public.trip_unplanned_stops
for select to authenticated using (
  exists (
    select 1 from public.trips t
    where t.id = trip_unplanned_stops.trip_id
      and t.organization_id = trip_unplanned_stops.organization_id
      and t.manager_assigned
  )
);

create function public.capture_unplanned_stop(
  p_org_id uuid,
  p_trip_id uuid,
  p_stop_id uuid,
  p_name text,
  p_category text,
  p_reason text,
  p_device_recorded_at timestamptz
)
returns public.trip_unplanned_stops
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  actor uuid := auth.uid();
  trip public.trips;
  stop public.trip_unplanned_stops;
begin
  select * into trip from public.trips
    where id = p_trip_id and organization_id = p_org_id
      and manager_assigned and owner_user_id = actor
    for update;
  if not found then
    raise exception 'Assigned trip unavailable' using errcode = '42501';
  end if;

  perform 1 from public.organization_members
    where organization_id = p_org_id and user_id = actor
      and role = 'field_employee' and status = 'active'
    for share;
  if not found then
    raise exception 'Active field employee required' using errcode = '42501';
  end if;

  select * into stop from public.trip_unplanned_stops
    where trip_id = p_trip_id and id = p_stop_id;
  if found then
    if (stop.name, stop.category, stop.reason, stop.device_recorded_at)
       is distinct from (trim(p_name), p_category, trim(p_reason), p_device_recorded_at) then
      raise exception 'This stop identifier is already in use' using errcode = '23505';
    end if;
    return stop;
  end if;

  if trip.status <> 'in_progress' then
    raise exception 'Start the assigned trip before adding an unplanned stop' using errcode = '40001';
  end if;

  if p_device_recorded_at is null or not isfinite(p_device_recorded_at)
     or p_device_recorded_at > clock_timestamp() + interval '5 minutes' then
    raise exception 'Provide a valid stop capture time' using errcode = '22023';
  end if;

  insert into public.trip_unplanned_stops (
    id, organization_id, trip_id, name, category, reason, captured_by, device_recorded_at
  ) values (
    p_stop_id, p_org_id, p_trip_id, trim(p_name), p_category, trim(p_reason), actor,
    p_device_recorded_at
  ) returning * into stop;
  return stop;
end;
$$;

revoke all on function public.capture_unplanned_stop(uuid, uuid, uuid, text, text, text, timestamptz)
from public, anon;
grant execute on function public.capture_unplanned_stop(uuid, uuid, uuid, text, text, text, timestamptz)
to authenticated;

commit;
