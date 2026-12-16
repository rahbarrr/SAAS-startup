-- A delayed Expo error must never revoke a more recent registration of the same token.
-- The FK on trip_push_outbox.device_token cancels the invalid device's remaining sends.
create function public.revoke_invalid_trip_push_device(
  p_event_id uuid, p_device_token text, p_attempts integer, p_ticket_id text
) returns void language sql security invoker set search_path='' as $$
  delete from public.mobile_push_devices d
  using public.trip_push_outbox q
  where q.event_id=p_event_id and q.device_token=p_device_token
    and q.attempts=p_attempts and q.attempts>0
    and q.ticket_id is not distinct from p_ticket_id
    and d.expo_token=q.device_token and d.registered_at=q.registered_at
    and d.user_id=q.user_id and d.organization_id=q.organization_id;
$$;
revoke all on function public.revoke_invalid_trip_push_device(uuid,text,integer,text)
  from public,anon,authenticated;
grant execute on function public.revoke_invalid_trip_push_device(uuid,text,integer,text)
  to service_role;
