import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  workspace: vi.fn(),
  reporting: vi.fn(),
  overviewReport: vi.fn(),
  approvals: vi.fn(),
  trips: vi.fn(),
  visits: vi.fn(),
  audit: vi.fn(),
  members: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/auth/workspace-context", () => ({
  requireActiveWorkspace: mocks.workspace,
}));
vi.mock("@/modules/reporting/service", () => ({
  getManagerDashboardForOrg: mocks.reporting,
  getOperationsReportForOrg: mocks.overviewReport,
}));
vi.mock("@/modules/trips/service", () => ({
  listManagerApprovalInboxForOrg: mocks.approvals,
  listTripsForOrg: mocks.trips,
}));
vi.mock("@/modules/visits/service", () => ({ listVisitsForOrg: mocks.visits }));
vi.mock("@/modules/audit/service", () => ({ listAuditEventsForOrg: mocks.audit }));
vi.mock("@/modules/tenancy/service", () => ({ listMembersForOrg: mocks.members }));
import { DASHBOARD_METRIC_DEFINITIONS } from "@/modules/reporting/domain";
import DashboardPage from "@/app/dashboard/page";

beforeEach(() => {
  mocks.workspace.mockResolvedValue({
    user: { id: "manager" },
    activeOrgId: "org",
    activeOrg: { name: "Field team" },
    role: "manager",
    tenancyRepository: {},
    supabase: {},
  });
  mocks.overviewReport.mockResolvedValue(null);
  mocks.reporting.mockResolvedValue({
    metrics: {
      tripsByStatus: {
        draft: 0,
        submitted: 0,
        approved: 0,
        in_progress: 0,
        completed: 0,
        changes_requested: 0,
        rejected: 0,
      },
      approvedTripsBreakdown: {
        approvedNotStarted: 0,
        inProgress: 0,
        completedAllStopsCheckedOut: 0,
      },
      completedVisits: 0,
      pendingVisits: 0,
      approvedTrips: 0,
      tripsAwaitingApproval: 0,
      exceptionsRequiringAttention: 0,
      definitions: DASHBOARD_METRIC_DEFINITIONS,
      timezoneBoundaryNote: "UTC",
      referenceDateUtc: "2026-11-29",
    },
    items: [],
    pagination: { nextCursor: null },
  });
  for (const fn of [
    mocks.approvals,
    mocks.trips,
    mocks.visits,
    mocks.audit,
    mocks.members,
  ])
    fn.mockResolvedValue({ items: [] });
});

describe("dashboard data states", () => {
  it.each(["approvals", "trips", "visits", "members"] as const)(
    "reports a failed %s request instead of a healthy empty queue",
    async (key) => {
      mocks[key].mockRejectedValueOnce(new Error("Field data could not be loaded."));
      const html = renderToStaticMarkup(await DashboardPage({}));
      expect(html).toContain("Dashboard data unavailable");
      expect(html).toContain("Field data could not be loaded.");
      expect(html).not.toContain("No pending approvals in this workspace.");
      expect(html).not.toContain("No recent visits.");
      expect(html).toContain("Refresh dashboard");
    }
  );

  it("does not present administrator audit access to managers", async () => {
    const html = renderToStaticMarkup(await DashboardPage({}));
    expect(html).not.toContain('href="/audit"');
    expect(mocks.audit).not.toHaveBeenCalled();
    expect(html).toContain('href="/approvals"');
  });

  it("keeps the work queues available if overview analytics fail", async () => {
    mocks.overviewReport.mockRejectedValueOnce(new Error("Report unavailable."));
    const html = renderToStaticMarkup(await DashboardPage({}));
    expect(html).toContain("Visit analytics unavailable");
    expect(html).toContain('href="/approvals"');
    expect(html).not.toContain("Dashboard data unavailable");
  });

  it("reports audit failures for administrators", async () => {
    const context = await mocks.workspace();
    mocks.workspace.mockResolvedValue({ ...context, role: "admin" });
    mocks.audit.mockRejectedValueOnce(new Error("Audit activity unavailable."));
    const html = renderToStaticMarkup(
      await DashboardPage({ searchParams: Promise.resolve({ view: "details" }) })
    );
    expect(html).toContain("Dashboard data unavailable");
    expect(html).not.toContain("No operational events recorded yet.");
  });
});
