# FieldTrack feature status

Use these markers: **Present** means a code path exists. **Partial** means a known functional or coverage gap exists. **Pending evidence** means the next verification requires a real environment or device.

| Acceptance area                     | Status  | Evidence or remaining gate                                                                                                                                                                      |
| ----------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Preserve native design and journeys | Present | Existing Forest & Ivory theme, Home / Trips / Check In / Activity / Profile, itinerary and evidence interactions. Device accessibility and navigation walkthrough pending.                      |
| Native build and execution          | Partial | Both JavaScript exports passed. The Android ARM64 test APK installed and reached sign-in on an emulator. The iOS release built, installed and launched on an iPhone simulator. Physical-device walkthroughs remain open.                                                                  |
| Native workflow completeness        | Partial | Core trips and visits exist. Validate long lists, poor-network recovery, lifecycle, Google sign-in, uploads and remote push.                                                                    |
| Web build and dashboard             | Present | Prior Next.js production build, audited authorization tests, role-aware responsive layout. Isolated browser checks passed for the admin desktop and employee phone-width dashboards.                                        |
| Workspace administration            | Present | Team, roles, invitations, status management, settings, audit and reports on existing web routes. Admin audit access and employee denial passed in the isolated browser and API checks. Verify invitations in staging.                                                      |
| API, migrations and authorization   | Present | Route handlers, common envelopes, Postgres migrations and locally exercised permissions. Hosted post-release SQL passed. Isolated end-to-end checks passed with real Supabase Auth and private Storage.                                            |
| Integrations                        | Partial | Maps, transactional invitation email, evidence storage, Stripe, and AI have code paths. Confirm intended services in staging, including webhook/receipt retries. Native remote push incomplete. |
| Security and performance            | Partial | Server-side permission checks and RLS exist. Review dependency findings, realistic traffic, pagination, mobile memory, and provider failure behavior.                                           |
| Deployment, backup and monitoring   | Partial | CI, manual DB migration workflow, Vercel and EAS configurations, release and operations runbooks. Verify isolated deployment, restore and alert handling before production.                     |

See the [project audit](PROJECT_AUDIT.md) and [implementation plan](IMPLEMENTATION_PLAN.md) for scope and gate definitions. A locally passing check cannot close a hosted or physical-device gate.

## Stage 1 verification

On November 29, 2026, the full root suite passed 592 tests across 61 files. Root ESLint, migration lint (30 migrations) and the Next.js production build passed. Native Trips now retains server search and ownership scope while using an opaque cursor to fetch additional pages. Mobile TypeScript, all 23 tests, Android and iOS JavaScript exports, and isolated Expo native project generation passed. This machine could generate native projects but could not verify installed apps. The connected Supabase account returned no projects for hosted validation.

## Stage 2 mobile Activity

The Activity tab follows the visits API cursor, keeps the employee and workspace scope, and lets users retry a failed page without losing rows already shown. Pull-to-refresh replaces the history with the latest first page. The mobile API test covers cursor encoding and employee scope. Signed builds and physical-device checks are still pending.

## Stage 2 mobile store picker

Trip draft creation and editing can load further pages of workspace stores through the existing cursor API. Page errors can be retried without clearing the loaded stores or changing selected stop order. When editing, a selected stop can be removed even before its store is loaded. The mobile API test covers workspace scoping and cursor encoding.

## Stage 3 isolated staging configuration

Startup now supports `APP_ENV=staging` with HTTPS and an explicit Supabase project reference. Vercel Production requires `APP_ENV=production`, and the existing guard continues to reject production mode in Preview. The staging configuration guide is in the [release process](docs/release-process.md). Startup tests validate these boundaries and confirm malformed URLs return redacted errors. A reachable isolated environment is required to verify authenticated staging journeys.

## Stage 3 mobile evidence history

Users can expand a visit in Activity and open its uploaded photos or PDFs. The app requests a fresh link from the existing authorized visits endpoint and hands it to the device browser. The mobile API test verifies workspace routing, bearer authorization and propagation of access denial. Opening an actual staging storage object on a physical device remains unverified.

## Stage 3 mobile session refresh

Mobile refresh requests share work only for the same backend, user, and refresh token. A delayed response from an old account cannot stop the new account from refreshing or clear the replacement session. Tests cover concurrent account replacement, single-request reuse, and credential removal after a rejected refresh. Automatic credential removal uses the existing path that keeps workspace-scoped offline visit data for the next sign-in.

