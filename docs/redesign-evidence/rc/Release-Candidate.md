# FieldTrack V3 release candidate

December 2, 2026 · `redesign/frontend-v2`

The independent visual review conditionally approved V3 for staging. This pass preserved the layouts, navigation, typography and colors. Everything described as executed below ran against disposable local Supabase with synthetic organizations and users.

## Candidate changes

- Desktop overviews use 1,478 px of content width at a 1,920 px viewport. Linked rows underline their titles and retain focus styling. At 320, 375, 390 and 430 px, dashboard content clears the fixed bottom navigation for all three roles.
- Native inbox actions sit beneath their message, with a text marker for unread notifications and compact secondary buttons. Schedules use a single date for single-day trips. Visit and journey timestamps include the device time zone. Trip statuses match the corresponding workflow labels.
- Field-hours totals and employee averages use complete visit records with a valid positive interval ending before the report timestamp. The report counts excluded completed records. An average without a usable record displays an em dash. Report detail uses UTC server timestamps and consistent duration units.
- On approved trips with distinguishable planned origin and destination labels, the assigned traveler can record departure and then arrival. Each milestone records the actor, the server timestamp and the source. A new server-verified store check-in in the planned destination may also record arrival. Planned values and prior visits do not generate events. A verified store arrival attests to the accepted check-in at that store. Flight status and en-route movement were outside the available data.
- The new migration is additive. It inherits trip visibility for reads, grants no direct authenticated writes, and gives the recording RPC an owner and active-membership check. It leaves strict geofencing and visit timers in place. Milestone recording adds no GPS polling.

## Verification

| Area | Candidate result |
|---|---|
| Static checks and regression | Web ESLint and TypeScript passed. 636 web and database tests in 70 files. Migration lint checked 34 files with zero errors or warnings. Native TypeScript and 56 tests in 12 files passed. |
| Builds | Next.js production build passed on Node 24.14.1 against loopback Supabase. Expo SDK 58 exported Android and iOS Hermes bundles. |
| Signed-in web | Employee, manager and admin opened their assigned route sets. Employee-only and second-tenant limits were checked. Browser checks covered skip links, approval dialog focus trapping and restoration, and keyboard access to the report data table. Twelve axe scans over the three role dashboards at 390 and 1,440 px in both themes found zero violations in the selected WCAG A/AA rules. |
| Journey milestones | A real local API trip exercised draft rejection, arrival-before-departure rejection, signed-out and non-owner denial, second-tenant denial, authorized reporting, idempotent replay and authorized reads. A rejected outside-fence check-in recorded no arrival. An accepted check-in recorded a verified arrival at the same server timestamp. |
| Reports | Regression cases covered missing, malformed, reversed, zero-length and future checkout timestamps. In-progress rows did not contribute to the duration totals. Manager and admin reports reconciled authorized totals, and the settled chart, tooltip, table, weekly drill-down, territory filter, matching CSV and recovery from an unsuccessful request passed. The manager export excluded the second tenant. |
| Visit safety | Local browser manual check-in rejected the outside location and accepted the in-fence reading. The server timer survived browser reload. A separate attempt during an active visit returned the existing conflict response. Prior V3 Android verification covers simulated GPS, manual checkout, offline checklist sync and private camera evidence. |
| Android | The emulator displayed both journey sources and the server-based timer for the employee account. Manager and admin opened Overview, Trips, Visits, History and Profile. Admin toggled the notification history filter. Android TalkBack entered the FieldTrack application window and moved accessibility focus. Spoken output was not assessed. Web workflow checks also confirmed private evidence upload, signed manager access and second-tenant denial. |
| Release configuration | The staging APK profile resolves to `com.fieldtrack.mobile.staging`. Its environment preflight requires a matching HTTPS Preview origin. The staged build uses a separate install identity and fixes the sign-in server. No external deployment or cloud build was started. |

## Open gates

- The control inventory remains broader than the completed walkthroughs. Individual coverage for every action, native screen-reader speech, text scaling and physical-device testing is still open.
- Physical Android arrival and exit callbacks and behavior while backgrounded are unverified. The present native client prompts for confirmed check-in while its itinerary listener is available. Exit resets the native arrival reminder. Manual checkout remains available.
- iOS runtime requires a supported Mac, full Xcode and a simulator or attached device. Stripe provider checks require sandbox credentials and Stripe test prices.
- Hosted staging needs its dedicated Supabase project, stable Preview hostname and staging signing setup. A signed installable staging APK has yet to be produced.

## Screenshots and handoff

The local Desktop archive `FieldTrack-V3-Release-Candidate.zip` contains the screenshot gallery, 86 web and 16 Android emulator captures, and the handoff documents. Captures use synthetic data. The gallery includes settled desktop, tablet and mobile web dashboards and reports in both themes, signed-in desktop routes, employee journey and active visit, and native role overviews and notification inboxes.

- [Local verification output](Verification.txt)
- [Staging, Android build and physical-device runbook](Staging-and-Android.md)
- [Prior V3 acceptance evidence and matched comparisons](../v3/Acceptance-Report.md)
- [Prior release and accessibility matrix](../RELEASE_MATRIX.md)
