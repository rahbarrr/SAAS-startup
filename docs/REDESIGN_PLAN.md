# FieldTrack — Living redesign implementation plan

Status: In progress on `redesign/frontend-v2`. The milestone table records implementation and verification separately.

## Baseline and scope
Before editing: inspect git status/branch, existing AGENTS.md and nested instructions, workspace/package manager and lockfiles, web and native roots, actual frameworks and versions, routes, role guards, schema/policies, migrations, API/hooks, charts, tests, feature flags, environment and integrations. Capture baseline screenshots and check commands in local/staging with synthetic authorized test accounts. Build a screen/action inventory with role, platform, data source, current status, intended behavior, tests and screenshot paths. Preserve existing work. Create a redesign branch only when safe. Record baseline failing checks independently of changes.

## Milestones
| ID | Scope | Acceptance evidence | Status |
|---|---|---|---|
| M0 | Audit and baseline; map feature gaps, repo scripts and risk | Inventory, initial test output, baseline screenshots, actual role matrix | Audited. Signed-in baseline blocked |
| M1 | Design tokens and existing primitive adapters, icons, state components, accessible focus | Component gallery or screenshots, light/dark, unit checks | Implemented. Partial visual verification |
| M2 | Web shell and role navigation, auth/shared pages | Role routes tested, responsive screenshots, direct-link guards | Implemented. Signed-out checks only |
| M3 | Employee trip/visit, manager approval, admin operations vertical slices | Functional create/approve/execute/evidence tests, no self-approval, no tenant leak | Partial. Signed-in workflow QA blocked |
| M4 | Web dashboards, tables, filters, reports/export and real charts | Metric fixture reconciliation, filter/export tests, no fake data | Report slice implemented and verified with fixtures. Dashboard QA pending |
| M5 | Native shell, employee Today/Trips/Visits, manager/admin authorized routes, profile | Native screenshots, navigation/back/deep link/keyboard tests | Implemented in part. Signed-in device QA blocked |
| M6 | Native visit states, consent/geofence integration, timer, evidence, offline sync, charts | Device/simulator logs, offline retry and permission tests; explicitly mark physical-device gaps | Timer and offline tests pass. OS location QA blocked |
| M7 | Remaining audited routes, visual polish, accessibility and regression | Full inventory closure, visual evidence, all required check results | In progress. Full route and accessibility review pending |
| M8 | Staging preview / release readiness review | Staging verification if authorized, summary, rollback plan, owner sign-off before production | Pending owner review |

Work in dependency order; within a milestone deliver working vertical slices. Keep current API/database behavior by default. If business logic is missing, mark as blocked and propose separate scoped change; no silent migration or security bypass. Small commits if user authorizes; no automatic push/merge. Prefer repo-compatible tooling. Do not install a large collection of libraries or skills solely for styling. Use local builds unless separate EAS quota/build permission provided; previous approvals are not blanket budget.

## Implementation notes and decision log
- D1: Proposed indigo/light-first direction, dark semantic tokens. Confirm after first visual slice.
- D2: Original mockups contain sample content; production must read authorized backend data.
- D3: No live employee tracking display; travel milestones and store events are the UX. Older architecture notes differ on arrival handling; verify deployed policy and separate UI from changes to background collection/retention.
- D4: Next.js/React Native/Expo/Supabase from architecture report, Next.js 16.4.6 in the root and Expo 58.1.0 / React Native 0.88.1 in `apps/mobile`. Supabase migrations and a seed file are present.
- D5: Public competitor evidence is reference material, not hands-on product testing.

## Progress template (append for each milestone)
- Date / milestone / status:
- Scope and files changed:
- Screens and action inventory IDs:
- Tests: command, exit code, output location; not run + why:
- Screenshots: before/after paths and viewport/device/theme:
- Decisions, regressions, blockers:
- Next smallest step:

## Completion and rollback
Before release: clean reviewable diff, no secrets or real employee data, all critical gates passed, exact known limitations reported, staging-only review if available, documented revert/rollback approach. Keep existing server contracts so frontend rollback is possible; any schema change requires separately authorized migration and compatibility plan. No production deployment/merge until owner approves.


## December 1, 2026 implementation checkpoint

The existing separate checkout was already on `redesign/frontend-v2` at `cbd0431`. Its uncommitted work included the kit, core app redesign changes, and removal of the live employee map from workspace navigation. The kit files matched the archive, except for the intentional `AGENTS.md` merge. The original Next.js block and the redesign addendum are both present. The custom skill was read directly from the registered project skill directory, and all six original references were inspected. The parent checkout was left untouched.

