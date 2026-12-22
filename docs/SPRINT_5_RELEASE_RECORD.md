# FieldTrack Sprint 5 release record

**Pilot decision** HOLD. Candidate starts from Sprint 4 commit `62fa57ef1f88c590b91d60f67612068d0b7e3530`. Use the tested Sprint 5 commit and build identifiers in each acceptance entry.

| Gate                             | Owner                              | Required evidence                                                                                           | Status                                                             |
| -------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Candidate workflow               | Developer                          | Candidate web and mobile CI, lint, builds, exact commit and test counts                                     | Local production build, web type check, lint, 713 tests, and 54 migration checks passed. |
| Authenticated smoke and recovery | Developer and IT                   | Local Supabase workflow job URL and outcome, including restored sign-in and evidence hash                   | Passed on `58161a0`. [Authenticated smoke and isolated restore](https://github.com/rahbarrr/SAAS-startup/actions/runs/49314325982).              |
| Hosted staging                   | QA and IT                          | Deployment ID, isolated Supabase project, synthetic account matrix, migration and post-release SQL outputs  | Blocked on staging access and provider configuration.              |
| Android and iPhone               | Field QA                           | Device, OS, app build and dated results for online, offline, restart, permissions and replay                | Physical-device execution pending.                                 |
| Recovery and operations          | IT and owner                       | Restore point, observed recovery time and data loss, staging rollback, retention decision and on-call owner | Hosted rehearsal and sign-off pending.                             |
| Pilot                            | Product owner and customer sponsor | Approved offer, baseline, participant list, support contact, results and go/iterate/hold decision           | Pending named customer, approvals, and prior acceptance.           |

## Test records

Use one row per scenario. Record candidate SHA, web deployment or app build, staging project label, role, device and OS, timestamp, expected and actual behavior, result, and either redacted evidence or a defect reference. Keep credentials, private evidence links and coordinates out of this record.

| ID             | Scenario                                                                                                  | Required outcome                                                                |
| -------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| S5-AUTH-01     | Admin, assigned manager, unrelated manager, current and suspended employee, other tenant, signed-out user | Each request matches the role matrix. Old access is removed after reassignment. |
| S5-TRIP-01     | Assign, start, submit, request correction, resubmit, close and review audit                               | One ordered lifecycle per trip with appropriate review permissions.             |
| S5-OFFLINE-01  | Both physical devices, offline capture, force close, reconnect and submit                                 | Original timestamps and one visit, attachment and submission.                   |
| S5-GPS-01      | Permission denial, revocation, in/out of radius, stale and inaccurate                                     | Only eligible fixes verify. Recovered check-in remains pending review.          |
| S5-EVIDENCE-01 | Interrupt upload, retry confirmation, verify receipt and download access                                  | One confirmed attachment, current signers scoped to permitted roles.            |
| S5-OPS-01      | Restore synthetic database and evidence, roll back web on migrated staging                                | Document integrity and observed recovery times.                                 |
| S5-REPORT-01   | Compare visit IDs between scoped report and CSV, test empty cohorts and multi-currency spend              | Filter parity, defined denominators and separate currency totals.               |
| S5-NOTIFY-01   | Reminders, submission, unverified exceptions, follow-up reassignment and provider delivery                | Correct recipient and destination, no duplicates on replay.                     |

## Pilot measurement

Use a pre-pilot baseline and the same cohort definitions for the pilot. Record raw counts for eligible visits, completed visits, queued actions, confirmed actions within 15 minutes of sustained reconnection, loss or duplication, manager review minutes, report preparation minutes and support cases. Record user feedback and whether the sponsor wants to continue. Proposed thresholds are 90% eligible visit completion, 95% of queued actions confirmed within 15 minutes, a 20% reduction in median report preparation time, and zero unauthorized exposure or unrecovered loss. The owner and sponsor approve thresholds before kickoff.

Record a dated go, iterate or hold decision after the trial, citing the observed measurements and remaining defects. A go decision needs separate owner approval for wider rollout.
