# FieldTrack Sprint 3 audit log

| Workstream      | Delivery                                                                                                                                                                                                                                                                            |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unplanned stops | Expo captures stops and photo or PDF evidence offline. Sync keeps capture time and the stable stop identifier. Authorized managers can review unverified stops and download confirmed evidence.                                                                                     |
| Team checklist  | Managers publish required and optional questions. Each visit keeps its own snapshot. A downloaded trip carries the checklist for offline capture. If the template changed before check-in synchronized, the employee must review the current checklist before completing the visit. |
| Follow-ups      | Employees add a visit follow-up with a due date. The assigned manager can reassign it within their team or resolve it. Employees can see open follow-ups assigned to them on the web trips page.                                                                                    |
| Expenses        | Employees submit expenses from a trip with a confirmed visit receipt. Managers can approve or request a correction. Employees can replace the receipt and resubmit after trip closure. Decision history records actor, time, and reason where supplied.                             |

## Acceptance checks requiring staging

- On Android and iPhone, download an assigned trip, disconnect, capture an unplanned stop and attachment, answer the cached checklist, restart, reconnect, and review the reconciled records.
- On web, create and reassign a follow-up, confirm it appears for the assignee, and resolve it as the manager.
- Submit a receipt-backed expense. Request correction, close the trip, upload a replacement receipt, resubmit, and approve. Check receipt download and decision history with the employee and manager accounts. Confirm an unrelated workspace has no access.

Initial receipt files use the existing Expo visit-evidence queue. Expense submission, correction, and follow-up management use the web trip workflow and require connectivity.
