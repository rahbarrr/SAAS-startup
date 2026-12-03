alter table public.trip_push_outbox add column ticket_id text;

create function public.claim_trip_push_work() returns table(event_id uuid,device_token text,attempts integer,ticket_id text)
language sql security invoker set search_path='' as $$
 with eligible as (
   select q.event_id,q.device_token from public.trip_push_outbox q
   join public.mobile_push_devices d on d.expo_token=q.device_token and d.organization_id=q.organization_id
     and d.user_id=q.user_id and d.registered_at=q.registered_at
   join public.trip_audit_events e on e.id=q.event_id
   join public.trips t on t.id=e.trip_id and t.organization_id=q.organization_id
   join public.organizations org on org.id=q.organization_id and org.status='active'
   join public.organization_members emp on emp.organization_id=q.organization_id and emp.user_id=t.owner_user_id and emp.status='active'
   join public.organization_members m on m.organization_id=q.organization_id and m.user_id=q.user_id and m.status='active'
   where q.next_attempt<=now() and ((q.ticket_id is null and q.attempts<5 and q.created_at>now()-interval '1 hour') or (q.ticket_id is not null and q.created_at>now()-interval '1 day'))
    and (m.user_id=t.owner_user_id or (e.event_type::text<>'visit_upcoming' and (m.role='admin' or
      (m.role='manager' and (emp.manager_user_id=m.user_id or (emp.manager_user_id is null and emp.role='field_employee'))))))
   order by q.next_attempt limit 50 for update of q skip locked
 )
 update public.trip_push_outbox q set attempts=q.attempts+case when q.ticket_id is null then 1 else 0 end,next_attempt=now()+interval '2 minutes'*(1+q.attempts)
 from eligible w where q.event_id=w.event_id and q.device_token=w.device_token
 returning q.event_id,q.device_token,q.attempts,q.ticket_id;
$$;
revoke all on function public.claim_trip_push_work() from public,anon,authenticated;
grant execute on function public.claim_trip_push_work() to service_role;

create or replace function public.wake_trip_push_worker() returns void language plpgsql
security invoker set search_path='' as $$
declare bearer text;
begin
  if not exists(select 1 from public.trip_push_outbox where next_attempt<=now() and ((ticket_id is null and attempts<5 and created_at>now()-interval '1 hour') or (ticket_id is not null and created_at>now()-interval '1 day')))
     or not exists(select 1 from pg_extension where extname='pg_net')
     or to_regclass('vault.decrypted_secrets') is null then return; end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name=$1 limit 1'
    into bearer using 'fieldtrack_production_push_worker_secret';
  if nullif(bearer,'') is null then return; end if;
  execute 'select net.http_post(url:=$1,headers:=$2,body:=$3,timeout_milliseconds:=15000)'
  using 'https://saas-startup1.vercel.app/api/jobs/trip-notifications',
        jsonb_build_object('Authorization','Bearer '||bearer,'Content-Type','application/json'),'{}'::jsonb;
end; $$;
revoke all on function public.wake_trip_push_worker() from public,anon,authenticated,service_role;

-- Previous worker versions may still run during deployment or rollback.
create or replace function public.claim_trip_progress_push() returns table(event_id uuid,device_token text,attempts integer)
language sql security invoker set search_path='' as $$
 with eligible as (
   select q.event_id,q.device_token from public.trip_push_outbox q
   join public.mobile_push_devices d on d.expo_token=q.device_token and d.organization_id=q.organization_id
     and d.user_id=q.user_id and d.registered_at=q.registered_at
   join public.trip_audit_events e on e.id=q.event_id
   join public.trips t on t.id=e.trip_id and t.organization_id=q.organization_id
   join public.organizations org on org.id=q.organization_id and org.status='active'
   join public.organization_members emp on emp.organization_id=q.organization_id and emp.user_id=t.owner_user_id and emp.status='active'
   join public.organization_members m on m.organization_id=q.organization_id and m.user_id=q.user_id and m.status='active'
   where q.ticket_id is null and q.next_attempt<=now() and q.attempts<5 and q.created_at>now()-interval '1 hour'
    and (m.user_id=t.owner_user_id or (e.event_type::text<>'visit_upcoming' and (m.role='admin' or
      (m.role='manager' and (emp.manager_user_id=m.user_id or (emp.manager_user_id is null and emp.role='field_employee'))))))
   order by q.next_attempt limit 50 for update of q skip locked
 )
 update public.trip_push_outbox q set attempts=q.attempts+1,next_attempt=now()+interval '2 minutes'*(1+q.attempts)
 from eligible w where q.event_id=w.event_id and q.device_token=w.device_token
 returning q.event_id,q.device_token,q.attempts;
$$;
