import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "../orgs/[orgId]/digest/route";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { requireOrgPermission } from "@/modules/tenancy/authorization";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { AppError } from "@/lib/http/envelope";

vi.mock("@/lib/supabase/server", () => ({
  createUserServerSupabaseClient: vi.fn().mockResolvedValue({}),
  createAdminServerSupabaseClient: vi.fn().mockReturnValue({}),
}));
vi.mock("@/lib/auth/session", () => ({ getAuthenticatedUser: vi.fn() }));
vi.mock("@/modules/tenancy/authorization", () => ({
  resolveTenantContext: vi.fn().mockResolvedValue({ role: "manager", orgId: "org" }),
  requireOrgPermission: vi.fn(),
}));
vi.mock("@/modules/notifications/digest", () => ({
  generateAndDispatchDailyManagerDigestForOrg: vi
    .fn()
    .mockResolvedValue({ orgId: "org" }),
}));

describe("digest interactive bearer authentication", () => {
  beforeEach(() => {
    vi.mocked(getAuthenticatedUser).mockResolvedValue({
      id: "manager",
      email: "manager@example.com",
    });
  });
  it("authenticates a bearer user through the regular session and permission checks", async () => {
    const response = await POST(
      new NextRequest("http://localhost/api/orgs/org/digest", {
        method: "POST",
        headers: { authorization: "Bearer user-access-token" },
      }),
      { params: Promise.resolve({ orgId: "org" }) }
    );
    expect(response.status).toBe(200);
    expect(getAuthenticatedUser).toHaveBeenCalled();
    expect(requireOrgPermission).toHaveBeenCalledWith(expect.anything(), "visits:review");
    expect(createAdminServerSupabaseClient).not.toHaveBeenCalled();
  });
  it("preserves server role denial for bearer users", async () => {
    vi.mocked(requireOrgPermission).mockImplementationOnce(() => {
      throw new AppError("FORBIDDEN_INSUFFICIENT_ROLE", "Not allowed", 403);
    });
    const response = await POST(
      new NextRequest("http://localhost/api/orgs/org/digest", {
        method: "POST",
        headers: { authorization: "Bearer employee-access-token" },
      }),
      { params: Promise.resolve({ orgId: "org" }) }
    );
    expect(response.status).toBe(403);
  });
});
