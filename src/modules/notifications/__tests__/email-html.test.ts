import { describe, expect, it } from "vitest";
import { buildSafeEmailContent } from "../email";
import { buildSafeDigestEmailContent } from "../digest";
import type { InAppNotification } from "../domain";

describe("notification email rendering", () => {
  const markup = '<img src=x onerror="alert(1)"> & store';
  it("renders notification text as text in the HTML body", () => {
    const notification = {
      title: markup,
      message: markup,
      tripTitleTruncated: markup,
      createdAtUtcLabel: "2026-11-29",
    } as InAppNotification;
    const rendered = buildSafeEmailContent(notification);
    expect(rendered.htmlContent).not.toContain("<img");
    expect(rendered.htmlContent).toContain("&lt;img");
    expect(rendered.htmlContent).toContain("&amp; store");
    expect(rendered.textContent).toContain(markup);
  });
  it("escapes trip and store names in manager digests", () => {
    const rendered = buildSafeDigestEmailContent(
      {
        orgId: "org",
        digestDate: "2026-11-29",
        pendingApprovalsCount: 1,
        pendingApprovals: [{ tripId: "trip", title: markup, submittedAt: "2026-11-29" }],
        overdueVisitsCount: 1,
        overdueVisits: [{ visitId: "visit", storeName: markup, plannedAt: "2026-11-29" }],
        completedVisitsCount: 0,
        operationalExceptionsCount: 0,
        exceptions: [],
      },
      "manager@example.com"
    );
    expect(rendered.htmlContent).not.toContain("<img");
    expect(rendered.htmlContent.match(/&lt;img/g)).toHaveLength(2);
    expect(rendered.textContent).toContain(markup);
  });
});
