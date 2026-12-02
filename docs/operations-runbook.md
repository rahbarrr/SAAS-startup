# FieldTrack Operations Runbook: Backup, Restore & Incident Response

The isolated release check recovered one private visit photo from a disk backup into a fresh private bucket. A signed download matched the original SHA-256 digest and content type. [Recovery drill](https://github.com/rahbarrr/SAAS-startup/actions/runs/46288836299)

The fresh-project drill restored application tables, user accounts and sign-in identities into a second migrated local Supabase project. The employee signed in, retrieved the submitted visit and its private photo, and remained restricted from the administrator audit API. The recovered photo matched the original SHA-256 digest. Hosted backup recovery, external service settings and recovery time at production volume remain unverified. [Fresh-project restore](https://github.com/rahbarrr/SAAS-startup/actions/runs/46366457359)

## 1. Backup & restore

| Item | Procedure | Owner action required |
|---|---|---|
| Postgres data | Enable Supabase daily backups; enable Point-in-Time Recovery (PITR) on production (paid plan). | Confirm plan/PITR in dashboard. |
| Storage (`visit-evidence`) | Supabase DB backups do **not** include storage objects. Schedule a periodic export of the bucket to separate private object storage. | Choose destination; not automated yet. |
| Migrations | `supabase/migrations/` in Git is the schema source of truth. | None. |
| Secrets | Held in the hosting provider / Supabase secret stores, never in Git. | Keep an access-controlled inventory. |

**Restore drill (run before launch, then quarterly):**
1. Restore the latest backup/PITR point into a *new* Supabase project (never over production).
2. Apply any migrations newer than the backup; run `npm test` against the schema.
3. Verify: row counts for `organizations`, `trips`, `visits`, `trip_audit_events`; spot-check RLS as a
   non-admin user; fetch one evidence object via a signed URL.
4. Record time-to-restore and data-loss window (RPO/RTO) here.

Targets (proposed, unvalidated): RPO ≤ 24h without PITR (minutes with PITR); RTO ≤ 4h.

## 2. Incident response basics

**Severity:** SEV1 = confirmed cross-tenant data exposure, credential leak, or data loss.
SEV2 = auth/role bypass without confirmed exploitation. SEV3 = other security bug.

**Steps:**
1. **Detect & triage**: record time, reporter, affected tenants, suspected data classes.
2. **Contain**: disable affected feature (e.g. set `ai_report_drafts_enabled = false`, suspend an organization via `organizations.status`), revoke sessions, rotate exposed keys.
3. **Rotate secrets** if exposure is possible: Supabase service-role/anon keys & JWT secret, `OPENAI_API_KEY`, any hosting tokens. Redeploy.
4. **Investigate**: review `trip_audit_events` (append-only), Supabase Auth/API/Postgres logs, hosting logs.
5. **Remediate**: fix, add a regression test, ship via migration/PR.
6. **Notify**: affected customers and regulators **as required by applicable law and contracts**. Deadlines
   and thresholds vary by jurisdiction. Obtain legal advice; do not assume.
7. **Post-incident review**: timeline, root cause, follow-ups, within 5 business days.

## 3. Known gaps (tracked)
- No rate limiting on auth, invitations, uploads, AI drafts (per-user).
- No automated storage backup or restore drill yet.
- No application access-log table for manager views of employee data.
- Retention/deletion policy for visits, evidence and audit events undefined (legal input needed).

## 4. Publish an Android release

The homepage and dashboard use the same download route. The route checks for an
active workspace before streaming the signed Android APK from the private
`fieldtrack-mobile-releases` Vercel Blob store. The store is connected to the
production project through Vercel's short-lived project identity.

The V3 release file is `FieldTrack-Android-121d857-release.apk`. Its SHA-256 is
`7248f4a7e0de43b59cdcdb5f5bf208c9288d1952d2b851632f2c6579923df280`.
The V3 and previous builds share the `com.fieldtrack.mobile` package, Android
version code 1, supported ABIs, and the production signer. An in-place emulator
install over the previous build preserved the package installation and launched V3.

1. Build with the existing FieldTrack Android release key. Verify the APK
   signature and start the app on a clean Android device or emulator.
2. Upload under a new versioned filename in the private release store. Read the
   file back with authorized store access, compare its SHA-256, and confirm
   the direct Blob URL rejects an anonymous request.
3. Set `FIELDTRACK_ANDROID_APK_STORAGE=vercel` and
   `FIELDTRACK_ANDROID_APK_FILENAME` to the uploaded filename in production.
   Keep `FIELDTRACK_ANDROID_DOWNLOAD_ENABLED=true` and redeploy `main`.
4. Open the homepage signed out, select **Download Android APK**, and check the
   sign-in redirect. Sign in with an authorized test member, complete the
   download, and compare its SHA-256 with the release file.

To roll back, set `FIELDTRACK_ANDROID_APK_FILENAME` to a verified previous build
in the same store and redeploy. The previous signed build is
`FieldTrack-Android-bca691e-release.apk`. To pause the download, set
`FIELDTRACK_ANDROID_DOWNLOAD_ENABLED=false` and redeploy. The original test
APK remains in Supabase Storage. Users moving from that APK to the release
must sync pending work before uninstalling the test app because the signing
key changed.

For iPhone distribution, first configure Apple Developer signing for
`com.fieldtrack.mobile`. Build and publish through TestFlight, then set
`FIELDTRACK_IOS_TESTFLIGHT_URL` to the verified Apple invitation link and
redeploy `main`.

## 5. Verify notifications before enabling a provider

The [production health endpoint](https://saas-startup1.vercel.app/api/health)
reports invitation email, digest email, scheduler authentication, VAPID keys
and Expo access-token configuration separately. A configured value indicates
credential presence. Confirm actual delivery with an authorized test recipient
before enabling delivery to a wider audience.

- **In-app** uses the signed-in workspace inbox and read state.
- **Android remote push** requires Firebase configuration for
  `com.fieldtrack.mobile`, matching FCM v1 credentials registered with the
  Expo project, a server-only `EXPO_PUSH_ACCESS_TOKEN`, and an APK compiled
  with `EXPO_PUBLIC_WORKSPACE_PUSH_ENABLED=true`. Verify opt-in, receipt,
  tap-to-open and opt-out on a real device.
- **Browser push** currently has subscription and payload logic and an
  unavailable sender. VAPID keys alone do not enable delivery.
- **Manager email digest** requires `NOTIFICATION_EMAIL_PROVIDER=resend`,
  the verified sender and a restricted scheduler credential. Verify provider
  acceptance and actual delivery using the configured test recipient.
- **Physical Android geofencing** uses the
  [device checklist](redesign-evidence/rc/Staging-and-Android.md#install-and-test-on-a-physical-android-phone).
  Record Android version, APK hash, permission mode, arrival and exit callback
  times, accepted check-in time and checkout. Use an authorized test workspace.
