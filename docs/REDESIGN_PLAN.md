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
