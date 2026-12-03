-- Keep one-shot, employee-initiated checkpoints separate from background samples.
-- Restrictive policies compose with existing membership and ownership policies.
create policy employee_private_read on public.location_events as restrictive
for select to authenticated using (employee_id = (select auth.uid()));
create policy employee_private_read on public.latest_employee_locations as restrictive
for select to authenticated using (employee_id = (select auth.uid()));
create policy employee_private_read on public.trip_location_breadcrumbs as restrictive
for select to authenticated using (user_id = (select auth.uid()));
create policy employee_private_read on public.geofence_events as restrictive
for select to authenticated using (employee_id = (select auth.uid()));
create policy employee_private_read on public.trip_tracking_sessions as restrictive
for select to authenticated using (employee_id = (select auth.uid()));

create policy owned_active_trip on public.trip_location_breadcrumbs as restrictive
for insert to authenticated with check (exists (
  select 1 from public.trips t where t.id = trip_location_breadcrumbs.trip_id
  and t.organization_id = trip_location_breadcrumbs.organization_id
  and t.owner_user_id = (select auth.uid()) and t.status = 'in_progress'
));

create policy active_consent on public.location_events as restrictive
for insert to authenticated with check (exists (
  select 1 from public.trip_tracking_sessions s join public.trips t
    on t.id = s.trip_id and t.organization_id = s.org_id
  where s.trip_id = location_events.trip_id and s.org_id = location_events.org_id
    and s.employee_id = location_events.employee_id and s.status = 'active'
    and s.ended_at is null and s.consent_recorded_at <= location_events.recorded_at
    and location_events.recorded_at >= s.started_at
    and t.owner_user_id = (select auth.uid()) and t.status = 'in_progress'
));

create policy owned_tracking_trip on public.trip_tracking_sessions as restrictive
for insert to authenticated with check (status = 'active' and ended_at is null and exists (
  select 1 from public.trips t where t.id = trip_tracking_sessions.trip_id
    and t.organization_id = trip_tracking_sessions.org_id and t.owner_user_id = (select auth.uid())
    and t.status in ('approved','in_progress')
));
revoke update on public.trip_tracking_sessions from authenticated;
grant update (status, ended_at) on public.trip_tracking_sessions to authenticated;
create policy stop_once on public.trip_tracking_sessions as restrictive for update to authenticated
using (status = 'active' and ended_at is null) with check (status = 'stopped' and ended_at is not null);
