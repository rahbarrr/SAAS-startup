-- Post-release verification: fails (non-zero exit with ON_ERROR_STOP) if invariants are broken.
-- Read-only: performs no writes.
do $$
declare
  v_missing text;
begin
  -- 1. Every public table must have RLS enabled AND forced.
  select string_agg(c.relname, ', ')
    into v_missing
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relkind = 'r'
     and (not c.relrowsecurity or not c.relforcerowsecurity);
  if v_missing is not null then
    raise exception 'Tables without enabled+forced RLS: %', v_missing;
  end if;

  -- 2. Core security functions must exist.
  perform 'public.is_active_org_member(uuid)'::regprocedure;
  perform 'public.has_active_org_role(uuid, public.org_role[])'::regprocedure;
  perform 'public.consume_rate_limit(text, text, integer, integer)'::regprocedure;
  perform 'public.decide_submitted_trip(uuid, uuid, public.trip_status, text, jsonb)'::regprocedure;

  -- Live tracking depends on these relations, team visibility, and the retention job.
  perform 'public.store_geofences'::regclass;
  perform 'public.trip_tracking_sessions'::regclass;
  perform 'public.location_events'::regclass;
  perform 'public.latest_employee_locations'::regclass;
  perform 'public.geofence_events'::regclass;
  perform 'public.can_access_employee_record(uuid,uuid)'::regprocedure;
  perform 'public.expire_raw_gps_history()'::regprocedure;
  if has_function_privilege('authenticated', 'public.expire_raw_gps_history()', 'EXECUTE') then
    raise exception 'GPS retention must not be executable by authenticated users';
  end if;

  -- Company onboarding must be present before the web deployment is promoted.
  perform 'public.create_organization_with_company_profile(text, text, text, text, text, text, text)'::regprocedure;
  perform 'public.create_organization_invitation(uuid, text, public.org_role, text, timestamptz, text)'::regprocedure;
  perform 'public.claim_organization_invitation_email(uuid, uuid)'::regprocedure;
  perform 'public.record_organization_invitation_email(uuid, uuid, boolean, text, text)'::regprocedure;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'organizations'
      and column_name = 'industry'
  ) then
    raise exception 'organizations.industry is missing';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'organizations'
      and column_name = 'company_size'
  ) then
    raise exception 'organizations.company_size is missing';
  end if;
  if not exists (
    select 1
      from pg_indexes
     where schemaname = 'public'
       and tablename = 'organization_invitations'
       and indexname = 'organization_invitations_one_pending_per_email_idx'
  ) then
    raise exception 'organization_invitations pending uniqueness index is missing';
  end if;

  -- V3 requires both visit triggers, a read-scoped journey table and private evidence.
  perform 'public.trip_journey_milestones'::regclass;
  perform 'public.record_trip_journey_milestone(uuid, uuid, text)'::regprocedure;
  if has_table_privilege('authenticated', 'public.visits', 'INSERT') then
    raise exception 'Authenticated visit inserts must use the validated RPC';
  end if;
  if not has_table_privilege('authenticated', 'public.trip_journey_milestones', 'SELECT')
    or has_table_privilege('authenticated', 'public.trip_journey_milestones', 'INSERT,UPDATE,DELETE') then
    raise exception 'Journey milestones must be read-only for direct authenticated requests';
  end if;
  if 2 <> (
    select count(*) from pg_trigger
    where tgrelid = 'public.visits'::regclass
      and tgname in ('enforce_visit_checkin_geofence', 'record_verified_destination_milestone')
      and tgenabled in ('O', 'A')
  ) then
    raise exception 'Required visit and journey triggers must be enabled';
  end if;
  if not exists (select 1 from storage.buckets where id = 'visit-evidence' and not public) then
    raise exception 'The visit-evidence bucket must exist and remain private';
  end if;

  -- Sprint 1–4 release contracts. These checks verify the installed schema.
  perform 'public.assign_trip(uuid,uuid,jsonb)'::regprocedure;
  perform 'public.advance_assigned_trip(uuid,uuid,text,timestamptz,text,jsonb)'::regprocedure;
  perform 'public.capture_unplanned_stop(uuid,uuid,uuid,text,text,text,timestamptz)'::regprocedure;
  perform 'public.save_visit_checklist_template(uuid,uuid,jsonb)'::regprocedure;
  perform 'public.record_trip_review_item(uuid,uuid,jsonb)'::regprocedure;
  perform 'public.preview_assigned_visit_checklist(uuid,uuid)'::regprocedure;
  perform 'public.trip_unplanned_stops'::regclass;
  perform 'public.unplanned_stop_evidence'::regclass;
  perform 'public.visit_checklist_templates'::regclass;
  perform 'public.trip_follow_ups'::regclass;
  perform 'public.trip_expenses'::regclass;
  perform 'public.follow_up_notifications'::regclass;
  if has_table_privilege('authenticated', 'public.trip_expenses', 'INSERT,UPDATE,DELETE')
    or has_table_privilege('authenticated', 'public.trip_follow_ups', 'INSERT,UPDATE,DELETE')
    or has_table_privilege('authenticated', 'public.unplanned_stop_evidence', 'INSERT,UPDATE,DELETE')
    or has_table_privilege('authenticated', 'public.follow_up_notifications', 'INSERT,UPDATE,DELETE')
    or has_column_privilege('authenticated', 'public.follow_up_notifications', 'recipient_user_id', 'UPDATE')
    or not has_column_privilege('authenticated', 'public.follow_up_notifications', 'read_at', 'UPDATE')
  then
    raise exception 'Review records or follow-up notification privileges drifted';
  end if;
  if 4 <> (
    select count(*) from pg_trigger
    where tgenabled in ('O', 'A') and not tgisinternal
      and (tgrelid, tgname::text) in (
        ('public.visits'::regclass, 'notify_unverified_visit'),
        ('public.trip_follow_ups'::regclass, 'notify_follow_up_assignment'),
        ('public.visit_checklist_items'::regclass, 'validate_versioned_checklist_answer'),
        ('public.visit_evidence'::regclass, 'guard_assigned_trip_evidence')
      )
  ) then
    raise exception 'Required review workflow triggers must be enabled';
  end if;

  -- 3. Audit immutability trigger must be present.
  if not exists (
    select 1 from pg_trigger t
    where t.tgrelid = 'public.trip_audit_events'::regclass
      and t.tgname = 'trg_trip_audit_events_invariants'
      and not t.tgisinternal
  ) then
    raise exception 'trip_audit_events immutability trigger is missing';
  end if;

  -- 4. The rate-limit table must not be directly writable via policies.
  if exists (
    select 1 from pg_policies where schemaname = 'public' and tablename = 'rate_limit_buckets'
  ) then
    raise exception 'rate_limit_buckets must have no RLS policies';
  end if;

  -- 5. Anon cannot EXECUTE any public function except consume_rate_limit.
  select string_agg(p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', ', ')
    into v_missing
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.prokind = 'f'
     and p.proname <> 'consume_rate_limit'
     and has_function_privilege('anon', p.oid, 'EXECUTE');
  if v_missing is not null then
    raise exception 'Public functions executable by anon: %', v_missing;
  end if;

  -- 6. Anon holds no SELECT/INSERT/UPDATE/DELETE privileges on public tables.
  select string_agg(c.relname, ', ')
    into v_missing
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relkind = 'r'
     and (
       has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
       or has_any_column_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE')
     );
  if v_missing is not null then
    raise exception 'Public tables accessible by anon: %', v_missing;
  end if;
end;
$$;

select 'post-release verification passed' as result;