## Stage 3 mobile notification inbox

Home now offers unread and recent-history views. Users can request more items without marking newer events as read. After a read receipt is saved, the inbox reloads so the next unread item can appear. This uses the existing API window of up to 100 returned items and the repository's bounded recent-event dataset. Remote push delivery remains separate.

## Stage 3 mobile notification navigation

Notification cards open their related trip directly in the existing native trip detail and approval workflow. The shortcut is scoped to the current backend, workspace and account. Trip details use the signed-in API and preserve server denials. A failed detail request offers retry. Native push routing remains separate.

## Stage 3 native arrival reminder navigation

Tapping a device-local arrival reminder opens Check In when it matches the signed-in account, workspace, and selected approved or in-progress trip. Reminders for previous sessions or unrelated trips are ignored. The tap opens the existing screen and does not submit a check-in. Native remote delivery and physical-device tap behavior remain unverified.

## Stage 3 native release preflight

EAS profiles explicitly select their development, preview or production environment. Preview and production builds reject missing, local, or example backend URLs before dependency installation. The connected Expo project returned one finished Android development build from older source. Its artifact expiration date has passed, so it does not establish installability of the current branch. Fresh signed builds and physical-device verification remain open.

## Stage 4 web team directory

The team directory can follow the existing membership cursor beyond the first page. Manager scope is applied before the repository selects a page, and the service retains the next cursor while filtering unexpected out-of-scope rows. Administrators continue to see their organization directory. Search and role controls filter the currently loaded page. Live role-specific verification remains open.

## Stage 4 native trip form

The native trip planner identifies invalid calendar dates, reversed date ranges, and title/purpose limits before saving. Errors appear beside the affected fields, and failed saves retain the draft. The planner enforces the existing 50-stop ceiling and locks repeat mutations synchronously while a save or review action is pending. These checks mirror the existing backend constraints; the server remains authoritative.

## Stage 4 live tracking failure feedback

Initial location and store loading failures now reach the existing error boundary instead of appearing as an empty tracking roster. Failed refreshes retain the loaded records and show an alert. Refresh requests are serialized to avoid overlapping timer and realtime requests. Empty rosters no longer report 100 percent fresh fixes. Hosted tracking verification remains pending.

## Stage 4 notification email rendering

Workflow notification and manager digest HTML now escape user-entered titles, notes, and store names. Invitations reuse the same existing escaping behavior through a shared helper. Regression tests verify that markup-shaped text remains text in HTML and stays readable in plain-text email. Provider delivery remains unverified.

## Stage 4 manager digest authentication

The digest endpoint distinguishes a scheduler secret from a signed-in bearer session. Mobile/API managers can use normal user verification and role enforcement. Invalid scheduler headers are rejected, and unauthenticated bearer tokens remain unauthorized. Existing scheduler bearer-secret and cookie-session flows are preserved. Actual outbound digest delivery remains unverified.

## Stage 4 recipient-specific digest scope

Manager digest emails now compute trip approvals, overdue stops, completed visits and flagged checklist counts from the manager's own work and active assigned employees. Administrator emails retain organization totals. Tests cover excluding another manager's employee and including a current assignment. Live delivery and staging role verification remain pending.

## Stage 4 digest recipient completeness

Digest delivery follows membership cursors to find active managers and administrators beyond the first 50 members. Duplicate membership rows are deduplicated by user. Missing profile email addresses produce an explicit failed-recipient result and never use an invented address. A regression covers the second page and missing-address handling. Provider idempotency and hosted delivery still require verification.

## Stage 4 configurable digest email transport

