# Release process: production-controlled

Nothing in this repository automatically applies database migrations to production. Production database releases require a deliberate, manual, owner-approved action.

## 1. Environments

| Environment       | Purpose                                 | Database                                       | Data                                |
| ----------------- | --------------------------------------- | ---------------------------------------------- | ----------------------------------- |
| Local development | Build features and run automated checks | Local Supabase or isolated development project | Test data only                      |
| Production        | Live FieldTrack service                 | Production Supabase project                    | Real organization and customer data |

Vercel may create Preview deployments for branch or pull-request review. Do not attach production credentials to preview builds; keep credentials and data isolated from Production.

Use `APP_ENV=development` for local work, `APP_ENV=staging` for isolated deployments, and `APP_ENV=production` for the live site. Vercel Production requires explicit production mode. Hosted deployments must set `EXPECTED_SUPABASE_PROJECT_REF` to match the Supabase project URL. Production configuration is rejected inside Vercel Preview deployments.

For staging, provision a Supabase project dedicated to synthetic data. Set its own public key, expected project reference, and HTTPS app URL. The validator compares the configured project reference with the URL. Verify that this is the staging project before applying migrations or using the app. Configure Auth redirects and provider sandbox credentials for that environment only. For authenticated checks use distinct workspace admin, manager and employee accounts, plus a second workspace for denial cases. The [go-live checklist](../PRODUCTION_GO_LIVE_CHECKLIST.md) covers the workflow sequence.

## 2. Automated workflows

| Workflow                    | Trigger                                         | Purpose                                                                                                                                                     |
| --------------------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CI                          | Pull requests and pushes to `main`              | Formatting, lint, typecheck, migration safety lint, unit tests, integration tests (in-process PGlite), dependency audit, and production build               |
| Migration review            | Pull requests changing `supabase/migrations/**` | Prevents editing or deleting previously applied migrations; runs migration safety lint and produces a security-review summary                               |
| Production database release | Manual dispatch only                            | Dry-run against the selected production project, then waits for required reviewer approval before applying migrations and running post-release verification |

Application deployment is handled by the connected Vercel Git integration. A successful application build does not prove database migrations or customer workflows succeeded.

## 3. Database migration rules

- The source of truth is `supabase/migrations/`. Treat applied migrations as immutable; make corrections in a new, reviewed migration.
- Run `npm run lint:migrations` and `npm run test:integration` before releasing SQL.
- Never run destructive SQL or apply migrations to a cloud database until the project reference has been independently checked.
- Never auto-apply migrations as part of an application build.
- Before production migration, verify the backup/PITR plan, review the exact dry-run output, and record a rollback or forward-fix plan.

## 4. Backups and restore

- Verify the actual Supabase plan and backup/PITR configuration before relying on it. Public repositories require a verified external backup reference and must keep database dumps out of Actions artifacts.
- A database backup does not include uploaded Storage objects. Maintain a separate, access-controlled backup/export plan for evidence files.
- Restore to a new project for verification; never test restore procedures over the live production project.
- Run `supabase/verification/post-release.sql` after a database release and record results.

## 5. Observability

Structured logs use request IDs and redact tokens, email addresses, sensitive notes, coordinates, storage paths, and signed URLs. No external error-monitoring provider is currently assumed to be configured; verify alerting in the hosting dashboard.

## 6. Owner-controlled production configuration

1. Protect `main` by requiring the CI check and appropriate review before merging.
2. Store production database credentials and project reference only in the GitHub `production-plan` and `production` environments as required by `.github/workflows/production-db-release.yml`.
3. Configure only production values under Vercel's Production environment. Keep privileged keys server-only.
4. Confirm redirects, private evidence storage, backups, and usage/spend caps before onboarding real customers.

## 7. Production database release checklist

Before release:

- [ ] CI passes on the exact release commit.
- [ ] SQL changes and RLS/policy/grant statements have been reviewed.
- [ ] A verified backup/PITR reference is available.
- [ ] The migration dry-run output targets the intended production project.
- [ ] A forward-fix or restore plan is recorded.
- [ ] Owner approval has been obtained.

During release:

- [ ] Use the manual Production database release workflow.
- [ ] Review the dry-run before approving the protected apply step.
- [ ] Confirm migrations and `supabase/verification/post-release.sql` succeed.

After release:

- [ ] Verify the production deployment commit and health endpoint.
- [ ] Smoke-test login, workspace onboarding, trip creation, approvals, visit check-in/out, evidence upload, and tenant isolation with an authorized test organization.
- [ ] Inspect runtime logs and record any remaining limitations.

## 8. Rollback and incident response

1. For an application-only issue, roll back the Vercel application deployment to the last known-good build.
2. For migration issues, prefer a reviewed forward-fix migration. Never edit an applied migration.
3. For data corruption, suspend affected writes and restore to a new project; cut over only after verification and explicit owner approval.
4. For a security incident, contain the issue, rotate potentially exposed credentials, review audit/log records, and record a post-incident note with a regression test.

## 9. Native release and rollback

The Android and iOS artifacts are released separately from the Next.js application and database. Use Node 24, the lockfiles at the root and in `apps/mobile`, and the [mobile environment example](../apps/mobile/.env.example). Keep EAS preview values pointed at isolated staging. All `EXPO_PUBLIC_*` values are visible in the bundle. Never copy privileged backend keys into Expo.

The `preview` and `production` profiles select their named EAS environments. Set `EXPO_PUBLIC_API_BASE_URL` to the actual HTTPS backend before triggering either profile. The build preflight rejects missing URLs, example hosts, and local addresses. Verify Preview points to staging before uploading a build.

1. Run the mobile CI checks on the release commit. An Expo bundle export checks JavaScript and assets. An installable preview build also checks native dependencies and signing.
2. With authorized signing accounts, build the existing `preview` profiles and install the artifacts on Android and iOS devices. Test sign-in, app restart, trip selection, permissions, offline replay, evidence, and background/foreground transitions with a staging workspace.
3. Check the [mobile build instructions](mobile-implementation-report.md#eas-builds) for profile commands. Record the tested commit, backend environment, build identifiers and devices before preparing any store submission.
4. Monitor native startup, auth refresh, syncing and provider failures alongside matching backend request logs. Record app version and request identifiers with reports. Keep tokens, signed URLs and field evidence out of logs.
5. If a native release fails, pause rollout where the store supports it. Publish the last known-good source as a new signed build if a rollback is needed. Keep the backend compatible with mobile versions still installed and avoid changing a database back to older schema without a reviewed restore or forward fix.

## 10. Notification email transport

Workflow/digest email configuration is independent of invitation email configuration. It defaults to disabled. In an isolated staging environment, set `NOTIFICATION_EMAIL_PROVIDER=resend` and provide the server-only `RESEND_API_KEY` and verified `RESEND_FROM_EMAIL`. The authorized digest endpoint uses that transport. In-app notifications remain available independently. No automatic scheduler registration is included.

Verify provider acceptance, receipt handling and repeated-request behavior with authorized test recipients before enabling production delivery. Resend retains idempotency keys for 24 hours. The transport returns a safe failure on timeout or rejected requests. Store the provider message ID for operational follow-up. A successful API response is not proof of delivery to an inbox.