| Platform and screen | Role and data | Verified or outstanding |
|---|---|---|
| Web public/auth, onboarding, invites, reset | Public or session/invite state via existing Next.js/Supabase auth | Login rendering and signed-out gates exercised. Authenticated account setup and provider flows need a synthetic environment. |
| Web dashboard, trips, approvals and visits | Employee own records, manager permitted team, admin organization. Existing repository/service methods and route guards enforce scope. | Shared indigo shell and compact summaries, real completed/incomplete donut. Existing trip, approval, visit and RLS suites pass. Signed-in browser flows and visual comparisons pending. |
| Web reports and exports | Manager/admin only. Authorized rows from reporting service. UTC trip start dates determine the displayed weekly buckets. | Real planned/completed chart with keyboard accessible data, regional comparison table and stale/error/empty states. Regional grouping and UTC counts reconciled with a test fixture. |
| Web stores, team, settings, audit, notifications and insights | Existing scoped modules and integrations | Inherited shared styling. Individual route visual and authenticated interaction review pending. |
| Native sign-in, Today/Overview, trips, visits, history, profile | Existing mobile session, organization roles, scoped APIs and cached data | Theme and visit timer refined. Runtime role screen review requires synthetic accounts. |
| Native geofence, checklist, evidence and offline | Existing consent, location tasks, visit API, SQLite outbox and evidence privacy | Accepted check-in drives elapsed time. Unit coverage includes restart calculation and invalid timestamps. On-device permission, background lifecycle and checkout evidence gates remain open. |

### Evidence

- Baseline `npm test` passed 628 web tests. Baseline native suite passed 51, both typechecks passed and the web production build passed. Baseline lint found an unused landing import, which was fixed.
- During concurrent Gradle work, an unbounded web run hit eight database setup hook timeouts. `npm test -- --maxWorkers=3` passed all 629 tests across 70 files. Native tests passed all 53 across 11 files. See `docs/redesign-evidence/` for command output and screenshots.
- The isolated report preview imports the production component and uses a local synthetic request fixture. Reproduce with `./node_modules/.bin/vite --config tools/redesign-preview/vite.config.mjs`. The Playwright check is `node tools/redesign-preview/check.cjs` with Playwright available and the local Next application on port 3100. The optional `PLAYWRIGHT_MODULE` path supports an existing installation without changing dependencies.
- Reports were captured in light at 320, 375, 390, 768, 1024, 1440 pixels, and in dark at 320 and 1440. `reports-review-before.jpg` shows the intermediate layout before the table and chart polish. The sign-in captures use the actual Next.js login page. The Playwright script passed with exit 0 after verifying all six widths, keyboard disclosure, filter failure and retry, empty results, CSV download and six signed-out redirects. The visual mockup PNGs are design references, separate from app evidence.

- Final web lint and both typechecks exited 0. The web production build passed, and Expo exported Android and iOS Hermes bundles. A local Android debug APK assembled successfully with a temporary app ID suffix in the generated and ignored Gradle project so the existing installation remained available. The debug app launched into native sign-in under Android API 36, with light and dark screenshots at 1080 × 2400. The iOS bundle passed, but the native iOS UI was not run.

### Release gates still open

- The checked-out branch has no confirmed disposable signed-in environment. The local web server used a loopback placeholder for unauthenticated checks. A local Docker daemon and Supabase CLI were unavailable. The database suites are isolated tests, not deployed policy verification.
- The report chart groups by trip start week because that is the current reporting contract. Regional store coverage retains its existing visited-store denominator. The dashboard donut uses authorized completed/pending totals. Do not interpret those totals as proof of background arrival.
- The documented automatic arrival and journey verification targets need an authenticated device walkthrough, including permissions, restart, airplane mode and evidence retry. The legacy app still contains an optional trip-scoped location integration. Review backend collection and the location lifecycle before any rollout.
- Remaining work includes signed-in owner/manager/employee screenshots and complete flows, dashboard reference parity, device location testing, iOS runtime and full accessibility review. No release was pushed, merged or deployed.

## Authenticated QA checkpoint

The disposable Colima/Supabase stack applied the repository migrations and seed to loopback ports. Four accounts signed in, including a separate manager for the second tenant. Setup and rerun instructions are in [the local QA runbook](../tools/redesign-qa/README.md). Generated passwords and keys stay outside the checkout.

| Feature | Completion and evidence |
|---|---|
| Dashboards and navigation | Employee, manager, and admin dashboards captured. Manager KPIs now show active trips, completed visits, completion, and pending approvals from scoped data. Core widths checked at 320, 390, and 768. Full reference parity remains open. |
| Trips and approvals | List, detail, create and employee edit screens rendered. Invalid dates rejected, employee draft created and submitted via API, manager approved through the dialog, and self-approval was denied. Reject and request-changes walkthroughs remain open. |
| Stores and visits | Directory, store details, visits, and visit detail rendered. Browser evidence upload confirmed in private Storage. Manager download passed and cross-tenant evidence access was denied. Full checkout and store editing walkthroughs remain open. |
| Reports | Manager report and CSV used local database records. Weekly planned totals reconciled, and exports excluded the second tenant. Status donut uses the existing trip counts. Full interactive drill-down audit remains open. |
| Team and audit | Manager team and admin directory and audit screens rendered. Invitation, role-editing, and provider workflows remain open. |
| Notifications and profile | Web inbox and settings captured. Android displayed a real in-app approval notification. Unsupported settings no longer give fake save confirmations. Push delivery remains unverified. |
| Billing | Admin billing screen captured. Status uses the existing API and displays fetch failures. Stripe checkout and live subscription changes were not exercised. |
| Android | Employee login, Today, trip detail, and GPS-unavailable check-in dialog exercised and captured on API 36. Emulator did not produce a usable GPS fix. Geofence entry/exit, GPS accuracy, accepted checkout, offline sync, and native evidence remain open. Manager and admin runtime walkthroughs remain open. |
| iOS | Prior bundle passed. Runtime unavailable because this host has Command Line Tools without simctl. |
| Release | No push, merge, deploy, or paid build. |

