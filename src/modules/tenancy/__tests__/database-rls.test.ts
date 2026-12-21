import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ORG_A_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORG_B_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const ALICE_ADMIN_ORG_A = "10000000-0000-4000-8000-000000000001"; // Admin in Org A, Field Employee in Org B
const MARCUS_MANAGER_ORG_A = "10000000-0000-4000-8000-000000000002"; // Manager in Org A
const FIONA_FIELD_ORG_A = "10000000-0000-4000-8000-000000000003"; // Field Employee in Org A
const IVAN_INVITED_ORG_A = "10000000-0000-4000-8000-000000000004"; // Invited (inactive) in Org A
const BRENDA_MANAGER_ORG_B = "10000000-0000-4000-8000-000000000005"; // Manager in Org B

const STORE_ORG_B = "40000000-0000-4000-8000-000000000003";
const FIONA_DRAFT_TRIP = "50000000-0000-4000-8000-000000000001";
const FIONA_SUBMITTED_TRIP = "50000000-0000-4000-8000-000000000002";
const MARCUS_OWN_SUBMITTED_TRIP = "50000000-0000-4000-8000-000000000003";
const FIONA_VISIT_ID = "70000000-0000-4000-8000-000000000001";

describe("PostgreSQL Schema, Migrations, RLS Policies, and Workflow Triggers", () => {
  let db: PGlite;

  beforeAll(async () => {
    db = new PGlite();

    // 1. Bootstrap minimal Supabase-compatible `auth` schema and `authenticated` role
    await db.exec(`
      do $$
      begin
        if not exists (select 1 from pg_roles where rolname = 'service_role') then
          create role service_role nologin bypassrls;
        end if;
        if not exists (select 1 from pg_roles where rolname = 'authenticated') then
          create role authenticated nologin;
        end if;
        if not exists (select 1 from pg_roles where rolname = 'anon') then
          create role anon nologin;
        end if;
      end
      $$;

      create schema if not exists auth;
      grant usage on schema auth to public, authenticated;
      grant usage on schema public to public, authenticated;

      create table if not exists auth.users (
        id uuid primary key,
        email text not null
      );

      create or replace function auth.uid()
      returns uuid
      language sql
      stable
      as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
      $$;

      grant execute on function auth.uid() to public, authenticated;

      -- Supply the Storage relations Supabase creates before application migrations.
      create schema storage;
      create table storage.buckets (
        id text primary key, name text not null, public boolean not null default false,
        file_size_limit bigint, allowed_mime_types text[]
      );
      create table storage.objects (bucket_id text, name text);
      alter table storage.objects enable row level security;

      -- Model platform defaults before migrations so their explicit revokes survive.
      alter default privileges in schema public
        grant select, insert, update, delete on tables to authenticated;
    `);

    // 2. Apply all versioned migrations in chronological order
    const migrationsDir = path.resolve(process.cwd(), "supabase/migrations");
    const migrationFiles = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith(".sql"))
      .sort();
    for (const file of migrationFiles) {
      if (file.endsWith("_geofence_role_privileges.sql")) {
        // Reproduce the extra grants observed in the local Supabase installation.
        await db.exec(`grant truncate, references, trigger on
          public.store_geofences, public.trip_tracking_sessions, public.location_events,
          public.latest_employee_locations, public.geofence_events, public.trip_location_breadcrumbs,
          public.trip_audit_events to authenticated`);
      }
      const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
      await db.exec(sql);
    }
    const seedSql = fs.readFileSync(
      path.resolve(process.cwd(), "supabase/seed.sql"),
      "utf8"
    );

    // 3. Load local development seed data
    await db.exec(seedSql);
  });

  afterAll(async () => {
    await db.close();
  });

  async function runAsAuthenticatedUser<T>(
    userId: string,
    fn: () => Promise<T>
  ): Promise<T> {
    await db.exec("begin;");
    try {
      await db.exec(`
        set local role authenticated;
        select set_config('request.jwt.claim.sub', '${userId}', true);
      `);
      const result = await fn();
      await db.exec("commit;");
      return result;
    } catch (error) {
      await db.exec("rollback;");
      throw error;
    }
  }

  it("reserves location and audit table maintenance for database operators", async () => {
    const grants = await db.query(
      `select table_name,grantee,privilege_type from information_schema.table_privileges
       where table_schema='public' and grantee in ('anon','authenticated','PUBLIC')
       and privilege_type in ('TRUNCATE','REFERENCES','TRIGGER')
       and table_name in ('store_geofences','trip_tracking_sessions','location_events',
         'latest_employee_locations','geofence_events','trip_location_breadcrumbs','trip_audit_events')`
    );
    expect(grants.rows).toEqual([]);
  });

  it("keeps geofences readable by active members and writable by their managers and admins", async () => {
    await db.exec("begin");
    try {
      const as = async (userId: string) => {
        await db.exec("set local role authenticated");
        await db.query("select set_config('request.jwt.claim.sub',$1,true)", [userId]);
      };
      const add = () =>
        db.query(
          `insert into public.store_geofences(org_id,store_id,latitude,longitude,radius_m)
           values($1,'40000000-0000-4000-8000-000000000001',0,0,150) returning radius_m`,
          [ORG_A_ID]
        );
      const read = () =>
        db.query("select radius_m from public.store_geofences where org_id=$1", [
          ORG_A_ID,
        ]);
      const change = () =>
        db.query(
          "update public.store_geofences set radius_m=120 where org_id=$1 returning radius_m",
          [ORG_A_ID]
        );
      const remove = () =>
        db.query(
          "delete from public.store_geofences where org_id=$1 returning radius_m",
          [ORG_A_ID]
        );
      await as(FIONA_FIELD_ORG_A);
      await db.exec("savepoint denied");
      await expect(add()).rejects.toMatchObject({ code: "42501" });
      await db.exec("rollback to denied");
      await as(MARCUS_MANAGER_ORG_A);
      expect((await add()).rows).toEqual([{ radius_m: 150 }]);
      await as(FIONA_FIELD_ORG_A);
      expect((await read()).rows).toEqual([{ radius_m: 150 }]);
      expect((await change()).rows).toEqual([]);
      expect((await remove()).rows).toEqual([]);
      for (const user of [BRENDA_MANAGER_ORG_B, IVAN_INVITED_ORG_A]) {
        await as(user);
        expect((await read()).rows).toEqual([]);
        expect((await change()).rows).toEqual([]);
        expect((await remove()).rows).toEqual([]);
      }
      await as(ALICE_ADMIN_ORG_A);
      expect((await change()).rows).toEqual([{ radius_m: 120 }]);
      await as(MARCUS_MANAGER_ORG_A);
      expect((await remove()).rows).toEqual([{ radius_m: 120 }]);
    } finally {
      await db.exec("rollback");
    }
  });

  it("captures an unplanned stop once and scopes it to the assigned trip", async () => {
    const assignment = await runAsAuthenticatedUser(MARCUS_MANAGER_ORG_A, () =>
      db.query<{ id: string }>("select public.assign_trip($1, $2, $3) as id", [
        ORG_A_ID,
        FIONA_FIELD_ORG_A,
        {
          title: "Unplanned stop test trip",
          startDate: "2026-12-12",
          endDate: "2026-12-13",
          startLocation: "Mumbai",
          destinationCity: "Pune",
          stops: [{ storeId: "40000000-0000-4000-8000-000000000001" }],
        },
      ])
    );
    const tripId = assignment.rows[0]?.id;
    if (!tripId) throw new Error("Trip assignment failed");
    const stopId = "90000000-0000-4000-8000-000000000001";
    const capturedAt = "2026-12-01T09:00:00.000Z";
    const capture = (reason = "Road diversion") =>
      db.query<{ id: string; device_recorded_at: Date }>(
        "select id, device_recorded_at from public.capture_unplanned_stop($1,$2,$3,$4,$5,$6,$7)",
        [ORG_A_ID, tripId, stopId, "Rest stop", "transport", reason, capturedAt]
      );
    await expect(
      runAsAuthenticatedUser(FIONA_FIELD_ORG_A, () => capture())
    ).rejects.toMatchObject({ code: "40001" });
    await runAsAuthenticatedUser(FIONA_FIELD_ORG_A, () =>
      db.query(
        "select public.advance_assigned_trip($1,$2,'start',(select updated_at from public.trips where id=$2))",
        [ORG_A_ID, tripId]
      )
    );
    await expect(
      runAsAuthenticatedUser(MARCUS_MANAGER_ORG_A, () => capture())
    ).rejects.toMatchObject({ code: "42501" });
    const first = await runAsAuthenticatedUser(FIONA_FIELD_ORG_A, () => capture());
    const replay = await runAsAuthenticatedUser(FIONA_FIELD_ORG_A, () => capture());
    expect(replay.rows).toEqual(first.rows);
    expect(first.rows).toEqual([
      { id: stopId, device_recorded_at: new Date(capturedAt) },
    ]);
    await expect(
      runAsAuthenticatedUser(FIONA_FIELD_ORG_A, () => capture("Different reason"))
    ).rejects.toMatchObject({ code: "23505" });
    const read = () =>
      db.query("select id from public.trip_unplanned_stops where trip_id=$1", [tripId]);
    expect((await runAsAuthenticatedUser(MARCUS_MANAGER_ORG_A, read)).rows).toEqual([
      { id: stopId },
    ]);
    expect((await runAsAuthenticatedUser(BRENDA_MANAGER_ORG_B, read)).rows).toEqual([]);

    const evidenceId = "90000000-0000-4000-8000-000000000002";
    const saveEvidence = (confirm: boolean) =>
      db.query<{ storage_path: string; confirmed_at: Date | null }>(
        "select storage_path, confirmed_at from public.save_unplanned_stop_evidence($1,$2,$3,$4,'image/jpeg','Visit photo',$5)",
        [ORG_A_ID, tripId, stopId, evidenceId, confirm]
      );
    const ticket = await runAsAuthenticatedUser(FIONA_FIELD_ORG_A, () =>
      saveEvidence(false)
    );
    const attachment = ticket.rows[0];
    if (!attachment) throw new Error("Evidence registration failed");
    const readEvidence = () =>
      db.query("select id from public.unplanned_stop_evidence where trip_id=$1", [
        tripId,
      ]);
    expect(
      (await runAsAuthenticatedUser(MARCUS_MANAGER_ORG_A, readEvidence)).rows
    ).toEqual([]);
    await expect(
      runAsAuthenticatedUser(FIONA_FIELD_ORG_A, () => saveEvidence(true))
    ).rejects.toMatchObject({ code: "40001" });
    await expect(
      runAsAuthenticatedUser(MARCUS_MANAGER_ORG_A, () => saveEvidence(false))
    ).rejects.toMatchObject({ code: "42501" });
    await db.query(
      "insert into storage.objects (bucket_id, name) values ('visit-evidence',$1)",
      [attachment.storage_path]
    );
    const confirmed = await runAsAuthenticatedUser(FIONA_FIELD_ORG_A, () =>
      saveEvidence(false)
    );
    expect(confirmed.rows[0]?.confirmed_at).toBeInstanceOf(Date);
    const replayed = await runAsAuthenticatedUser(FIONA_FIELD_ORG_A, () =>
      saveEvidence(true)
    );
    expect(replayed.rows).toEqual(confirmed.rows);
    expect(
      (await runAsAuthenticatedUser(MARCUS_MANAGER_ORG_A, readEvidence)).rows
    ).toEqual([{ id: evidenceId }]);
    expect(
      (await runAsAuthenticatedUser(BRENDA_MANAGER_ORG_B, readEvidence)).rows
    ).toEqual([]);
  });

  it("assigns a trip and audit event atomically within the manager's team", async () => {
    const plan = {
      title: "Manager assigned trip",
      startDate: "2026-12-12",
      endDate: "2026-12-13",
      startLocation: "Mumbai",
      destinationCity: "Pune",
      stops: [{ storeId: "40000000-0000-4000-8000-000000000001" }],
    };
    const assign = (employeeId: string, input = plan) =>
      db.query<{ id: string }>("select public.assign_trip($1, $2, $3) as id", [
        ORG_A_ID,
        employeeId,
        input,
      ]);

    for (const actor of [ALICE_ADMIN_ORG_A, FIONA_FIELD_ORG_A, BRENDA_MANAGER_ORG_B]) {
      await expect(
        runAsAuthenticatedUser(actor, () => assign(FIONA_FIELD_ORG_A))
      ).rejects.toMatchObject({ code: "42501" });
    }
    await expect(
      runAsAuthenticatedUser(MARCUS_MANAGER_ORG_A, () => assign(IVAN_INVITED_ORG_A))
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      runAsAuthenticatedUser(MARCUS_MANAGER_ORG_A, () =>
        assign(FIONA_FIELD_ORG_A, {
          ...plan,
          stops: [{ storeId: STORE_ORG_B }],
        })
      )
    ).rejects.toMatchObject({ code: "22023" });

    await expect(
      runAsAuthenticatedUser(MARCUS_MANAGER_ORG_A, () => assign(ALICE_ADMIN_ORG_A))
    ).rejects.toMatchObject({ code: "42501" });
    for (const invalidPlan of [
      { ...plan, title: "" },
      { ...plan, purpose: "a".repeat(1001) },
      { ...plan, endDate: "2026-12-11" },
    ]) {
      await expect(
        runAsAuthenticatedUser(MARCUS_MANAGER_ORG_A, () =>
          assign(FIONA_FIELD_ORG_A, invalidPlan)
        )
      ).rejects.toMatchObject({ code: "23514" });
    }

    const result = await runAsAuthenticatedUser(MARCUS_MANAGER_ORG_A, () =>
      assign(FIONA_FIELD_ORG_A)
    );
    const id = result.rows[0]?.id;
    expect(id).toBeDefined();
    await expect(
      runAsAuthenticatedUser(MARCUS_MANAGER_ORG_A, () =>
        db.query(
          "insert into public.trip_audit_events (organization_id, trip_id, actor_user_id, event_type, new_status) values ($1, $2, $3, 'trip_assigned', 'assigned')",
          [ORG_A_ID, id, MARCUS_MANAGER_ORG_A]
        )
      )
    ).rejects.toMatchObject({ code: "42501" });
    const read = () =>
      db.query("select status, owner_user_id from public.trips where id = $1", [id]);
    expect((await runAsAuthenticatedUser(FIONA_FIELD_ORG_A, read)).rows).toEqual([
      { status: "assigned", owner_user_id: FIONA_FIELD_ORG_A },
    ]);
    expect((await runAsAuthenticatedUser(BRENDA_MANAGER_ORG_B, read)).rows).toEqual([]);
    expect(
      (
        await db.query(
          "select actor_user_id, event_type from public.trip_audit_events where trip_id = $1",
          [id]
        )
      ).rows
    ).toEqual([{ actor_user_id: MARCUS_MANAGER_ORG_A, event_type: "trip_assigned" }]);
  });

  it("prevents duplicate store registrations inside one tenant", async () => {
    const create = (
      org: string,
      name: string,
      address: string,
      lat: number,
      lng: number
    ) =>
      db.query(
        `insert into public.stores (organization_id, name, region, address_line1, city, country_code, latitude, longitude)
         values ($1, $2, 'Delhi NCR', $3, 'New Delhi', 'IN', $4, $5)`,
        [org, name, address, lat, lng]
      );
    try {
      await runAsAuthenticatedUser(ALICE_ADMIN_ORG_A, () =>
        create(ORG_A_ID, "Fixture Retail", "15 Test Road", 28.6139, 77.209)
      );
      await expect(
        runAsAuthenticatedUser(ALICE_ADMIN_ORG_A, () =>
          create(ORG_A_ID, "Fixture-Retail", "15 TEST ROAD.", 28.615, 77.209)
        )
      ).rejects.toThrow(/already registered/);
      await expect(
        runAsAuthenticatedUser(ALICE_ADMIN_ORG_A, () =>
          create(ORG_A_ID, "Fixture Retail", "15 Test Rd", 28.61393, 77.209)
        )
      ).rejects.toThrow(/already registered/);
      await runAsAuthenticatedUser(ALICE_ADMIN_ORG_A, () =>
        create(ORG_A_ID, "Fixture Retail", "80 Other Road", 28.61, 77.23)
      );
      await runAsAuthenticatedUser(BRENDA_MANAGER_ORG_B, () =>
        create(ORG_B_ID, "Fixture Retail", "15 Test Road", 28.6139, 77.209)
      );
    } finally {
      await db.query(
        "delete from public.stores where name = 'Fixture Retail' and address_line1 in ('15 Test Road', '80 Other Road')"
      );
    }
  });

  it("keeps the provider credit budget private and caps it across all users", async () => {
    await expect(
      runAsAuthenticatedUser(ALICE_ADMIN_ORG_A, () =>
        db.query("select public.reserve_store_location_credit($1)", [ALICE_ADMIN_ORG_A])
      )
    ).rejects.toThrow(/permission denied/);
    await db.exec("begin");
    try {
      await db.query(`insert into public.rate_limit_buckets (scope, subject_hash, window_start, hit_count)
        values ('store_location', md5('day'), date_trunc('day', clock_timestamp(), 'UTC'), 2700)`);
      await db.exec("set local role service_role");
      const { rows } = await db.query<{ allowed: boolean }>(
        "select public.reserve_store_location_credit($1) as allowed",
        [BRENDA_MANAGER_ORG_B]
      );
      expect(rows[0]?.allowed).toBe(false);
    } finally {
      await db.exec("rollback");
    }
  });

  it("applies team visibility to every tracking read policy", async () => {
    const { rows } = await db.query<{ tablename: string; qual: string }>(`
      select tablename, qual from pg_policies
      where schemaname = 'public' and cmd = 'SELECT' and permissive = 'PERMISSIVE'
        and tablename in ('geofence_events', 'latest_employee_locations', 'location_events', 'trip_tracking_sessions')
      order by tablename
    `);
    expect(rows.map((row) => row.tablename)).toEqual([
      "geofence_events",
      "latest_employee_locations",
      "location_events",
      "trip_tracking_sessions",
    ]);
    for (const { qual } of rows) expect(qual).toContain("can_access_employee_record");
  });

  it("only exposes a manual trip checkpoint to its employee, including for same-team readers", async () => {
    await db.query(
      "insert into public.trip_location_breadcrumbs(organization_id, trip_id, user_id, latitude, longitude) values ($1,$2,$3,0,0)",
      [ORG_A_ID, FIONA_DRAFT_TRIP, FIONA_FIELD_ORG_A]
    );
    for (const user of [
      FIONA_FIELD_ORG_A,
      ALICE_ADMIN_ORG_A,
      MARCUS_MANAGER_ORG_A,
      BRENDA_MANAGER_ORG_B,
    ]) {
      const result = await runAsAuthenticatedUser(user, () =>
        db.query("select id from public.trip_location_breadcrumbs where trip_id=$1", [
          FIONA_DRAFT_TRIP,
        ])
      );
      expect(result.rows.length).toBe(user === FIONA_FIELD_ORG_A ? 1 : 0);
    }
  });

  it("reloads four timed stops in order, preserves the itinerary on failure and denies a manager rewrite", async () => {
    await db.exec("begin");
    try {
      const { rows } = await db.query<{ id: string }>(
        `
        insert into public.stores(organization_id,name,region,address_line1,city,country_code)
        select $1,'Route fixture '||i,'MH','Test address '||i,'Mumbai','IN' from generate_series(1,4) i returning id`,
        [ORG_A_ID]
      );
      await db.exec("set local role authenticated");
      await db.query("select set_config('request.jwt.claim.sub',$1,true)", [
        FIONA_FIELD_ORG_A,
      ]);
      const stops = rows.reverse().map(({ id }, i) => ({
        storeId: id,
        serviceMinutes: 10 + i,
        plannedAt: "2026-12-03T10:00:00Z",
      }));
      const save = (items: typeof stops) =>
        db.query("select * from public.replace_editable_trip_stops($1,$2,$3)", [
          ORG_A_ID,
          FIONA_DRAFT_TRIP,
          JSON.stringify(items),
        ]);
      await save(stops);
      const reload = async () =>
        (
          await db.query<{ store_id: string; service_minutes: number }>(
            "select store_id,service_minutes from public.trip_stops where trip_id=$1 order by sequence_number",
            [FIONA_DRAFT_TRIP]
          )
        ).rows;
      const expected = stops.map((s) => ({
        store_id: s.storeId,
        service_minutes: s.serviceMinutes,
      }));
      expect(await reload()).toEqual(expected);
      await db.exec("savepoint bad_stop");
      await expect(
        save(stops.map((s) => ({ ...s, serviceMinutes: -1 })))
      ).rejects.toThrow();
      await db.exec("rollback to bad_stop");
      expect(await reload()).toEqual(expected);
      await db.query("select set_config('request.jwt.claim.sub',$1,true)", [
        MARCUS_MANAGER_ORG_A,
      ]);
      await expect(save(stops)).rejects.toThrow(/owned editable trip/);
    } finally {
      await db.exec("rollback");
    }
  });

  it.each([0, 1])(
    "applies the 90-day boundary plus %i seconds to raw fixes, latest locations and geofences",
    async (seconds) => {
      await db.exec("begin");
      try {
        const args = [ORG_A_ID, FIONA_DRAFT_TRIP, FIONA_FIELD_ORG_A, seconds];
        await db.query(
          `insert into public.location_events(org_id,trip_id,employee_id,latitude,longitude,recorded_at)
         values ($1,$2,$3,0,0,now()-interval '90 days'-make_interval(secs => $4))`,
          args
        );
        await db.query(
          `insert into public.geofence_events(org_id,trip_id,employee_id,store_id,event_type,latitude,longitude,recorded_at)
         select $1,$2,$3,id,'enter',0,0,now()-interval '90 days'-make_interval(secs => $4)
         from public.stores where organization_id=$1 limit 1`,
          args
        );
        const counts = async () =>
          (
            await db.query(
              `select (select count(*)::int from public.location_events where trip_id=$1) as events,
                  (select count(*)::int from public.latest_employee_locations where trip_id=$1) as latest,
                  (select count(*)::int from public.geofence_events where trip_id=$1) as fences`,
              [FIONA_DRAFT_TRIP]
            )
          ).rows[0];
        expect(await counts()).toEqual({ events: 1, latest: 1, fences: 1 });
        await db.query("select public.expire_raw_gps_history()");
        const remaining = seconds === 0 ? 1 : 0;
        expect(await counts()).toEqual({
          events: remaining,
          latest: remaining,
          fences: remaining,
        });
      } finally {
        await db.exec("rollback");
      }
    }
  );

  it("expires only samples older than 90 days while retaining visit and trip history", async () => {
    await db.exec("begin");
    try {
      const { rows } = await db.query<{ id: string }>(
        `insert into public.trip_location_breadcrumbs(organization_id,trip_id,user_id,latitude,longitude,recorded_at)
        select $1,$2,$3,0,0,now()-age from unnest(array[interval '90 days 1 second',interval '90 days']) age returning id`,
        [ORG_A_ID, FIONA_DRAFT_TRIP, FIONA_FIELD_ORG_A]
      );
      const history = () =>
        db.query(
          "select (select count(*) from public.trip_audit_events) as events,(select count(*) from public.visits) as visits"
        );
      const before = await history();
      await db.query("select public.expire_raw_gps_history()");
      const remaining = await db.query(
        "select id from public.trip_location_breadcrumbs where id=any($1::uuid[])",
        [rows.map((row) => row.id)]
      );
      expect(remaining.rows).toEqual([rows[1]]);
      expect((await history()).rows).toEqual(before.rows);
    } finally {
      await db.exec("rollback");
    }
  });

  it("reserves trip completion notifications for the checkout transaction", async () => {
    await expect(
      runAsAuthenticatedUser(FIONA_FIELD_ORG_A, () =>
        db.query(
          `
      insert into public.trip_audit_events(organization_id,trip_id,actor_user_id,event_type,new_status)
      values ($1,$2,$3,'trip_completed','completed')`,
          [ORG_A_ID, FIONA_DRAFT_TRIP, FIONA_FIELD_ORG_A]
        )
      )
    ).rejects.toThrow(/row-level security/);
  });

  it("verifies road departure from the approved origin, rejects weak fixes and deduplicates replays", async () => {
    await db.exec("begin");
    try {
      await db.query(
        `update public.trips set start_location='Office', destination_city='Mumbai',
        travel_mode='car', origin_latitude=19, origin_longitude=72,
        start_date=current_date-1,end_date=current_date+1 where id=$1`,
        [FIONA_DRAFT_TRIP]
      );
      await db.query(`update public.trips set status='submitted' where id=$1`, [
        FIONA_DRAFT_TRIP,
      ]);
      await db.query("select set_config('request.jwt.claim.sub',$1,true)", [
        ALICE_ADMIN_ORG_A,
      ]);
      await db.query(`update public.trips set status='approved' where id=$1`, [
        FIONA_DRAFT_TRIP,
      ]);
      await db.exec("set local role authenticated");
      const as = async (id: string) =>
        db.query("select set_config('request.jwt.claim.sub',$1,true)", [id]);
      const fixes = [70, 40, 5].map((seconds, index) => ({
        latitude: index === 0 ? 19 : 19.003,
        longitude: 72,
        accuracy: 10,
        capturedAt: new Date(Date.now() - seconds * 1000).toISOString(),
      }));
      const verify = (samples: typeof fixes) =>
        db.query<{ id: string; source: string }>(
          "select id,source from public.record_verified_origin_exit($1,$2,$3)",
          [ORG_A_ID, FIONA_DRAFT_TRIP, JSON.stringify(samples)]
        );
      await as(ALICE_ADMIN_ORG_A);
      await db.exec("savepoint denied");
      await expect(verify(fixes)).rejects.toThrow(/assigned traveler/);
      await db.exec("rollback to denied");
      await as(FIONA_FIELD_ORG_A);
      await db.exec("savepoint inaccurate");
      await expect(
        verify(fixes.map((fix) => ({ ...fix, accuracy: 60 })))
      ).rejects.toThrow(/accurate GPS/);
      await db.exec("rollback to inaccurate");
      await db.exec("savepoint dwell");
      await expect(
        verify(
          fixes.map((fix, i) =>
            i === 2
              ? {
                  ...fix,
                  capturedAt: new Date(Date.now() - 30_000).toISOString(),
                }
              : fix
          )
        )
      ).rejects.toThrow(/30 seconds/);
      await db.exec("rollback to dwell");
      const result = await verify(fixes);
      expect(result.rows[0]?.source).toBe("verified_origin_exit");
      expect((await verify(fixes)).rows).toEqual(result.rows);
      const notices = await db.query(
        "select note from public.trip_audit_events where trip_id=$1 and event_type='journey_recorded'",
        [FIONA_DRAFT_TRIP]
      );
      expect(notices.rows).toEqual([
        { note: "Departure · GPS-verified origin boundary exit" },
      ]);
    } finally {
      await db.exec("rollback");
    }
  });

  it.each([14, 15, 16])(
    "checks the service and early arrival thresholds at %i minutes",
    async (minutes) => {
      await db.exec("begin");
      try {
        await db.query(
          "update public.visits set checked_out_at=now(), status='submitted' where id=$1",
          [FIONA_VISIT_ID]
        );
        const stop = await db.query<{ id: string }>(
          `insert into public.trip_stops(organization_id,trip_id,store_id,sequence_number,planned_at,service_minutes)
         values ($1,$2,'40000000-0000-4000-8000-000000000001',10,now(),15) returning id`,
          [ORG_A_ID, FIONA_DRAFT_TRIP]
        );
        const stopId = stop.rows[0]?.id;
        if (!stopId) throw new Error("Missing scheduled stop");
        await db.query("update public.trips set status='submitted' where id=$1", [
          FIONA_DRAFT_TRIP,
        ]);
        await db.query(
          "update public.trips set status='approved', decided_by=$2 where id=$1",
          [FIONA_DRAFT_TRIP, ALICE_ADMIN_ORG_A]
        );
        await db.query("update public.trips set status='in_progress' where id=$1", [
          FIONA_DRAFT_TRIP,
        ]);
        for (const userId of [
          FIONA_FIELD_ORG_A,
          MARCUS_MANAGER_ORG_A,
          ALICE_ADMIN_ORG_A,
        ]) {
          await db.query(
            "insert into public.mobile_push_devices(expo_token,organization_id,user_id) values($1,$2,$3)",
            [`ExpoPushToken[${userId}]`, ORG_A_ID, userId]
          );
        }
        await db.query(
          `insert into public.visits(organization_id,trip_stop_id,employee_user_id,checked_in_at,status)
         values ($1,$2,$3,now()-make_interval(mins => $4),'in_progress')`,
          [ORG_A_ID, stopId, FIONA_FIELD_ORG_A, minutes]
        );
        await db.exec(
          "select public.reconcile_trip_schedule_alerts(); select public.reconcile_trip_schedule_alerts()"
        );
        const events = await db.query<{
          event_type: string;
          note: string;
          user_id: string;
        }>(
          `select e.event_type,e.note,q.user_id from public.trip_audit_events e
         join public.trip_push_outbox q on q.event_id=e.id
         where e.trip_id=$1 and e.event_type in ('store_checkin','checkout_due')`,
          [FIONA_DRAFT_TRIP]
        );
        expect(events.rows.filter((row) => row.event_type === "checkout_due")).toEqual(
          minutes < 15 ? [] : [expect.objectContaining({ user_id: FIONA_FIELD_ORG_A })]
        );
        expect(events.rows).toContainEqual(
          expect.objectContaining({
            event_type: "store_checkin",
            note: minutes > 15 ? "Stop 10 · Ahead of schedule" : "Stop 10",
          })
        );
        await db.query(
          "update public.visits set checked_out_at=now(), status='submitted' where trip_stop_id=$1",
          [stopId]
        );
        await db.exec("select public.reconcile_trip_schedule_alerts()");
        const stale = await db.query(
          `select e.id from public.claim_trip_push_work() w
         join public.trip_audit_events e on e.id=w.event_id where e.event_type='checkout_due'`
        );
        expect(stale.rows).toHaveLength(0);
      } finally {
        await db.exec("rollback");
      }
    }
  );

  it("rejects invented trip starts and review requests without an owner transition", async () => {
    for (const kind of [
      "trip_started",
      "trip_submitted",
      "trip_resubmitted",
      "trip_upcoming",
    ]) {
      await expect(
        runAsAuthenticatedUser(FIONA_FIELD_ORG_A, () =>
          db.query(
            `insert into public.trip_audit_events(organization_id,trip_id,actor_user_id,event_type,old_status,new_status)
             values ($1,$2,$3,$4,'draft','submitted')`,
            [ORG_A_ID, FIONA_DRAFT_TRIP, FIONA_FIELD_ORG_A, kind]
          )
        )
      ).rejects.toMatchObject({ code: "42501" });
    }
  });

  it("queues one scoped review per submission, cancels it on decision and announces verified start once", async () => {
    await db.exec("begin");
    try {
      const as = async (user?: string) => {
        await db.exec(user ? "set local role authenticated" : "reset role");
        await db.query("select set_config('request.jwt.claim.sub',$1,true)", [
          user ?? "",
        ]);
      };
      const submit = () =>
        db.query(
          `update public.trips set status='submitted',submitted_at=now(),
           pending_review_event='trip_started' where id=$1`,
          [FIONA_DRAFT_TRIP]
        );
      const audit = (resubmit = false) =>
        db.query(
          `insert into public.trip_audit_events(organization_id,trip_id,actor_user_id,event_type,old_status,new_status)
           values ($1,$2,auth.uid(),$3,$4,'submitted') returning id`,
          [
            ORG_A_ID,
            FIONA_DRAFT_TRIP,
            resubmit ? "trip_resubmitted" : "trip_submitted",
            resubmit ? "changes_requested" : "draft",
          ]
        );
      const deny = async (action: () => Promise<unknown>) => {
        await db.exec("savepoint forged");
        await expect(action()).rejects.toMatchObject({ code: "42501" });
        await db.exec("rollback to forged");
      };
      const recipients = async (kind: string) =>
        (
          await db.query<{ user_id: string }>(
            `select q.user_id from public.trip_push_outbox q
           join public.trip_audit_events e on e.id=q.event_id
           where e.trip_id=$1 and e.event_type=$2 order by q.user_id`,
            [FIONA_DRAFT_TRIP, kind]
          )
        ).rows.map((row) => row.user_id);
      const decide = (decision: string) =>
        db.query("select public.decide_submitted_trip($1,$2,$3,'Review decision')", [
          ORG_A_ID,
          FIONA_DRAFT_TRIP,
          decision,
        ]);
      await db.query(
        "update public.visits set checked_out_at=now(),status='submitted' where id=$1",
        [FIONA_VISIT_ID]
      );
      // A second manager in the same organization has no access to Fiona's team.
      await db.query(
        `update public.organization_members set role='manager',status='active'
         where organization_id=$1 and user_id=$2`,
        [ORG_A_ID, IVAN_INVITED_ORG_A]
      );
      await db.exec(`insert into public.mobile_push_devices(expo_token,organization_id,user_id)
        select 'ExpoPushToken['||id||']',organization_id,user_id from public.organization_members`);

      await as(FIONA_FIELD_ORG_A);
      await submit();
      await deny(() => audit(true));
      await as(MARCUS_MANAGER_ORG_A);
      await deny(audit);
      await as(FIONA_FIELD_ORG_A);
      await audit();
      const rearm = await db.query(
        "update public.trips set pending_review_event='trip_submitted' where id=$1 returning id",
        [FIONA_DRAFT_TRIP]
      );
      expect(rearm.rows).toEqual([]);
      await deny(audit);
      await as();
      const reviewers = [ALICE_ADMIN_ORG_A, MARCUS_MANAGER_ORG_A];
      expect(await recipients("trip_submitted")).toEqual(reviewers);
      expect(
        (await db.query("select * from public.claim_trip_push_work()")).rows
      ).toHaveLength(2);
      await as(MARCUS_MANAGER_ORG_A);
      await decide("changes_requested");
      await as(FIONA_FIELD_ORG_A);
      await submit();
      await deny(audit);
      await audit(true);
      await as();
      expect(await recipients("trip_submitted")).toEqual([]);
      expect(await recipients("trip_resubmitted")).toEqual(reviewers);
      await as(MARCUS_MANAGER_ORG_A);
      await decide("approved");
      await as();
      expect(await recipients("trip_resubmitted")).toEqual([]);
      expect(await recipients("trip_started")).toEqual([]);

      await as(FIONA_FIELD_ORG_A);
      const checkIn = () =>
        db.query(
          `select id from public.check_in_trip_stop($1,$2,'start-trip',41.8837,-87.6324,
           5,'captured_unverified','manual',clock_timestamp())`,
          [ORG_A_ID, "60000000-0000-4000-8000-000000000001"]
        );
      const first = await checkIn();
      expect((await checkIn()).rows).toEqual(first.rows);
      await as();
      expect(await recipients("trip_started")).toEqual([...reviewers, FIONA_FIELD_ORG_A]);
      // Claim-time checks exclude the former manager after reassignment.
      await db.query(
        "update public.organization_members set manager_user_id=$1 where organization_id=$2 and user_id=$3",
        [IVAN_INVITED_ORG_A, ORG_A_ID, FIONA_FIELD_ORG_A]
      );
      const claim = () =>
        db.query(`select d.user_id from public.claim_trip_push_work() w
          join public.trip_audit_events e on e.id=w.event_id
          join public.mobile_push_devices d on d.expo_token=w.device_token
          where e.event_type in ('trip_submitted','trip_resubmitted','trip_started') order by d.user_id`);
      expect((await claim()).rows).toEqual([
        { user_id: ALICE_ADMIN_ORG_A },
        { user_id: FIONA_FIELD_ORG_A },
      ]);
      expect((await claim()).rows).toEqual([]);
    } finally {
      await db.exec("rollback");
    }
  });

  it.each(["approved", "changes_requested", "rejected"])(
    "queues %s once for each active owner device, with retries tied to the same audit",
    async (decision) => {
      await db.exec("begin");
      try {
        await db.exec(`insert into public.mobile_push_devices(expo_token,organization_id,user_id)
          select 'ExpoPushToken['||id||']',organization_id,user_id from public.organization_members`);
        await db.query(
          "insert into public.mobile_push_devices(expo_token,organization_id,user_id) values('ExpoPushToken[second]',$1,$2)",
          [ORG_A_ID, FIONA_FIELD_ORG_A]
        );
        await db.exec("set local role authenticated");
        await db.query("select set_config('request.jwt.claim.sub',$1,true)", [
          MARCUS_MANAGER_ORG_A,
        ]);
        const decide = (submittedAt: string) =>
          db.query(
            "select public.decide_submitted_trip_with_push($1,$2,$3,$4,true,'Decision reason')",
            [ORG_A_ID, FIONA_SUBMITTED_TRIP, decision, submittedAt]
          );
        await db.exec("savepoint stale");
        await expect(decide("2026-10-22T07:00:00Z")).rejects.toMatchObject({
          code: "40001",
        });
        await db.exec("rollback to stale");
        const submittedAt = "2026-10-22T08:00:00Z";
        await decide(submittedAt);
        await db.exec("savepoint duplicate");
        await expect(decide(submittedAt)).rejects.toMatchObject({ code: "40001" });
        await db.exec("rollback to duplicate; reset role");

        const claim = async () =>
          (
            await db.query<{
              event_id: string;
              attempts: number;
              device_token: string;
              user_id: string;
              event_type: string;
            }>(
              `select w.event_id, w.attempts, w.device_token, d.user_id, e.event_type
             from public.claim_trip_push_work() w
             join public.trip_audit_events e on e.id=w.event_id
             join public.mobile_push_devices d on d.expo_token=w.device_token
             order by w.device_token`
            )
          ).rows;
        const first = await claim();
        expect(first).toHaveLength(2);
        expect(first[0]?.event_id).toEqual(expect.any(String));
        for (const row of first) {
          expect(row).toMatchObject({
            user_id: FIONA_FIELD_ORG_A,
            event_id: first[0]?.event_id,
            event_type: "trip_" + decision,
            attempts: 1,
          });
        }
        expect(await claim()).toEqual([]);
        await db.exec("update public.trip_push_outbox set next_attempt=now()");
        expect(await claim()).toEqual(first.map((row) => ({ ...row, attempts: 2 })));
      } finally {
        await db.exec("rollback");
      }
    }
  );

  it("applies team scope to both decision RPCs and keeps direct or inactive recipients out of the queue", async () => {
    await db.exec("begin");
    try {
      await db.query(
        "update public.organization_members set role='manager',status='active' where organization_id=$1 and user_id=$2",
        [ORG_A_ID, IVAN_INVITED_ORG_A]
      );
      await db.query(
        "insert into public.mobile_push_devices(expo_token,organization_id,user_id) values('ExpoPushToken[owner]',$1,$2)",
        [ORG_A_ID, FIONA_FIELD_ORG_A]
      );
      const args = [ORG_A_ID, FIONA_SUBMITTED_TRIP];
      const legacy = "select public.decide_submitted_trip($1,$2,'approved')";
      const current =
        "select public.decide_submitted_trip_with_push($1,$2,'approved',null,$3)";
      await db.exec("set local role authenticated");
      await db.query("select set_config('request.jwt.claim.sub',$1,true)", [
        IVAN_INVITED_ORG_A,
      ]);
      for (const sql of [legacy, current]) {
        await db.exec("savepoint denied");
        await expect(
          db.query(sql, sql === legacy ? args : [...args, true])
        ).rejects.toMatchObject({ code: "42501" });
        await db.exec("rollback to denied");
      }
      await db.exec("reset role");
      await db.query("select set_config('request.jwt.claim.sub',$1,true)", [
        ALICE_ADMIN_ORG_A,
      ]);
      for (const mode of ["legacy", "direct", "inactive"]) {
        await db.exec("savepoint fresh");
        if (mode === "inactive") {
          await db.query(
            "update public.organization_members set status='deactivated' where organization_id=$1 and user_id=$2",
            [ORG_A_ID, FIONA_FIELD_ORG_A]
          );
        }
        await db.exec("set local role authenticated");
        if (mode === "legacy") await db.query(legacy, args);
        else await db.query(current, [...args, mode === "inactive"]);
        await db.exec("reset role");
        expect(
          (await db.query("select event_id from public.trip_push_outbox")).rows
        ).toEqual([]);
        await db.exec("rollback to fresh");
      }
    } finally {
      await db.exec("rollback");
    }
  });

  it("reminds only the owner of tomorrow's approved trip once and cancels unsent work on start", async () => {
    await db.exec("begin");
    try {
      const permissions = await db.query(
        `select role_name from unnest(array['anon','authenticated','service_role']) role_name
         where has_function_privilege(role_name, 'public.remind_upcoming_trips()', 'execute')`
      );
      expect(permissions.rows).toEqual([]);
      for (const user of [FIONA_FIELD_ORG_A, MARCUS_MANAGER_ORG_A, ALICE_ADMIN_ORG_A]) {
        await db.query(
          "insert into public.mobile_push_devices(expo_token,organization_id,user_id) values($1,$2,$3)",
          [`ExpoPushToken[${user}]`, ORG_A_ID, user]
        );
      }
      const remind = () => db.exec("select public.remind_upcoming_trips()");
      const deliveries = async () =>
        (
          await db.query(
            `select q.user_id from public.trip_audit_events e
           left join public.trip_push_outbox q on e.id=q.event_id
           where e.trip_id=$1 and e.event_type='trip_upcoming'`,
            [FIONA_DRAFT_TRIP]
          )
        ).rows;
      await db.query(
        `update public.trips set start_date=(now() at time zone 'UTC')::date+1,
          end_date=(now() at time zone 'UTC')::date+3 where id=$1`,
        [FIONA_DRAFT_TRIP]
      );
      await remind();
      expect(await deliveries()).toEqual([]);
      await db.query("update public.trips set status='submitted' where id=$1", [
        FIONA_DRAFT_TRIP,
      ]);
      await db.query(
        "update public.trips set status='approved', decided_by=$2 where id=$1",
        [FIONA_DRAFT_TRIP, ALICE_ADMIN_ORG_A]
      );
      await remind();
      await remind();
      expect(await deliveries()).toEqual([{ user_id: FIONA_FIELD_ORG_A }]);
      await db.query("update public.trips set status='in_progress' where id=$1", [
        FIONA_DRAFT_TRIP,
      ]);
      await remind();
      expect(await deliveries()).toEqual([{ user_id: null }]);
    } finally {
      await db.exec("rollback");
    }
  });

  it("queues one notification per eligible device and leases each delivery once", async () => {
    await db.exec("begin");
    try {
      const recipients = [
        FIONA_FIELD_ORG_A,
        MARCUS_MANAGER_ORG_A,
        ALICE_ADMIN_ORG_A,
        BRENDA_MANAGER_ORG_B,
      ];
      for (const id of recipients)
        await db.query(
          "insert into public.mobile_push_devices(expo_token,organization_id,user_id) values($1,$2,$3)",
          [
            "ExpoPushToken[" + id + "]",
            id === BRENDA_MANAGER_ORG_B ? ORG_B_ID : ORG_A_ID,
            id,
          ]
        );
      const event = (kind: string) =>
        db.query(
          `insert into public.trip_audit_events(organization_id,trip_id,actor_user_id,event_type,new_status,location_event_key)
        values ($1,$2,$3,$4::text::public.trip_audit_event_type,'draft',$4::text) on conflict(trip_id,location_event_key) do nothing`,
          [ORG_A_ID, FIONA_DRAFT_TRIP, FIONA_FIELD_ORG_A, kind]
        );
      await event("visit_upcoming");
      await event("visit_upcoming");
      expect(
        (await db.query("select user_id from public.trip_push_outbox")).rows
      ).toEqual([{ user_id: FIONA_FIELD_ORG_A }]);
      await event("stop_delayed");
      expect(
        (await db.query("select count(*)::int as n from public.trip_push_outbox")).rows
      ).toEqual([{ n: 4 }]);
      const claim = () => db.query("select * from public.claim_trip_progress_push()");
      expect((await claim()).rows).toHaveLength(4);
      expect((await claim()).rows).toHaveLength(0);
    } finally {
      await db.exec("rollback");
    }
  });

  it("keeps raw GPS retention unavailable to application users", async () => {
    for (const userId of [ALICE_ADMIN_ORG_A, MARCUS_MANAGER_ORG_A, FIONA_FIELD_ORG_A]) {
      await expect(
        runAsAuthenticatedUser(userId, () =>
          db.query("select public.expire_raw_gps_history()")
        )
      ).rejects.toThrow(/permission denied/i);
    }
    const grants = await db.query<{ allowed: boolean }>(
      "select has_function_privilege('anon', 'public.expire_raw_gps_history()', 'EXECUTE') as allowed"
    );
    expect(grants.rows[0]?.allowed).toBe(false);
  });

  it("restricts invalid push cleanup to the worker and the exact registration and send", async () => {
    await db.exec("begin");
    try {
      const token = "ExpoPushToken[synthetic-cleanup]";
      const grants = await db.query(
        `select role_name from unnest(array['anon','authenticated','service_role']) role_name
         where has_function_privilege(role_name, 'public.revoke_invalid_trip_push_device(uuid,text,integer,text)', 'execute')`
      );
      expect(grants.rows).toEqual([{ role_name: "service_role" }]);
      await db.query(
        "insert into public.mobile_push_devices(expo_token,organization_id,user_id) values($1,$2,$3)",
        [token, ORG_A_ID, FIONA_FIELD_ORG_A]
      );
      const { rows: events } = await db.query<{ id: string }>(
        `insert into public.trip_audit_events(organization_id,trip_id,actor_user_id,event_type,new_status,location_event_key)
         values ($1,$2,$3,'visit_upcoming','draft','cleanup:one'),
                ($1,$2,$3,'visit_upcoming','draft','cleanup:two') returning id`,
        [ORG_A_ID, FIONA_DRAFT_TRIP, FIONA_FIELD_ORG_A]
      );
      const eventId = events[0]?.id;
      if (!eventId) throw new Error("Expected a pending reminder for the cleanup test");
      await db.exec("set local role service_role");
      await db.query(
        "update public.trip_push_outbox set attempts=2, ticket_id='current' where device_token=$1",
        [token]
      );
      const revoke = (attempt: number, ticket: string | null) =>
        db.query("select public.revoke_invalid_trip_push_device($1,$2,$3,$4)", [
          eventId,
          token,
          attempt,
          ticket,
        ]);
      const counts = async () =>
        (
          await db.query(
            `select (select count(*)::int from public.mobile_push_devices where expo_token=$1) as devices,
                  (select count(*)::int from public.trip_push_outbox where device_token=$1) as jobs`,
            [token]
          )
        ).rows[0];
      await revoke(1, "current");
      await revoke(2, null);
      await revoke(2, "old");
      expect(await counts()).toEqual({ devices: 1, jobs: 2 });
      await db.exec("savepoint refreshed");
      await db.query(
        "update public.mobile_push_devices set registered_at=registered_at+interval '1 second' where expo_token=$1",
        [token]
      );
      await revoke(2, "current");
      expect(await counts()).toEqual({ devices: 1, jobs: 2 });
      await db.exec("rollback to refreshed");
      await revoke(2, "current");
      expect(await counts()).toEqual({ devices: 0, jobs: 0 });
    } finally {
      await db.exec("rollback");
    }
  });

  it("enforces cross-tenant isolation via RLS (Org B manager cannot see Org A stores, trips, visits, or evidence)", async () => {
    await runAsAuthenticatedUser(BRENDA_MANAGER_ORG_B, async () => {
      const orgAStores = await db.query<{ id: string }>(
        "select id from public.stores where organization_id = $1",
        [ORG_A_ID]
      );
      expect(orgAStores.rows).toHaveLength(0);

      const orgATrips = await db.query<{ id: string }>(
        "select id from public.trips where organization_id = $1",
        [ORG_A_ID]
      );
      expect(orgATrips.rows).toHaveLength(0);

      const orgAVisits = await db.query<{ id: string }>(
        "select id from public.visits where organization_id = $1",
        [ORG_A_ID]
      );
      expect(orgAVisits.rows).toHaveLength(0);

      // Brenda CAN see her own organization's store in Org B
      const orgBStores = await db.query<{ id: string }>(
        "select id from public.stores where organization_id = $1",
        [ORG_B_ID]
      );
      expect(orgBStores.rows).toHaveLength(1);
    });
  });

  it("denies invited (non-active) members from reading organization resources", async () => {
    await runAsAuthenticatedUser(IVAN_INVITED_ORG_A, async () => {
      const stores = await db.query<{ id: string }>(
        "select id from public.stores where organization_id = $1",
        [ORG_A_ID]
      );
      expect(stores.rows).toHaveLength(0);
    });
  });

  it("prevents cross-organization foreign key references at the database schema level (Org A trip cannot attach Org B store)", async () => {
    // Even if executed with elevated privileges, composite FK (store_id, organization_id) blocks cross-org store attachment
    await expect(
      db.query(
        `insert into public.trip_stops (organization_id, trip_id, store_id, sequence_number)
         values ($1, $2, $3, 99)`,
        [ORG_A_ID, FIONA_DRAFT_TRIP, STORE_ORG_B]
      )
    ).rejects.toThrow(/trip_stops_same_org_store_fk/);
  });

  it("enforces tenant-scoped storage_path prefix on visit_evidence", async () => {
    await runAsAuthenticatedUser(FIONA_FIELD_ORG_A, async () => {
      // Attempting to insert evidence with Org B's UUID prefix into Org A's visit is rejected
      await expect(
        db.query(
          `insert into public.visit_evidence (
             organization_id, visit_id, storage_path, file_type, file_size, caption, uploaded_by
           ) values ($1, $2, $3, 'image/jpeg', 10240, 'Invalid path', $4)`,
          [
            ORG_A_ID,
            FIONA_VISIT_ID,
            `${ORG_B_ID}/${FIONA_VISIT_ID}/spoofed.jpg`,
            FIONA_FIELD_ORG_A,
          ]
        )
      ).rejects.toThrow(/visit_evidence_tenant_storage_path_chk/);
    });
  });

  it("allows field_employee to edit their own draft trip, but denies unauthorized role actions (approving trips or creating stores)", async () => {
    await runAsAuthenticatedUser(FIONA_FIELD_ORG_A, async () => {
      // Allowed: Fiona updates her own draft trip title
      const updateDraft = await db.query<{ id: string; title: string }>(
        `update public.trips
            set title = 'Q4 Endcap Audit — Downtown (Updated)'
          where id = $1
          returning id, title`,
        [FIONA_DRAFT_TRIP]
      );
      expect(updateDraft.rows).toHaveLength(1);

      // Denied: Fiona (field_employee) attempts to approve her submitted trip
      const selfApproveAttempt = await db.query<{ id: string }>(
        `update public.trips
            set status = 'approved',
                decided_by = $1
          where id = $2
          returning id`,
        [FIONA_FIELD_ORG_A, FIONA_SUBMITTED_TRIP]
      );
      expect(selfApproveAttempt.rows).toHaveLength(0);

      // Denied: Fiona (field_employee) attempts to create a store in Org A
      await expect(
        db.query(
          `insert into public.stores (organization_id, name, region, address_line1, city)
           values ($1, 'Unauthorized Store', 'North', '1 St', 'Chicago')`,
          [ORG_A_ID]
        )
      ).rejects.toThrow(/row-level security policy/);
    });
  });

  it("prevents self-approval by a manager or admin in both RLS and database trigger", async () => {
    // 1. As authenticated manager Marcus attempting to approve his own submitted trip:
    await runAsAuthenticatedUser(MARCUS_MANAGER_ORG_A, async () => {
      const res = await db.query<{ id: string }>(
        `update public.trips
            set status = 'approved',
                decided_by = $1,
                decision_note = 'Self approving my own trip'
          where id = $2
          returning id`,
        [MARCUS_MANAGER_ORG_A, MARCUS_OWN_SUBMITTED_TRIP]
      );
      // Blocked by RLS (0 rows updated)
      expect(res.rows).toHaveLength(0);
    });

    // 2. Even if called via service-role/superuser bypassing RLS, the trigger blocks self-approval:
    await expect(
      db.query(
        `update public.trips
            set status = 'approved',
                decided_by = $1,
                decision_note = 'Bypassing RLS self-approval attempt'
          where id = $2`,
        [MARCUS_MANAGER_ORG_A, MARCUS_OWN_SUBMITTED_TRIP]
      )
    ).rejects.toThrow(/Self-approval is forbidden/);
  });

  it("allows a valid manager (and admin acting as manager) to approve another member's submitted trip and record append-only audit events", async () => {
    // 1. Marcus (Manager in Org A) approves Fiona's submitted trip
    await runAsAuthenticatedUser(MARCUS_MANAGER_ORG_A, async () => {
      const approved = await db.query<{
        id: string;
        status: string;
        decided_by: string;
        decided_at: string | null;
      }>(
        `update public.trips
            set status = 'approved',
                decided_by = $1,
                decision_note = 'Route and store selection approved for Q4 reset'
          where id = $2
          returning id, status, decided_by, decided_at`,
        [MARCUS_MANAGER_ORG_A, FIONA_SUBMITTED_TRIP]
      );

      expect(approved.rows).toHaveLength(1);
      expect(approved.rows[0]?.status).toBe("approved");
      expect(approved.rows[0]?.decided_by).toBe(MARCUS_MANAGER_ORG_A);
      expect(approved.rows[0]?.decided_at).toBeTruthy();

      // Record audit event
      const auditInsert = await db.query<{ id: string }>(
        `insert into public.trip_audit_events (
           organization_id, trip_id, actor_user_id, event_type, old_status, new_status, note, metadata
         ) values ($1, $2, $3, 'trip_approved', 'submitted', 'approved', 'Approved by manager', '{"source": "web"}'::jsonb)
         returning id`,
        [ORG_A_ID, FIONA_SUBMITTED_TRIP, MARCUS_MANAGER_ORG_A]
      );
      expect(auditInsert.rows).toHaveLength(1);
    });

    // 2. Alice (Admin in Org A, acting as manager) approves Marcus's submitted trip
    await runAsAuthenticatedUser(ALICE_ADMIN_ORG_A, async () => {
      const adminApproved = await db.query<{
        id: string;
        status: string;
        decided_by: string;
      }>(
        `update public.trips
            set status = 'approved',
                decided_by = $1,
                decision_note = 'Approved by org admin'
          where id = $2
          returning id, status, decided_by`,
        [ALICE_ADMIN_ORG_A, MARCUS_OWN_SUBMITTED_TRIP]
      );

      expect(adminApproved.rows).toHaveLength(1);
      expect(adminApproved.rows[0]?.status).toBe("approved");
      expect(adminApproved.rows[0]?.decided_by).toBe(ALICE_ADMIN_ORG_A);
    });
  });

  it("enforces append-only immutability and allowlisted metadata keys on trip_audit_events", async () => {
    await runAsAuthenticatedUser(MARCUS_MANAGER_ORG_A, async () => {
      // Disallowed metadata key is rejected by trigger
      await expect(
        db.query(
          `insert into public.trip_audit_events (
             organization_id, trip_id, actor_user_id, event_type, old_status, new_status, metadata
           ) values ($1, $2, $3, 'trip_approved', 'submitted', 'approved', '{"secret_prompt": "leaked"}'::jsonb)`,
          [ORG_A_ID, FIONA_SUBMITTED_TRIP, MARCUS_MANAGER_ORG_A]
        )
      ).rejects.toThrow(/Disallowed metadata key/);
    });

    // Attempting to update or delete existing audit events is blocked by trigger even for superuser
    await expect(
      db.query(
        `update public.trip_audit_events set note = 'Tampered note' where trip_id = $1`,
        [FIONA_SUBMITTED_TRIP]
      )
    ).rejects.toThrow(/trip_audit_events is append-only/);

    await expect(
      db.query(`delete from public.trip_audit_events where trip_id = $1`, [
        FIONA_SUBMITTED_TRIP,
      ])
    ).rejects.toThrow(/trip_audit_events is append-only/);
  });

  it("executes transactional organization onboarding and enforces invitation expiry, one-time use, and inviter role in PostgreSQL", async () => {
    const NEW_FOUNDER_ID = "10000000-0000-4000-8000-000000000077";
    const NEW_INVITED_USER_ID = "10000000-0000-4000-8000-000000000078";

    // Insert new auth users; trigger `trg_on_auth_user_created` automatically creates their `public.profiles` rows
    await db.query(
      `insert into auth.users (id, email) values
         ($1, 'founder@neworg.local'),
         ($2, 'invitee@acme.local')`,
      [NEW_FOUNDER_ID, NEW_INVITED_USER_ID]
    );

    // 1. Transactional onboarding via the company-profile RPC
    await runAsAuthenticatedUser(NEW_FOUNDER_ID, async () => {
      const createdOrg = await db.query<{ id: string; slug: string }>(
        `select id, slug
         from public.create_organization_with_company_profile(
           'New Frontier Retail',
           'new-frontier-retail',
           'Retail',
           '1-10',
           'India',
           null,
           null
         )`
      );
      expect(createdOrg.rows).toHaveLength(1);
      const newOrgId = createdOrg.rows[0]?.id;
      expect(newOrgId).toBeTruthy();

      const ownerMembership = await db.query<{ role: string; status: string }>(
        `select role, status from public.organization_members where organization_id = $1 and user_id = $2`,
        [newOrgId, NEW_FOUNDER_ID]
      );
      expect(ownerMembership.rows[0]).toEqual({
        role: "admin",
        status: "active",
      });
    });

    // 2. Admin in Org A issues a valid invitation and an already-expired invitation
    const validTokenHash = "a".repeat(64);
    const expiredTokenHash = "b".repeat(64);

    await runAsAuthenticatedUser(ALICE_ADMIN_ORG_A, async () => {
      await db.query(
        `insert into public.organization_invitations (
           organization_id, invited_email, role, token_hash, invited_by, expires_at
         ) values (
           $1, 'invitee@acme.local', 'manager', $2, $3, now() + interval '48 hours'
         )`,
        [ORG_A_ID, validTokenHash, ALICE_ADMIN_ORG_A]
      );

      await db.query(
        `insert into public.organization_invitations (
           organization_id, invited_email, role, token_hash, invited_by, created_at, expires_at
         ) values (
           $1, 'expired-invitee@acme.local', 'field_employee', $2, $3, now() - interval '72 hours', now() - interval '24 hours'
         )`,
        [ORG_A_ID, expiredTokenHash, ALICE_ADMIN_ORG_A]
      );
    });

    // 3. Mismatched user (NEW_FOUNDER_ID) cannot accept invitee@acme.local's invitation
    await expect(
      runAsAuthenticatedUser(NEW_FOUNDER_ID, async () => {
        await db.query(`select * from public.accept_organization_invitation($1)`, [
          validTokenHash,
        ]);
      })
    ).rejects.toThrow(/Invitation email does not match/);

    // 4. Invitee cannot accept the expired invitation
    await expect(
      runAsAuthenticatedUser(NEW_INVITED_USER_ID, async () => {
        await db.query(`select * from public.accept_organization_invitation($1)`, [
          expiredTokenHash,
        ]);
      })
    ).rejects.toThrow(/Invitation has expired/);

    // 5. Invitee accepts valid invitation -> receives exact 'manager' role authorized by inviter
    await runAsAuthenticatedUser(NEW_INVITED_USER_ID, async () => {
      const accepted = await db.query<{
        organization_id: string;
        user_id: string;
        role: string;
        status: string;
      }>(
        `select organization_id, user_id, role, status from public.accept_organization_invitation($1)`,
        [validTokenHash]
      );

      expect(accepted.rows[0]).toEqual({
        organization_id: ORG_A_ID,
        user_id: NEW_INVITED_USER_ID,
        role: "manager",
        status: "active",
      });
    });

    // 6. Reusing the same invitation token a second time is rejected (one-time use)
    await expect(
      runAsAuthenticatedUser(NEW_INVITED_USER_ID, async () => {
        await db.query(`select * from public.accept_organization_invitation($1)`, [
          validTokenHash,
        ]);
      })
    ).rejects.toThrow(/already been used/);

    // 7. Editing an approved trip by its owner resets status to 'draft' and clears approval fields
    await runAsAuthenticatedUser(FIONA_FIELD_ORG_A, async () => {
      const reopened = await db.query<{
        id: string;
        status: string;
        decided_by: string | null;
        submitted_at: string | null;
      }>(
        `update public.trips
            set title = 'Lakeside Beverage Merchandising Run (Revised)',
                status = 'draft'
          where id = $1
          returning id, status, decided_by, submitted_at`,
        [FIONA_SUBMITTED_TRIP]
      );

      expect(reopened.rows[0]).toEqual({
        id: FIONA_SUBMITTED_TRIP,
        status: "draft",
        decided_by: null,
        submitted_at: null,
      });

      const reopenAudit = await db.query<{ id: string }>(
        `insert into public.trip_audit_events (
           organization_id, trip_id, actor_user_id, event_type, old_status, new_status, note, metadata
         ) values ($1, $2, $3, 'trip_reopened_for_edit', 'approved', 'draft', 'Reset to draft after edit', '{"stop_count": 1}'::jsonb)
         returning id`,
        [ORG_A_ID, FIONA_SUBMITTED_TRIP, FIONA_FIELD_ORG_A]
      );
      expect(reopenAudit.rows).toHaveLength(1);
    });
  });

  it("enforces atomic decide_submitted_trip RPC: role check, cross-org denial, self-approval denial, required note, atomic audit insert, and stale status conflict", async () => {
    // 1. Fiona (owner) submits her draft trip (`FIONA_DRAFT_TRIP`)
    await runAsAuthenticatedUser(FIONA_FIELD_ORG_A, async () => {
      await db.query(
        `update public.trips
            set status = 'submitted',
                submitted_at = now()
          where id = $1`,
        [FIONA_DRAFT_TRIP]
      );

      await db.query(
        `insert into public.trip_audit_events (
           organization_id, trip_id, actor_user_id, event_type, old_status, new_status, note, metadata
         ) values ($1, $2, $3, 'trip_submitted', 'draft', 'submitted', 'Submitted for review', '{"stop_count": 2, "source": "web"}'::jsonb)`,
        [ORG_A_ID, FIONA_DRAFT_TRIP, FIONA_FIELD_ORG_A]
      );
    });

    // 2. Denied: Field employee cannot call decide_submitted_trip
    await expect(
      runAsAuthenticatedUser(FIONA_FIELD_ORG_A, async () => {
        await db.query(
          `select * from public.decide_submitted_trip($1, $2, 'approved', 'Attempt by employee')`,
          [ORG_A_ID, FIONA_DRAFT_TRIP]
        );
      })
    ).rejects.toThrow(/Only an active manager or admin/);

    // 3. Denied: Manager from another organization (Brenda in Org B) cannot decide Org A's trip
    await expect(
      runAsAuthenticatedUser(BRENDA_MANAGER_ORG_B, async () => {
        await db.query(
          `select * from public.decide_submitted_trip($1, $2, 'approved', 'Cross-org attempt')`,
          [ORG_A_ID, FIONA_DRAFT_TRIP]
        );
      })
    ).rejects.toThrow(/Only an active manager or admin/);

    // 4. Denied: Requesting changes or rejecting without a 3+ char note fails in decide_submitted_trip
    await expect(
      runAsAuthenticatedUser(MARCUS_MANAGER_ORG_A, async () => {
        await db.query(
          `select * from public.decide_submitted_trip($1, $2, 'changes_requested', ' ')`,
          [ORG_A_ID, FIONA_DRAFT_TRIP]
        );
      })
    ).rejects.toThrow(/A decision note of at least 3 characters is required/);

    // 5. Allowed: Marcus requests changes via atomic RPC -> updates trip AND writes `trip_changes_requested` audit event
    await runAsAuthenticatedUser(MARCUS_MANAGER_ORG_A, async () => {
      const decided = await db.query<{
        id: string;
        status: string;
        decided_by: string;
        decision_note: string;
      }>(
        `select id, status, decided_by, decision_note
           from public.decide_submitted_trip(
             $1,
             $2,
             'changes_requested',
             'Please add store #204 before final approval',
             '{"source": "web", "stop_count": 2}'::jsonb
           )`,
        [ORG_A_ID, FIONA_DRAFT_TRIP]
      );
      expect(decided.rows[0]).toEqual({
        id: FIONA_DRAFT_TRIP,
        status: "changes_requested",
        decided_by: MARCUS_MANAGER_ORG_A,
        decision_note: "Please add store #204 before final approval",
      });
    });

    // 6. Stale status / concurrent decision protection: Alice (Admin A) attempting to approve the same trip after Marcus already decided it fails with 40001
    await expect(
      runAsAuthenticatedUser(ALICE_ADMIN_ORG_A, async () => {
        await db.query(
          `select * from public.decide_submitted_trip($1, $2, 'approved', 'Concurrent approval attempt')`,
          [ORG_A_ID, FIONA_DRAFT_TRIP]
        );
      })
    ).rejects.toThrow(/Stale trip status: only submitted trips can be decided/);

    // 7. Fiona edits and resubmits (`trip_updated` + `trip_resubmitted`), then Marcus approves
    await runAsAuthenticatedUser(FIONA_FIELD_ORG_A, async () => {
      await db.query(
        `insert into public.trip_audit_events (
           organization_id, trip_id, actor_user_id, event_type, old_status, new_status, note, metadata, created_at
         ) values ($1, $2, $3, 'trip_updated', 'changes_requested', 'changes_requested', 'Updated stops', '{"stop_count": 2, "changed_fields": "stops"}'::jsonb, clock_timestamp())`,
        [ORG_A_ID, FIONA_DRAFT_TRIP, FIONA_FIELD_ORG_A]
      );

      await db.query(
        `update public.trips set status = 'submitted', submitted_at = clock_timestamp() where id = $1`,
        [FIONA_DRAFT_TRIP]
      );

      await db.query(
        `insert into public.trip_audit_events (
           organization_id, trip_id, actor_user_id, event_type, old_status, new_status, note, metadata, created_at
         ) values ($1, $2, $3, 'trip_resubmitted', 'changes_requested', 'submitted', 'Resubmitted after changes', '{"stop_count": 2, "source": "web"}'::jsonb, clock_timestamp())`,
        [ORG_A_ID, FIONA_DRAFT_TRIP, FIONA_FIELD_ORG_A]
      );
    });

    await runAsAuthenticatedUser(MARCUS_MANAGER_ORG_A, async () => {
      const approved = await db.query<{ status: string }>(
        `select status from public.decide_submitted_trip($1, $2, 'approved', 'Looks great now', '{"source": "web", "stop_count": 2}'::jsonb)`,
        [ORG_A_ID, FIONA_DRAFT_TRIP]
      );
      expect(approved.rows[0]?.status).toBe("approved");

      const audits = await db.query<{ event_type: string }>(
        `select event_type from public.trip_audit_events where trip_id = $1 order by created_at asc, id asc`,
        [FIONA_DRAFT_TRIP]
      );
      expect(audits.rows.map((r) => r.event_type)).toEqual([
        "trip_submitted",
        "trip_changes_requested",
        "trip_updated",
        "trip_resubmitted",
        "trip_approved",
      ]);
    });
  });

  it("enforces database visit execution invariants: blocks check-in on non-approved trips, enforces required checklist before check-out, supports idempotent check-in/out RPCs, and blocks duplicate check-ins", async () => {
    const FIONA_DRAFT_STOP = "60000000-0000-4000-8000-000000000001"; // Stop on FIONA_DRAFT_TRIP (which was just approved in test above!)
    const UNAPPROVED_TRIP_ID = "50000000-0000-4000-8000-000000000099";
    const UNAPPROVED_STOP_ID = "60000000-0000-4000-8000-000000000099";

    // First complete the seeded active visit (`FIONA_VISIT_ID`) so Fiona has no active in_progress visit
    // Because trip `50000000-0000-4000-8000-000000000004` has only 1 stop (`60000000-0000-4000-8000-000000000003`),
    // checking out `FIONA_VISIT_ID` automatically transitions trip `50000000-0000-4000-8000-000000000004` to `completed`.
    await runAsAuthenticatedUser(FIONA_FIELD_ORG_A, async () => {
      const checkedOutSeeded = await db.query<{ status: string }>(
        `select status from public.check_out_visit($1, $2, 'Completed seeded visit', 'idem-seed-checkout', null, null, null, 'permission_denied')`,
        [ORG_A_ID, FIONA_VISIT_ID]
      );
      expect(checkedOutSeeded.rows[0]?.status).toBe("submitted");

      const parentTripRes = await db.query<{ status: string }>(
        `select status from public.trips where id = '50000000-0000-4000-8000-000000000004'`
      );
      expect(parentTripRes.rows[0]?.status).toBe("completed");
    });

    // 1. Create a new draft trip + stop for Fiona and verify check-in is blocked while trip is still 'draft'
    await runAsAuthenticatedUser(FIONA_FIELD_ORG_A, async () => {
      await db.query(
        `insert into public.trips (id, organization_id, owner_user_id, title, start_date, end_date, status)
         values ($1, $2, $3, 'Unapproved Draft Route', '2026-11-10', '2026-11-11', 'draft')`,
        [UNAPPROVED_TRIP_ID, ORG_A_ID, FIONA_FIELD_ORG_A]
      );
      await db.query(
        `insert into public.trip_stops (id, organization_id, trip_id, store_id, sequence_number)
         values ($1, $2, $3, '40000000-0000-4000-8000-000000000001', 1)`,
        [UNAPPROVED_STOP_ID, ORG_A_ID, UNAPPROVED_TRIP_ID]
      );
    });

    await expect(
      runAsAuthenticatedUser(FIONA_FIELD_ORG_A, async () => {
        await db.query(
          `select * from public.check_in_trip_stop($1, $2, 'idem-draft-stop', null, null, null, 'permission_denied')`,
          [ORG_A_ID, UNAPPROVED_STOP_ID]
        );
      })
    ).rejects.toThrow(/Cannot check in to a stop unless its parent trip is approved/);

    for (const source of ["manual", "automatic_geofence"]) {
      for (const [lat, accuracy, status, age, detail] of [
        [null, null, "unavailable", 0, "LOCATION_UNAVAILABLE"],
        [41.899, 5, "captured_unverified", 0, "LOCATION_OUTSIDE_GEOFENCE"],
        [41.8837, 51, "captured_unverified", 0, "LOCATION_INACCURATE"],
        [41.8837, null, "captured_unverified", 0, "LOCATION_INACCURATE"],
        [41.8837, 5, "captured_unverified", 61, "LOCATION_STALE"],
        [41.8837, 5, "captured_unverified", -11, "LOCATION_STALE"],
        [41.8837, 5, "captured_unverified", null, "LOCATION_STALE"],
      ] as const) {
        await expect(
          runAsAuthenticatedUser(FIONA_FIELD_ORG_A, () =>
            db.query(
              `select id from public.check_in_trip_stop($1,$2,'invalid', $3, -87.6324, $4, $5, $6,
            clock_timestamp() - ($7::double precision * interval '1 second'), 10000)`,
              [ORG_A_ID, FIONA_DRAFT_STOP, lat, accuracy, status, source, age]
            )
          )
        ).rejects.toMatchObject({ code: "22023", detail });
      }
    }
    await db.query(
      "update public.stores set latitude=null, longitude=null where id='40000000-0000-4000-8000-000000000001'"
    );
    await expect(
      runAsAuthenticatedUser(FIONA_FIELD_ORG_A, () =>
        db.query(
          `select id from public.check_in_trip_stop($1,$2,'no-store-location',41.8837,-87.6324,5,'captured_unverified','manual',clock_timestamp())`,
          [ORG_A_ID, FIONA_DRAFT_STOP]
        )
      )
    ).rejects.toThrow(/no enabled geofence/);
    await db.query(
      "update public.stores set latitude=41.8837, longitude=-87.6324 where id='40000000-0000-4000-8000-000000000001'"
    );
    // Override the fallback fence, including its centre, for this store.
    await db.query(
      `insert into public.store_geofences (org_id,store_id,latitude,longitude,radius_m,enabled)
      values ($1,'40000000-0000-4000-8000-000000000001',41.89,-87.6324,20,false)`,
      [ORG_A_ID]
    );
    const configuredCheckIn = (lat: number) =>
      runAsAuthenticatedUser(FIONA_FIELD_ORG_A, () =>
        db.query(
          `select id from public.check_in_trip_stop($1,$2,'configured-test',$3,-87.6324,5,'captured_unverified','manual',clock_timestamp(),1000)`,
          [ORG_A_ID, FIONA_DRAFT_STOP, lat]
        )
      );
    await expect(configuredCheckIn(41.89)).rejects.toThrow(/no enabled geofence/);
    await db.query("update public.store_geofences set enabled=true where org_id=$1", [
      ORG_A_ID,
    ]);
    await expect(configuredCheckIn(41.8905)).rejects.toThrow(/outside/);
    let newVisitId = "";
    await runAsAuthenticatedUser(FIONA_FIELD_ORG_A, async () => {
      const checkInRes = await db.query<{
        id: string;
        status: string;
        check_in_location_status: string;
        checked_in_at: string | null;
        accepted_after_capture: boolean;
        geofence_radius_meters: number;
      }>(
        `select id, status, check_in_location_status, checked_in_at, geofence_radius_meters, checked_in_at > check_in_device_timestamp as accepted_after_capture
           from public.check_in_trip_stop($1, $2, 'idem-fiona-stop1', 41.89, -87.6324, 5, 'captured_unverified', 'manual', clock_timestamp() - interval '30 seconds')`,
        [ORG_A_ID, FIONA_DRAFT_STOP]
      );

      expect(checkInRes.rows[0]?.status).toBe("in_progress");
      expect(checkInRes.rows[0]?.check_in_location_status).toBe("captured_unverified");
      expect(checkInRes.rows[0]?.checked_in_at).toBeTruthy();
      expect(checkInRes.rows[0]?.geofence_radius_meters).toBe(20);
      expect(checkInRes.rows[0]?.accepted_after_capture).toBe(true);
      newVisitId = checkInRes.rows[0]?.id ?? "";

      // Parent trip `FIONA_DRAFT_TRIP` transitioned from `approved` to `in_progress` upon first stop check-in
      const fionaTripInProgress = await db.query<{ status: string }>(
        `select status from public.trips where id = $1`,
        [FIONA_DRAFT_TRIP]
      );
      expect(fionaTripInProgress.rows[0]?.status).toBe("in_progress");

      // Idempotent retry with the same key returns the exact same visit row
      const retryRes = await db.query<{ id: string }>(
        `select id from public.check_in_trip_stop($1, $2, 'idem-fiona-stop1', null, null, null, 'permission_denied')`,
        [ORG_A_ID, FIONA_DRAFT_STOP]
      );
      expect(retryRes.rows[0]?.id).toBe(newVisitId);
    });

    // Duplicate check-in with a different key is rejected with 23505
    await expect(
      runAsAuthenticatedUser(FIONA_FIELD_ORG_A, async () => {
        await db.query(
          `select id from public.check_in_trip_stop($1, $2, 'different-key', null, null, null, 'permission_denied')`,
          [ORG_A_ID, FIONA_DRAFT_STOP]
        );
      })
    ).rejects.toThrow(/Duplicate check-in/);

    // Cannot check out while seeded required checklist items remain incomplete
    await expect(
      runAsAuthenticatedUser(FIONA_FIELD_ORG_A, async () => {
        await db.query(
          `select * from public.check_out_visit($1, $2, 'Trying early checkout', 'idem-checkout-1')`,
          [ORG_A_ID, newVisitId]
        );
      })
    ).rejects.toThrow(/required checklist item\(s\) remain incomplete/);

    // Complete all required checklist items for `newVisitId`, then check out with unverified coordinates
    await runAsAuthenticatedUser(FIONA_FIELD_ORG_A, async () => {
      await db.query(
        `update public.visit_checklist_items
            set answer_value = 'true'::jsonb,
                completed_at = clock_timestamp(),
                completed_by = $1
          where visit_id = $2
            and required = true`,
        [FIONA_FIELD_ORG_A, newVisitId]
      );

      const checkedOut = await db.query<{
        id: string;
        status: string;
        check_out_location_status: string;
        check_out_accuracy_m: number;
      }>(
        `select id, status, check_out_location_status, check_out_accuracy_m
           from public.check_out_visit($1, $2, 'All required items done', 'idem-checkout-1', 41.8837, -87.6324, 11.2, 'captured_unverified')`,
        [ORG_A_ID, newVisitId]
      );

      expect(checkedOut.rows[0]).toEqual({
        id: newVisitId,
        status: "submitted",
        check_out_location_status: "captured_unverified",
        check_out_accuracy_m: 11.2,
      });

      // Because `FIONA_DRAFT_STOP` was the only planned stop on `FIONA_DRAFT_TRIP`,
      // checking it out automatically transitions `FIONA_DRAFT_TRIP` to `completed`
      const fionaTripCompleted = await db.query<{ status: string }>(
        `select status from public.trips where id = $1`,
        [FIONA_DRAFT_TRIP]
      );
      expect(fionaTripCompleted.rows[0]?.status).toBe("completed");
    });
  });

  it("enforces visit_ai_report_drafts RLS, provenance immutability, and human review invariants in PostgreSQL", async () => {
    let draftId = "";

    // 1. Fiona (visit owner) inserts an AI report draft for FIONA_VISIT_ID
    await runAsAuthenticatedUser(FIONA_FIELD_ORG_A, async () => {
      const inserted = await db.query<{
        id: string;
        review_status: string;
        created_by: string;
      }>(
        `insert into public.visit_ai_report_drafts (
           organization_id,
           visit_id,
           model_name,
           model_version,
           prompt_template_version,
           summary,
           source_record_ids,
           created_by
         ) values (
           $1,
           $2,
           'gpt-4o-mini',
           'gpt-4o-mini-2024-07-18',
           'fieldtrack-visit-report-v1',
           'Initial AI-generated store visit draft summary.',
           jsonb_build_object('visit_id', $2::uuid::text, 'checklist_item_ids', '[]'::jsonb, 'evidence_ids', '[]'::jsonb),
           $3
         ) returning id, review_status, created_by`,
        [ORG_A_ID, FIONA_VISIT_ID, FIONA_FIELD_ORG_A]
      );

      expect(inserted.rows[0]?.review_status).toBe("pending_review");
      expect(inserted.rows[0]?.created_by).toBe(FIONA_FIELD_ORG_A);
      draftId = inserted.rows[0]?.id ?? "";
    });

    // 2. Cross-org manager (Brenda in Org B) cannot read Org A's AI report draft
    await runAsAuthenticatedUser(BRENDA_MANAGER_ORG_B, async () => {
      const crossOrgRead = await db.query(
        `select id from public.visit_ai_report_drafts where id = $1`,
        [draftId]
      );
      expect(crossOrgRead.rows).toHaveLength(0);
    });

    // 3. Provenance fields (`model_name`, `source_record_ids`, `created_by`) cannot be mutated on update
    await expect(
      runAsAuthenticatedUser(MARCUS_MANAGER_ORG_A, async () => {
        await db.query(
          `update public.visit_ai_report_drafts set model_name = 'tampered-model' where id = $1`,
          [draftId]
        );
      })
    ).rejects.toThrow(/provenance fields.*are immutable/i);

    // 4. Manager Marcus edits the summary and approves the draft (`review_status = 'approved'`), automatically stamping `reviewed_by` and `reviewed_at`
    await runAsAuthenticatedUser(MARCUS_MANAGER_ORG_A, async () => {
      const reviewed = await db.query<{
        review_status: string;
        reviewed_by: string;
        reviewed_at: string | null;
      }>(
        `update public.visit_ai_report_drafts
            set review_status = 'approved',
                summary = 'Human-reviewed and approved summary.',
                review_note = 'Verified against checklist.'
          where id = $1
          returning review_status, reviewed_by, reviewed_at`,
        [draftId]
      );

      expect(reviewed.rows[0]?.review_status).toBe("approved");
      expect(reviewed.rows[0]?.reviewed_by).toBe(MARCUS_MANAGER_ORG_A);
      expect(reviewed.rows[0]?.reviewed_at).toBeTruthy();
    });
  });

  it("enforces idempotent mark_in_app_notification_read RPC and per-user/per-tenant RLS on in_app_notification_reads", async () => {
    const SEEDED_SUBMITTED_AUDIT_EVENT = "a0000000-0000-4000-8000-000000000001";

    // 1. Marcus marks the committed submission audit event as read twice; both calls succeed idempotently
    await runAsAuthenticatedUser(MARCUS_MANAGER_ORG_A, async () => {
      const firstRead = await db.query<{ read_at: string }>(
        `select read_at from public.mark_in_app_notification_read($1, $2)`,
        [ORG_A_ID, SEEDED_SUBMITTED_AUDIT_EVENT]
      );
      const secondRead = await db.query<{ read_at: string }>(
        `select read_at from public.mark_in_app_notification_read($1, $2)`,
        [ORG_A_ID, SEEDED_SUBMITTED_AUDIT_EVENT]
      );

      expect(firstRead.rows[0]?.read_at).toBeTruthy();
      expect(secondRead.rows[0]?.read_at).toEqual(firstRead.rows[0]?.read_at);
    });

    // 2. Fiona cannot see Marcus's personal notification read receipt due to `user_id = auth.uid()` RLS
    await runAsAuthenticatedUser(FIONA_FIELD_ORG_A, async () => {
      const fionaReads = await db.query(
        `select * from public.in_app_notification_reads where audit_event_id = $1`,
        [SEEDED_SUBMITTED_AUDIT_EVENT]
      );
      expect(fionaReads.rows).toHaveLength(0);
    });

    // 3. Cross-org manager (Brenda in Org B) is rejected when calling mark_in_app_notification_read for Org A
    await expect(
      runAsAuthenticatedUser(BRENDA_MANAGER_ORG_B, async () => {
        await db.query(`select * from public.mark_in_app_notification_read($1, $2)`, [
          ORG_A_ID,
          SEEDED_SUBMITTED_AUDIT_EVENT,
        ]);
      })
    ).rejects.toThrow(/Active organization membership required/i);
  });

  it("[SEC-002] prevents employees from self-reviewing visits and locks submitted visit telemetry", async () => {
    // Fiona's visit was submitted in an earlier test; she cannot mark it reviewed (RLS blocks the row)
    await runAsAuthenticatedUser(FIONA_FIELD_ORG_A, async () => {
      const res = await db.query(
        `update public.visits set status = 'reviewed' where id = $1 returning id`,
        [FIONA_VISIT_ID]
      );
      expect(res.rows).toHaveLength(0);
    });

    // Even bypassing RLS, submitted visit notes are immutable during review
    await expect(
      db.query(
        `update public.visits set notes = 'tampered', status = 'reviewed' where id = $1`,
        [FIONA_VISIT_ID]
      )
    ).rejects.toThrow(/immutable during review/);

    // A manager can review it
    await runAsAuthenticatedUser(MARCUS_MANAGER_ORG_A, async () => {
      const res = await db.query<{ status: string }>(
        `update public.visits set status = 'reviewed' where id = $1 returning status`,
        [FIONA_VISIT_ID]
      );
      expect(res.rows[0]?.status).toBe("reviewed");
    });
  });

  it("[SEC-003] blocks direct edits to planned stops on non-editable trips", async () => {
    await expect(
      db.query(`update public.trip_stops set sequence_number = 42 where trip_id = $1`, [
        FIONA_DRAFT_TRIP,
      ])
    ).rejects.toThrow(/cannot be modified while trip is in/);

    await runAsAuthenticatedUser(FIONA_FIELD_ORG_A, async () => {
      const res = await db.query(
        `update public.trip_stops set sequence_number = 43 where trip_id = $1 returning id`,
        [FIONA_DRAFT_TRIP]
      );
      expect(res.rows).toHaveLength(0);
    });
  });

  it("[SEC-005] prevents authenticated users from changing profile email directly", async () => {
    await expect(
      runAsAuthenticatedUser(FIONA_FIELD_ORG_A, async () => {
        await db.query(
          `update public.profiles set email = 'spoof@example.com' where id = $1`,
          [FIONA_FIELD_ORG_A]
        );
      })
    ).rejects.toThrow(/cannot be modified directly/);

    await runAsAuthenticatedUser(FIONA_FIELD_ORG_A, async () => {
      const res = await db.query(
        `update public.profiles set full_name = 'Fiona Field' where id = $1 returning id`,
        [FIONA_FIELD_ORG_A]
      );
      expect(res.rows).toHaveLength(1);
    });
  });

  it("[SEC-007] caps organizations created per account", async () => {
    const SPAMMER = "10000000-0000-4000-8000-000000000099";
    await db.query(
      `insert into auth.users (id, email) values ($1, 'spammer@example.com')`,
      [SPAMMER]
    );
    await runAsAuthenticatedUser(SPAMMER, async () => {
      for (let i = 0; i < 10; i += 1) {
        await db.query(
          `select id
           from public.create_organization_with_company_profile($1, $2, $3, $4, $5, $6, $7)`,
          [`Spam Org ${i}`, `spam-org-${i}`, "Retail", "1-10", "India", null, null]
        );
      }
    });
    await expect(
      runAsAuthenticatedUser(SPAMMER, async () => {
        await db.query(
          `select id
           from public.create_organization_with_company_profile(
             'Spam Org X',
             'spam-org-x',
             'Retail',
             '1-10',
             'India',
             null,
             null
           )`
        );
      })
    ).rejects.toThrow(/creation limit/);
  });

  it("[RATE] consume_rate_limit enforces limits, bounds inputs, and denies direct table access", async () => {
    await runAsAuthenticatedUser(FIONA_FIELD_ORG_A, async () => {
      const results: boolean[] = [];
      for (let i = 0; i < 4; i += 1) {
        const r = await db.query<{ allowed: boolean }>(
          `select public.consume_rate_limit('ai_draft', 'user:test-limit', 3, 3600) as allowed`
        );
        results.push(r.rows[0]?.allowed ?? false);
      }
      expect(results).toEqual([true, true, true, false]);

      const other = await db.query<{ allowed: boolean }>(
        `select public.consume_rate_limit('ai_draft', 'user:other', 3, 3600) as allowed`
      );
      expect(other.rows[0]?.allowed).toBe(true);

      // Supabase grants table privileges to client roles by default, so RLS with NO policies is the
      // control: buckets are invisible and cannot be written directly.
      const visible = await db.query(`select * from public.rate_limit_buckets`);
      expect(visible.rows).toHaveLength(0);
      await expect(
        db.query(
          `insert into public.rate_limit_buckets (scope, subject_hash, window_start, hit_count) values ('upload', 'x', now(), 0)`
        )
      ).rejects.toThrow(/row-level security/);
    });

    await expect(
      runAsAuthenticatedUser(FIONA_FIELD_ORG_A, async () => {
        await db.query(`select public.consume_rate_limit('made_up_scope', 'x', 3, 60)`);
      })
    ).rejects.toThrow(/Unknown rate limit scope/);

    await expect(
      runAsAuthenticatedUser(FIONA_FIELD_ORG_A, async () => {
        await db.query(`select public.consume_rate_limit('upload', 'x', 100000, 60)`);
      })
    ).rejects.toThrow(/Invalid rate limit parameters/);
  });

  it("[PHASE-11] visit_geofence_events enforces RLS, append-only immutability, same-org composite FKs, and idempotency", async () => {
    const APPROVED_TRIP_A = "50000000-0000-4000-8000-000000000004";
    const STOP_A = "60000000-0000-4000-8000-000000000003";
    const STORE_A = "40000000-0000-4000-8000-000000000002";

    // 1. Fiona inserts a valid geofence event for her stop in Org A
    await runAsAuthenticatedUser(FIONA_FIELD_ORG_A, async () => {
      const inserted = await db.query<{ id: string; status: string }>(
        `insert into public.visit_geofence_events (
          organization_id, trip_id, trip_stop_id, store_id, employee_user_id,
          event_type, client_event_id, device_recorded_at, latitude, longitude,
          accuracy_meters, geofence_radius_meters, dwell_time_seconds, status
        ) values ($1, $2, $3, $4, $5, 'geofence_entry', 'pglite-evt-001', now(), 41.8975, -87.6196, 12.0, 120, 45, 'processed')
        returning id, status`,
        [ORG_A_ID, APPROVED_TRIP_A, STOP_A, STORE_A, FIONA_FIELD_ORG_A]
      );
      expect(inserted.rows).toHaveLength(1);
      expect(inserted.rows[0]?.status).toBe("processed");
    });

    // 2. Duplicate (organization_id, client_event_id) is rejected by unique index
    await expect(
      runAsAuthenticatedUser(FIONA_FIELD_ORG_A, async () => {
        await db.query(
          `insert into public.visit_geofence_events (
            organization_id, trip_id, trip_stop_id, store_id, employee_user_id,
            event_type, client_event_id, device_recorded_at, latitude, longitude,
            geofence_radius_meters, status
          ) values ($1, $2, $3, $4, $5, 'geofence_entry', 'pglite-evt-001', now(), 41.8975, -87.6196, 120, 'processed')`,
          [ORG_A_ID, APPROVED_TRIP_A, STOP_A, STORE_A, FIONA_FIELD_ORG_A]
        );
      })
    ).rejects.toThrow(/idx_visit_geofence_events_idempotency/);

    // 3. Cross-org store reference is rejected by composite foreign key
    await expect(
      runAsAuthenticatedUser(FIONA_FIELD_ORG_A, async () => {
        await db.query(
          `insert into public.visit_geofence_events (
            organization_id, trip_id, trip_stop_id, store_id, employee_user_id,
            event_type, client_event_id, device_recorded_at, latitude, longitude,
            geofence_radius_meters, status
          ) values ($1, $2, $3, $4, $5, 'geofence_entry', 'pglite-evt-cross-org', now(), 41.8975, -87.6196, 120, 'processed')`,
          [ORG_A_ID, APPROVED_TRIP_A, STOP_A, STORE_ORG_B, FIONA_FIELD_ORG_A]
        );
      })
    ).rejects.toThrow(/visit_geofence_events_same_org_store_fk/);

    // 4. Append-only immutability trigger rejects UPDATE and DELETE
    await expect(
      db.query(
        `update public.visit_geofence_events set status = 'rejected' where client_event_id = 'pglite-evt-001'`
      )
    ).rejects.toThrow(/visit_geofence_events is append-only/);

    await expect(
      db.query(
        `delete from public.visit_geofence_events where client_event_id = 'pglite-evt-001'`
      )
    ).rejects.toThrow(/visit_geofence_events is append-only/);

    // 5. Cross-tenant RLS isolation: Org B manager sees 0 geofence events from Org A
    await runAsAuthenticatedUser(BRENDA_MANAGER_ORG_B, async () => {
      const rows = await db.query(
        `select id from public.visit_geofence_events where organization_id = $1`,
        [ORG_A_ID]
      );
      expect(rows.rows).toHaveLength(0);
    });

    // 6. Visit lifecycle trigger protects check_in_source immutability on UPDATE
    await expect(
      db.query(
        `update public.visits set check_in_source = 'automatic_geofence' where id = $1`,
        [FIONA_VISIT_ID]
      )
    ).rejects.toThrow(
      /Visit check-in telemetry, source, and idempotency key are immutable/
    );
  });

  it("[RELEASE] post-release verification SQL passes on the fully migrated schema and detects an RLS gap", async () => {
    const verification = fs.readFileSync(
      path.resolve(process.cwd(), "supabase/verification/post-release.sql"),
      "utf8"
    );
    const ok = await db.exec(verification);
    expect(ok).toBeTruthy();

    await db.exec(`create table public.__verify_probe (id int);`);
    await expect(db.exec(verification)).rejects.toThrow(
      /Tables without enabled\+forced RLS: __verify_probe/
    );
    await db.exec(`drop table public.__verify_probe;`);

    await db.exec("begin");
    try {
      await db.exec(
        "alter table public.trip_follow_ups disable trigger notify_follow_up_assignment"
      );
      await expect(db.exec(verification)).rejects.toThrow(
        "Required review workflow triggers must be enabled"
      );
    } finally {
      await db.exec("rollback");
    }
  });

  it("serializes invitation replacement and leaves only the newest pending record", async () => {
    const firstHash = "c".repeat(64);
    const secondHash = "d".repeat(64);
    let replacementOrgId = "";

    await runAsAuthenticatedUser(ALICE_ADMIN_ORG_A, async () => {
      const created = await db.query<{ id: string }>(
        `select id
           from public.create_organization_with_company_profile(
             'Invitation Replacement Test',
             'invitation-replacement-test',
             'Retail',
             '1-10',
             'India',
             null,
             null
           )`
      );
      replacementOrgId = created.rows[0]?.id ?? "";
    });

    await runAsAuthenticatedUser(ALICE_ADMIN_ORG_A, async () => {
      await db.query(
        `select * from public.create_organization_invitation($1, $2, $3, $4, now() + interval '48 hours', null)`,
        [replacementOrgId, "replacement-invitee@acme.local", "manager", firstHash]
      );
      await db.query(
        `select * from public.create_organization_invitation($1, $2, $3, $4, now() + interval '48 hours', null)`,
        [replacementOrgId, "replacement-invitee@acme.local", "field_employee", secondHash]
      );
    });

    const records = await db.query<{ token_hash: string; status: string }>(
      `select token_hash, status
         from public.organization_invitations
        where organization_id = $1
          and invited_email = $2
        order by created_at asc`,
      [replacementOrgId, "replacement-invitee@acme.local"]
    );

    expect(records.rows).toEqual([
      { token_hash: firstHash, status: "revoked" },
      { token_hash: secondHash, status: "pending" },
    ]);
  });
  it("enforces assignment through manager closure and releases cancelled visits", async () => {
    const employee = IVAN_INVITED_ORG_A;
    const manager = MARCUS_MANAGER_ORG_A;
    const org = ORG_A_ID;
    await db.query(
      "update organization_members set status='active' where organization_id=$1 and user_id=$2",
      [org, employee]
    );
    const plan = {
      title: "Lifecycle fixture",
      startDate: "2026-12-12",
      endDate: "2026-12-13",
      startLocation: "Mumbai",
      destinationCity: "Pune",
      stops: [{ storeId: "40000000-0000-4000-8000-000000000001" }],
    };
    const assign = async () =>
      (
        await runAsAuthenticatedUser(manager, () =>
          db.query<{ id: string }>("select assign_trip($1,$2,$3) id", [
            org,
            employee,
            plan,
          ])
        )
      ).rows[0]?.id ?? "";
    async function state(tripId: string) {
      return (
        (
          await db.query<{ status: string; updated_at: string }>(
            "select status, updated_at::text from trips where id=$1",
            [tripId]
          )
        ).rows[0] ?? { status: "", updated_at: "" }
      );
    }
    async function advance(
      tripId: string,
      actor: string,
      action: string,
      note?: string,
      patch?: object
    ) {
      const { updated_at } = await state(tripId);
      return runAsAuthenticatedUser(actor, () =>
        db.query("select (advance_assigned_trip($1,$2,$3,$4,$5,$6)).status", [
          org,
          tripId,
          action,
          updated_at,
          note ?? null,
          patch ?? null,
        ])
      );
    }
    const deviceCheckInAt = "2026-12-12T09:30:00.000Z";
    async function checkIn(tripId: string) {
      const {
        rows: [stop],
      } = await db.query<{ id: string }>("select id from trip_stops where trip_id=$1", [
        tripId,
      ]);
      return (
        (
          await runAsAuthenticatedUser(employee, () =>
            db.query<{ id: string; verification_status: string }>(
              "select id,verification_status from check_in_trip_stop(p_org_id=>$1,p_trip_stop_id=>$2,p_verification_notes=>'Offline GPS expired',p_device_timestamp=>$3,p_idempotency_key=>$4)",
              [org, stop?.id ?? "", deviceCheckInAt, `checkin:${stop?.id}`]
            )
          )
        ).rows[0] ?? { id: "", verification_status: "" }
      );
    }
    const startSharing = (tripId: string) =>
      runAsAuthenticatedUser(employee, () =>
        db.query(
          "insert into trip_tracking_sessions(org_id,trip_id,employee_id) values ($1,$2,$3)",
          [org, tripId, employee]
        )
      );
    const cancelledId = await assign();
    await advance(cancelledId, employee, "start");
    const abandoned = await checkIn(cancelledId);
    await startSharing(cancelledId);
    await expect(advance(cancelledId, manager, "cancel")).rejects.toMatchObject({
      code: "22023",
    });
    await advance(cancelledId, manager, "cancel", "Customer cancelled");
    expect((await state(cancelledId)).status).toBe("cancelled");
    expect(
      (await db.query("select abandoned_at from visits where id=$1", [abandoned.id]))
        .rows[0]
    ).toMatchObject({ abandoned_at: expect.anything() });

    const publish = (actor: string, label: string, expected: string | null = null) =>
      runAsAuthenticatedUser(actor, () =>
        db.query<{ revision: string }>(
          "select revision from public.save_visit_checklist_template($1,$2,$3::jsonb)",
          [
            org,
            expected,
            JSON.stringify([{ label, answerType: "boolean", required: true }]),
          ]
        )
      );
    await expect(publish(employee, "Unauthorized")).rejects.toMatchObject({
      code: "42501",
    });
    const published = await publish(manager, "Confirm store visit");
    const revision = published.rows[0]?.revision;
    if (!revision) throw new Error("Checklist publication failed");

    const tripId = await assign();
    await expect(advance(tripId, manager, "start")).rejects.toMatchObject({
      code: "42501",
    });
    await expect(
      advance(tripId, ALICE_ADMIN_ORG_A, "edit", undefined, plan)
    ).rejects.toMatchObject({ code: "42501" });
    await advance(tripId, manager, "edit", undefined, {
      ...plan,
      title: "Updated fixture",
    });
    await advance(tripId, employee, "start");
    await expect(advance(tripId, employee, "submit")).rejects.toMatchObject({
      code: "40001",
    });
    const {
      rows: [stop],
    } = await db.query<{ id: string }>("select id from trip_stops where trip_id=$1", [
      tripId,
    ]);
    await advance(tripId, manager, "update_active", "Updated arrival time", {
      stopId: stop?.id ?? "",
      plannedAt: "2026-12-12T10:00:00Z",
    });
    const preview = () =>
      db.query<{ checklist: unknown }>(
        "select public.preview_assigned_visit_checklist($1,$2) as checklist",
        [org, tripId]
      );
    expect((await runAsAuthenticatedUser(employee, preview)).rows[0]?.checklist).toEqual([
      {
        questionKey: revision.replaceAll("-", "") + "_1",
        label: "Confirm store visit",
        answerType: "boolean",
        required: true,
      },
    ]);
    expect(
      (await runAsAuthenticatedUser(BRENDA_MANAGER_ORG_B, preview)).rows[0]?.checklist
    ).toBeNull();
    const visit = await checkIn(tripId);
    expect(visit.verification_status).toBe("pending_review");
    expect((await checkIn(tripId)).id).toBe(visit.id);
    await expect(publish(manager, "Stale edit")).rejects.toMatchObject({ code: "40001" });
    await publish(manager, "Confirm inventory count", revision);
    const checklist = await db.query(
      "select question_key, label, required from public.visit_checklist_items where visit_id=$1",
      [visit.id]
    );
    expect(checklist.rows).toEqual([
      {
        question_key: revision.replaceAll("-", "") + "_1",
        label: "Confirm store visit",
        required: true,
      },
    ]);
    await expect(
      runAsAuthenticatedUser(employee, () =>
        db.query(
          "update public.visit_checklist_items set required=false where visit_id=$1",
          [visit.id]
        )
      )
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      runAsAuthenticatedUser(employee, () =>
        db.query("select public.check_out_visit($1,$2)", [org, visit.id])
      )
    ).rejects.toMatchObject({ code: "22023" });

    for (const invalidAnswer of [null, "true"]) {
      await expect(
        runAsAuthenticatedUser(employee, () =>
          db.query(
            "update public.visit_checklist_items set answer_value=$2::jsonb,completed_at=now(),completed_by=$3 where visit_id=$1",
            [visit.id, JSON.stringify(invalidAnswer), employee]
          )
        )
      ).rejects.toMatchObject({ code: "22023" });
    }
    const timestamps = await db.query<{ original: boolean; separate: boolean }>(
      "select check_in_device_timestamp=$2::timestamptz as original, checked_in_at<>check_in_device_timestamp as separate from visits where id=$1",
      [visit.id, deviceCheckInAt]
    );
    expect(timestamps.rows).toEqual([{ original: true, separate: true }]);
    await db.query(
      "update visit_checklist_items set answer_value='true'::jsonb,completed_at=now(),completed_by=$2 where visit_id=$1 and required",
      [visit.id, employee]
    );
    await runAsAuthenticatedUser(employee, () =>
      db.query(
        "select check_out_visit(p_org_id=>$1,p_visit_id=>$2,p_verification_status=>'verified')",
        [org, visit.id]
      )
    );
    expect((await state(tripId)).status).toBe("in_progress");
    const path = `${org}/${visit.id}/fixture.jpg`;
    await runAsAuthenticatedUser(employee, () =>
      db.query(
        "insert into visit_evidence(organization_id,visit_id,storage_path,file_type,file_size,uploaded_by) values ($1,$2,$3,'image/jpeg',10,$4)",
        [org, visit.id, path, employee]
      )
    );
    await expect(advance(tripId, employee, "submit")).rejects.toMatchObject({
      code: "40001",
    });
    await db.query(
      "insert into storage.objects(bucket_id,name) values ('visit-evidence',$1)",
      [path]
    );

    const saveReviewItem = (actor: string, input: Record<string, unknown>) =>
      runAsAuthenticatedUser(actor, () =>
        db.query<{ id: string }>(
          "select public.record_trip_review_item($1,$2,$3) as id",
          [org, tripId, input]
        )
      );
    const expenseInput = {
      action: "submit_expense",
      visitId: visit.id,
      amountMinor: 34000,
      currency: "INR",
      category: "transport",
    };
    const receipt = await db.query<{ id: string }>(
      "select id from public.visit_evidence where storage_path=$1",
      [path]
    );
    const receiptId = receipt.rows[0]?.id;
    if (!receiptId) throw new Error("Receipt fixture missing");
    const expenseResult = await saveReviewItem(employee, { ...expenseInput, receiptId });
    const expenseId = expenseResult.rows[0]?.id;
    if (!expenseId) throw new Error("Expense creation failed");
    await expect(
      saveReviewItem(employee, { ...expenseInput, receiptId })
    ).rejects.toMatchObject({ code: "23505" });
    const followUpResult = await saveReviewItem(employee, {
      action: "create_follow_up",
      visitId: visit.id,
      description: "Confirm the display",
      dueDate: "2026-12-20",
    });
    const followUpId = followUpResult.rows[0]?.id;
    expect(followUpId).toBeTruthy();
    const readFollowUpNotice = () =>
      db.query(
        "select follow_up_id from public.follow_up_notifications where follow_up_id=$1",
        [followUpId]
      );
    expect((await runAsAuthenticatedUser(employee, readFollowUpNotice)).rows).toEqual([
      { follow_up_id: followUpId },
    ]);
    expect((await runAsAuthenticatedUser(manager, readFollowUpNotice)).rows).toEqual([]);
    expect(
      (await runAsAuthenticatedUser(BRENDA_MANAGER_ORG_B, readFollowUpNotice)).rows
    ).toEqual([]);

    await expect(
      saveReviewItem(BRENDA_MANAGER_ORG_B, {
        action: "resolve_follow_up",
        id: followUpId,
      })
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      saveReviewItem(manager, {
        action: "reassign_follow_up",
        id: followUpId,
        ownerId: ALICE_ADMIN_ORG_A,
      })
    ).rejects.toMatchObject({ code: "42501" });
    await saveReviewItem(manager, { action: "resolve_follow_up", id: followUpId });
    expect((await runAsAuthenticatedUser(employee, readFollowUpNotice)).rows).toEqual([]);

    expect(
      (
        await db.query("select resolved_by from public.trip_follow_ups where id=$1", [
          followUpId,
        ])
      ).rows
    ).toEqual([{ resolved_by: manager }]);
    const expenseRevision = async () =>
      (
        await db.query<{ revision: string }>(
          "select revision from public.trip_expenses where id=$1",
          [expenseId]
        )
      ).rows[0]?.revision;
    const firstRevision = await expenseRevision();
    await expect(
      saveReviewItem(employee, {
        action: "approve_expense",
        id: expenseId,
        expectedRevision: firstRevision,
      })
    ).rejects.toMatchObject({ code: "42501" });
    await saveReviewItem(manager, {
      action: "request_expense_correction",
      id: expenseId,
      expectedRevision: firstRevision,
      note: "Please correct amount",
    });
    expect(
      (
        await runAsAuthenticatedUser(BRENDA_MANAGER_ORG_B, () =>
          db.query("select id from public.trip_expenses where id=$1", [expenseId])
        )
      ).rows
    ).toEqual([]);

    await startSharing(tripId);
    await runAsAuthenticatedUser(employee, () =>
      db.query("select assigned_trip_work_location($1,$2,19.0,73.0)", [org, tripId])
    );
    const readPoint = () =>
      db.query<{ point: unknown }>("select assigned_trip_work_location($1,$2) point", [
        org,
        tripId,
      ]);
    await expect(
      runAsAuthenticatedUser(ALICE_ADMIN_ORG_A, readPoint)
    ).rejects.toMatchObject({ code: "42501" });
    expect(
      (await runAsAuthenticatedUser(manager, readPoint)).rows[0]?.point
    ).toMatchObject({ latitude: 19, longitude: 73 });
    await advance(tripId, employee, "submit");
    expect((await state(tripId)).status).toBe("submitted_for_review");
    expect((await runAsAuthenticatedUser(manager, readPoint)).rows[0]?.point).toBeNull();
    expect((await db.query("select * from assigned_trip_shared_locations")).rows).toEqual(
      []
    );
    expect(
      (
        await db.query(
          "select status from trip_tracking_sessions where trip_id in ($1,$2) order by trip_id",
          [tripId, cancelledId]
        )
      ).rows
    ).toEqual([{ status: "stopped" }, { status: "stopped" }]);
    await advance(tripId, manager, "request_corrections", "Explain manual arrival");
    await advance(tripId, employee, "resubmit", "Device permission was unavailable");
    await expect(advance(tripId, manager, "close")).rejects.toMatchObject({
      code: "22023",
    });
    await advance(
      tripId,
      manager,
      "close",
      "Reviewed the unverified visit against its evidence"
    );
    expect((await state(tripId)).status).toBe("closed");
    const replacementId = "90000000-0000-4000-8000-000000000003";
    const replacementPath = `expense-receipts/${org}/${expenseId}/${replacementId}`;
    const canUploadReplacement = () =>
      db.query("select public.can_upload_expense_replacement($1) as allowed", [
        replacementPath,
      ]);
    expect((await runAsAuthenticatedUser(employee, canUploadReplacement)).rows).toEqual([
      { allowed: true },
    ]);
    expect((await runAsAuthenticatedUser(manager, canUploadReplacement)).rows).toEqual([
      { allowed: false },
    ]);
    await db.query(
      "insert into storage.objects(bucket_id,name) values ('visit-evidence',$1)",
      [replacementPath]
    );
    await saveReviewItem(employee, {
      action: "resubmit_expense",
      id: expenseId,
      expectedRevision: await expenseRevision(),
      replacementId,
      amountMinor: 32000,
      currency: "INR",
      category: "transport",
    });
    await expect(
      saveReviewItem(manager, {
        action: "approve_expense",
        id: expenseId,
        expectedRevision: firstRevision,
      })
    ).rejects.toMatchObject({ code: "40001" });
    await saveReviewItem(manager, {
      action: "approve_expense",
      id: expenseId,
      expectedRevision: await expenseRevision(),
    });
    expect(
      (
        await db.query(
          "select amount_minor, status, replacement_path, jsonb_array_length(history) as decisions from public.trip_expenses where id=$1",
          [expenseId]
        )
      ).rows
    ).toEqual([
      {
        amount_minor: 32000,
        status: "approved",
        replacement_path: replacementPath,
        decisions: 3,
      },
    ]);
    expect((await state(tripId)).status).toBe("closed");

    await expect(
      advance(tripId, manager, "cancel", "Already closed")
    ).rejects.toMatchObject({ code: "40001" });
  });
});
