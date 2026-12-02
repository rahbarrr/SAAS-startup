# FieldTrack V3 staging and Android runbook

Candidate branch `redesign/frontend-v2`. The existing local Supabase remains the QA environment until a hosted staging project is approved. All hosting, provider configuration and cloud build commands below are for that approved staging run.

## Isolated Vercel Preview

1. In Supabase, select a dedicated non-production project. Record its project reference in the release ticket and confirm it differs from production. Configure Auth Site URL and the explicit `/auth/callback` redirect on the dedicated HTTPS staging origin. Keep self-service registration disabled if the workspace is invitation-only. Limit staging to synthetic accounts and records. Use a private evidence bucket with the repository migrations.
2. Review `supabase/migrations` against the staging migration history. Use an unlinked scratch copy of the repo and link only to the staging reference. Store the dump with restricted access. Export private evidence independently if the project already contains staging evidence because the database dump does not contain object payloads.
3. Use a dedicated Vercel project with the Next.js framework preset, repository root as root directory, `npm ci` as install command and `npm run build` as build command. Select Node.js 24.x for staging and rerun the smoke build with that version. Keep automatic production deployment disabled for this candidate. Configure Preview scope for the variables below. Use the project’s stable **Preview** hostname for API calls and callbacks. Project authentication can block native HTTP requests before FieldTrack auth runs. Validate Android access on an approved separate staging hostname that permits FieldTrack sign-in without a Vercel bypass secret in the APK. Keep any web-only Vercel-protected preview separate.
4. Review the dry run and migrations. Apply only after staging approval. Reuse the synthetic QA fixture structure with newly issued staging account credentials. Avoid running the local fixture script with its disposable account passwords on the hosted project. Smoke test from the stable Preview hostname before distributing an APK.

