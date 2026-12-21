# Sprint 3.5 release acceptance and recovery

**Decision** Hold the pilot until the staging walkthrough, physical-device matrix, and operating controls below have been verified. Use synthetic accounts, stops, images, and receipts during acceptance.

## Prepare staging

1. Record the candidate commit, deployed web and API revision, Android and iPhone build numbers, and OS versions.
2. Confirm the staging database and private storage project. Capture a database backup or restore point under the staging operator's approved procedure. Apply migrations in numeric order. On the target project, run the checks in [post-release.sql](../supabase/verification/post-release.sql).
3. Seed an active assigned employee, their manager, an unrelated manager in the same workspace, a workspace admin, and a user in a different workspace. Configure a store with a known geofence and a required checklist.
4. Complete the online baseline from assignment through check-in, checklist, evidence, submission, manager review, and closure. Retain record IDs and the observed result without retaining employee coordinates, credentials, or signed download URLs in the acceptance record.

## Acceptance record

| Check                           | Pass condition                                                                                                                                                                       | Result                 |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- |
| Online baseline                 | Manager receives exactly one submitted trip and can close it with its confirmed evidence.                                                                                            | Pending staging        |
| Android permissions and GPS     | On a physical phone, deny and revoke location. A valid fix verifies, and a rejected fix sent explicitly for review stays unverified.                                                 | Pending device         |
| iPhone permissions and GPS      | Repeat Android scenarios on a physical iPhone, including a precise-location change during an active trip.                                                                            | Pending device         |
| Offline restart on each phone   | Save a check-in, answer the cached checklist, capture evidence, restart offline, reconnect, and submit. Verify original capture time, one visit, one attachment, and one submission. | Pending devices        |
| Interrupted upload              | Interrupt upload before confirmation. Retry from the same account and verify the manager receives one confirmed attachment.                                                          | Pending devices        |
| Role and tenant boundaries      | Verify current manager access. After reassignment the old manager cannot fetch trip or request fresh private evidence URLs. Repeat with the unrelated and cross-workspace accounts.  | Pending staging        |
| Consent and expense corrections | Withdraw consent and verify the shared point is no longer available. Replace an expense receipt after trip closure and verify the authorized manager can download it.                | Pending staging        |
| Mixed app versions              | Use the previous and candidate Expo builds against the candidate API. Confirm recovery behaves correctly and error messages still render.                                            | Pending staging        |
| Recovery rehearsal              | Identify an interrupted action, recover it, and demonstrate restoring staging data and rolling back the app revision.                                                                | Pending staging        |
| Operating controls              | Confirm named owners for sync and upload incidents, and approve retention durations for location, evidence, and audit records.                                                       | Pending owner sign-off |

For each run, append the date, tester, build, device, pass or fail result, and relevant synthetic record IDs.

## Recover a stuck trip

1. Support records the trip ID, workspace, app version, operation type, last attempt time, and displayed error. Preserve the employee's outbox and pending files.
2. For a GPS validation failure on an assigned trip, have the employee submit the existing check-in for unverified review with a reason. The operation retains its ID and capture time. Authorization and conflict errors require checking membership or trip state before retry.
3. For an upload interruption, reconnect with the same account and retry the queued action. Verify confirmation from the server before asking the employee to submit again. Confirm the manager sees one visit and one attachment.
4. Escalate persistent failures to the assigned developer or staging operator. Compare the queued action with server records before any manual intervention.
5. For an application regression, revert staging web/API to the last accepted revision and verify the online baseline. The migration only attaches structured details to existing check-in errors, so the previous API can still receive the previous status and message contract. Treat database restore as a separately rehearsed recovery action with a restore point and data-loss assessment.

Proposed handoff is support for triage, a named developer for queue and API incidents, the staging operator for restore and storage, and the workspace owner for retention and the pilot decision. This document records acceptance gates and recovery steps. Deployment, restore, and device results are still pending.
