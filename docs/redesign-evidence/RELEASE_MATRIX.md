# FieldTrack release verification

Branch `redesign/frontend-v2`. Authenticated runtime used only the disposable loopback Supabase stack with Acme Retail North and Beta FMCG South fixtures.

| Feature or control | Expected behavior | Actual result | Status |
|---|---|---|---|
| Manual web and mobile check-in | Require an eligible assigned stop and a fresh, accurate reading inside its fence | Web and Android rejected an outside reading and accepted an inside reading. Browser opened the new visit. Android showed a verified visit with a 150 m fallback radius. | Pass |
| Automatic event endpoint | Apply the same database gate and audit rejected arrivals | Browser sent an outside arrival and replayed its event ID. The server recorded rejection and returned an unsuccessful duplicate on replay. Database tests exercise both sources. | Pass for exercised endpoint cases |
| Fence and GPS input | Use the persisted store radius and center. Reject missing, stale, future, inaccurate or outside readings | Database tests exercise both sources, disabled and configured fences, client radius overrides and server timestamp authority. | Pass in regression suite |
| Ownership and duplicates | Deny unassigned/cross-tenant changes and prevent duplicate visits | Database lifecycle and role regressions passed. Browser fixtures verified role and cross-tenant restrictions. | Pass for exercised cases |
| Web visit timer | Recompute elapsed time from the accepted server timestamp after reload | Browser observed the elapsed time advance and verified it against the persisted timestamp before and after reload. [Timer result](release-web-timer.log) | Pass |
| Native GPS and visit timer | Show a simulated fix, accept the visit and keep elapsed time from the saved server timestamp when the screen is reopened | Android displayed 0 m and ±5 m. The timer advanced after reopening. The visit row retained the server check-in and device capture timestamps separately. | Pass on Android emulator |
| Native offline checklist | Preserve an answer locally and synchronize after airplane mode ends | Android showed the local save. The disposable database recorded both required answers after reconnecting. | Pass on Android emulator |
| Native evidence and manual checkout | Save a camera image as private evidence, then complete the visit | The first upload could not reach loopback storage. With ADB reverse set for port 55421, Retry sync persisted one attachment and submitted the visit. Persisted duration was 5 min 32.734 s. [Database verification](release-android-persistence.log) | Pass on Android emulator |
| Native permission and approximate GPS | Denial gives recovery instructions. GPS accuracy above 50 m blocks confirmation. | Denial showed recovery instructions. Android approximate-only permission produced ±2,000 m and disabled confirmation. | Pass on Android emulator |
| Native background geofence | Verify consented OS arrival and departure behavior on the active itinerary | Android rejected 110-character registration IDs. The shortened 73-character IDs registered one monitored stop on the emulator. The emulator provider accepted simulated coordinates on both sides of the fence. No arrival prompt appeared during the provider injection. Consent revocation turned off reminders. OS callback delivery and physical-device behavior remain open. [Emulator log](release-android-geofence.log) · [Revocation](release-android-revocation.log) | Partial |
| Native manager/admin navigation | Show authorized role, profile and workspace scope | Both roles opened Overview, Trips, Visits, History and Profile. [Android role results](release-android-role-tabs.log) Manager showed Acme only. Admin had Acme and Beta memberships. | Pass for tested screens |
| Native role actions | Exercise every available control and verify persisted outcomes | The [Android inventory](android-control-inventory.csv) records 136 control instances. Sign-in, all 15 role tabs, role labels and selected employee visit actions were exercised. Complete action-by-action role coverage remains open. | Partial |
| Web action inventory | Record visible controls and verify expected behavior individually | The [web inventory](web-control-inventory.csv) records initially visible control instances. Workflow tests cover selected actions. Hidden menu, modal, and state-dependent controls require further testing. | Partial |
| Reports | Totals reconcile and unauthorized tenant records stay out of CSV | Manager weekly targets reconciled with authorized rows. CSV excluded Beta. Tooltip and drill-down coverage remains open. | Partial |
| Accessibility | Keyboard, touch, screen readers, charts and both themes work | See the [accessibility report](ACCESSIBILITY.md) for measured scope. | Partial |
| iOS runtime | Run the native app on an iOS simulator | iOS JavaScript bundle and shared native tests passed. Full Xcode, simctl and an iOS runtime are missing on this host. | Blocked |
| Stripe sandbox | Test Checkout and subscription changes against Stripe test prices and local webhooks | Repository billing tests passed. The disposable configuration has no Stripe test key, signing secret or test price IDs. | Blocked for provider testing |

