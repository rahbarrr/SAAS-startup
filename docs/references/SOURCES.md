# Reference sources and limitations

Research checked 2026-12-01; competitor public product/help pages and case studies, not authenticated or hands-on competitor testing. Use their workflow patterns, not their brand/assets. No competitor screenshots are redistributed; six original FieldTrack concepts are included.

| Source | What to learn |
|---|---|
| [Repsly product](https://www.repsly.com/product) and [Infinum redesign case study](https://infinum.com/work/repsly/) | Retail execution, mobile/desktop distinction, store workflow and reporting |
| [LeadSquared My Trips](https://help.leadsquared.com/day-plan-on-leadsquared-mobile/) and [geofence help](https://help.leadsquared.com/leadsquareds-geofencing/) | Day plan, task timer, location restrictions; do not adopt continuous tracking |
| [TrackoField](https://trackobit.com/sales-employee-monitoring-app) | Field team operations and reporting; its live tracking positioning differs from ours |
| [TripIt sample itinerary](https://help.tripit.com/en/support/solutions/articles/103000063427/) | Clear chronological travel plan; distinguish planned versus verified events |
| [Ramp approvals](https://support.ramp.com/assign-approvers-in-workflows/) | Decision workflow, review clarity; not a requirement to implement expense management |
| [Linear](https://linear.app/) and [Stripe Dashboard](https://dashboard.stripe.com/) | General style inspiration: restrained density and analytics; signed-in screens not inspected in this turn |
| [OpenAI frontend guide](https://developers.openai.com/blog/designing-delightful-frontends-with-gpt-5-4) | Use concrete visual references and design constraints |

## Local mockups
- manager-web.png — operations overview with chart, donut, table and approvals
- admin-web.png — organization overview, coverage and members
- reports-web.png — filtered analytics, trend and reconciliation table
- employee-mobile.png — employee Today screen and next visit
- trip-mobile.png — verified milestone itinerary with store progress
- visit-mobile.png — active visit, geofence status, timer, tasks and evidence

The original mockups use fictional sample data and show a proposed layout. They are not screenshots of the deployed platform, not interactive and do not establish working GPS or analytics. `index.html` is an offline gallery; `mockups.html` contains the HTML/CSS source. Design contract and product rules override example copy where needed. Source report: Travel Tracking SaaS — Full Architecture & Build Report (October 2026), supplied by founder. The founder's later milestone-only and automatic arrival preference supersedes conflicting earlier UI guidance; operational policy changes require verification and approval.