Browser results are in `docs/redesign-evidence/authenticated-web.log` and captures in `docs/redesign-evidence/authenticated/`. The walkthrough covered 39 signed-in route and role combinations plus billing and the mutation flow. It is a route and selected workflow audit, so untouched controls are not counted as verified. The full screenshot, interaction, accessibility, and native checklist remains open.

## Final audit evidence

[Acceptance gallery](redesign-evidence/gallery.html) pairs the six supplied references with comparable app captures and shows an earlier report beside the current report. Actual signed-in captures cover 39 role and route combinations on desktop, tablet, and mobile, plus dark desktop. These comparisons do not imply reference parity.

| Phase | Result and remaining work |
|---|---|
| Visual | Signed-in Playwright capture completed across 39 combinations. Full public, invite/reset, native role and screen comparison remains open. |
| Functionality | Previous signed-in checks cover submission, approval, cross-tenant restrictions, report export and private evidence. Exhaustive control verification remains open. |
| Analytics | Weekly totals and CSV previously reconciled against the disposable dataset. Interactive tooltip and drill-down coverage remains incomplete. |
| Android | Superseded by the [release blocker matrix](redesign-evidence/RELEASE_MATRIX.md). |
| iOS | Current Expo iOS export passed. Xcode Command Line Tools are selected and simctl is unavailable. Runtime not verified. |
| Accessibility | Automated dark-mode axe scan ran for 39 combinations. Fixed shared profile menu naming, several contrast failures, and unlabeled audit filters and visit fields. Remaining page-specific findings and complete manual review are open. |
| Billing | Checkout and subscription changes require a Stripe test-mode key and test price IDs in the isolated environment. No Stripe calls were made. |
| Gallery and release | Captures and both logs are under `docs/redesign-evidence/`. Nothing pushed, merged, deployed or billed. |


## December 2, 2026 release blocker follow-up

Strict check-in is enforced in PostgreSQL for both authenticated submission paths. The configured store center and radius control the decision. Stores without an override use their saved coordinates and a 150 m radius. A successful reading must be at most 60 seconds old, no more than 10 seconds ahead of the server, and accurate to 50 m or better. The database returns the timestamp used by the visit timer. Disconnected submissions stay on the device until the server accepts them. Web and Android timers derive elapsed time from the stored acceptance timestamp. Android now registers the store fence with an identifier that fits the platform limit. The emulator used simulated GPS and manual confirmation.

See the [functional and release matrix](redesign-evidence/RELEASE_MATRIX.md), [accessibility report](redesign-evidence/ACCESSIBILITY.md), and [acceptance gallery](redesign-evidence/gallery.html).

## UI/UX Refinement V3 — December 2, 2026

The product overview now uses a dedicated compact layout. Detailed dashboard filters, audit links and reconciliation remain available from the overview. Native uses shared safe-area navigation, task-first Today, separate manager and admin summaries, a store timeline and confirmed visit execution. The continuous-tracking start control was removed from the native field workflow. Web now labels and records one explicitly requested checkpoint. Strict server geofence validation and signed evidence paths were preserved.

See the [V3 acceptance report](redesign-evidence/v3/Acceptance-Report.md) for corrected issues, matched heights, test coverage and remaining gates.

## V3 release candidate — December 2, 2026

The independent review conditionally approved the V3 design for staging. This pass retained that design direction, refined wide-screen use, row links, mobile navigation clearance, native notifications and operational formatting, and added attributable journey events. The disposable Supabase test verified owner reports and a separate destination arrival from strict check-in. The report now counts anomalous durations and leaves unsupported averages empty.

The [release candidate report](redesign-evidence/rc/Release-Candidate.md) and [staging and physical-device runbook](redesign-evidence/rc/Staging-and-Android.md) record current verification, staging configuration, APK instructions and rollback. Hosted staging, Android callback delivery on a phone, exhaustive action and screen-reader coverage, iOS runtime and Stripe sandbox are open.

## Store location picker reliability — December 2, 2026

Store create and edit now use Leaflet with attributed OpenStreetMap tiles when Google Maps is unconfigured or fails to load, authenticate, authorize, or render. Known billing and API errors have specific messages. When Google reports only a generic authorization failure, the picker shows the possible causes without guessing. Google Places can still fill the address and coordinates when available. New stores default to India and accept international country codes and coordinates.

Manual coordinates and either map update the same form values. The store API persists those values, and the existing server-side visit checks continue to use the stored coordinates and configured radius. This change adds no migration, tracking, or paid provider. OpenStreetMap tiles are best-effort, so manual coordinate entry remains available when imagery is blocked.

Playwright against disposable Supabase verified late Google authorization failure, billing and Places denial, international autocomplete, live tile rendering, pin selection and drag, and manual create and edit with both map providers blocked. An employee visit assigned to the newly saved store rejected an outside reading and verified a reading at the saved center.

The first production smoke test exposed a separate Google billing overlay that appeared after tiles loaded without calling the authentication handler. The follow-up recognizes this overlay by the provider’s diagnostic link. A browser regression fixture reproduced the late overlay and verified that Leaflet replaced it.

## Geoapify store location search — December 3, 2026

