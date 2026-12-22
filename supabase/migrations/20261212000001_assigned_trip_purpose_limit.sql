-- Keep the assignment and edit RPCs aligned with the API purpose limit.
-- Preserve any older rows. PostgreSQL still checks new inserts and updates.
alter table public.trips
  add constraint trips_assigned_purpose_length_chk
  check (not manager_assigned or char_length(purpose) <= 1000) not valid;
