begin;

create table public.assigned_trip_shared_locations (
  session_id uuid primary key references public.trip_tracking_sessions(id) on delete cascade,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  shared_at timestamptz not null default clock_timestamp()
);
alter table public.assigned_trip_shared_locations enable row level security;
alter table public.assigned_trip_shared_locations force row level security;
revoke all on public.assigned_trip_shared_locations from public,anon,authenticated;

create function public.guard_assigned_tracking_start()
returns trigger language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  trip public.trips;
begin
  select * into trip from public.trips where id=new.trip_id and organization_id=new.org_id for share;
  if trip.manager_assigned and (
    trip.status<>'in_progress' or trip.owner_user_id<>new.employee_id
    or new.employee_id is distinct from auth.uid()
    or not public.has_active_org_role(new.org_id,array['field_employee']::public.org_role[])
  ) then raise exception 'Only the employee on an active trip may start tracking' using errcode='42501'; end if;
  return new;
end;
$$;
revoke all on function public.guard_assigned_tracking_start() from public,anon,authenticated;
create trigger guard_assigned_tracking_start before insert on public.trip_tracking_sessions
for each row execute function public.guard_assigned_tracking_start();

create function public.clear_trip_location_share()
returns trigger language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  if new.status<>'active' then
    delete from public.assigned_trip_shared_locations where session_id=new.id;
  end if;
  return new;
end;
$$;
revoke all on function public.clear_trip_location_share() from public,anon,authenticated;
create trigger clear_trip_location_share after update of status on public.trip_tracking_sessions
for each row execute function public.clear_trip_location_share();

create function public.assigned_trip_work_location(
  p_org_id uuid,p_trip_id uuid,p_latitude double precision default null,p_longitude double precision default null
)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  actor uuid := auth.uid();
  trip public.trips;
  session uuid;
  point jsonb;
  sharing boolean := p_latitude is not null or p_longitude is not null;
begin
  select * into trip from public.trips where id=p_trip_id and organization_id=p_org_id and manager_assigned for share;
  if not found or actor is null then raise exception 'Trip unavailable' using errcode='42501'; end if;
  if sharing then
    if actor<>trip.owner_user_id or not public.has_active_org_role(p_org_id,array['field_employee']::public.org_role[]) then
      raise exception 'Only the assigned employee may share a point' using errcode='42501';
    end if;
    if not coalesce(p_latitude between -90 and 90 and p_longitude between -180 and 180,false) then
      raise exception 'Invalid location' using errcode='22023';
    end if;
  elsif not (
    public.has_active_org_role(p_org_id,array['manager']::public.org_role[]) and exists (
      select 1 from public.organization_members where organization_id=p_org_id
        and user_id=trip.owner_user_id and manager_user_id=actor and role='field_employee' and status='active'
    )
  ) then raise exception 'Trip is outside your team' using errcode='42501'; end if;

  select id into session from public.trip_tracking_sessions where org_id=p_org_id
    and trip_id=p_trip_id and employee_id=trip.owner_user_id and status='active' and ended_at is null
    order by started_at desc limit 1 for update;
  if trip.status<>'in_progress' or session is null then
    if sharing then raise exception 'Start an authorized tracking session first' using errcode='40001'; end if;
    return null;
  end if;
  if sharing then
    insert into public.assigned_trip_shared_locations(session_id,latitude,longitude)
      values(session,p_latitude,p_longitude)
      on conflict(session_id) do update set latitude=excluded.latitude,longitude=excluded.longitude,shared_at=clock_timestamp();
  end if;
  select jsonb_build_object('latitude',latitude,'longitude',longitude,'sharedAt',shared_at) into point
    from public.assigned_trip_shared_locations where session_id=session;
  return point;
end;
$$;
revoke all on function public.assigned_trip_work_location(uuid,uuid,double precision,double precision) from public,anon;
grant execute on function public.assigned_trip_work_location(uuid,uuid,double precision,double precision) to authenticated;