Store creation and editing use debounced, authorized Geoapify Places search by store name, city and optional locality. Leaflet plots matches, supports manual pin placement and drag, and previews the default 150 m radius. Geoapify resolves coordinates from a typed address and offers the nearest known address for a pin. Store address and coordinates remain editable. Google Places is an optional disclosure. The mobile manager/admin overview opens the existing web workspace to manage stores.

The lookup uses a production-only server secret, a ten-minute in-memory cache for provider responses and a database-enforced budget of 2,700 credits/day, four calls per second and 18 calls per user per minute. The duplicate trigger serializes same-name registrations within each tenant and rejects matches by normalized address or near-identical coordinates. It does not rewrite existing stores, visit policies or geofence configuration. Roll back the web app independently if necessary. If the trigger needs correction, ship a reviewed forward migration that changes only the duplicate trigger or lookup budget.

Local verification covered 668 web/database tests, 56 native tests, and Android/iOS bundle exports. Browser verification used disposable Supabase and labeled provider fixtures for role checks, map results, form autofill, pin drag, reverse lookup, 150 m preview, duplicate rejection and edit persistence.

### December 4 location verification

The geofence event schema now uses the shared 150 m store default when a device omits its radius. The automatic departure regression in `phase11-mobile-geofencing.test.ts` previously recorded 120 m for that input. All seven geofencing service tests passed after the change.

A disposable four-store itinerary retained the chosen order, arrival times and service durations after manual reordering, optimization and reload. After two checkouts, the employee mobile web and admin desktop views showed 50% completion, two remaining stores and the expected next stop. The Android API 36 QA app showed the same visit counts and next store. The four-store run used straight-line estimates. Earlier road geometry evidence covers a separate three-store Geoapify run. The verification package includes the screenshots. Physical-device testing and remote push delivery remain open.

## December 4 Android field operations pass

The dedicated `codex/android-field-operations-ux` branch adds the navy design tokens, native role navigation, Today route actions and queue visibility, an approval inbox, interactive reports and store search. The [Android implementation report](../MOBILE_UI_UX_IMPLEMENTATION_REPORT.md) records the modified files, emulator screenshots, executed checks, and remaining staging and physical-device verification.

## Android v2 local QA candidate · December 4, 2026

Implemented role-specific tabs, native directory and trip-request stacks, a queue-backed synchronization screen, scoped visit-history caching, compact field KPIs, route previews, appearance preferences and checkout confirmation. Existing API and outbox handlers remain responsible for accepted mutations. No production release was performed.

The local QA bundle in Downloads includes accepted references, emulator captures, frame statistics, type checking, 70 mobile tests and 685 web tests. It covers all 23 prototype tasks, including tasks presented as sections or dialogs. Visual parity, comprehensive offline coverage, physical-device accessibility and the 16.7 ms frame budget remain open. See QA.md in the bundle for scope and limitations.

## December 6 Android Today offline follow-up

Today now saves a same-day display copy of the employee's itinerary in the existing account- and workspace-scoped cache. The saved view shows the next stop, sequence and progress. Live access is required for execution, and a server access denial removes the saved copy. The API client now treats a failed trip-list connection as a transport error so the cache can restore the route.

The local ARM64 release candidate passed the signed-APK fixture flow for offline process restart, retry after reconnecting and cache eviction after a 403 followed by another offline restart. The mobile suite passed 94 tests, including eight cache regression cases, the web suite passed 688 tests, and both dependency audits reported zero findings. The matched host-GPU benchmark and approved-screen gallery are recorded separately from physical-device acceptance.

## December 6 Android chart parity follow-up

The shared daily visits chart now has an aligned numeric scale and gridlines. Zero-count bars begin at the zero baseline. The selected-day controls retain their date, count and selected state. On compact widths and at 200% system text, the chart switches to selectable list rows. The signed ARM64 QA candidate displayed the numbered chart in light and system dark modes. Selecting December 4 showed seven completed visits at normal size and in the large-text list. The full web and mobile suites passed 688 and 94 tests, and both dependency audits reported zero findings.

## December 6 Android checkout readiness follow-up

Complete visit now stays disabled until the active visit's checklist is available and all required answers are saved. The notes field remains available while checklist work is incomplete. Saved offline answers retain their normal queue ordering, and the existing server checkout validation remains authoritative. The signed release build blocked checkout with two required items unanswered, then enabled it after both answers were saved. Against the local FieldTrack API and Supabase, a valid offline checkout persisted through a restart and replay advanced the route to the second stop after server acknowledgement. Web tests passed 688 cases, mobile tests passed 95, and both npm audits reported zero findings.

## December 6 Android automatic outbox recovery

Transport errors leave visit outbox work retryable with a 60-second maximum backoff. The drain also recognizes the saved connection error from older builds. Validation failures still require that the user resolve the issue. In a signed-APK test, a controlled proxy interrupted five checklist transfers. Both required answers and checkout survived process restart as three queued actions. Restoring the proxy allowed both checklist updates and then checkout to complete automatically against the real local API. The full web and mobile suites passed 688 and 96 tests. Both npm audits returned zero findings.

## December 6 Android trace measurement follow-up

The signed retry APK's twelve-switch Today, Trips and Visits scenario was profiled with and without Perfetto. On this host-GPU emulator, gfx atrace alone reproduced the lower recorded frame completion times seen in full traces. FrameTimeline-only repeats retained the untraced 17 ms median. The slowest candidate main-thread callback in the full traces waited about 21 ms on the rendering handoff. The updated QA archive includes the per-source control, raw frames and SQL. The untraced 8.11% jank result remains the acceptance measurement.

