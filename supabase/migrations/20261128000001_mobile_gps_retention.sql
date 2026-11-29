-- Allow the scheduled retention job to expire raw samples. Ordinary application
-- writes still run through the existing immutability checks, including RLS.
create or replace function public.guard_raw_location_retention()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and current_user = 'postgres'
     and current_setting('fieldtrack.expiring_raw_gps', true) = 'on'
     and old.recorded_at < transaction_timestamp() - interval '90 days' then
    return old;
  end if;
  if tg_op <> 'INSERT' then
    raise exception 'Raw location samples are immutable' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- migration-review: destructive-approved
drop trigger if exists trg_enforce_location_events_invariants on public.location_events;
create trigger trg_enforce_location_events_invariants before update or delete on public.location_events
for each row execute function public.guard_raw_location_retention();
drop trigger if exists trg_enforce_geofence_events_invariants on public.geofence_events;
create trigger trg_enforce_geofence_events_invariants before update or delete on public.geofence_events
for each row execute function public.guard_raw_location_retention();
drop trigger if exists trg_enforce_trip_breadcrumbs_invariants on public.trip_location_breadcrumbs;
create trigger trg_enforce_trip_breadcrumbs_invariants before insert or update or delete on public.trip_location_breadcrumbs
for each row execute function public.guard_raw_location_retention();

-- migration-review: bulk-delete-approved
create or replace function public.expire_raw_gps_history()
returns void language plpgsql security invoker set search_path = '' as $$
declare cutoff timestamptz := transaction_timestamp() - interval '90 days';
begin
  perform set_config('fieldtrack.expiring_raw_gps','on',true);
  delete from public.latest_employee_locations where recorded_at < cutoff;
  delete from public.location_events where recorded_at < cutoff;
  delete from public.geofence_events where recorded_at < cutoff;
  delete from public.trip_location_breadcrumbs where recorded_at < cutoff;
  perform set_config('fieldtrack.expiring_raw_gps','off',true);
end;
$$;
revoke all on function public.expire_raw_gps_history() from public, anon, authenticated;
revoke all on function public.guard_raw_location_retention() from public, anon, authenticated;

-- Hosted Supabase provides pg_cron. Local test databases may not have it.
do $$
begin
  if exists(select 1 from pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.expire_raw_gps_history() from service_role';
    execute 'revoke all on function public.guard_raw_location_retention() from service_role';
  end if;
  if exists(select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
  end if;
  if exists(select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('fieldtrack-expire-raw-gps', '17 3 * * *', 'select public.expire_raw_gps_history()');
  end if;
end;
$$;
