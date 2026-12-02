create table public.trip_journey_milestones (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  trip_id uuid not null,
  actor_user_id uuid not null references auth.users(id) on delete restrict,
  kind text not null check (kind in ('departure', 'arrival')),
  source text not null check (source in ('self_reported', 'verified_store_check_in')),
  place_label text not null check (length(trim(place_label)) between 1 and 200),
  occurred_at timestamptz not null default clock_timestamp(),
  visit_id uuid,
  foreign key (trip_id, organization_id) references public.trips(id, organization_id) on delete cascade,
  foreign key (visit_id, organization_id) references public.visits(id, organization_id) on delete restrict,
  unique (organization_id, trip_id, kind, source),
  check (
    (source = 'self_reported' and visit_id is null) or
    (source = 'verified_store_check_in' and kind = 'arrival' and visit_id is not null)
  )
);

alter table public.trip_journey_milestones enable row level security;
alter table public.trip_journey_milestones force row level security;
revoke all on public.trip_journey_milestones from public, anon, authenticated;
grant select on public.trip_journey_milestones to authenticated;

create policy trip_journey_milestones_read_visible_trip
on public.trip_journey_milestones for select to authenticated
using (exists (
  select 1 from public.trips as trip
  where trip.id = trip_journey_milestones.trip_id and trip.organization_id = trip_journey_milestones.organization_id
));

create function public.record_trip_journey_milestone(p_org_id uuid, p_trip_id uuid, p_kind text)
returns public.trip_journey_milestones
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_trip public.trips;
  v_milestone public.trip_journey_milestones;
begin
  if v_actor is null or not public.is_active_org_member(p_org_id) then
    raise exception using errcode = '42501', message = 'Active workspace membership is required.';
  end if;

  select * into v_trip from public.trips
  where id = p_trip_id and organization_id = p_org_id and owner_user_id = v_actor
  for update;

  if not found then
    raise exception using errcode = '42501', message = 'Only the assigned trip owner can report a journey milestone.';
  end if;

  if p_kind is null or p_kind not in ('departure', 'arrival') then
    raise exception using errcode = '22023', message = 'Unsupported journey milestone.';
  end if;

  select * into v_milestone from public.trip_journey_milestones
  where organization_id = p_org_id and trip_id = p_trip_id and kind = p_kind and source = 'self_reported';
  if found then return v_milestone; end if;

  if v_trip.status not in ('approved', 'in_progress')
     or coalesce(lower(trim(v_trip.start_location)), '') in ('', 'not specified')
     or coalesce(lower(trim(v_trip.destination_city)), '') in ('', 'not specified')
     or lower(trim(v_trip.start_location)) = lower(trim(v_trip.destination_city)) then
    raise exception using errcode = '22023', message = 'An approved trip with a planned origin and destination is required.';
  end if;

  if exists (select 1 from public.trip_journey_milestones where organization_id = p_org_id
             and trip_id = p_trip_id and kind = 'arrival') then
    raise exception using errcode = '22023', message = 'An arrival milestone is already recorded.';
  end if;

  if p_kind = 'arrival' and not exists (
    select 1 from public.trip_journey_milestones
    where organization_id = p_org_id and trip_id = p_trip_id and kind = 'departure'
  ) then
    raise exception using errcode = '22023', message = 'Report departure before recording a self-reported arrival.';
  end if;

  insert into public.trip_journey_milestones (organization_id, trip_id, actor_user_id, kind, source, place_label)
  values (p_org_id, p_trip_id, v_actor, p_kind, 'self_reported',
          case when p_kind = 'departure' then trim(v_trip.start_location) else trim(v_trip.destination_city) end)
  returning * into v_milestone;
  return v_milestone;
end;
$$;

revoke all on function public.record_trip_journey_milestone(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.record_trip_journey_milestone(uuid, uuid, text) to authenticated;

-- Runs only after a new visit passes the existing strict BEFORE INSERT geofence trigger.
create function public.record_verified_destination_milestone()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if auth.uid() is distinct from new.employee_user_id or new.verification_status <> 'verified'
     or new.check_in_device_timestamp is null or new.checked_in_at is null then
    return new;
  end if;

  insert into public.trip_journey_milestones
    (organization_id, trip_id, actor_user_id, kind, source, place_label, occurred_at, visit_id)
  select trip.organization_id, trip.id, new.employee_user_id, 'arrival', 'verified_store_check_in',
         trim(trip.destination_city), new.checked_in_at, new.id
  from public.trip_stops stop
  join public.trips trip on trip.id = stop.trip_id and trip.organization_id = stop.organization_id
  join public.stores store on store.id = stop.store_id and store.organization_id = stop.organization_id
  where stop.id = new.trip_stop_id and stop.organization_id = new.organization_id
    and trip.owner_user_id = new.employee_user_id
    and coalesce(lower(trim(trip.start_location)), '') not in ('', 'not specified')
    and coalesce(lower(trim(trip.destination_city)), '') not in ('', 'not specified')
    and lower(trim(trip.start_location)) <> lower(trim(trip.destination_city))
    and lower(trim(store.city)) = lower(trim(trip.destination_city))
  on conflict (organization_id, trip_id, kind, source) do nothing;
  return new;
end;
$$;

revoke all on function public.record_verified_destination_milestone() from public, anon, authenticated;
create trigger record_verified_destination_milestone
after insert on public.visits
for each row execute function public.record_verified_destination_milestone();