## December 7 Android recent-app privacy

The signed bd85613 APK exposed the unlocked workspace in Android Recents despite locking on re-entry. The new Android release uses the Expo secure window while device lock is enabled. The API 36 test confirmed a blank overview card, a locked workspace on return, and restored screenshot capture after disabling the preference. The Expo module initializes with Android's normal screenshot detection permission and the app registers no JavaScript screenshot listener. Broad image-reading permission was excluded. The emulator credential was restored. TypeScript, 688 web tests and 96 mobile tests passed. Both dependency audits returned zero findings.

## December 15 Android operations and GPS checkpoint

The QA APK was built from `a7f9b08` with SHA-256 `782441e153ae0d296e1fda4d8efc64d8f52b37933d06d15db2510facbaab2ff8`. The release uses the ARM64 ABI, local signing and the Android loopback API. No production data or provider credentials are required.

- [x] `b3e1dc1` allows private networks to retry queued writes. Only the server acknowledgement clears an item.
- [x] `6736a3e` scopes store and employee names in visits and trips. The briefing counts checkouts. The local account tests verified that accepting a suggestion left the trip unapproved.
- [x] `fbccaf6` updates location consent, trip tracking, fix validation and session cleanup. The isolated API denied post-session writes and limited sample reads to the employee.
- [x] `a7f9b08` adds workspace invitation entry, territory reports, the admin briefing, trip progress and visit timelines. The screenshots include `admin-trip-milestones.png`, `admin-briefing-offline.png` and `manager-dashboard-dark-large.png`.
- [x] Web and mobile `npm test` passed 699 and 147 tests respectively. Both `npm run typecheck` checks and both `npm audit --json` checks passed. Web lint, migration lint, the web build and Android `:app:assembleRelease` succeeded.
- [x] The local `FieldTrack-Android-Final-QA.zip` contains 194 verified native captures and 26 reference images. The release and screenshot manifests, all file hashes and the embedded gallery passed verification. Offline checklist replay, GPS consent, camera and PDF recovery passed against loopback Supabase. The initial camera pending-message timeout and successful fresh-visit retest are both documented.
- [x] Matched host-GPU emulator tab navigation measured 12.03% baseline and 9.27% candidate median jank. The candidate median frame time was 17 ms and p95 was 19 ms. First-page scrolling showed 0% median jank. Perfetto recorded delayed buffer acquisition and one 17 ms Fabric mount. Navigation remains above the 5% limit.
- [ ] The app requested two regions and Expo registered the task, but no notification appeared in 300 seconds. A clean API 36 recheck found Google Play services in `DisabledState` when it received the request, with network location consent off and zero registered geofences. See `tests/geofence-provider.log` in the QA archive. Confirm delivery with a working provider on a physical phone. Review the missing map tiles and the scrolled drawer at 200% text.
- [ ] Confirm real location, background delivery, Expo/FCM, physical-device performance and final visual acceptance separately.

## December 16 Android provider and drawer verification

The signed ARM64 QA APK came from `35ce0c1`. Its SHA-256 is `ed534ddc7db4479036f5bdf2549542524fdefe6124256425bb2899e5a489f3f7`. It uses a local certificate and a loopback API. The four isolated server smoke logs were retained from `a7f9b08` after checking that the server source had not changed.

- [x] `3f62c7a` updated `ActiveTripScreen.tsx`, `GeofenceStatusBanner.tsx`, `geofencing.ts` and its tests. The warning leaves revocation available and registration retries when the provider recovers. `35ce0c1` keeps the scrollable `WorkspaceDrawer.tsx` between Android system insets. See `arrival-geofence-monitoring.png` and `compact-dark-drawer.png` in the gallery.
- [x] Web and mobile `npm test` passed 699 and 149 tests. Both `npm run typecheck` and both `npm audit --json` checks passed with zero advisories. Web lint, migration checks, the web build, release assembly and APK signature verification passed. The emulator verified GPS opt-in and termination, ordered checklist replay and private PDF and camera upload recovery after a storage outage and restart.
- [x] The new local `FieldTrack-Android-Final-QA.zip` passed `python3 qa-tools/verify-archive.py FieldTrack-Android-Final-QA.zip` and `shasum -a 256 -c FieldTrack-Android-Final-QA.zip.sha256` with exit code 0. All 194 captures match one installed APK. Reviewed 26 comparison pairs and tested both galleries at 320 and 1280 pixels. See `QA.md` in the ZIP for design differences and device limits.
- [ ] Matched host-GPU emulator navigation jank fell from 12.12% to 7.89%. All three runs missed the 5% limit. Median p50 and p95 were 17 and 19 ms. First-page scrolling had 0% median jank. An exploratory second page reached 32 ms p95. Median cold activity time rose from 228 to 294 ms. Today was visible by two seconds in 4/4 runs and the early Trips interaction met that limit in 2/3. Recheck the long Android draw waits on 60 Hz hardware.
- [ ] The provider diagnostic returned code 2 with network location disabled, no registered regions and no delivery in 300 seconds. Check a consented physical crossing, real GPS, camera and accessibility, live Expo/FCM, map coverage and visual acceptance. No branch was pushed or deployed during this checkpoint.

