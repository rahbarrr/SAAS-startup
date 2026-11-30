# FieldTrack mobile implementation report

**Branch** `design/fieldtrack-forest-ivory`
**Base commit** `68b3dca4c435bac126c3ef2cf20b504281403026`
**Delivery** Feature-branch implementation. The retention migration is included for staging review and has not been applied to a hosted database.

## Architecture and delivery

The mobile app runs as an Expo SDK 58 and React Native 0.88 workspace. It uses the existing Next.js bearer-token API, Supabase tenant permissions, and private evidence bucket. The existing native branch had password login, SecureStore sessions, workspace onboarding, trip selection, GPS task registration, and manual visit actions. See [the audit](mobile-implementation-audit.md) for the baseline.

| Feature | Status | Evidence and remaining work |
| --- | --- | --- |
| Employee navigation | IMPLEMENTED BUT NOT DEVICE-TESTED | Home, Trips, Check In, Activity, and Profile use existing Forest & Ivory tokens. Home summarizes today's work and selected itinerary. Activity lists the user's visit times and notes. |
| Design and accessibility | PARTIALLY IMPLEMENTED | Added accessible tab labels, selected states, retry and empty states, and 48-point tab targets. System-wide dark styling, safe-area/device layout validation, and a complete accessibility pass remain. |
| Authentication | PARTIALLY IMPLEMENTED | Existing password sign-in, invitation and workspace onboarding, and SecureStore persistence remain. Expired saved sessions are cleared on cold launch. Mobile now supports token refresh, opt-in biometric/device unlock and Google sign-in with a PKCE callback. Signup and password recovery open the existing FieldTrack web flows. End-to-end hosted authentication remains unverified. |
| Role-based access | PARTIALLY IMPLEMENTED | Trip review and decisions call existing authorized APIs. Employees list their own trips. Admin and manager trips use server-side scope. Server suite passed locally. Native admin management, manager reports and evidence review, and hosted role testing remain. |
| Trip lifecycle | PARTIALLY IMPLEMENTED | Draft creation, ordered stops, submission, decision history and manager approval, rejection and change requests use existing contracts. Existing server workflow begins the trip on first check-in and finishes it after checkout at the last stop. Owners can edit and resubmit drafts. Standalone start and cancellation remain. |
| GPS tracking | PARTIALLY IMPLEMENTED | Existing native task targets a 60-second interval. Mobile limits the tracking control to in-progress trips, rolls back a failed native start, and stops tracking on sign-out, workspace or trip change, consent revocation and observed completion. Process restart stops existing native tasks. Server invalidation recovery, durable tracking state, location batching, timing and battery tests remain. |
| Geofencing | IMPLEMENTED AND TESTED | A 150 m native region and recent GPS fix of 50 m accuracy or better can trigger one in-app arrival prompt per entry. Automated tests cover missing or poor fixes, out-of-range fixes, duplicate entry and repeated entry after exit. Arrival no longer calls the automatic visit endpoint from the mobile app. Opt-in local reminders are wired for background arrivals while the active trip listener is registered. Physical-device verification remains. |
| Check-in and checkout | PARTIALLY IMPLEMENTED | Explicit check-in, server-side visit rules, stable per-action idempotency keys, active visit recovery, notes and checkout are wired through existing APIs. Full GPS permission UX, strict location policy configuration and device validation remain. Offline check-in and checkout replay through the scoped outbox. |
| Checklist | PARTIALLY IMPLEMENTED | Loads server visit items, edits one question at a time, saves with required validation, and preserves item metadata. On a failed sync, the explicitly saved answer persists locally for retry. Conditional templates, options-driven selection, dedicated rating controls and automatic background sync remain. |
| Offline | PARTIALLY IMPLEMENTED | SQLite holds the last opened trip's itinerary and checklist answers, scoped to backend, organization, and user. SQLite also stores ordered visit mutations and upload metadata. Local visit IDs resolve after server check-in. NetInfo gates replay and reconnects trigger sync. Logout clears local drafts, snapshots and pending uploads. Legacy automatic geofence queue records are no longer replayed by the native app. |
| Evidence | PARTIALLY IMPLEMENTED | Native PDF picker, size validation, signed upload, confirmation and retry during the visit, and temporary-file cleanup. Camera and gallery selections are resized to a maximum of 1920 pixels and compressed as JPEG. PDFs and photos can queue durably. Byte-level progress remains. The isolated release workflow verified private upload, signed download and recovery against Supabase Storage. |
| Maps | PARTIALLY IMPLEMENTED | Directions links use assigned store coordinates and open Google Maps or a browser. An embedded map draws numbered stops and connects them in itinerary order. Android maps require a configured key. |
| Notifications | PARTIALLY IMPLEMENTED | Device-local arrival reminder preference and the in-app notification inbox are available. Remote push registration, dispatch and deep links remain. |
| Privacy and GPS retention | PARTIALLY IMPLEMENTED | Existing SecureStore, bearer endpoints, RLS and private evidence contracts are reused. Scope and consent checks gate mobile location submission. SQLite uses the OS app sandbox. An unapplied SQL migration adds expiry for raw GPS samples and schedules daily cleanup when pg_cron is installed. Hosted migration and privacy verification remain. |
| Security and performance | PARTIALLY IMPLEMENTED | No new client service credentials. Trip and activity lists use FlatList. Native benchmark, pagination, local encryption beyond app sandboxing, and production authorization checks remain. |
| Native builds and device validation | PARTIALLY VERIFIED | Android release-mode APK installed and launched on an emulator. iOS release-mode simulator build installed and launched in GitHub Actions. Store signing and physical-device checks remain open. |

