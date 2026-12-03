-- Trip completion closes consented collection at the same commit as checkout.
create function public.end_completed_trip_sessions() returns trigger language plpgsql
security definer set search_path='' as $$
begin
  update public.trip_tracking_sessions set status='completed',ended_at=clock_timestamp()
  where org_id=new.organization_id and trip_id=new.id and status='active';
  return new;
end; $$;
revoke all on function public.end_completed_trip_sessions() from public,anon,authenticated;
create trigger end_completed_trip_sessions after update of status on public.trips
for each row when (new.status='completed' and old.status<>new.status)
execute function public.end_completed_trip_sessions();

-- Restrict direct progress-event reads to the same scope as the parent trip.
create policy location_notice_read_scope on public.trip_audit_events as restrictive for select to authenticated
using (location_event_key is null or exists(select 1 from public.trips t where t.id=trip_audit_events.trip_id
  and t.organization_id=trip_audit_events.organization_id and public.can_access_employee_record(t.organization_id,t.owner_user_id)));

-- Checkout records completion in a database routine. Client-written audit rows cannot trigger it.
create policy trip_completion_is_server_only on public.trip_audit_events as restrictive
for insert to authenticated with check (event_type <> 'trip_completed');

create table public.trip_push_outbox(
  event_id uuid not null references public.trip_audit_events(id) on delete cascade,
  device_token text not null references public.mobile_push_devices(expo_token) on delete cascade,
  organization_id uuid not null,
  user_id uuid not null,
  registered_at timestamptz not null,
  next_attempt timestamptz not null default now(),
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  primary key(event_id,device_token)
);
alter table public.trip_push_outbox enable row level security;
alter table public.trip_push_outbox force row level security;
revoke all on public.trip_push_outbox from public,anon,authenticated;
grant select,update,delete on public.trip_push_outbox to service_role;

create function public.enqueue_trip_progress_push() returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.trip_push_outbox(event_id,device_token,organization_id,user_id,registered_at)
  select new.id,d.expo_token,d.organization_id,d.user_id,d.registered_at
  from public.trips t
  join public.organization_members emp on emp.organization_id=t.organization_id and emp.user_id=t.owner_user_id and emp.status='active'
  join public.mobile_push_devices d on d.organization_id=t.organization_id
  join public.organization_members m on m.organization_id=d.organization_id and m.user_id=d.user_id and m.status='active'
  where t.id=new.trip_id and t.organization_id=new.organization_id and
    (m.user_id=t.owner_user_id or (new.event_type::text<>'visit_upcoming' and
      (m.role='admin' or (m.role='manager' and (emp.manager_user_id=m.user_id or (emp.manager_user_id is null and emp.role='field_employee'))))))
  on conflict do nothing;
  return new;
end; $$;
revoke all on function public.enqueue_trip_progress_push() from public,anon,authenticated;
create trigger enqueue_trip_progress_push after insert on public.trip_audit_events
for each row when (new.location_event_key is not null or new.event_type='trip_completed')
execute function public.enqueue_trip_progress_push();

create function public.claim_trip_progress_push() returns table(event_id uuid,device_token text,attempts integer)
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
   where q.next_attempt<=now() and q.attempts<5 and q.created_at>now()-interval '1 hour'
    and (m.user_id=t.owner_user_id or (e.event_type::text<>'visit_upcoming' and (m.role='admin' or
      (m.role='manager' and (emp.manager_user_id=m.user_id or (emp.manager_user_id is null and emp.role='field_employee'))))))
   order by q.next_attempt limit 50 for update of q skip locked
 )
 update public.trip_push_outbox q set attempts=q.attempts+1,next_attempt=now()+interval '2 minutes'*(1+q.attempts)
 from eligible w where q.event_id=w.event_id and q.device_token=w.device_token
 returning q.event_id,q.device_token,q.attempts;
$$;
revoke all on function public.claim_trip_progress_push() from public,anon,authenticated;
grant execute on function public.claim_trip_progress_push() to service_role;
do $$ begin
  if exists(select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('fieldtrack-expire-push-outbox','27 * * * *',
      'delete from public.trip_push_outbox where created_at < now() - interval ''1 day''');
  end if;
end $$;

-- A private, operator-provisioned Vault secret enables the existing free scheduler.
-- Preview and local projects without that secret never contact the production worker.
create function public.wake_trip_push_worker() returns void language plpgsql
security invoker set search_path='' as $$
declare bearer text;
begin
  if not exists(select 1 from public.trip_push_outbox where next_attempt<=now() and attempts<5 and created_at>now()-interval '1 hour')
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
do $$ begin
  if exists(select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('fieldtrack-trip-push-worker','*/2 * * * *','select public.wake_trip_push_worker()');
  end if;
end $$;