| Preview configuration | Value |
|---|---|
| `APP_ENV` | `staging` |
| `NEXT_PUBLIC_APP_URL` | Dedicated HTTPS Preview origin used in Auth redirects and the APK |
| `NEXT_PUBLIC_SUPABASE_URL` | HTTPS Supabase origin from the dedicated staging project |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Publishable or legacy anon key from that same staging project |
| `EXPECTED_SUPABASE_PROJECT_REF` | Independently verified staging reference. Startup rejects a mismatched origin. |
| `SUPABASE_SERVICE_ROLE_KEY` | Staging server-only key, required by privileged Auth and evidence operations |
| `AI_REPORTS_ENABLED` | `false` for the initial smoke test |
| `UPLOADS_ENABLED` | `true` to verify staging private evidence |
| `NOTIFICATION_EMAIL_PROVIDER`, `INVITATION_EMAIL_PROVIDER` | Disable outbound delivery initially. Enable only with sandbox mail accounts. |
| `EXPO_PUSH_ACCESS_TOKEN`, optional Firebase config | Staging provider credentials only when testing remote push |
| Stripe variables | Leave unset until the sandbox is available. See [Stripe sandbox](../RELEASE_MATRIX.md#stripe-sandbox-checkout). |

```sh
# From a scratch copy connected to the approved staging project only.
supabase link --project-ref "$FIELDTRACK_STAGING_SUPABASE_REF"
supabase migration list --linked
umask 077
supabase db dump --linked --data-only --file /path/to/private/fieldtrack-staging-data.sql
supabase db push --linked --dry-run
# After review and staging approval, apply and recheck the list.
supabase db push --linked
supabase migration list --linked
# Link the scratch copy to the dedicated Vercel project, then create a Preview.
vercel link
vercel deploy
```

Review strict check-in migration `20261201000001` before milestone migration `20261202000001`. The new milestone table and trigger are additive. Apply them before serving candidate traffic. Test Auth, owner/manager/admin access, a second workspace, and storage from the hosted staging Preview.

[Vercel Preview CLI](https://vercel.com/docs/projects/deploy-from-cli) · [Vercel environment variables](https://vercel.com/docs/environment-variables) · [Vercel deployment protection](https://vercel.com/docs/deployment-protection) · [Supabase local and hosted migration workflow](https://supabase.com/docs/guides/local-development/local-and-hosted-projects)

## Build the staging APK

The `staging-android` EAS profile inherits internal distribution and produces a standalone APK. It uses app label **FieldTrack Staging** and Android package **com.fieldtrack.mobile.staging**, so it can coexist with the normal app. The profile requires the bundled backend URL to match a separately configured staging origin. Use a staging-only signing key and keep it outside the repository. The staging build pins password sign-in to the configured server and hides Google sign-in. Testing OAuth on this variant requires a separate staging callback integration. For remote push, use Firebase config for this package. Avoid credentials and tenant data in all `EXPO_PUBLIC_*` variables.

For a local preflight, install dependencies and run from `apps/mobile` with the actual approved staging hostname. Use macOS or Linux with JDK 17, Android SDK, Node compatible with Expo SDK 58 and a configured Expo account. The environment variables must also be set for the intended EAS Preview environment if cloud build is eventually approved. The following local build path uses EAS local tooling and the staging signing credentials, with no cloud build job.

```sh
npm ci
export FIELDTRACK_APP_VARIANT=staging
export EXPO_PUBLIC_FIELDTRACK_CHANNEL=staging
export FIELDTRACK_STAGING_API_ORIGIN=https://your-approved-preview-host
export EXPO_PUBLIC_API_BASE_URL="$FIELDTRACK_STAGING_API_ORIGIN"
EAS_BUILD_PROFILE=staging-android node scripts/check-release-env.cjs
npx expo config --type public
npx eas-cli build --local --platform android --profile staging-android --output ./FieldTrack-staging.apk
apksigner verify --print-certs ./FieldTrack-staging.apk
shasum -a 256 ./FieldTrack-staging.apk
```

[Expo installable APK builds](https://docs.expo.dev/build-reference/apk/) · [Expo local EAS builds](https://docs.expo.dev/build-reference/local-builds/)

## Install and test on a physical Android phone

1. Share the signed staging APK and its SHA-256 over a trusted channel. From the computer run `shasum -a 256 FieldTrack-staging.apk`. With USB debugging enabled, attach the phone and run `adb devices -l` and `adb install -r FieldTrack-staging.apk`. Alternatively, open the file on the phone and allow installation only from the trusted file-sharing app, then turn that permission off. Open **FieldTrack Staging** and sign in with the staging employee account.
2. Assign an approved trip to the tester with two synthetic stores in the planned destination. Use a safe public test area with the first geofence center at least 300 m from the starting point. Keep a second approved visit available for offline tests. Screenshot workflow states using synthetic organization data. Record device model, Android/API version, build checksum, event timestamps and result. Keep precise coordinates and account details out of the shared report.
3. At the first stop, deny location and confirm the app does not record a visit. Grant approximate location only and confirm that a reading worse than 50 m is rejected. Enable precise location. From beyond the boundary, attempt manual check-in and confirm the outside-fence error and no visit or verified arrival.
4. Enable consented arrival detection in the itinerary and grant the OS permissions requested. Approach on foot safely with the app in the foreground, then repeat against another pending stop while backgrounded and with the screen locked. Record actual Android callback delivery, latency and the resulting prompt or notification. The current native entry path requires a live itinerary listener and user confirmation. An OS prompt alone does not prove server acceptance. If a callback does not arrive, record it and use manual check-in to continue the remaining cases. Preserve the app’s behavior when the user force-stops it or revokes permission.
5. Inside the fence, if no server-accepted visit exists, manually check in. Confirm a fresh precise reading, exactly one visit on refresh and a timer derived from server check-in that persists after reopening. If the store is in the planned destination, verify the itinerary labels arrival **Verified at destination store**. Compare it with a traveler-reported milestone, which has a separate label and timestamp. A repeat tap should leave the same visit.
6. Capture a photo using the native camera and complete the checklist. Confirm private attachment access for authorized roles and absence for an unauthorized role or second workspace. Use airplane mode after capturing a fresh reading and starting an eligible visit, then save an answer and photo. Confirm the pending status. Reconnect and verify a single confirmed synchronization, signed file access and persisted values. For disconnected check-in itself, repeat once with quick reconnect and once after the reading becomes older than 60 seconds. The expired reading requires a fresh in-fence attempt.
7. Leave the active store fence with consent enabled. Record whether the Android exit callback is delivered and whether the arrival prompt resets for re-entry. The current native exit path resets the reminder and does not check out the visit. Complete checkout manually if necessary and verify the server duration and history. Revoke location consent and check that the itinerary reports detection disabled, later boundary crossings do not create events and there is no background collection outside the assigned trip.
8. As manager, review a submitted trip, switch approved/rejected cases, verify worker-scoped access and compare the manager inbox view with employee notifications. Test Android notification permission denial and grant, background delivery, tapping the notification, opening the intended trip, and marking it read. Repeat the relevant overview, team and workspace settings checks as admin and sign in as a user in the second workspace to verify isolation.

## Deferred providers and rollback

- **iOS** requires full Xcode 26.4 or later, `simctl` and an iOS runtime. This Mac has Sequoia 15.7.9 and Command Line Tools only. Use a compatible host or upgrade the OS before installing Xcode. [Exact setup commands](../RELEASE_MATRIX.md#ios-simulator-on-this-mac)
- **Stripe** requires a test secret, test monthly price IDs and a sandbox webhook signing secret. No real payment credentials belong in Preview. [Sandbox setup and verification](../RELEASE_MATRIX.md#stripe-sandbox-checkout)
- **Rollback** records the current staging deployment ID, tested APK and checksum, database migration versions and backup before any deployment. Restore the last validated staging Preview on the staging alias if the candidate fails. Keep strict check-in and milestone audit records in place. The candidate migration is additive, so the previous V3 UI can run with the new schema. If the trigger is the confirmed source of failure, prepare a reviewed staging-only forward migration that disables only that trigger while keeping strict check-in active. Retest the prior web package. For Android, distribute a staging APK with the same signing key and package and a higher version code when avoiding local data loss is required. Synchronize pending device work before an uninstall or a rollback that would clear app storage.
