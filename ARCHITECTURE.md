# FieldTrack architecture

Keep one Next.js backend and one tenant database. The Expo companion calls the same authorized HTTP features as the web app. The admin dashboard is the role-specific workspace view in the web app. Server-side membership permissions govern access even when a caller bypasses navigation.

```mermaid
flowchart LR
  Web["Web and workspace administration"] -->|"Session cookie"| Next["Next.js pages and route handlers"]
  Mobile["Expo companion"] -->|"Bearer session"| Next
  Mobile <--> Local["SecureStore session / SQLite outbox"]
  Next --> Auth["Supabase Auth"]
  Next --> Services["Domain validation and tenant authorization"]
  Services --> DB["Supabase Postgres / RLS / transactions"]
  Services --> Storage["Private evidence / signed URLs"]
  Services --> Providers["Email, billing, maps and AI"]
  DB --> Events["Committed audit events / read receipts"]
  Events --> Services
  DB --> Jobs["Retention and provider jobs"]
```

## Boundaries and data ownership

- `src/app` serves web navigation and REST endpoints. Server rendering and HTTP handlers reuse services in `src/modules`. The modules own validation, role checks and business rules. Supabase repositories are the persistence boundary.
- Supabase Auth owns account identity and credentials. The backend verifies cookie or bearer sessions, looks up active membership for the requested organization and uses RLS for data access. Admins administer their workspace. Managers operate within assigned team scope. Employees execute and review their own work as permitted.
- Organizations own memberships, stores, trips, visits, audit and reporting data. A trip owns ordered stops. Visits own checklist items and evidence metadata. Storage holds private file bytes. Authorization precedes issuing short-lived file URLs and confirming uploads.
- Mobile uses SecureStore for its session, SQLite for pending actions and itinerary data, and app-owned files for pending evidence. The outbox scopes work by backend, workspace and user. Server idempotency and authorization apply during replay.
- Approved provider operations use server credentials. Clients may use public Supabase configuration and restricted map keys. Stripe webhooks, invitation delivery and digest jobs have separate trust boundaries. Delivery success must come from provider responses and operational checks.
- Public HTTP responses follow the existing `data`, `error` and `meta` envelope. Cursor pagination uses the backend-provided opaque cursor. Auth and organization IDs are validated on the server. CSV and signed file transfers have purpose-specific response bodies.

## Screen and API map

| Journey                  | Web                                                             | Native                                                     | Server surface                                                                   |
| ------------------------ | --------------------------------------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Identity and membership  | Login, signup, reset, callback, welcome, onboarding, invite     | Sign in, organization switch/create/join, recovery via web | Auth actions, login and mobile refresh, organizations, invitations               |
| Plan and approve         | Stores and store details, Trips list/new/detail/edit, Approvals | Trips, trip request and review                             | Stores, trips, submit, decision, approvals                                       |
| Execute and record       | Visits list/detail, trip execution                              | Check In, Active trip, Checklist, Evidence, Activity       | Trips and stops, visits, checkout, evidence, location events and sessions        |
| Oversight                | Role-aware Dashboard, Live tracking, Reports, AI insights       | Home, team metrics for managers/admins                     | Dashboard and export, reporting/territory, location latest, AI endpoints         |
| Workspace administration | Team, Audit, Settings and billing                               | Workspace selection and Profile                            | Members, invitations, audit and export, billing checkout/portal, Stripe webhooks |
| Notifications            | Notifications and read receipts                                 | Home inbox and local arrival reminders                     | Notifications/read, web push subscriptions, digest, invitation email             |

Detailed deployment and restore procedures live in [release process](docs/release-process.md) and [operations runbook](docs/operations-runbook.md).
