import { describe, expect, it, vi } from "vitest";
import { assertManagerTeamAccess, isUserInAuthorizedScope } from "../authorization";
import type { TenantContext } from "../domain";
import type { TenancyRepository } from "../repository";

describe("manager access to missing memberships", () => {
  const context: TenantContext = {
    user: { id: "manager", email: "manager@example.com" },
    orgId: "org",
    membershipId: "membership",
    role: "manager",
    status: "active",
  };
  const repository = {
    getMembershipByUserAndOrg: vi.fn().mockResolvedValue(null),
  } as unknown as TenancyRepository;
  it("denies records whose owner no longer has a workspace membership", async () => {
    expect(
      await isUserInAuthorizedScope({
        context,
        targetUserId: "deleted-member",
        repository,
      })
    ).toBe(false);
    await expect(
      assertManagerTeamAccess({ context, targetUserId: "deleted-member", repository })
    ).rejects.toMatchObject({ status: 403 });
  });
  it("keeps self access without an unrelated owner lookup", async () => {
    expect(
      await isUserInAuthorizedScope({
        context,
        targetUserId: context.user.id,
        repository,
      })
    ).toBe(true);
  });
});
