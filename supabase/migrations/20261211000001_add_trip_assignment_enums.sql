alter type public.trip_status add value if not exists 'assigned';
alter type public.trip_audit_event_type add value if not exists 'trip_assigned';
