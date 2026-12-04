# FieldTrack Android UI/UX implementation report

December 4, 2026

## Branch and references

The redesign is in the existing Expo and React Native app at `apps/mobile`. The feature branch `codex/android-field-operations-ux` starts at `8295897`, the verified remote `main` in the newer `FieldTrack-redesign-v2` checkout. That includes the existing itinerary, location-consent, and sync fixes.

The two supplied research reports informed the hierarchy, touch targets, palette, and recovery copy. The exact standalone prototype named by the reports was unavailable locally. The repository’s `docs/references/mockups.html` and mobile reference images provided visual context. Screenshot data comes from the emulator’s existing test account and a disposable localhost fixture.

## Audit and changes

| Area                         | Baseline                                                                         | This branch                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Shared UI                    | Indigo palette, small metadata, inconsistent actions and centered custom dialogs | Semantic light and dark palettes, larger actions and input targets, native ripple, outline icons, and a safe-area-aware sheet shared by check-in and location consent. Dark and light text pairs are tested at 4.5:1.                                                                                                                                  |
| Navigation                   | The same five destinations for each role                                         | Today, Trips, Visits and More for employees. Overview, Approvals, Trips, Visits and More for managers and admins. Visit history and settings stay reachable in More. Expanded widths use a side rail. Android Back returns from details and secondary destinations.                                                                                    |
| Employee workflow            | Trip progress and next store displayed separately, with queue counts in History  | Today shows a route progress ring, next store address and available schedule, Directions, and a shortcut to the existing GPS check-in flow. Waiting and blocked outbox entries surface on Today. Ordered stops use the same numbers as the map.                                                                                                        |
| Manager and admin workflows  | Overview counters and a general trip list                                        | Separate work-queue and organization overview, filtered approval inbox, overdue visit counts, admin active-store count, reports, and authorized browser links to the existing visit review, stores, team, settings and audit screens.                                                                                                                  |
| Reporting                    | Native counters                                                                  | Server-backed date filtering, trip-status donut and comparison bars, weekly stacked planned/completed bars, and a completion-rate sparkline. Rows expose values and expand on tap. Weeks and range use the existing server’s UTC trip-start semantics.                                                                                                 |
| Trip planning and field work | Manually paginated store picker, muted map and several dense secondary styles    | Store-name, city or region suggestions query the existing store endpoint with a debounce. Selections stay visible during filtering. The route preview shows the origin, numbered stops and nearby-store reminder radius when the map provider is configured. Checklist, evidence, timer, nearby-store messaging and device lock inherit shared tokens. |

Server-side reports and approvals retain authorization and organization/team scope. The check-in shortcut opens the same GPS confirmation and outbox path used from the itinerary. Route lines depict stop order and Directions hands road navigation to the map provider. The existing sync queue, evidence handling, auth and location policy remain the source of truth. No runtime dependencies, migrations, provider keys or production configuration were added.

## Before and after

| Screen                   | Baseline                                                             | Redesign                                                                                                                                                                                                                                                                                                                                             |
| ------------------------ | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Employee Today           | [Before](docs/redesign-evidence/android-operations/before-today.png) | [After](docs/redesign-evidence/android-operations/after-today.png)                                                                                                                                                                                                                                                                                   |
| Trip detail              | [Before](docs/redesign-evidence/android-operations/before-trip.png)  | [After](docs/redesign-evidence/android-operations/after-trip.png)                                                                                                                                                                                                                                                                                    |
| Sign-in and GPS recovery |                                                                      | [Sign-in](docs/redesign-evidence/android-operations/after-sign-in.png), [GPS unavailable](docs/redesign-evidence/android-operations/after-check-in.png), [Permission denied](docs/redesign-evidence/android-operations/after-location-denied.png)                                                                                                    |
| Manager                  |                                                                      | [Overview](docs/redesign-evidence/android-operations/after-manager-overview.png), [Approvals](docs/redesign-evidence/android-operations/after-approvals.png), [Reports](docs/redesign-evidence/android-operations/after-report.png)                                                                                                                  |
| Admin                    |                                                                      | [Overview](docs/redesign-evidence/android-operations/after-admin-overview.png), [320 dp dark, 1.6× text](docs/redesign-evidence/android-operations/after-admin-320dp-dark.png), [430 dp dark](docs/redesign-evidence/android-operations/after-admin-430dp-dark.png), [Tablet rail](docs/redesign-evidence/android-operations/after-admin-tablet.png) |

The baseline device was showing a cached itinerary while its backend was offline. The redesigned captures use a reachable local fixture with more stores, so the screenshots compare layout and hierarchy across different trip records.

The [store search capture](docs/redesign-evidence/android-operations/after-store-search.png) shows the selected store retained while filtering.

## Verification

- `npm run lint`, `npm run typecheck`, `npm run test -- --maxWorkers=2` and `npm run build` passed in the web workspace. The test run included 685 tests across 77 files, including the database and authorization integration cases. Migration lint checked 41 migrations with zero warnings or errors.
- `npm --prefix apps/mobile run typecheck` and `npm --prefix apps/mobile test -- --maxWorkers=2` passed. The 62 mobile tests cover the existing workflows plus palette contrast and authenticated native API routing.
- The Expo Android export and a local Gradle QA APK built with existing dependencies. The QA APK uses a separate package ID and a localhost fixture.
- Android API 29 was exercised at approximately 411 dp, 320 dp with increased system text size, 430 dp, and 800 dp with the navigation rail. The walkthrough covered sign-in, employee progress and visit navigation, manager approval detail and Android Back, report range selection and status disclosure, the admin overview, and check-in recovery when GPS was unavailable or the OS denied permission. A cold restart while disconnected loaded the [cached itinerary](docs/redesign-evidence/android-operations/after-cached-trip.png). Reconnecting and tapping Retry connection cleared the cached warning.

