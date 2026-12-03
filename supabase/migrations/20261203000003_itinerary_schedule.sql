alter table public.trips add column travel_mode text check (travel_mode in ('car','bus','train','flight','other'));
alter table public.trip_stops add column service_minutes integer check (service_minutes between 1 and 1440);

-- Preserve approval boundaries for schedule fields introduced after the original triggers.
create function public.guard_itinerary_schedule_edit() returns trigger language plpgsql
set search_path = '' as $$
begin
  if tg_table_name = 'trips' then
    if new.travel_mode is distinct from old.travel_mode and new.status not in ('draft','changes_requested') then
      raise exception 'Reopen the itinerary before changing travel mode' using errcode='42501';
    end if;
  elsif new.service_minutes is distinct from old.service_minutes and not exists (
    select 1 from public.trips t where t.id = new.trip_id and t.organization_id = new.organization_id
    and t.status in ('draft','changes_requested') and t.owner_user_id = (select auth.uid())
  ) then
    raise exception 'Reopen the itinerary before changing planned service time' using errcode='42501';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_itinerary_schedule_edit() from public, anon, authenticated;
create trigger guard_travel_mode before update of travel_mode on public.trips for each row execute function public.guard_itinerary_schedule_edit();
create trigger guard_service_time before update of service_minutes on public.trip_stops for each row execute function public.guard_itinerary_schedule_edit();

-- Every stop replacement is one transaction. A rejected insert restores the original order.
create function public.replace_editable_trip_stops(p_org uuid,p_trip uuid,p_stops jsonb)
returns setof public.trip_stops language plpgsql security invoker set search_path='' as $$
begin
  perform id from public.trips where id=p_trip and organization_id=p_org
    and owner_user_id=(select auth.uid()) and status in ('draft','changes_requested') for update;
  if not found then raise exception 'An owned editable trip is required' using errcode='42501'; end if;
  if jsonb_typeof(p_stops) is distinct from 'array' or jsonb_array_length(p_stops)>50 then
    raise exception 'Invalid stop list' using errcode='22023';
  end if;
  if exists(select 1 from jsonb_array_elements(p_stops) e
    left join public.stores s on s.id=(e->>'storeId')::uuid and s.organization_id=p_org
    where s.id is null or not s.active)
    or (select count(distinct (e->>'storeId')::uuid) from jsonb_array_elements(p_stops) e) <> jsonb_array_length(p_stops) then
    raise exception 'Every stop requires a different active workspace store' using errcode='22023';
  end if;
  delete from public.trip_stops where organization_id=p_org and trip_id=p_trip;
  return query insert into public.trip_stops(organization_id,trip_id,store_id,sequence_number,planned_at,service_minutes)
    select p_org,p_trip,(e->>'storeId')::uuid,seq::int,(e->>'plannedAt')::timestamptz,(e->>'serviceMinutes')::int
    from jsonb_array_elements(p_stops) with ordinality as input(e,seq) returning *;
end;
$$;
revoke all on function public.replace_editable_trip_stops(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.replace_editable_trip_stops(uuid,uuid,jsonb) to authenticated;
