# FieldTrack — Product and functional specification

Status: redesign contract, not an inventory of implemented features. Based on the supplied October 2026 Travel Tracking SaaS architecture report and subsequent founder decisions. Verify every capability against the repository before changing it. Preserve the existing product; missing items are gaps, not permission to invent functionality.

## 1. Product purpose
B2B field operations for distributed FMCG/retail teams. Managers plan and approve trips, employees execute assigned store visits and submit evidence, admins administer the organization. The distinguishing experience is a verified journey and store execution history, not live surveillance.

## 2. Role and scope
| Capability | Employee | Manager | Admin |
|---|---|---|---|
| Dashboard, profile, notifications | Own | Own + permitted team | Organization + own |
| Trips and visits | Own assignments | Assigned team + own | Organization + own |
| Create trip/request | Own if authorized | As authorized | As authorized |
| Approve/reject/request changes | No | Assigned team; no self-approval | Organization; no self-approval |
| Check-in/out and evidence | Own assigned visit | Own assigned visit only | Own assigned visit only |
| Store library | Read assigned/allowed | Team-scoped if authorized | Organization CRUD |
| Reports / CSV | Own if supported | Team | Organization |
| Members/invitations | No | Limited if existing policy permits | Organization |
| Billing/workspace/security | No | No unless existing explicit permission | Authorized admin |

Use real server permissions; matrix expresses desired scope, not authority to expand roles. Hidden actions must also reject direct API and deep-link access. Organization context is mandatory. No cross-tenant access, role escalation or self-approval.

## 3. Screen inventory to reconcile
- Public: existing landing, sign in/up, reset, invite acceptance, legal/help, onboarding.
- Shared signed-in: role home, trips list/detail/create/edit, visit detail, notifications, account, settings, access denied and not found.
- Employee: today, my trips, assigned stores, current visit timer, checklist, notes, evidence, personal reports, offline queue.
- Manager: team dashboard, approvals, exception queue, trip details, team/store coverage, reports/export, permitted team management.
- Admin: organization dashboard, users/teams, invitations, stores/regions, audit logs, billing/seats, settings, reports. Preserve all existing modules even if not enumerated here.
- Android/iOS: equivalent authorized core workflows, but native navigation; administrative desktop-only actions may use secure web entry only if existing product supports it. Never imply unsupported native features.

## 4. Trip lifecycle
Map actual enum values to UI labels without changing the database for styling: e.g. draft → submitted → approved / changes requested / rejected → in progress → completed / cancelled. These are conceptual; actual transition rules take precedence. Trip form: origin city, destination city, start/end date, purpose, employee, transport mode if supported, ordered assigned stores, task/checklist requirements. Validate dates, assignments and required fields; draft vs submit is explicit. Prevent duplicate submit. Show approval actor/time/reason, immutable audit trail, and revision history if supported. Show manager actions only where allowed; confirm destructive decisions and require reason per policy.

## 5. Journey and visit verification (critical)
Founder update supersedes the original report's foreground-only / manual-check-in UI direction: show milestone events, not a manager's continuous employee location feed. Earlier working settings: trip-scoped collection, 60-second target where applicable, 150m geofence and 90-day raw GPS retention; earlier prompt-on-arrival preference was later revised toward automatic arrival/check-in. Audit deployed settings and record mismatch; do not silently change production retention or permission behavior. For this redesign, target an automatic arrival flow only when consent, permissions, app state and server verification support it. A foreground/manual fallback may be offered only within a verified geofence and only if policy allows. No remote check-in.

- Departure and arrival: record timestamp, source and verification status; use existing trusted data or explicit user-recorded milestone, never infer that an employee boarded a flight merely from location or scheduled itinerary. Distinguish planned, self-reported, verified and unavailable.
- Show assigned store name/address, scheduled window, distance only if measured, geofence policy radius, last verification and meaningful next action. Permission denied, stale reading, poor accuracy, outside perimeter, unavailable location and offline pending sync are distinct UI states.
- Device geofence events are candidates, not proof. Validate authenticated assignment, store, location freshness and accuracy, distance/policy, transition and duplicate protection server-side. Do not accept client-only claims as authoritative. Preserve existing anti-spoofing safeguards; GPS is not infallible.
- Successful check-in starts elapsed time from persisted server-accepted timestamp; recompute when resumed. Checkout captures verified state according to policy, duration from accepted timestamps; no fabricated end time. Display pending sync rather than confirmed when offline. Handle retries, duplicate events, app restart, clock skew, permission revocation and exit/re-entry.
- Auto check-in/out delivery is OS-dependent; never guarantee instant detection. Do not run hidden background tracking. If background location is necessary for a consented geofence feature, require explicit scope, permission disclosure, approved architecture and lifecycle tests. No off-trip collection. No raw route replay or live employee pin map in manager/admin screens.
- Keep privacy and consent settings visible; preserve data retention controls. Ask for camera/photos/location only at need. Store/checklist evidence private and tenant-scoped.

## 6. Analytics contract
Use persisted, authorized records; apply identical date range/timezone, role scope, region/team/employee filters to charts, KPI cards and exports. Define date basis and exclude/label cancellations consistently. No fabricated numbers or percentage deltas. Show zero vs unavailable distinctly.
| Metric | Definition (verify against schema) |
|---|---|
| Active trips | Distinct in-progress trips as of selected snapshot; date filter semantics disclosed |
| Assigned visits | Distinct non-cancelled scheduled visits within selected range |
| Completed visits | Assigned visits with accepted terminal completion state |
| Visit completion | Completed / assigned × 100; no denominator → N/A |
| Visit distribution | Mutually exclusive completed / active / upcoming / missed or exception according to actual statuses |
| Planned vs completed | Counts by scheduled visit date; label if event-time basis differs |
| Average visit duration | Mean accepted checkout minus check-in for completed, valid visits; exclude invalid/incomplete |
| Pending approvals | Unresolved authorized requests; disclose snapshot scope |
| Travel time / distance | Only from supported reliable records; otherwise omit or mark unavailable |

Charts: status donut, planned vs completed line/bar, regional coverage bar, visit-duration distribution, optional travel vs store time if data exists. No employee leaderboard by default; operational measures are not proxies for employee value. Each drill-down must reconcile with its source metric. CSV uses same filters, authorization and column permissions; protect against CSV formula injection.

## 7. State and integration rules
Keep actual auth/invite flow, billing provider, maps, notifications, private storage and exports. The source report proposes Stripe and Resend; actual enablement is unverified. Never claim an invitation sent, billing active or location verified unless confirmed. If a service is unavailable, show actionable truthful error and preserve retry paths. Offline queue must preserve data on app restart and prevent duplicate writes. AI visit summaries if present are editable drafts, never automatic records.

## 8. Success
All pre-existing capabilities accounted for; critical trip/approval/visit flows work end-to-end; role/tenant tests pass; meaningful charts reconcile; accessible and responsive; no unverified location, fake buttons or production release without review.
