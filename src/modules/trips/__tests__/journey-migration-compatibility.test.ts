import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { SupabaseTripsRepository } from "../repository";

function repositoryFor(milestoneCode?: string) {
  const fetch = vi.fn<typeof globalThis.fetch>(async (input) => {
    const url = new URL(String(input));
    const table = url.pathname.split("/").at(-1);
    if (table === "trips") {
      return Response.json([{ id: "trip-id", title: "Synthetic trip" }]);
    }
    if (table === "trip_journey_milestones" && milestoneCode) {
      return Response.json(
        { code: milestoneCode, message: "Unavailable" },
        { status: 404 }
      );
    }
    if (table === "record_trip_journey_milestone") {
      return Response.json(
        { code: "PGRST202", message: "Missing function" },
        { status: 404 }
      );
    }
    return Response.json([]);
  });
  return new SupabaseTripsRepository(
    createClient("https://supabase.example", "synthetic-public-key", {
      global: { fetch },
    })
  );
}

describe("journey migration compatibility", () => {
  it.each(["PGRST205", "42P01"])(
    "preserves trip detail when the milestone table is unavailable (%s)",
    async (code) => {
      const result = await repositoryFor(code).getTripDetail("org-id", "trip-id");
      expect(result?.trip.title).toBe("Synthetic trip");
      expect(result?.journeyMilestones).toBeUndefined();
    }
  );

  it("distinguishes a ready empty timeline from an unexpected database error", async () => {
    expect(
      (await repositoryFor().getTripDetail("org-id", "trip-id"))?.journeyMilestones
    ).toEqual([]);
    await expect(
      repositoryFor("42501").getTripDetail("org-id", "trip-id")
    ).rejects.toMatchObject({
      status: 500,
    });
  });

  it("fails a write explicitly when the milestone function has not loaded", async () => {
    await expect(
      repositoryFor().recordJourneyMilestone("org-id", "trip-id", "departure")
    ).rejects.toMatchObject({
      status: 503,
    });
  });
});
