alter type public.trip_status add value if not exists 'submitted_for_review';
alter type public.trip_status add value if not exists 'corrections_requested';
alter type public.trip_status add value if not exists 'cancelled';
alter type public.trip_status add value if not exists 'closed';
alter type public.trip_audit_event_type add value if not exists 'assigned_trip_action';
