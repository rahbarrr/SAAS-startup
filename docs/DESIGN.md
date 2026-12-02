# FieldTrack — Visual design contract v1.0

Proposed direction, not finalized branding. FieldTrack is a placeholder product name; keep branding configurable. This contract governs presentation, not authorization or business logic. Original mockups in `references/` are illustrative, not real customer data or a working app. Do not use mock values in production.

## 1. Direction
A calm enterprise operations console: compact, readable and decisive. Web is a dense but orderly analysis workspace; native is a task-first field tool. Use neutral surfaces, one indigo primary, restrained semantic status colors, visible hierarchy, honest states and minimal ornament. Prefer a table, list or timeline over a grid of repetitive cards. Primary action should be obvious. No hero on signed-in screens, glassmorphism, decorative gradients, emoji icons, arbitrary badge proliferation, huge text, pill-shaped everything, generic AI illustrations or unnecessary charts.

## 2. Semantic tokens
| Token | Light | Dark | Role |
|---|---|---|---|
| canvas | #F7F8FA | #10131B | Page |
| surface | #FFFFFF | #191E29 | Content |
| surface-subtle | #F1F3F7 | #222938 | Secondary |
| border | #E2E8F0 | #343D4F | Dividers |
| text | #111827 | #F1F5F9 | Primary |
| text-secondary | #475569 | #CBD5E1 | Supporting |
| text-muted | #64748B | #A1AEC1 | Secondary |
| primary | #4338CA | #A5B4FC | Action / active |
| primary-hover | #3730A3 | #C7D2FE | Hover |
| primary-soft | #EEF2FF | #30345B | Selection |
| on-primary | #FFFFFF | #1E1B4B | Button text |
| success | #047857 | #6EE7B7 | Verified/completed |
| warning | #92400E | #FCD34D | Pending/attention |
| danger | #B91C1C | #FCA5A5 | Error/exception |
| info | #1D4ED8 | #93C5FD | Informational |

Status backgrounds in light theme: success #ECFDF5, warning #FFFBEB, danger #FEF2F2, neutral #F1F5F9; use equivalent dark semantic surfaces. Focus ring primary with 2px offset; ensure 3:1 non-text contrast and WCAG 2.2 AA contrast for text (normal 4.5:1). Test actual pairs in both themes. Use labels/icons, not color alone. Share tokens via existing monorepo package if practical or a single canonical typed token source with platform adapters. Do not assume Tailwind version.

Typography: Inter or existing compatible UI sans on web; native system fonts unless project already bundles a suitable font. Body 14px web / 16sp mobile, supporting 12–13px / 13–14sp, section 16–18 / 18–20, page title 26–30 / 24–28, numeric KPI 28–32. Medium/semibold weight; tabular numerals. Avoid tiny secondary labels and all-caps paragraphs. Respect font scaling and localized string expansion.

Spacing: 4, 8, 12, 16, 20, 24, 32, 40, 48. Desktop page gutter 24–32; mobile 16–20. Card padding 16–20; radius 8–12; inputs/buttons radius 8. Hairline borders, sparse shadows (only floating elements). Web normal controls 36–40px tall, generous touch mode; native 48dp hit targets minimum (iOS point equivalents). Icon size 16–20 desktop, 22–24 mobile; consistent line icon library such as Lucide; use accessible labels on icon-only buttons.

## 3. Responsive and navigation
- >=1200: 232–248px sidebar; page header with title, contextual action and filters; 12-column content grid, tables full width. Sidebar may collapse to 64px; content adjusts, no overlap.
- 768–1199: compact rail/drawer, 2-column KPI, stack charts if cramped. <=767: responsive web single column, role-based navigation drawer/bottom bar where appropriate, horizontal scroll restricted to table region or use meaningful list adaptation. No whole-page overflow at 320px.
- Native: Expo Router/existing navigation; safe areas, native back behavior, keyboard avoidance, bottom tabs (max five), stack detail; action sheet for secondary actions. Employee tabs Today / Trips / Visits / Reports / Profile (adapt to actual capabilities). Manager: Overview / Trips / Approvals / Reports / More. Admin: Overview / Team / Stores / Reports / More where supported. Do not show restricted tabs. No webview of entire dashboard. Support Android back, iOS swipe-back and deep links without bypassing authorization.
- Wide data table: sticky headers, useful column alignment, search/filter/sort, pagination, selection only if bulk action works, visible row action and accessible overflow menu. Native list: primary title, secondary context, status, affordance; use detail screen for extra fields. Keep search/filter state through drill-down and back navigation.

