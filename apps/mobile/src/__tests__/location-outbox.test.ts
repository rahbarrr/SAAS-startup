import { beforeEach, describe, expect, it, vi } from "vitest";
import { enqueueLocationSample, drainLocationSamples } from "../services/locationOutbox";
import { getDatabase } from "../services/visitDrafts";
import type { FieldTrackMobileApiClient } from "../services/api";

vi.mock("../services/visitDrafts", () => ({ getDatabase: vi.fn() }));
const db = {
  execAsync: vi.fn().mockResolvedValue(undefined),
  runAsync: vi.fn().mockResolvedValue(undefined),
  getAllAsync: vi.fn(),
  getFirstAsync: vi.fn().mockResolvedValue({ count: 0 }),
};
const scope = { baseUrl: "https://example.test", orgId: "org-1", userId: "user-1", tripId: "trip-1", sessionId: "session-1" };
const sample = () => ({ tripId: scope.tripId, latitude: 19, longitude: 72, recordedAt: new Date().toISOString() });
describe("scoped location outbox", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getDatabase).mockResolvedValue(db as unknown as Awaited<ReturnType<typeof getDatabase>>);
  });
  it("does not store samples for a different trip", async () => {
    await enqueueLocationSample(scope, { ...sample(), tripId: "other" });
    expect(getDatabase).not.toHaveBeenCalled();
  });
  it("retains a failed upload for a subsequent retry", async () => {
    db.getAllAsync.mockResolvedValue([{ id: "sample-1", payload: JSON.stringify(sample()) }]);
    const sendLocationEvent = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
    const client = { sendLocationEvent } as unknown as FieldTrackMobileApiClient;
    await expect(drainLocationSamples(scope, client, async () => true)).rejects.toThrow("offline");
    expect(db.runAsync.mock.calls.some(([sql]) => sql === "DELETE FROM location_outbox WHERE scope = ? AND id = ?")).toBe(false);
    await expect(drainLocationSamples(scope, client, async () => true)).resolves.toBe(false);
    expect(sendLocationEvent).toHaveBeenCalledTimes(2);
  });
  it("does not upload when authorization has been withdrawn", async () => {
    db.getAllAsync.mockResolvedValue([{ id: "sample-1", payload: JSON.stringify(sample()) }]);
    const sendLocationEvent = vi.fn();
    await drainLocationSamples(scope, { sendLocationEvent } as unknown as FieldTrackMobileApiClient, async () => false);
    expect(sendLocationEvent).not.toHaveBeenCalled();
  });
});
