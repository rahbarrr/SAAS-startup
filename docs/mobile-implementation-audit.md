# FieldTrack mobile implementation audit

The current feature branch is `design/fieldtrack-forest-ivory`, with baseline commit `68b3dca`. The Expo workspace has its own npm lockfile, SDK 58, React Native 0.88, a handwritten navigation shell, Forest & Ivory tokens, and existing application identifiers and EAS development profiles.

| Area | Baseline finding |
| --- | --- |
| Authentication | Password login and workspace onboarding through Next.js bearer APIs. Tokens persist in SecureStore. Native OAuth, recovery, biometric unlock, and refresh integration require work. |
| Trips and roles | The mobile list filters to the user's trips and only opens approved or active trips. Server trip and tenancy services enforce role and team scope. Existing database rules start a trip at first check-in and complete it after the last stop is checked out. |
| Location | Expo task registrations exist. Live tracking state is process-local. Starting the native task can leave an orphaned server tracking session if native registration fails. |
| Geofencing | The background task can write automatic visits and substitutes the store center when GPS is unavailable. Mobile needs explicit confirmation and a real location fix for proximity prompts. |
| Visits | Manual check-in and checkout exist. Checkout depends on an in-memory visit ID. The backend exposes visit details, checklist updates, and private upload tickets. |
| Offline | SecureStore retries legacy automatic geofence events. SQLite, connectivity monitoring, and a general visit outbox are absent. |
| Other native features | Maps, native push, dynamic checklist UI, and evidence capture are missing. |
| Server and database | Existing routes cover trips, approvals, visits, evidence, notifications, and location. Checked-in SQL includes tenant RLS, role scoping, geofence events, and retention functions. No Supabase project was visible to the connected account. |
| Verification | Baseline mobile typecheck and 18 tests passed. Xcode is unavailable through the active developer directory. ADB could not start its local listener. |
