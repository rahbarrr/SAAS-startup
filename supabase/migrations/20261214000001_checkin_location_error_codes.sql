begin;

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

  if new.check_in_location_status in ('unavailable','permission_denied')
     and new.check_in_source = 'manual'
     and length(trim(coalesce(new.verification_notes,''))) between 3 and 1000
     and exists (
       select 1 from public.trip_stops s join public.trips t
         on t.id=s.trip_id and t.organization_id=s.organization_id
       where s.id=new.trip_stop_id and t.organization_id=new.organization_id
         and t.owner_user_id=auth.uid() and t.manager_assigned and t.status='in_progress'
     ) then
    new.verification_status := 'pending_review';
    new.check_in_lat := null;
    new.check_in_lng := null;
    new.check_in_accuracy_m := null;
    new.geofence_radius_meters := null;
    new.checked_in_at := v_now;
    return new;
  end if;

  if new.check_in_location_status is distinct from 'captured_unverified'
     or new.check_in_lat is null or new.check_in_lng is null
     or not (new.check_in_lat between -90 and 90 and new.check_in_lng between -180 and 180) then
    raise exception using errcode = '22023', message = 'A device location is required to check in.', detail = 'LOCATION_UNAVAILABLE';
  end if;

  if new.check_in_device_timestamp is null
     or new.check_in_device_timestamp < v_now - interval '60 seconds'
     or new.check_in_device_timestamp > v_now + interval '10 seconds' then
    raise exception using errcode = '22023', message = 'The location reading is stale or has an invalid timestamp. Get a fresh GPS reading.', detail = 'LOCATION_STALE';
  end if;

  if new.check_in_accuracy_m is null or not (new.check_in_accuracy_m between 0 and 50) then
    raise exception using errcode = '22023', message = 'GPS accuracy must be 50 metres or better. Get a fresh GPS reading.', detail = 'LOCATION_INACCURATE';
  end if;

  select coalesce(g.latitude, s.latitude), coalesce(g.longitude, s.longitude),
         coalesce(g.radius_m, 150), coalesce(g.enabled, true)
    into v_lat, v_lng, v_radius, v_enabled
    from public.trip_stops ts
    join public.stores s on s.id = ts.store_id and s.organization_id = ts.organization_id
    left join public.store_geofences g on g.store_id = s.id and g.org_id = s.organization_id
   where ts.id = new.trip_stop_id and ts.organization_id = new.organization_id;

  if not found or not v_enabled or v_lat is null or v_lng is null then
    raise exception using errcode = '22023', message = 'This store has no enabled geofence. Contact your workspace administrator.', detail = 'GEOFENCE_UNAVAILABLE';
  end if;

  v_distance := 12742000 * asin(sqrt(least(1,
    power(sin(radians(new.check_in_lat - v_lat) / 2), 2) +
    cos(radians(v_lat)) * cos(radians(new.check_in_lat)) *
    power(sin(radians(new.check_in_lng - v_lng) / 2), 2)
  )));
  if v_distance > v_radius then
    raise exception using errcode = '22023', message = 'You are outside this store’s geofence. Move closer and get a fresh GPS reading.', detail = 'LOCATION_OUTSIDE_GEOFENCE';
  end if;

  new.checked_in_at := v_now;
  new.geofence_radius_meters := v_radius;
  new.verification_status := 'verified';
  new.verification_notes := null;
  return new;
end;
$$;

commit;
