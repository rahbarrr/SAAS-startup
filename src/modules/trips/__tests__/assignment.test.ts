import type { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/orgs/[orgId]/trips/assign/route";
import { buildEmployeeDecisionHistory, type Trip } from "../domain";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/modules/tenancy/authorization", () => ({
  resolveTenantContext: async () => ({ role: "manager" }),
}));
vi.mock("@/lib/auth/session", () => ({
  getAuthenticatedUser: async () => ({ id: "manager" }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createUserServerSupabaseClient: async () => ({ rpc }),
}));
vi.mock("@/lib/observability/error-reporting", () => ({ captureException: vi.fn() }));
vi.mock("@/lib/observability/logger", () => ({ containsSecretValue: () => false }));

const orgId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const employeeId = "10000000-0000-4000-8000-000000000003";
const plan = {
  title: "Store visit",
  startDate: "2026-12-12",
  endDate: "2026-12-12",
  stops: [{ storeId: "40000000-0000-4000-8000-000000000001", sequenceNumber: 1 }],
};

function assign(payload: unknown) {
  const request = new Request("http://localhost", {
    method: "POST",
    body: JSON.stringify(payload),
  }) as NextRequest;
  return POST(request, { params: Promise.resolve({ orgId }) });
}

describe("Manager trip assignment", () => {
  it("rejects invalid input before calling the RPC", async () => {
    rpc.mockClear();
    const response = await assign({ employeeId, plan: { ...plan, stops: [] } });
    expect(response.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("returns a neutral validation message for a database input error", async () => {
    rpc.mockResolvedValueOnce({ error: { code: "23514", message: "date constraint" } });
    const response = await assign({ employeeId, plan });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toEqual({
      code: "VALIDATION_ERROR",
      message:
        "Check the trip details and choose distinct, active stores in this workspace",
    });
  });

  it("shows an assigned trip without prompting the employee to submit it for approval", () => {
    const trip = { id: "trip-id", status: "assigned" } as Trip;
    const result = buildEmployeeDecisionHistory({ trip, stops: [], auditEvents: [] });
    expect(result.notification).toMatchObject({
      currentStatus: "assigned",
      headline: "Trip assigned by manager",
      requiresEmployeeAction: false,
    });
  });
});
