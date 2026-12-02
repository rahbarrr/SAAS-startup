begin;

set local lock_timeout = '5s';

alter table public.rate_limit_buckets
  drop constraint rate_limit_buckets_scope_chk,
  add constraint rate_limit_buckets_scope_chk
  check (scope in ('auth_sign_in', 'auth_sign_up', 'auth_recovery', 'ai_draft', 'upload', 'store_location'));

create function public.reserve_store_location_credit(p_user_id uuid)
returns boolean
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_bucket record;
  v_reserved integer;
begin
  if p_user_id is null then return false; end if;

  for v_bucket in
    select * from (values
      ('user:' || p_user_id::text, date_trunc('minute', v_now), 18),
      ('second', date_trunc('second', v_now), 4),
      ('day', date_trunc('day', v_now, 'UTC'), 2700)
    ) as limits(subject, window_start, cap)
  loop
    insert into public.rate_limit_buckets as b (scope, subject_hash, window_start, hit_count)
    values ('store_location', md5(v_bucket.subject), v_bucket.window_start, 1)
    on conflict (scope, subject_hash, window_start)
    do update set hit_count = b.hit_count + 1 where b.hit_count < v_bucket.cap
    returning hit_count into v_reserved;
    if v_reserved is null then
      raise sqlstate 'P0003' using message = 'Store location quota exhausted';
    end if;
  end loop;
  if random() < 0.01 then
    delete from public.rate_limit_buckets
      where scope = 'store_location' and window_start < v_now - interval '2 days';
  end if;
  return true;
exception when sqlstate 'P0003' then
  return false;
end;
$$;

revoke all on function public.reserve_store_location_credit(uuid) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.reserve_store_location_credit(uuid) to service_role;
  end if;
end $$;

create function public.guard_duplicate_store()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_name text := regexp_replace(lower(new.name), '[[:space:][:punct:]]+', '', 'g');
begin
  if tg_op = 'UPDATE' and
    row(old.organization_id, old.name, old.address_line1, old.address_line2, old.city, old.state_province,
        old.country_code, old.latitude, old.longitude) is not distinct from
    row(new.organization_id, new.name, new.address_line1, new.address_line2, new.city, new.state_province,
        new.country_code, new.latitude, new.longitude)
  then return new; end if;

  -- Serialize registrations of the same name inside one tenant, including concurrent API requests.
  perform pg_advisory_xact_lock(hashtextextended(new.organization_id::text || ':' || v_name, 0));
  if exists (
    select 1 from public.stores s
    where s.organization_id = new.organization_id and s.id <> new.id
      and regexp_replace(lower(s.name), '[[:space:][:punct:]]+', '', 'g') = v_name
      and ((
        lower(s.country_code) = lower(new.country_code)
        and regexp_replace(lower(s.city), '[[:space:][:punct:]]+', '', 'g')
          = regexp_replace(lower(new.city), '[[:space:][:punct:]]+', '', 'g')
        and (
          nullif(btrim(s.state_province), '') is null or nullif(btrim(new.state_province), '') is null
          or regexp_replace(lower(s.state_province), '[[:space:][:punct:]]+', '', 'g')
             = regexp_replace(lower(new.state_province), '[[:space:][:punct:]]+', '', 'g')
        )
        and regexp_replace(lower(s.address_line1), '[[:space:][:punct:]]+', '', 'g')
          = regexp_replace(lower(new.address_line1), '[[:space:][:punct:]]+', '', 'g')
        and regexp_replace(lower(coalesce(s.address_line2, '')), '[[:space:][:punct:]]+', '', 'g')
          = regexp_replace(lower(coalesce(new.address_line2, '')), '[[:space:][:punct:]]+', '', 'g')
      ) or (
        abs(s.latitude - new.latitude) <= 0.00010 and abs(s.longitude - new.longitude) <= 0.00010
        and coalesce(s.address_line2, '') = coalesce(new.address_line2, '')
      ))
  ) then
    raise unique_violation using constraint = 'stores_duplicate_location',
      message = 'A store with this name and location is already registered.';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_duplicate_store() from public, anon, authenticated;

create trigger trg_stores_guard_duplicate_location
before insert or update on public.stores
for each row execute function public.guard_duplicate_store();

commit;