## 4. Screen-level layout
| Screen | Visual contract |
|---|---|
| Manager desktop | Page title + scope/date controls; 4 KPI numbers; trend chart + donut; active trips table; focused approvals/exceptions queue with counts and real action |
| Admin desktop | Organization metrics, team/region coverage, members/invitations queue, billing status only if live data exists; direct links to management |
| Employee web | Own current trip and upcoming visit, personal metrics; no team controls; mobile-like task priority on narrow widths |
| Employee native home | Today header, active trip route/progress, next visit action, ordered stores and status, sync indicator when relevant |
| Trip create/edit | Step/section order: route & schedule, stores/tasks, review & submit; field-level errors, draft state; no unsaved-data loss |
| Trip detail | Origin → destination, status, approval details, progress, ordered journey events; timestamps/source; desktop details drawer or full native stack |
| Visit detail | Store identity, validation state, active timer if checked in, checklist/evidence, primary next action; consent/permissions and offline status |
| Approvals | Search/filter, pending-first list, detail with evidence and decision reason; actions separate from navigation, confirm risky operations |
| Reports | Filter bar, summary, meaningful charts, reconciliation table, download and drill-down if supported |
| Admin lists | Dense member/store/region table with accessible row actions, create/edit forms, permission-aware controls |
| Auth/onboarding | Calm focused form, minimal side content; actual validation, password reset, invite and session states |

## 5. Component contract
Buttons: primary, secondary, destructive, ghost, icon; normal/hover/focus/pressed/disabled/loading; disable repeat submissions; show reason for unavailable action. Inputs: label, optional helper, error tied to input, autofill/keyboard type, clear validation. Dialogs/drawers/sheets: focus management, escape/back, screen-reader title, confirm discard. Toasts: outcome only, actionable errors remain inline. Skeleton preserves layout. Empty states explain cause and next real action. Error state preserves user data and offers retry where safe. Status label reflects real server state. Data freshness visible when stale or offline. Date range accessible, timezone specified. Maps show stores and accepted milestone locations only; do not add tracking pins. Evidence gallery preserves private signed URLs; upload progress, queued, retry, completed states.

## 6. Charts
Recharts on web if already compatible; native chart library must match installed Expo/RN versions, support accessibility/performance and no unnecessary native dependencies. Reuse existing libraries where possible. Series palette: indigo #4338CA (primary), teal #0F766E (secondary), slate #64748B (context), amber #B45309 (attention), red #B91C1C (exception). Use light/dark variants and distinguish series by labels, patterns or line styles. Donut status categories mutually exclusive; center total or percent with explicit denominator. Line/bar chart axes labeled, bar baseline zero, sensible tick density, no 3D charts. Use 3–5 categories; group minor ones only when truthful. Use tooltips and keyboard/touch affordances; provide summary and accessible table alternative. Charts share filters, show real unit/period, handle loading/empty/partial errors, allow authorized drill-down if implemented. For native, prefer tap-to-inspect and concise charts above fold only where they assist action. Never add a meaningless graph to fill space.

## 7. Visual references and source priority
Inspect original PNGs in `references/`: manager-web, admin-web, employee-mobile, trip-mobile, visit-mobile, reports-web. They demonstrate layout, rhythm, color and hierarchy, not production functionality. Preserve validated product constraints over mockup copy; adapt layout to real data. View `references/index.html` for the gallery and `references/mockups.html` for HTML/CSS source and `references/SOURCES.md` for competitor links and evidence limits. References are not copied competitor interfaces. Use Linear-like restrained navigation, Stripe-like analytical clarity, Ramp-style decision queues, Repsly-style field execution and TripIt-like itinerary organization; no trademark or brand asset copying.

## 8. Quality bar
At every screen review: one clear hierarchy; aligned grids; consistent visual vocabulary; no overflow; 48dp touch areas; visible focus; readable chart labels; actual actions; real loading/empty/error states; dark theme and reduced motion. Review screenshot at target viewport and in real app, not just CSS. Any exception to tokens or layout requires rationale in the plan.