Digest dispatch and the workflow email service can use Resend when `NOTIFICATION_EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, and `RESEND_FROM_EMAIL` are explicitly configured. The existing in-app workflows do not automatically send external messages. Provider requests have a 15-second timeout, pass idempotency keys, and return redacted failures. Tests use a local fetch stub; no email was sent. Provider acceptance is reported by the existing delivered field, which does not prove inbox delivery.

## Stage 4 notification retry isolation

Workflow email idempotency keys include the audit event and recipient user ID. Retrying one recipient uses the same key, while sending the event to another manager uses a different key. The regression test covers both cases without contacting a provider. Provider retention limits and hosted retry verification remain open.

## Stage 4 missing-membership access

The shared manager scope check denies another user's records when no membership is found for that owner in the workspace. It no longer grants access to accommodate partial test fixtures. AI planning fixtures now include explicit active employee assignments. Regression tests cover the denied owner lookup and preserved manager self access. Hosted role checks remain pending.

## Stage 4 reproducible Codex skill installation

The requested UI/UX Pro Max installation is included in Git with its upstream MIT license. Local search and data validation pass. Its 130 self-contained Python tests pass. Two bundled test modules require upstream repository maintenance scripts that the CLI does not install, so full upstream test discovery is unavailable in this distribution. Runtime data and search remain usable without those maintenance scripts.

## Stage 4 unfinished native trip drafts

New trip requests offer an explicit Save unfinished draft on device action. The SQLite draft is scoped by backend, workspace and user, and reopening a new request restores fields and selected stop order. Server save clears the local draft. Explicit sign-out clears it with the other offline data. Storage failures appear in the form. Physical-device restart and storage verification remain pending.

## Stage 4 mobile layout and dashboard recovery

The native trip planner, trip selector, sign-in alternatives and sync recovery actions reuse the existing Forest & Ivory action component. Trip planning, workspace setup and active-visit notes accommodate the keyboard. The trip selector and active itinerary place their content in one virtualized scrolling surface so headers and setup forms do not consume the space needed for routes or checklists. Visit notes expand to multiple lines, route navigation and check-in/out targets have a 48-point minimum height, and GPS confirmation uses semantic colors with wrapping status rows. Workspace setup has explicit field labels. User-triggered sync retry/discard failures display feedback.

The web dashboard refreshes server data without discarding filters and shows pending refresh feedback. Failed approval, trip, visit, member or administrator audit requests reach the dashboard error state rather than displaying healthy empty queues. Managers no longer see the administrator-only audit panel. Preview counts identify loaded records, and the approval preview links to the complete inbox. No Supabase contracts, server permissions, or visit submission rules changed.

Validation: mobile TypeScript, all 41 mobile service tests and both iOS/Android JavaScript bundle exports passed. Web lint, all 611 tests (including six new dashboard data-state regressions), and the production build passed. These automated checks do not establish signed-in browser behavior, physical-device keyboard/scroll behavior, VoiceOver/TalkBack behavior, or fresh native binary installability. Those checks still require isolated staging access and a supported simulator or physical device.

## Stage 4 mobile profile preference feedback

Profile waits for the stored arrival-reminder preference before enabling its toggle. A failed read displays an error and retry action. Preference changes display saving feedback and reject overlapping taps while device authentication or storage writes are pending. Failed writes retain the last confirmed setting and show the error. Mobile TypeScript, all 41 mobile tests and both platform JavaScript exports passed. Device permission dialogs and profile interactions still need physical-device verification.

## Hosted access review, 2026-11-29

Read-only connector checks now find the SAAS-startup Supabase project and saas-startup1 Vercel project. Supabase returns no development branches. Its migration history ends at `20261030100833_add_trip_route_origin_destination`. The hosted rate-limit function matches the existing bounded fixed-window implementation; anonymous execution is deliberately granted for pre-login routes. Revoking it alone would break sign-in throttling. This does not establish resistance to direct RPC bucket exhaustion: public callers can supply subjects, and the cleanup query is not row-bounded despite its comment. Further limiter hardening remains open. The advisor also reports disabled leaked-password protection and authenticated SECURITY DEFINER access that requires function-by-function authorization review. No hosted data, functions or configuration were changed, and staging isolation is still unverified.

### Hosted schema confirmation before the tracking rollout

A read-only catalog query confirms that `store_geofences`, `trip_tracking_sessions`, `location_events`, `latest_employee_locations`, and `geofence_events` are absent from the connected hosted project. The functions `can_access_employee_record`, `enforce_org_member_role_security`, `guard_raw_location_retention`, and `expire_raw_gps_history` are also absent. This is actual schema drift, not just missing migration history. Live tracking and the newer team-scope/retention behavior cannot be accepted against this database. Applying the repository migrations requires an identified isolated staging target or explicit authorization for production changes. No migrations were applied during this inspection.

### Local migration authorization validation

The local PostgreSQL-compatible integration suite applies all repository migrations before running workflow tests. A new regression verifies that administrators, managers, field employees and anonymous callers cannot execute the raw GPS retention deletion function. All 22 database integration tests passed; static checks passed for all 30 migrations with zero errors or warnings. This does not validate hosted migration ordering, the hosted scheduler, or production data compatibility.

## November 29 production and Android verification

The [tracking release](https://github.com/rahbarrr/SAAS-startup/commit/eca474a) reconciled the previously applied route migration and deployed the three pending tracking, team-access and retention migrations. Hosted catalog and post-release checks confirmed the tracking relations, Realtime publication and daily retention schedule. The pre-release backup covered the affected public schema. A full project restore remains untested.

The [Android startup fix](https://github.com/rahbarrr/SAAS-startup/commit/cb7c6fa) passed [CI](https://github.com/rahbarrr/SAAS-startup/actions/runs/46269451154). The debug-signed, release-mode ARM64 APK opened the FieldTrack sign-in screen on an Android emulator. Native Google sign-in, hardware permissions, background GPS, authenticated visits and store distribution still require verification.

## Signed-in workflow and iOS release evidence

The [authenticated workflow](https://github.com/rahbarrr/SAAS-startup/actions/runs/46276420476) tested the production web build against a disposable Supabase stack with fresh accounts. The desktop administrator and phone-width employee browser sessions opened their dashboards. The administrator opened the audit trail and the employee saw the restricted view. Through the same API used on mobile, the employee submitted a store trip, the administrator approved it, and the employee checked in, uploaded private photo evidence and checked out. The administrator downloaded matching image bytes through a signed URL.

The [iOS simulator build](https://github.com/rahbarrr/SAAS-startup/actions/runs/46275816064) archived a release-mode ARM64 simulator app, installed it, launched it and checked that the process was still running after 12 seconds. The archive targets iPhone Simulator. Physical iOS installation requires a device build and appropriate signing. Field GPS, permission prompts, offline replay and external delivery still require device or provider verification.

## Android offline visit recovery

A signed-in employee opened an approved trip on an ARM64 Android emulator connected to a disposable Supabase workspace. With Wi-Fi, mobile data and the connection to the test server disabled, the employee checked in and saved all three checklist responses. After a force-stop and relaunch, the app reopened the cached itinerary with the pending check-in and all three answers. The administrator API showed zero visits before reconnection. The employee added notes and queued checkout offline. Reconnection completed the trip and submitted exactly one visit. An administrator read back the saved note and the checklist values `false`, `true` and `0`.

The mobile client now distinguishes a native connection failure from a server access denial when restoring an itinerary. It also follows store-directory pages until it has the assigned stop details. Both cases have automated regressions. This walkthrough used an emulator with location unavailable. Physical-device background location and signed store releases remain open.

## Android visit note drafts

The Android emulator saved visit notes while disconnected and restored the exact text after a force-stop and relaunch. The server held no visit until reconnection. After checkout and reconnecting, the isolated Supabase workspace recorded one submitted visit with the original note. The SQLite regression also verifies workspace scope, visit ID mapping and draft cleanup. Physical-device verification remains open.

## Offline recovery for a visit started online

On the Android emulator, a field employee checked in and saved the first checklist answer online. After disconnecting and force-stopping the app, the confirmed visit and its previously synced checklist answer reopened from local storage. The employee saved another answer and queued checkout offline. Reconnection submitted the same visit with the new note, with one visit record on the server.

## Returning from a downloaded itinerary to live controls

On Android, an approved itinerary reopened from local storage while offline. Reconnecting restored the live itinerary controls without any queued changes, and the isolated server still showed zero visits. The cached screen also offers a retry action for a server outage.


## Website Android release and iPhone distribution

The production homepage and dashboard offer the release-signed ARM64 Android
APK to signed-in workspace members. The private store returned the same bytes
as the emulator-tested release and rejected an anonymous request. Production
verification covered the live homepage and its signed-out redirect. Vercel
request logs also recorded two authenticated HTTP 200 responses on the release
deployment. Client-side download completion and installation on a physical
device remain unverified.

The iPhone release is pending Apple Developer signing and a verified TestFlight
invitation. The dashboard already supports the Apple invitation link.