## December 16 Android release candidate and server verification

- [x] Kept the approved web frontend unchanged. Android adds attributed store and route maps, GPS confirmation, native tab feedback and scoped loading and offline states. The local ARM64 release APK came from `1df3997` with SHA-256 `875f0c9899fc127b47c346f0db98a9c526432cced1fa9bc926746682f7b266cc`. The later three mobile file changes exactly match Prettier output on those sources. It is a loopback QA package signed with a test certificate.
- [x] Verified all 23 comparisons plus two role dashboards and large text against the installed APK hash. The mobile visit page combines evidence and notes, checkout uses a native dialog and route lines show stop order. The gallery and local report document the remaining visual differences.
- [x] Verified employee-only location records, consent and closed sessions through local API and regression tests. Tested 90-day retention across four raw GPS tables, store boundary roles and outbox cleanup. Local Supabase reported zero warnings or errors after splitting the existing geofence policies and limiting table privileges.
- [x] Ran the isolated review and assignment flows. Android replayed the saved checklist before checkout. Private PDF and camera JPEG downloads matched uploaded content after restart. The notification inbox retains compatibility with the previous schema pending separate database release.
- [x] At `1011873`, 713 web and 156 mobile tests, type checks, lint, 46 migration checks and the local web build passed. Both dependency audits returned zero findings.
- [ ] Median matched emulator navigation jank fell from 16.67% to 2.06%, with 62 versus 48 missed deadlines across 36 taps. Frame count increased. Median p95 was 34 versus 26 ms, and the slowest candidate run reached 48 ms. Scrolling p95 rose from 18 to 22 ms. Candidate visible content arrived within two seconds in four trials. Early Trips taps opened Trips in all three trials, but the host received the screenshots in 2,006–2,031 ms.
- [ ] Production acceptance remains open. Complete physical 60 Hz, real GPS, arrival notification, camera and accessibility checks, provider delivery and design review. Release of database migrations and distribution of a production-signed APK are separate from publishing source.

## December 16 production release candidate 0.1.1 (6)

- [x] Android production builds pin the API and Supabase project, hide server selection and reject stale sessions from a different origin. The Android identifier stays com.fieldtrack.mobile. The test-certificate QA package remains separate.
- [x] Both decision RPC versions enforce team scope. The new version checks the submitted timestamp while holding the trip lock. Opted-in workers enqueue an owner alert in the same transaction. Only a missing new RPC invokes the older RPC. Leave FIELDTRACK_TRIP_PUSH_WORKER_ENABLED unset until the scheduled worker, server Expo credentials and receipt checks are operational.
- [x] Local npm test passed 727 web and 162 mobile tests. Both type checks, web lint, npm run build, npm run lint:migrations and both npm audit --json checks passed. The template check caught a nonempty example flag, which was cleared before rerunning the complete suite. Supabase dry-run listed six migrations with no seed or role changes.
- [ ] Release evidence, installation, signing, database verification and rollback details belong in PRODUCTION_DEPLOYMENT_REPORT.md for the final merged commit. Physical GPS and live Expo/FCM delivery require device checks. No change to web presentation.

## Sprint 1: Manager trip assignment

- Managers assign new trips from the web trip planner using an active employee explicitly assigned to their team.
- Two additive migrations introduce the assigned status and assignment audit event. The database writes a trip, ordered stops, and the audit event in one transaction. Legacy trip states and approval entry points keep their existing behavior.
- Local isolated PostgreSQL verification uses PGlite and repository migrations and seed fixtures. It covers successful assignment, employee visibility, denied role and tenant access, invalid store scope, and audit attribution.
- Signed-in browser screenshots and hosted verification are pending. Apply the enum migration before the assignment RPC migration in an approved environment.
- Next function, after manual review: editing assigned trips.

- Assignment review: added the Assigned filter, manager-specific empty states, batched profile lookup, and direct RPC regression checks for invalid plans and audit writes. Complete the follow-up lifecycle before enabling manager assignment in production.

## Sprint 1 final implementation review

The manager-assigned workflow is available on the `Bhavesh-sprint-1` branch. Legacy employee requests retain their original approval journey. New assignments have a separate lifecycle and preserve their audit trail.

- Managers can assign and edit trips for active employees explicitly assigned to their team. After activation, a manager can send an audited update and use the web workflow to reschedule an unstarted stop.
- The assigned employee explicitly starts the trip. Standard geofence verification remains available. A manual visit with a reason is stored as pending verification, and checkout cannot mark it verified.
- Managers can cancel assigned or active trips with a reason. A cancelled visit is retained with an abandonment timestamp and no longer blocks the employee's next active visit.
- The employee submits after completing the visits and synchronizing at least one valid evidence object per planned stop. Checkout does not submit the trip. The web interface preserves pending submission intent and offers a retry after evidence sync. The manager's completed work queue uses the actual server review state.
- Managers can request corrections, employees can add supporting evidence and a correction note, and managers close the resubmitted record. Unverified visits require a manager review note at closure. Ordinary workflow actions are blocked after closure.
- A manager can read a point explicitly shared by the employee during an active session. Ending tracking removes the shared point. Raw location access stays subject to the existing employee-private policies. Audit events also produce in-app employee notifications.

### Verification