create or replace function public.can_employee_edit_visit(target_org_id uuid,target_visit_id uuid)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
  select exists (
    select 1 from public.visits v join public.trip_stops s on s.id=v.trip_stop_id and s.organization_id=v.organization_id
    join public.trips t on t.id=s.trip_id and t.organization_id=s.organization_id
    where v.id=target_visit_id and v.organization_id=target_org_id and v.employee_user_id=auth.uid()
      and v.status='in_progress' and v.abandoned_at is null and public.is_active_org_member(target_org_id)
      and (not t.manager_assigned or t.status='in_progress')
  );
$$;

create function public.can_employee_attach_visit_evidence(target_org_id uuid,target_visit_id uuid)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
  select public.can_employee_edit_visit(target_org_id,target_visit_id)
  or exists (
    select 1 from public.visits v join public.trip_stops s on s.id=v.trip_stop_id and s.organization_id=v.organization_id
    join public.trips t on t.id=s.trip_id and t.organization_id=s.organization_id
    where v.id=target_visit_id and v.organization_id=target_org_id and v.employee_user_id=auth.uid()
      and v.status in ('submitted','reviewed') and v.abandoned_at is null
      and public.has_active_org_role(target_org_id,array['field_employee']::public.org_role[])
      and t.manager_assigned and t.status in ('in_progress','corrections_requested')
  );
$$;
revoke all on function public.can_employee_attach_visit_evidence(uuid,uuid) from public,anon;
grant execute on function public.can_employee_attach_visit_evidence(uuid,uuid) to authenticated;

alter policy visit_evidence_insert_editable_visit on public.visit_evidence with check (
  public.can_employee_attach_visit_evidence(organization_id,visit_id) and uploaded_by=auth.uid()
);
do $$
begin
  if to_regclass('storage.objects') is not null then
    execute $policy$
alter policy visit_evidence_storage_insert on storage.objects with check (
  case when bucket_id='visit-evidence'
    and split_part(name,'/',1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and split_part(name,'/',2) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  then public.can_employee_attach_visit_evidence(split_part(name,'/',1)::uuid,split_part(name,'/',2)::uuid)
  else false end
);
    $policy$;
  end if;
end;
$$;


create function public.guard_assigned_trip_evidence()
returns trigger language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  trip public.trips;
begin
  select t.* into trip from public.trips t
    join public.trip_stops s on s.trip_id=t.id and s.organization_id=t.organization_id
    join public.visits v on v.trip_stop_id=s.id and v.organization_id=s.organization_id
    where v.id=new.visit_id and v.organization_id=new.organization_id for share of t;
  if trip.manager_assigned and trip.status not in ('in_progress','corrections_requested') then
    raise exception 'Evidence is locked in this trip state' using errcode='42501';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_assigned_trip_evidence() from public,anon,authenticated;
create trigger guard_assigned_trip_evidence before insert on public.visit_evidence
for each row execute function public.guard_assigned_trip_evidence();

create policy assigned_breadcrumb_consent on public.trip_location_breadcrumbs as restrictive
for insert to authenticated with check (exists (
  select 1 from public.trips t where t.id=trip_location_breadcrumbs.trip_id
    and t.organization_id=trip_location_breadcrumbs.organization_id
    and (not t.manager_assigned or exists (
      select 1 from public.trip_tracking_sessions session where session.trip_id=t.id
        and session.org_id=t.organization_id and session.employee_id=auth.uid()
        and session.status='active' and session.ended_at is null
    ))
));

create function public.guard_assigned_visit_updates()
returns trigger language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  trip public.trips;
begin
  select t.* into trip from public.trips t
    join public.trip_stops s on s.trip_id=t.id and s.organization_id=t.organization_id
    where s.id=old.trip_stop_id and t.organization_id=old.organization_id for share of t;
  if trip.manager_assigned and trip.status<>'in_progress' then
    raise exception 'Visit is locked outside active trip execution' using errcode='42501';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_assigned_visit_updates() from public,anon,authenticated;
create trigger guard_assigned_visit_updates before update on public.visits
for each row execute function public.guard_assigned_visit_updates();

commit;
