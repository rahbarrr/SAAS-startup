-- Keep the existing active-member SELECT policy. Limit manager/admin rules to
-- their intended writes so reads no longer evaluate a second permissive policy.
create policy store_geofences_insert on public.store_geofences for insert to authenticated
with check (public.has_active_org_role(org_id, array['admin','manager']::public.org_role[]));
create policy store_geofences_update on public.store_geofences for update to authenticated
using (public.has_active_org_role(org_id, array['admin','manager']::public.org_role[]))
with check (public.has_active_org_role(org_id, array['admin','manager']::public.org_role[]));
create policy store_geofences_delete on public.store_geofences for delete to authenticated
using (public.has_active_org_role(org_id, array['admin','manager']::public.org_role[]));
drop policy store_geofences_write_managers_admins on public.store_geofences;

-- Host defaults can grant table maintenance privileges in addition to normal
-- API operations. Neither public clients nor app users need these privileges.
revoke truncate, references, trigger on
  public.store_geofences, public.trip_tracking_sessions, public.location_events,
  public.latest_employee_locations, public.geofence_events, public.trip_location_breadcrumbs,
  public.trip_audit_events
from public, anon, authenticated;