- Web: production build, TypeScript, ESLint, and 697 tests across 78 files passed. The database suite exercised assignment through closure, cancellation during a visit, cross-role denial, late evidence, a missing storage object, and tracking termination.
- Expo: TypeScript and 79 tests across 17 files passed, including the assigned API route and pending-evidence response.
- Migration lint validated all 46 migrations without errors or warnings.

### Staging walkthrough

1. Use a test manager and an active employee linked to their team. Assign a trip with an active store, edit it, and open it as the employee.
2. Start the trip, complete a normal visit and separately try an unverified visit with location denied. Confirm the unverified label remains after checkout.
3. Try submission before syncing evidence. Confirm the manager's completed-work queue stays unchanged. Synchronize evidence and retry, then open the trip in the manager queue.
4. Request a correction. Add evidence or a correction note as the employee, resubmit, and close as manager after reviewing the evidence.
5. In a separate active trip, share a location and cancel while a visit is open. Confirm the tracking session ends, the shared point is unavailable, and the employee can check in on another trip.

Remaining release checks are an authenticated staging walkthrough and physical-device checks for permissions, location sharing, and offline behavior. The mobile review and correction screens link to the browser for evidence work. Automated background submission retries, full offline recovery, and final production retention settings remain outside this Sprint 1 implementation. Hosted migrations, deployment and merge require their own approval.

## Sprint 5 release acceptance

The Sprint 5 candidate adds release verification for assigned-trip, checklist,
evidence, expense and notification database contracts. The authenticated smoke
script checks stable GPS validation codes, and its isolated Supabase workflow
runs on the Sprint 5 branch. The PGlite integration suite passed all 34 tests.
The smoke script passed syntax validation. The hosted workflow, physical-device
walkthrough, recovery rehearsal and pilot still require their own evidence.
See the [Sprint 5 release record](SPRINT_5_RELEASE_RECORD.md).

## Integration of Bhavesh sprints 1 through 5, including 3.5

Merged the cumulative sprint history at c9a4933 with 627aebe. Preserved GPS expiry checks, checklist gating, progress views, offline retries and per-trip evidence ordering. Kept the authenticated smoke workflow's main branch push filter. The merge diff records all affected paths.

Local checks exited 0 unless noted.
- Web and database checks passed with `npm run typecheck`, `npm run lint`, `npm run lint:migrations` (60 migrations), `npm test -- --maxWorkers=2` (752 tests), `npm run build` (local placeholder configuration) and `npm audit --omit=dev --audit-level=high`. An initial concurrent run had two database hook timeouts and an outdated notification mock expectation. The revised test checks follow-up recipient scope.
- In apps/mobile, `npm run typecheck`, `node ../../node_modules/vitest/vitest.mjs run` (170 tests) and `node ../../node_modules/eslint/bin/eslint.js src index.ts` passed after updating outbox payload expectations. Initial npm test and lint invocations lacked the shared binaries during installation.
- No device, screenshot or hosted smoke verification in this merge. The 13 new migrations require a separate database release before using the new schema.

## December 17, 2026 — Android review decisions and GPS session regression

- Extended `scripts/authenticated-smoke.mjs` to check employee-only visibility of consented samples, the latest location and tracking sessions. A manual stop and final checkout each closed a distinct session. In both cases a fresh API write returned 409, direct insertion returned 403 with SQLSTATE 42501, and the employee still had one sample.
- The isolated Android manager returned a trip with a reason. The employee read the reason and resubmitted. The manager approved it and the employee saw the approval. Database transitions and event counts matched. Separate API checks rejected stale and out-of-team decisions. No customer accounts were used.
- Web and mobile each passed `npm test` (727 web, 162 mobile), `npm run lint`, `npm run typecheck` and `npm audit --json --fetch-retries=1` (zero findings). Web also passed `npm run lint:migrations` (47 migrations) and `npm run build`. All exited 0. Vite warned about future config loading. The smoke script had an existing Prettier mismatch. Changes were kept to the GPS coverage.
- `node --check scripts/authenticated-smoke.mjs`, `git diff --check` and the QA directory's `bash qa-tools/recheck-consent.sh "$REPO"` exited 0. The last command ran the authenticated API portion through private object recovery against loopback services. It excluded browser and full project restore phases.
- No application source changed since the Android build at `ecf3ea8`. The web dependency patch is on `627aebe`. The local ARM64 QA APK SHA-256 is `0fadf330c382db742310cd08656289dab3ba12df08278795079868cde398957b`. The gallery now includes 202 same-APK captures, including five decision screens. From the QA directory, `python3 qa-tools/verify-required-gallery.py`, `python3 qa-tools/package.py --gallery-only`, `python3 qa-tools/refresh-release-report.py`, `node qa-tools/render-report.cjs` and `node qa-tools/verify-gallery.cjs` exited 0. All 26 reference pairs and 228 gallery images passed integrity or decoding checks. Visual acceptance remains open.
- Matched tab runs on the host-GPU emulator recorded median jank of 12.03% for the baseline and 0.41% for the candidate. Frame p95 was 21 ms and 18 ms respectively. The 16.7 ms target remains open. Review the separate reduced-motion diagnostic, verify physical GPS and background arrival, test remote push delivery and accessibility on a phone, and repeat production workflows using designated accounts. No deployment accompanied this test change.

## December 18, 2026 — Reduced motion and compact navigation

