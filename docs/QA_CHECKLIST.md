# FieldTrack — QA and release gates

Use the actual project scripts/package manager. All boxes are unchecked intentionally. Mark PASS / FAIL / BLOCKED / N/A with reason and evidence. A screenshot is not a functional test; a mock test is not proof of real-device location behavior. Use isolated test tenants, synthetic records and sandbox providers. Never capture secrets, live employee locations, personal evidence or production customer data.

## Build and static checks
- [ ] Record baseline and final lint, typecheck, unit tests, production web build and native typecheck/bundle commands with exit codes.
- [ ] Run existing CI and regression suites; use Playwright for web and Maestro or existing native E2E tooling if supported. Avoid installing tooling without checking compatibility. No unexplained warnings or regressions.
- [ ] No hardcoded mock values in production, dead buttons, console errors, broken routes, leaking logs, unused dependency churn.

## Role and security (release blocking)
- [ ] Employee sees own data/navigation only; manager sees assigned team only; admin sees organization only.
- [ ] Unauthorized direct routes, deep links, API mutations, storage objects, exports, other tenant IDs and role manipulation rejected server-side/RLS.
- [ ] Self-approval blocked, no action on unauthorized visit, session expiry/reset/invite/logout handled.
- [ ] Evidence private, signed URLs access-controlled; secrets not exposed; billing and invite states truthful.

## Core workflow matrix
| Scenario | Expected result |
|---|---|
| Create trip with origin/destination, dates, purpose, stores | Valid persisted draft/submission; invalid dates/required fields blocked |
| Double submit / retry | One mutation, no duplicate trip |
| Manager approve/reject/request change | Authorized transition, timestamp/reason/audit, status updates |
| Employee opens denied/other trip | No private data or action |
| Store geofence inside, fresh accurate fix | Server validates assignment and check-in, timer begins from accepted time |
| Outside radius, stale/poor GPS, denied permissions | No confirmed check-in; clear recovery |
| Mocked location / replay / duplicate | Existing safeguards and idempotency exercised; no false confidence |
| Enter, exit, re-enter, app kill/restart | Correct state transitions; no repeated starts; OS limits documented |
| Checkout | Correct authorized transition and duration; timer stable after resume |
| Offline visit/checklist/evidence | Pending state, persistent queue where supported, retry/reconcile once online |
| Network/API failure | Retain form, actionable error, no fabricated success |
| Evidence upload / invalid file | Progress, validation, private access, cancel/retry |
| Missing milestone source | Planned/self-reported/unavailable, never verified automatically |
| Report filter and drill-down | Totals reconcile against fixtures; role/tenant scope respected |
| Export | Matching filters, authorized columns, safe CSV output |
| Empty/null/zero/large dataset | Truthful and usable display, no crashes |
| Invite/billing provider disabled | Accurate status, safe failure, no pretend success |

## Visual and responsive
- [ ] Web widths 320, 375, 390, 768, 1024, 1440px; no page horizontal overflow, clipped text, sidebar overlap or inaccessible controls; table overflow contained.
- [ ] Native Android and iOS representative small/large devices, safe areas, bottom bar, keyboard, font scaling, system back/deep-link navigation, orientation per supported policy.
- [ ] Light/dark, focus/hover/pressed/disabled/loading, error/empty/offline, long names, localization, timezones, reduced motion.
- [ ] Visual consistency: semantic tokens, icons, spacing, borders, chart labels, one primary action, no AI-slop decoration.
- [ ] Screen reader and keyboard navigation; WCAG 2.2 AA target, visible focus, accessible labels, chart alternatives; native 48dp targets and scalable text. Automated accessibility scan plus manual review where possible.
- [ ] Capture before/after screenshots of each core workflow and role; note viewport/device/theme and use fixtures only.

## Native location test gates
- [ ] Android/iOS location permission grant/deny/revoke, precise vs approximate, airplane mode, background/foreground, battery saver, app terminated and resumed; test real devices where available.
- [ ] No off-trip or unauthorized collection. Verify actual background location lifecycle and consent disclosure before enabling automatic arrival. Check manager UI never exposes live tracking pins or raw route replay.
- [ ] Confirm event latency and OS limitations from actual tests, not a promised 60-second SLA. Emulated coordinates verify code paths, not field reliability.
- [ ] Document unsupported device or unrun test as BLOCKED, not PASS. No paid EAS builds without explicit budget authorization.

## Release decision
Critical gates: tenant/role isolation, auth, approvals, visit validation, duplicate writes, evidence privacy, real analytics, no regression in essential workflows, responsive and accessible navigation. Any critical failure blocks release. Provide exact results, changed files, screenshots, known blockers, and separate production approval. Record staging-only tests distinctly from production verification.

