import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { buildDefaultPilotSubscription, SupabaseBillingRepository } from "../repository";

describe("subscription persistence", () => {
  it("keeps a manual subscription free of trial dates when updating seats", async () => {
    const organizationId = "founder-workspace";
    const upsert = vi.fn((payload: { plan_tier: string }) => ({
      select: () => ({
        single: async () => ({ data: payload, error: null }),
      }),
    }));
    const client = { from: () => ({ upsert }) } as unknown as SupabaseClient;
    const repository = new SupabaseBillingRepository(client);
    vi.spyOn(repository, "getSubscriptionByOrgId").mockResolvedValue({
      ...buildDefaultPilotSubscription(organizationId),
      billingProvider: "manual",
      planTier: "enterprise",
      status: "active",
      trialStart: null,
      trialEnd: null,
    });
    await repository.upsertSubscription({ organizationId, seatCount: 50 });
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        billing_provider: "manual",
        status: "active",
        trial_start: null,
        trial_end: null,
        current_period_end: null,
      }),
      { onConflict: "organization_id" }
    );
  });
});
