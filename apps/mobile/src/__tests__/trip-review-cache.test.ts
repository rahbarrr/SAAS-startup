import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  MobileConnectionError,
  MobileRequestError,
  type RawTripDetailResponse,
} from "../services/api";
import { loadTripReview } from "../services/tripReviewCache";

const storage = vi.hoisted(() => {
  const rows = new Map<string, unknown>();
  return {
    rows,
    readWorkspaceSnapshot: vi.fn(
      async ({ key }: { key: string }, resource: string) =>
        rows.get(JSON.stringify([key, resource])) ?? null
    ),
    saveWorkspaceSnapshot: vi.fn(
      async ({ key }: { key: string }, resource: string, value: unknown) => {
        const id = JSON.stringify([key, resource]);
        if (value === null) rows.delete(id);
        else rows.set(id, value);
      }
    ),
  };
});
vi.mock("../services/storeDirectoryCache", () => storage);
vi.mock("expo-secure-store", () => ({}));

const detail: RawTripDetailResponse = {
  trip: {
    id: "trip-1",
    ownerUserId: "employee",
    orgId: "org",
    title: "April itinerary",
    startDate: "2026-04-01",
    endDate: "2026-04-01",
    purpose: "Review displays",
    status: "submitted",
    origin: { latitude: 28.6, longitude: 77.2 },
  },
  stops: [{ id: "stop-1", storeId: "store-1", status: "planned", sequenceNumber: 1 }],
  executionStores: [
    {
      id: "store-1",
      name: "Corner Store",
      addressLine1: "Main Road",
      city: "Delhi",
      latitude: 28.6,
      longitude: 77.2,
    },
  ],
};
const scope = { key: '["https://fieldtrack.example","org","manager"]' };
const other = { key: '["https://fieldtrack.example","org","another-manager"]' };
const signal = () => new AbortController().signal;

beforeEach(() => {
  storage.rows.clear();
  vi.clearAllMocks();
});

describe("trip review cache", () => {
  it("restores a display-only copy on connection failure within the same account and trip", async () => {
    const client = {
      getTripReview: vi
        .fn()
        .mockResolvedValueOnce(detail)
        .mockRejectedValue(new MobileConnectionError()),
    };
    await expect(loadTripReview(client, scope, "trip-1", signal())).resolves.toEqual({
      detail,
      saved: false,
    });
    const saved = await loadTripReview(client, scope, "trip-1", signal());
    expect(saved.saved).toBe(true);
    expect(saved.detail.trip).not.toHaveProperty("origin");
    expect(saved.detail.executionStores?.[0]).toMatchObject({
      name: "Corner Store",
      latitude: null,
      longitude: null,
    });
    await expect(
      loadTripReview(client, other, "trip-1", signal())
    ).rejects.toBeInstanceOf(MobileConnectionError);
    await expect(
      loadTripReview(client, scope, "trip-2", signal())
    ).rejects.toBeInstanceOf(MobileConnectionError);
  });

  it("retains visit timestamps and milestones without caching location fixes", async () => {
    const progress = {
      completed: 0, remaining: 1, skipped: 0, estimatedFinish: null, nextStopId: null,
      rows: [{ id: "stop-1", state: "active", schedule: "On time", checkedInAt: "2026-04-01T03:15:00Z" }],
    };
    const point = {
      id: "departure", actorUserId: "employee", kind: "departure", source: "self_reported",
      placeLabel: "Office", occurredAt: "2026-04-01T03:00:00Z",
    };
    const client = { getTripReview: vi.fn()
      .mockResolvedValueOnce({ ...detail, progress, journeyMilestones: [{ ...point, latitude: 28.6 }] })
      .mockRejectedValueOnce(new MobileConnectionError()) };
    await loadTripReview(client, scope, "trip-1", signal());
    const saved = await loadTripReview(client, scope, "trip-1", signal());
    expect(saved.detail.progress).toEqual(progress);
    expect(saved.detail.journeyMilestones).toEqual([point]);
  });

  it.each([401, 403, 404])(
    "evicts a saved trip after an HTTP %s response",
    async (status) => {
      const client = {
        getTripReview: vi
          .fn()
          .mockResolvedValueOnce(detail)
          .mockRejectedValueOnce(new MobileRequestError("Access denied", status))
          .mockRejectedValue(new MobileConnectionError()),
      };
      await loadTripReview(client, scope, "trip-1", signal());
      await expect(
        loadTripReview(client, scope, "trip-1", signal())
      ).rejects.toMatchObject({ status });
      expect(storage.readWorkspaceSnapshot).not.toHaveBeenCalled();
      await expect(
        loadTripReview(client, scope, "trip-1", signal())
      ).rejects.toBeInstanceOf(MobileConnectionError);
    }
  );

  it("does not repopulate the cache from a canceled request", async () => {
    const request = new AbortController();
    const client = {
      async getTripReview() {
        request.abort();
        return detail;
      },
    };
    await loadTripReview(client, scope, "trip-1", request.signal);
    expect(storage.saveWorkspaceSnapshot).not.toHaveBeenCalled();
  });
});