## December 1, 2026 evidence status

| Gate | Result | Evidence |
|---|---|---|
| Web and mobile static checks | PASS | Web lint and both typechecks exited 0. |
| Existing regression suites | PASS | 629 web tests and 53 native tests. The lower-concurrency web run completed all database setup hooks. |
| Builds and bundles | PASS | Next.js production build, Android and iOS Expo bundles, and a local Android debug APK. |
| Signed-out web and Android layouts | PASS for exercised screens | Web sign-in was checked for password visibility and theme navigation. Six protected routes redirected to login. Android sign-in was captured in both system themes. |
| Reports UI with synthetic records | PASS for exercised states | Six viewport widths, keyboard chart data disclosure, failed request, retry, CSV download and empty report. |
| Signed-in role and provider workflows | BLOCKED | A disposable authenticated backend and test accounts were unavailable. Existing unit and isolated database tests ran. |
| Native location lifecycle, evidence and iOS runtime | BLOCKED | Signed-in device fixtures and Xcode simulator tools were unavailable. Android signed-out runtime and both bundles were verified. |
| Full route visual and accessibility review | OPEN | Only the screens and states documented in the evidence folder were exercised. |
| Staging or production release | PENDING | Owner review and remaining release gates are required. |

See [redesign evidence](redesign-evidence/) and the [implementation checkpoint](REDESIGN_PLAN.md#december-1-2026-implementation-checkpoint).

## Authenticated local evidence update

- PASS: Four local Auth accounts, three role walkthroughs across 39 route and role combinations, and a second tenant with a distinct trip.
- PASS: Employee restricted endpoints, two-way cross-tenant trip isolation, manager self-approval denial, trip submission and manager decision dialog, private evidence upload and signed download, and denial of cross-tenant evidence access.
- PASS: Manager reporting rows reconcile with weekly totals and the CSV excludes the other tenant. Core route overflow checked at 320, 390, and 768 pixels.
- PASS: Android employee sign-in, Today, trip detail, in-app approval notification display, and GPS-unavailable state.
- OPEN: Every control and form, complete visual comparison of every route, admin and manager native walkthroughs, Android verified geofence lifecycle and offline evidence flows, provider-backed checks, and full accessibility verification.
- BLOCKED on this host: iOS runtime. Xcode simulator tooling is unavailable.

See the [feature matrix](REDESIGN_PLAN.md#authenticated-qa-checkpoint) and [signed-in browser log](redesign-evidence/authenticated-web.log).

## Final audit evidence update

- PASS for measured scope: 39 signed-in page combinations captured on desktop, tablet and mobile, with automated narrow-width checks and dark desktop captures.
- PARTIAL: automated accessibility inspection covered 39 dark desktop pages and exposed shared contrast and labeling problems. Fixes do not establish full conformance.
- OPEN: individual control verification, simulated Android GPS lifecycle, native manager/admin walkthroughs, tooltip and drill-down coverage, final public-route comparisons, manual screen-reader review.
- BLOCKED: iOS runtime without simctl and Stripe flows without local test-mode credentials and test price IDs.
- Superseded by the release blocker follow-up below.

See [functional matrix](REDESIGN_PLAN.md#final-audit-evidence), [gallery](redesign-evidence/gallery.html), and [initial automated audit](redesign-evidence/final-visual-audit.log).


## Release blocker follow-up

- [x] Server-side default and configured geofence enforcement, stale/unavailable/inaccurate location rejection, ownership, idempotency, audit and server-accepted timestamp regression coverage.
- [x] Signed-in browser rejection and accepted visit navigation, rejected automatic-event replay against the disposable database, and timer persistence after reloading the web visit.
- [x] Android simulated GPS receipt, outside rejection, valid check-in, persistent visit timer, offline checklist synchronization, native photo capture and upload, manual checkout.
- [x] Android manager and admin sign-in and Overview, Trips, Visits, History and Profile tabs.
- [x] Android location denial recovery and disabled check-in with an approximate-only ±2,000 m fix.
- [x] Android OS registration with the shortened geofence identifier and simulated coordinates on both sides of the fence.
- [ ] Android OS entry and exit callback delivery, full role action walkthroughs and physical device verification.
- [x] Signed-in desktop axe scan in both themes, keyboard skip links, approval dialog focus and dismissal, and an accessible report data table.
- [ ] Individual action coverage for every interactive control, remaining public and modal states, complete keyboard navigation, screen readers, and native touch target/font scaling review.
- [ ] iOS simulator runtime and Stripe sandbox provider flows. See the setup commands and test configuration in the matrix.

See the [release matrix](redesign-evidence/RELEASE_MATRIX.md), [accessibility report](redesign-evidence/ACCESSIBILITY.md), and [updated gallery](redesign-evidence/gallery.html).

## UI/UX Refinement V3

- [x] Capture settled overview layouts for all three roles at 320, 375, 390, 430, 768 and 1440 px, in light and dark.
- [x] Verify keyboard overview overflow and detailed-dashboard navigation. Scan the three overviews at 390 and 1440 px in both themes.
- [x] Verify the manager and admin activity chart, authorized totals, tooltip, weekly drill-down, table, territory filter, CSV and error recovery.
- [x] Capture Android employee home, itinerary, check-in, timer, checklist and evidence, and manager/admin overviews in both themes.
- [x] Verify the Android checklist pending state in airplane mode, confirmation after reconnect, camera evidence upload confirmation, and completed checkout.
- [ ] Complete exhaustive control-by-control testing, native screen-reader review, iOS runtime, and physical-device geofence callback verification.
- [ ] Independent visual acceptance. See the [V3 report](redesign-evidence/v3/Acceptance-Report.md).

## V3 release candidate — December 2, 2026

- [x] Record conditional visual approval for staging and retain the V3 design.
- [x] Verify signed-in dashboard bottom navigation clearance at 320, 375, 390 and 430 px for all three roles.
- [x] Verify journey attribution, ordering, idempotence, owner and workspace restrictions, and server-verified destination arrival independently of traveler reports.
- [x] Cover incomplete, malformed, reversed, zero-length and future report duration records.
- [x] Run web lint, web and native typechecks, 636 web/database tests, 56 native tests, migration lint, Next.js build and both Expo platform exports.
- [x] Prepare the dedicated staging settings, staging APK profile, phone runbook and rollback plan.
- [x] Rerun web chart and approval checks, private evidence isolation, twelve dashboard axe scans, and Android manager/admin tab walkthroughs.
- [ ] Finish the exhaustive interactive control and native assistive-technology audits.
- [ ] Validate hosting, produce a signed staging APK and run the physical Android callback and permission matrix.
- [ ] Run iOS simulator and Stripe sandbox workflows.

See the [release candidate report](redesign-evidence/rc/Release-Candidate.md).

## Store location picker reliability — December 2, 2026

- [x] Verify Google billing, authentication, Places authorization and blocked-script fallback using browser fixtures.
- [x] Verify live OpenStreetMap tiles and attribution, map click, marker drag and clear, and the India default.
- [x] Verify international address selection and coordinate handling.
- [x] Create and edit a store with both map providers blocked at 320 px in dark mode.
- [x] Verify an outside reading is rejected and a reading at the new store center is accepted by the server in disposable Supabase.
- [x] Reproduce the late Google billing overlay without an authentication callback and verify that Leaflet replaces it.

## Geoapify store location search — December 3, 2026

- [x] Verify lookup permissions, cross-tenant denial, provider quota and duplicate protection in isolated tests.
- [x] Verify debounced multiple matches, marker selection, address autofill, pin drag and reverse lookup with labeled provider fixtures.
- [x] Verify the 150 m circle, store persistence and manual fallback when the provider key is absent.
- [x] Verify Android and iOS bundle exports and native tests.
- [ ] Record live Indian outlet coverage after verifying the production-only provider key.

### December 4 targeted verification

- [x] Automatic departure with omitted radius records 150 m in the event audit. The regression reproduced the prior 120 m value.
- [x] Disposable four-store trip preserved stop order and timing across save and reload. Required checklist items blocked checkout until completed.
- [x] Two accepted checkouts produced 2 of 4 completed on 390 px employee web, 1280 px admin web and the Android API 36 QA emulator.
- [ ] Physical Android callbacks, production multi-store walkthrough and native push receipt.

### Android navigation regression checks, December 18

- [x] On the ARM64 release QA build, measure the three dashboard header targets and four bottom tabs for employee, manager and administrator at 320 × 640 dp. Check for overlap and a minimum of 48 dp on each axis. Repeat in light mode with default text and dark mode at 200% text. In the latter, select each tab in sequence and confirm only the intended tab has the selected state. The six screenshots and three CSVs are indexed under Device-checks.md in the QA archive.
- [x] Repeat the same two APKs on one host-GPU API 36 emulator with all three Android animation scales at zero. Alternate the installation order between pairs. After twelve warm-up taps, record twelve taps on the current tab and twelve switches from Today to Trips to Visits and back. Pause 650 ms after each tap. Capture separate Perfetto runs and restore the original animation settings. See performance/reduced-motion/Analysis.md in the archive.
- [ ] Resolve the reduced-motion regression before sign-off. Repeat both controls at normal and reduced motion on a representative 60 Hz phone. Compare absolute late-frame counts per tap as well as percentages, p95 and presentation timing. Inspect the native mount and buffer dequeue windows when opening Trips from Today.