- Updated `docs/QA_CHECKLIST.md` with the 320 dp navigation check and a separate reduced-motion performance gate. These checks used the existing release QA APK from `ecf3ea8`. No application files, credentials or deployment changed.
- The matched reduced-motion test failed performance acceptance. Across 24 switches on each build, the candidate had 49 late frames of 107 and the baseline had 32 of 246. Repeating taps on Today also produced misses. All 49 late candidate switch frames in the untraced samples submitted commands on time. The separate candidate traces showed ten late presentations when entering Trips from Today. Eight were classified as buffer stuffing and two as app deadline misses. Native mount and dequeue time require further profiling. The ordinary-motion sample cannot establish performance with animations disabled.
- The dashboard header and bottom tabs passed 42 bounds checks, including 48 dp minima, and twelve tab selections at 200% text. The six new 320 × 640 dp captures bring the gallery to 208 images of the same QA APK. These checks do not establish hardware accessibility, GPS, notification delivery, visual acceptance or sustained 60 FPS.
- Commands run from the local QA directory exited 0. They included `python3 -u qa-tools/compare-reduced-motion.py "$BASEAPK"`, `python3 qa-tools/reduced-motion-analysis.py`, `python3 -u qa-tools/compact-targets.py`, `python3 qa-tools/verify-required-gallery.py`, `python3 qa-tools/package.py --gallery-only`, `python3 qa-tools/refresh-release-report.py`, `node qa-tools/render-report.cjs` and `node qa-tools/verify-gallery.cjs`. The archive includes raw measurements, the four traces, the role-specific bounds and the runnable checks. The disposable emulator and synthetic fixture server were stopped.

## December 18, 2026 — Android tab feedback with motion disabled

- In `apps/mobile/src/components/WorkspaceTabs.tsx` the selected tab indicator now takes over from the temporary Android highlight when motion is reduced. The unselected tab still responds to a press. The change leaves the native ripple for normal motion, iOS feedback, accessible labels, routing and authorization intact.
- Rejected an independent experiment retaining the employee list. It reduced synthetic list GETs from eight to five in four cycles, but required 5.36 MiB more median process memory and left 48 missed deadlines on each build. Those edits were removed before building the feedback fix.
- The QA directory contains two alternating-order A/B comparisons against the previous QA APK on the same host-GPU emulator. The old button produced a pair of misses about 133 ms apart in every reduced-motion switch. With the fix, misses fell from 49 of 105 frames to 26 of 82 over 24 switches per build. Tapping the current tab 24 times produced zero extra frames. Normal-motion misses were 10 of 957 and 5 of 961, respectively. These are pooled counts from two runs per build. Reduced-motion performance still misses the target. Verify on a phone.
- From apps/mobile, `npm test` (162 tests), `npm run lint` and `npm run typecheck` exited 0. The local release build used `./gradlew :app:assembleRelease -I "$QA/qa-tools/qa-version.gradle" -PreactNativeArchitectures=arm64-v8a --offline --max-workers=4` in android. Gradle, `apksigner verify --verbose --print-certs` and `git diff --check` exited 0. New ARM64 QA APK SHA-256 is `0229aef191ad313e5e3f7b507f3b7522bcf4760fe2355a723bedea5acbc49d87`. The QA build uses a test certificate and loopback backend.
- `qa-tools/verify-feedback.py` checked the held highlight, persistent selection, reselection and Back on the new APK. The comparison runner, trace extraction, totals and `python3 qa-tools/tab-timing.py` exited 0. The earlier 208 screenshots remain attached to their original APK. Capture the new gallery separately. No production release or external writes.

## December 22, 2026 — Expo toolchain advisory and signed QA rebuild

- A repeat mobile audit identified 12 high-severity entries rooted in [GHSA-rwwr-mcmf-whxp](https://github.com/advisories/GHSA-rwwr-mcmf-whxp). The dependency chain runs through Expo config plugins, xcode and simple-plist. Kept Expo 58.1.0 and scoped the override in `apps/mobile/package.json` to simple-plist. Only the plist lock entry changed, from 3.1.1 to 5.0.1.
- The isolated `npm ci --ignore-scripts --no-fund --no-audit` and compatibility checks on Node 24 passed. Verified XML and binary write/read, stringify/parse with nested values and Unicode, xcode imports and Expo prebuild configuration. Both package roots passed `npm test`, `npm run lint`, `npm run typecheck` and `npm audit --json --fetch-retries=1` (727 web and 162 mobile tests, zero audit findings). Web `npm run lint:migrations` (47 migrations), `npm run build` and mobile `npx --no-install expo export --platform all --max-workers 2` with an isolated output directory exited 0.
- Android `./gradlew :app:assembleRelease -I "$QA/qa-tools/qa-version.gradle" -PreactNativeArchitectures=arm64-v8a --offline --max-workers=4` and `apksigner verify --verbose --print-certs` exited 0. The signed local ARM64 QA APK has SHA-256 `895921f4dfbf8ce56b0252ae8a57a66689cef31547c747bfa8d2832433149643`. The earlier APK and new APK had identical entries except for the React Native development server resource in resources.arsc. Use new captures and measurements for the patched APK.
- Keep the earlier unset animator-scale result visible alongside the explicit 1.0 and 0.0 checks. The unset run showed 38.46% median jank and a worst run of 32 ms at p95. No production deployment or GitHub write took place. Physical-device acceptance remains open.
