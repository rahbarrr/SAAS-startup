-- Add ahead-of-schedule event separately from its use (Postgres enum commit boundary).
alter type public.trip_audit_event_type add value if not exists 'stop_ahead';
