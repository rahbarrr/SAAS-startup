# FieldTrack UI/UX Refinement V3

Branch `redesign/frontend-v2`. Independent visual acceptance is pending. The evidence uses disposable Supabase records and an Android emulator.

## Corrected issues

| Area | Change | Verification |
|---|---|---|
| Native navigation | Five tinted Lucide icons with compact labels and selected states. Shared headers provide a back button or notifications where relevant. Signed-in sign-out lives in Profile. Workspace recovery still offers sign-out when no workspace is selected. | Android employee, manager and admin captures in both themes. The Expo debug overlay was disabled for capture. |
| Employee Today | The current route and real stop progress lead into a next-visit action and ordered store list. Notifications follow field tasks. | Android employee home, check-in and itinerary captures in light and dark themes. |
| Native trip and visit | Itinerary uses connected, ordered store stops and groups reminder settings below the workflow. Active visits show the confirmed location state, server-based timer, primary checkout, checklist, evidence and notes. | Android itinerary, check-in, timer, checklist and evidence screenshots. Checkout completed on the emulator and updated the itinerary stop to visited. Timeline includes attributable store progress from the current API. Departure and arrival milestones require data and verification. |
| Native sync presentation | Check-in, checklist answers, evidence and check-out distinguish pending device work from server confirmation. Checklist and evidence show confirmation when their own queued operation completes. | Android checklist save reached server confirmation. An airplane-mode answer showed pending sync and became confirmed after reconnecting. Camera capture and queued evidence upload reached server confirmation. |
| Native role scope | Employee Today leads with trips and next visits. Manager overview leads with approvals and exceptions. Admin overview leads with organization activity and active trips. | Role-specific overview captures and verified access through the existing scoped API. |
| Narrow web dashboards | Two-column KPI summary, compact work queues and secondary actions in a keyboard-operable overflow. Charts and detailed tables remain available via Reports and the detailed dashboard. | Employee, manager and admin tested at 320, 375, 390, 430, 768 and 1440 px in light and dark. No horizontal document overflow in the captured scope. |
| Desktop dashboards | Manager trend and status charts, approval queue and recent trips. Admin adds regional store coverage. Exceptions share the work queue panel. Audit and reconciliation retain dedicated entry points. | Visible operational content fits in the first two 1,000 px desktop viewports on the fixture. |
| Headers and record labels | Shortened breadcrumb labels, replaced UUID breadcrumb text with screen labels, used UTC schedule ranges, and removed raw trip and owner IDs from the reviewed dashboard, trip and approval views. | Signed-in application captures and regression tests. |
| Analytics | Date-labeled tooltips, weekly authorized row drill-down, matching filtered CSV, accessible data tables, and a dedicated empty chart state. Failed filter requests preserve the last successful results and disable export until retry succeeds. | Manager and admin Playwright checked settled YTD plots, totals, tooltips, weekly rows, data table, territory filter and CSV equality against the authorized endpoint. An injected request failure exercised the error and retry. Employee report access was denied. |
| Privacy | Removed the native Start Tracking control. The web trip action now requests a single explicit location checkpoint and reports the server timestamp without exposing device coordinates in the status text. Existing geofence, evidence access and offline outbox contracts remain in place. | Regression suite includes strict geofence and tenant isolation. OS arrival and departure callback delivery remains unverified. |

## Matched 390 px dashboard measurements

Same fixture dataset, role, viewport height (900 px), theme and settled screen.

| Role | Theme | Before | After |
|---|---|---:|---:|
| Employee | Light | 3,784 px | 900 px |
| Employee | Dark | 3,776 px | 900 px |
| Manager | Light | 8,063 px | 1,065 px |
| Manager | Dark | 8,056 px | 1,057 px |
| Admin | Dark | 8,491 px | 1,073 px |

The admin light baseline at 390 px showed the loading screen. The package includes the settled V3 light capture and excludes that baseline from paired comparisons. Native screenshots show V3 runtime and supplied concept comparisons. A matched native baseline was unavailable.

## Verification and limits

- 629 web and database tests and 53 native tests passed. ESLint, web and native TypeScript, migration lint, the Next.js production build, and Android and iOS Expo exports passed.
- Twelve axe scans across the three overview roles, two themes and two viewport widths reported zero violations. Keyboard operation of the overview overflow and detailed-dashboard round trip passed for all three roles.
- The package contains 44 current web screenshots, 14 current Android captures, 19 matched web before-and-after pairs and all six visual references. Image metadata was stripped and visible account identifiers were obscured where detected.
- iOS native runtime is blocked by unavailable simctl and a compatible local Xcode toolchain. Android screenshots represent the emulator, with no claim of physical-device or automatic geofence callback verification.
- Full control-by-control coverage, native screen-reader checks, and independent visual sign-off remain open. No production changes, remote Git writes, deployments or paid builds were made.