## Android frame sample

A scripted Today → Trips → Visits → More → Visit history → Today pass in the local release-mode APK on the API 29 emulator returned 191 frames in `dumpsys gfxinfo`. The emulator marked 181 frames janky (94.8%). Median frame time was 28 ms and p95 was 53 ms. These results miss the brief’s smoothness target in this environment. The run used a localhost fixture and UI Automator, and does not establish physical-device performance.

## Release verification still open

- Signed-in staging walkthroughs with the actual authentication provider, production-equivalent map configuration, and a physical device. This includes location permission revocation, geofence callbacks, interrupted uploads and real push delivery.
- Full TalkBack and control-by-control accessibility tests, physical-device frame timing, supported landscape layouts, and representative hardware. The app remains portrait-configured. No 60 FPS claim is made.
- Native administrator links hand off to the browser’s authenticated workspace. Dedicated native administration screens and schedule-deviation indicators are outside this branch. Reporting uses the existing scoped aggregates. It does not infer an evidence-review count or continuous location.
- The branch is prepared for local review. Recent pushes to other feature branches in the connected repository created Vercel Preview deployments, so this branch was kept local under the no-deployment requirement.

## Changed files

- [apps/mobile/src/App.tsx](apps/mobile/src/App.tsx)
- [apps/mobile/src/**tests**/workspace-redesign.test.ts](apps/mobile/src/__tests__/workspace-redesign.test.ts)
- [apps/mobile/src/components/ActionSheet.tsx](apps/mobile/src/components/ActionSheet.tsx)
- [apps/mobile/src/components/CheckInModal.tsx](apps/mobile/src/components/CheckInModal.tsx)
- [apps/mobile/src/components/DeviceLock.tsx](apps/mobile/src/components/DeviceLock.tsx)
- [apps/mobile/src/components/GeofenceConsentModal.tsx](apps/mobile/src/components/GeofenceConsentModal.tsx)
- [apps/mobile/src/components/GeofenceStatusBanner.tsx](apps/mobile/src/components/GeofenceStatusBanner.tsx)
- [apps/mobile/src/components/LiveTrackingBar.tsx](apps/mobile/src/components/LiveTrackingBar.tsx)
- [apps/mobile/src/components/OperationsReport.tsx](apps/mobile/src/components/OperationsReport.tsx)
- [apps/mobile/src/components/ReportTrend.tsx](apps/mobile/src/components/ReportTrend.tsx)
- [apps/mobile/src/components/RouteProgress.tsx](apps/mobile/src/components/RouteProgress.tsx)
- [apps/mobile/src/components/TripMap.tsx](apps/mobile/src/components/TripMap.tsx)
- [apps/mobile/src/components/VisitAction.tsx](apps/mobile/src/components/VisitAction.tsx)
- [apps/mobile/src/components/VisitChecklist.tsx](apps/mobile/src/components/VisitChecklist.tsx)
- [apps/mobile/src/components/VisitDuration.tsx](apps/mobile/src/components/VisitDuration.tsx)
- [apps/mobile/src/components/WorkspaceHeader.tsx](apps/mobile/src/components/WorkspaceHeader.tsx)
- [apps/mobile/src/components/WorkspaceTabs.tsx](apps/mobile/src/components/WorkspaceTabs.tsx)
- [apps/mobile/src/components/useReducedMotion.ts](apps/mobile/src/components/useReducedMotion.ts)
- [apps/mobile/src/screens/ActiveTripScreen.tsx](apps/mobile/src/screens/ActiveTripScreen.tsx)
- [apps/mobile/src/screens/SignInScreen.tsx](apps/mobile/src/screens/SignInScreen.tsx)
- [apps/mobile/src/screens/TripRequestScreen.tsx](apps/mobile/src/screens/TripRequestScreen.tsx)
- [apps/mobile/src/screens/TripSelectorScreen.tsx](apps/mobile/src/screens/TripSelectorScreen.tsx)
- [apps/mobile/src/screens/WorkspaceOverview.tsx](apps/mobile/src/screens/WorkspaceOverview.tsx)
- [apps/mobile/src/services/api.ts](apps/mobile/src/services/api.ts)
- [apps/mobile/src/services/directions.ts](apps/mobile/src/services/directions.ts)
- [apps/mobile/src/theme.ts](apps/mobile/src/theme.ts)
- [Living redesign plan](docs/REDESIGN_PLAN.md)
- [Android verification screenshots](docs/redesign-evidence/android-operations/)

## Pull request draft

**Title**

Redesign FieldTrack’s Android fieldwork and operations workflows

**Description**

Refreshes the Expo app with a shared light/dark palette and role-aware navigation. Employees land on their active or scheduled route, with the next store and sync status in view. Managers and admins get an approval inbox and interactive reports driven by existing scoped APIs. Trip creation uses searchable store suggestions. GPS verification, evidence and retry behavior use the existing implementation.

**Review scope**

Review navigation at compact and expanded widths, data semantics for report filters and trip status, and the check-in shortcut. The verification results and screenshots are in this report. Staging and physical-device checks are release follow-ups.