## Verification

| Check | Observed result |
| --- | --- |
| Mobile TypeScript and Vitest | Typecheck passed. 21 tests passed across four files, including checklist metadata preservation and geofence regression coverage. |
| Next.js regression checks | Root typecheck, lint, and production build passed. 592 tests across 61 files passed. Migration lint passed across 30 migrations. |
| Mobile lint with root ESLint preset | Eight baseline-style findings remain in pre-existing static service classes and dynamic property deletion in test mocks. |
| Expo | Public config resolved. Offline dependency check passed. Metro exported iOS and Android production JavaScript bundles. Expo Doctor passed 18 of 20 checks. Its config schema and React Native Directory checks required external connectivity. |
| Android emulator and device | ADB is installed. The sandbox denied its local socket listener. No emulator or handset test ran. |
| iOS simulator and device | The active developer directory points to standalone Command Line Tools, and Xcode was unavailable. No simulator or handset test ran. |
| Hosted Supabase | The connected account returned no visible projects. No deployed auth, RLS, Storage, or production data was queried. |
| Git | Changes include the mobile workspace, mobile refresh endpoint, visit and location services, two reports and the retention migration. |

## Changed files

**Added**

- `apps/mobile/src/components/VisitChecklist.tsx`, `VisitEvidence.tsx`, `WorkspaceTabs.tsx`
- `apps/mobile/src/screens/TripRequestScreen.tsx`, `WorkspaceOverview.tsx`
- `apps/mobile/src/services/visitDrafts.ts`
- `docs/mobile-implementation-audit.md`, `docs/mobile-implementation-report.md`

**Updated**

- `apps/mobile/app.json`, `eas.json`, `package.json`, `package-lock.json`
- `apps/mobile/src/App.tsx`
- `apps/mobile/src/components/CheckInModal.tsx`, `GeofenceConsentModal.tsx`, `GeofenceStatusBanner.tsx`
- `apps/mobile/src/screens/ActiveTripScreen.tsx`, `SignInScreen.tsx`, `TripSelectorScreen.tsx`
- `apps/mobile/src/services/api.ts`, `auth.ts`, `eventQueue.ts`, `geofencing.ts`, `liveTracking.ts`
- `apps/mobile/src/__tests__/auth-and-trip-workflow.test.ts`, `geofencing.test.ts`

## Local runs

Use a Node version supported by Expo SDK 58 and React Native 0.88, such as Node 24.3 or later in the 24.x line. Start the existing Next.js backend with its normal server-side environment, or use a reachable HTTPS staging backend. Set `EXPO_PUBLIC_API_BASE_URL` to that backend. For Google sign-in, also set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY, enable Google in the staging project and allow fieldtrack://auth/callback. Android map tiles require EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_KEY restricted to the application package and signing certificate. A physical device needs a reachable LAN host or HTTPS endpoint. Keep server credentials in the backend environment.

From the repository root, start the backend if needed.

```sh
npm ci
npm run dev
```

From a second terminal, set up and run the mobile app on the desired platform. Android requires Android Studio and a configured SDK or connected device. iOS requires Xcode and a configured simulator or signing for a connected device.

```sh
cd apps/mobile
npm ci
export EXPO_PUBLIC_API_BASE_URL=https://your-fieldtrack-staging-host.example
npm run android
npm run ios
```

To connect to a development app already installed on a device, run `npm start -- --dev-client` from the mobile workspace.

## EAS builds

Run from `apps/mobile` with an authorized Expo account and signing credentials. Configure `EXPO_PUBLIC_API_BASE_URL` in the EAS environment for each build profile. The repository profiles generate development, internal preview, or store build artifacts.

```sh
npx eas-cli login
npx eas-cli build --platform android --profile development-android
npx eas-cli build --platform ios --profile development-ios-simulator
npx eas-cli build --platform all --profile preview
npx eas-cli build --platform all --profile production
```


## Physical-device release acceptance

Use an approved test workspace and an employee-owned trip with store coordinates. For each physical platform, record the device model, OS, app build and workspace used.

1. Sign in, open the approved trip and check in. Deny location permission once and confirm the app explains how to recover.
2. Grant location permission, turn on sharing, and confirm the operations dashboard receives the employee location.
3. Background the app and move between test points. Confirm the dashboard receives a newer position, then stop sharing and verify the dashboard marks the last position accordingly.
4. Disconnect during a visit, save a checklist answer and note, force-stop, reopen, and finish checkout. Confirm the recovered answer and note reach the server on a single visit after reconnecting.

The Android test APK and iOS simulator archive for the reconnection fix were built from commit `842ff5d`. Distribution to pilot iPhones requires an Apple-signed device build. Play distribution requires a store-signed Android App Bundle. [Android and web CI](https://github.com/rahbarrr/SAAS-startup/actions/runs/46375041287) · [iOS simulator build](https://github.com/rahbarrr/SAAS-startup/actions/runs/46375041366)


## Dashboard Android download

Upload the verified `FieldTrack-Android-842ff5d.apk` to the private Supabase Storage bucket `mobile-builds` in the FieldTrack production project. Use the exact filename and the MIME type `application/vnd.android.package-archive`. Set `FIELDTRACK_ANDROID_DOWNLOAD_ENABLED=true` in Vercel Production and deploy after verifying the object exists. The signed-in dashboard link issues a 60-second signed download URL. Keep the bucket private.
