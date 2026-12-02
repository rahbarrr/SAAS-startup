import { expect, it, vi } from "vitest";
import LiveTrackingPage from "../dashboard/live-tracking/page";

vi.mock("@/lib/auth/workspace-context", () => ({
  requireActiveWorkspace: async () => ({ role: "manager" }),
}));

it("sends the legacy map link to permission-scoped visits", async () => {
  await expect(LiveTrackingPage()).rejects.toMatchObject({
    digest: expect.stringContaining(";/visits;"),
  });
});
