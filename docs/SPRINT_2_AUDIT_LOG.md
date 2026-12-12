# FieldTrack Sprint 2 audit log

**Date** 12 December 2026  
**Branch** `Bhavesh-sprint-2`  
**Status** Code and automated verification complete. Physical-device acceptance is open.

| Workstream              | Change                                                                                                                                                                                                                                                                                                                           | Evidence                                                                                                                                            |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Offline trip submission | Expo persists submission in its SQLite outbox. Evidence uploads run ahead of submission. The review screen waits for server confirmation and retains the cached trip while sync is pending.                                                                                                                                      | [Submission queue](https://github.com/rahbarrr/SAAS-startup/commit/e6764d7), [cached trip](https://github.com/rahbarrr/SAAS-startup/commit/83d6741) |
| Expired offline GPS     | An expired GPS check-in on an assigned trip can sync as pending manager review. The queue retains the original device timestamp and idempotency key. Server receipt time is separate.                                                                                                                                            | [Offline GPS recovery](https://github.com/rahbarrr/SAAS-startup/commit/c459d96)                                                                     |
| GPS exceptions          | Expo requests foreground location. The web requests browser location at check-in. Employees can retry GPS or explicitly record an unverified assigned visit with a reason. A rejected outside-radius fix stays unverified. On Expo, discard the failed GPS action before reopening the stop and selecting the unverified option. | [Expo fallback](https://github.com/rahbarrr/SAAS-startup/commit/5be272b), existing database geofence validation                                     |
| Local visit recovery    | A queued manual visit opens the local visit workflow. Sync maps its local ID to the server visit so dependent actions can resolve it. The confirmed visit shows pending manager review if unverified.                                                                                                                            | Mobile outbox regression tests                                                                                                                      |
| Sync failure isolation  | A failed or delayed operation pauses dependent actions on that trip. Other trips can continue to sync.                                                                                                                                                                                                                           | Mobile outbox regression tests                                                                                                                      |

## Automated verification

| Check                                        | Result                              |
| -------------------------------------------- | ----------------------------------- |
| Web and backend Vitest, including PGlite RLS | 697 passed across 78 files          |
| Expo Vitest                                  | 83 passed across 17 files           |
| Web type check, Expo type check and web lint | Passed                              |
| Database migration lint                      | 47 checked, zero errors or warnings |

## Physical-device acceptance

Record the OS version, device model, tested build, result, and evidence for each case on a physical Android device and iPhone. A staging workspace with separate manager and employee accounts and a configured geofenced store is required for the full walkthrough.

| Case                            | Expected outcome                                                                                                                                                                                           |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Install and sign in             | Supported build installs, employee can open the active assigned trip, and the manager can retrieve its review.                                                                                             |
| Grant, deny and revoke location | Permission prompts follow OS settings. Check-in works with a usable fix. Deny or revoke, then record a reason and verify that the visit stays unverified.                                                  |
| Geofence edge and poor accuracy | Try inside and outside the configured boundary, then retry after an inaccurate fix. Verify that only an eligible reading produces a verified badge.                                                        |
| Offline, restart and reconnect  | Queue a visit, save notes and evidence, reopen the app offline, then reconnect. Confirm one visit with original event timestamps, intact notes and evidence, and server-confirmed submission after upload. |
| Upload failure and retry        | Interrupt an upload and resume it. Check that the failed or queued state is visible and a successfully retried attachment appears once.                                                                    |
| Accessibility and battery       | Walk through check-in, fallback and sync using TalkBack or VoiceOver. Record battery use and background behavior on a representative trip.                                                                 |

Physical devices and an authenticated staging walkthrough were unavailable for this audit. Production deployment and merge were outside this run.
