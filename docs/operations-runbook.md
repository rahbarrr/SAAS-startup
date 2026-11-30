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

### Publish the verified Android APK without exporting production credentials

The manual `Private Android download release` workflow runs only on `main` in the
`production` environment. It uses the existing `PRODUCTION_SUPABASE_ACCESS_TOKEN`
secret and does not modify database records. Run `authorize-upload` with a temporary
8192-bit RSA public key. Its one-day artifact contains only an RSA-OAEP-SHA256
 encrypted upload token scoped to `mobile-builds/FieldTrack-Android-842ff5d.apk`.
Keep the private key on the uploading machine. Decrypt the token locally and use
Supabase Storage `uploadToSignedUrl` with `upsert: false`. Never print the token or
commit the private key. The bucket remains private.

After uploading, run the same workflow in `verify` mode. It checks the APK against
SHA-256 `7f6b3a8f93754fdb8c076c1af567fa61ac5c84c89d54ff47df98ce3cc7dc6d46`,
checks the signed download, and confirms public access is denied. Only after this
passes, enable `FIELDTRACK_ANDROID_DOWNLOAD_ENABLED=true` in production and
redeploy the dashboard. This is the existing Android test build, not an App Store
or Google Play release. iOS device distribution still requires signing.

Release attempt on 2026-11-30: GitHub Actions run `46400234458` reached the
production authorization check but Supabase returned HTTP 401 for the stored
`PRODUCTION_SUPABASE_ACCESS_TOKEN`. No bucket or upload token was created. Replace
that expired or invalid repository secret before retrying the workflow. The
Android dashboard flag remains disabled until the uploaded APK passes verification.

The verified APK was subsequently uploaded using a temporary Supabase release
function, which was retired after verification. The downloaded SHA-256 matched
the local build, and direct public storage access was denied. The dashboard
flag is now enabled in the production Vercel environment.

To switch Android builds, upload the signed APK under its versioned filename in
the private `mobile-builds` bucket. Verify the downloaded bytes and Android
signature, then set `FIELDTRACK_ANDROID_APK_FILENAME` in production and redeploy.
Remove the override and redeploy to restore the original test APK. Before
switching from the test build to the release build, users should sync their
pending work and uninstall the test build. Android requires a fresh install
because the signing key changed.