## iOS simulator on this Mac

The host runs macOS Sequoia 15.7.9 on Apple silicon. `xcode-select -p` reports `/Library/Developer/CommandLineTools` and `xcrun --find simctl` fails. Expo SDK 58 requires Xcode 26.4 or later. For Xcode 26.4.1, Apple requires macOS Tahoe 26.2 or later. This Mac needs a compatible macOS upgrade before installing full Xcode, or use a Mac that already meets those requirements. Run `softwareupdate --list-full-installers` to identify available installers if upgrading this Mac. On a compatible Mac, install full Xcode at `/Applications/Xcode.app` and run the commands below. [Expo SDK 58 requirements](https://docs.expo.dev/versions/v58.0.0/) · [Apple Xcode system requirements](https://developer.apple.com/xcode/system-requirements)

```sh
sudo xcode-select --switch /Applications/Xcode.app/Contents/Developer
sudo xcodebuild -runFirstLaunch
xcodebuild -downloadPlatform iOS
xcrun --find simctl
xcrun simctl list devices available
```

Install CocoaPods on the compatible Mac if `command -v pod` returns no executable. From the repository root, with the local web app at port 3102, run the following and select an available iPhone simulator. [Apple simulator runtime installation](https://developer.apple.com/documentation/xcode/downloading-and-installing-additional-xcode-components)

```sh
cd apps/mobile
EXPO_PUBLIC_API_BASE_URL=http://127.0.0.1:3102 npm run ios -- --device
```

## Stripe sandbox checkout

In the private disposable web environment, configure these server-side values from the same Stripe sandbox.

| Variable | Sandbox value |
|---|---|
| `STRIPE_SECRET_KEY` | Test secret key with the `sk_test_` prefix |
| `STRIPE_PRICE_ID_PRO_MONTHLY` | Active recurring monthly Pro test `price_` ID |
| `STRIPE_PRICE_ID_ENTERPRISE_MONTHLY` | Active recurring monthly Enterprise test `price_` ID |
| `STRIPE_WEBHOOK_SECRET` | `whsec_` signing secret printed by the sandbox CLI listener |

With the CLI connected to the sandbox, forward webhooks to the disposable app. [Stripe CLI listen](https://docs.stripe.com/cli/listen)

```sh
stripe listen --forward-to http://127.0.0.1:3102/api/webhooks/stripe
```

Restart the local web app with those values and open Settings → Subscription & Billing as the fixture admin. Verify cancellation and success, subscription synchronization after the signed webhook, refresh status, and manager/employee restrictions. Use Stripe’s sandbox test card for the success case. [Stripe test payments](https://docs.stripe.com/testing)

## Automated build and regression evidence

| Check | Result |
|---|---|
| Web and database Vitest | 628 passed in 70 files |
| Mobile Vitest | 53 passed in 11 files |
| ESLint and both TypeScript checks | Passed |
| Migration lint | 33 migrations, zero errors or warnings |
| Next.js production build | Passed |
| Expo JavaScript release exports | Android and iOS passed |
| Android Gradle release variant | Passed with the local development signature. [Gradle log](release-android-build.log) |

[Web and database tests](release-web-tests.log) · [Production build](release-production-build.log) · [Native tests](release-native-tests.log) · [Native bundles](release-native-bundles.log) · [Signed-in check-in](release-check-in.log) · [Acceptance gallery](gallery.html)
