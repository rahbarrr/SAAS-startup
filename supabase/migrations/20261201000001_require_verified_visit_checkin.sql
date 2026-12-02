-- All authenticated check-ins, including direct RPC calls, pass the same gate.
create or replace function public.validate_visit_checkin_geofence()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_lat double precision;
  v_lng double precision;
  v_radius double precision;
  v_enabled boolean;
  v_distance double precision;
begin
  -- Trusted seed/import operations have no end-user auth context.
  if auth.uid() is null then
    return new;
  end if;

  if new.check_in_location_status is distinct from 'captured_unverified'
     or new.check_in_lat is null or new.check_in_lng is null
     or not (new.check_in_lat between -90 and 90 and new.check_in_lng between -180 and 180) then
    raise exception using errcode = '22023', message = 'A device location is required to check in.';
  end if;

  if new.check_in_device_timestamp is null
     or new.check_in_device_timestamp < v_now - interval '60 seconds'
     or new.check_in_device_timestamp > v_now + interval '10 seconds' then
    raise exception using errcode = '22023', message = 'The location reading is stale or has an invalid timestamp. Get a fresh GPS reading.';
  end if;

  if new.check_in_accuracy_m is null or not (new.check_in_accuracy_m between 0 and 50) then
    raise exception using errcode = '22023', message = 'GPS accuracy must be 50 metres or better. Get a fresh GPS reading.';
  end if;

  select coalesce(g.latitude, s.latitude), coalesce(g.longitude, s.longitude),
         coalesce(g.radius_m, 150), coalesce(g.enabled, true)
    into v_lat, v_lng, v_radius, v_enabled
    from public.trip_stops ts
    join public.stores s on s.id = ts.store_id and s.organization_id = ts.organization_id
    left join public.store_geofences g on g.store_id = s.id and g.org_id = s.organization_id
   where ts.id = new.trip_stop_id and ts.organization_id = new.organization_id;

  if not found or not v_enabled or v_lat is null or v_lng is null then
    raise exception using errcode = '22023', message = 'This store has no enabled geofence. Contact your workspace administrator.';
  end if;

  v_distance := 12742000 * asin(sqrt(least(1,
    power(sin(radians(new.check_in_lat - v_lat) / 2), 2) +
    cos(radians(v_lat)) * cos(radians(new.check_in_lat)) *
    power(sin(radians(new.check_in_lng - v_lng) / 2), 2)
  )));
  if v_distance > v_radius then
    raise exception using errcode = '22023', message = 'You are outside this store’s geofence. Move closer and get a fresh GPS reading.';
  end if;

  new.checked_in_at := v_now;
  new.geofence_radius_meters := v_radius;
  new.verification_status := 'verified';
  new.verification_notes := null;
  return new;
end;
$$;

revoke all on function public.validate_visit_checkin_geofence() from public, anon, authenticated;
create trigger enforce_visit_checkin_geofence
before insert on public.visits
for each row execute function public.validate_visit_checkin_geofence();

-- End users must go through the atomic RPC with ownership and lifecycle checks.
revoke insert on public.visits from anon, authenticated;
