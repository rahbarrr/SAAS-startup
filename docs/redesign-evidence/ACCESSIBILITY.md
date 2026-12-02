# FieldTrack accessibility verification

Playwright ran against the local Next.js production build with separate employee, manager and admin sessions. The scan used axe-core 4.14.1 with the WCAG 2.0 and 2.1 A and AA rule tags. It covered 39 signed-in route and role combinations per theme at 1440 pixels. The initial two-theme scan found contrast violations on 24 light-theme combinations and zero dark-theme combinations. Shared muted text, Reports badges and AI Insights badges were adjusted before the final two-theme scan.

| Check | Result |
|---|---|
| Desktop light axe | 0 of 39 combinations with violations |
| Desktop dark axe | 0 of 39 combinations with violations |
| Skip link, visible outline, and focus transfer to main | Passed for employee, manager and admin |
| Responsive horizontal document overflow | No overflow at 320, 390 or 768 pixels on the tested signed-in routes |
| Control discovery | 1307 visible instances across 39 initial signed-in states. Repeated navigation appears once per route. |
| Approval dialog | Keyboard opened the dialog, kept focus inside, closed it with Escape, and restored focus to its trigger. The open dialog axe scan found zero violations. |
| Reduced motion | Browser contexts requested reduced motion during navigation and capture. Individual animation behavior still needs manual verification. |
| Charts | The chart alternative opened with Enter and exposed a named table and column headers. Reports also provide textual status distribution values. Assistive-technology interaction, tooltips and drill-downs remain open. |

Remaining checks cover screen-reader announcements, remaining keyboard flows, focus order and restoration for the other dialogs, native TalkBack and VoiceOver, touch targets and font scaling, public routes, and dynamic or mobile page states. The CSV records discovery only for controls without a dedicated workflow assertion.

[Browser results](release-browser-verification.log) · [Keyboard and dialog results](release-keyboard.log) · [Web control inventory](web-control-inventory.csv) · [Functional matrix](RELEASE_MATRIX.md)
