import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MobileTrip, MobileTripSummary } from "../types";
import {
  FieldTrackMobileApiClient,
  MobileConnectionError,
  MobileRequestError,
} from "../services/api";
import { loadTodayItinerary } from "../services/todayItineraryCache";

const rows = vi.hoisted(() => new Map<string, unknown>());
vi.mock("../services/storeDirectoryCache", () => ({
  readWorkspaceSnapshot: async (scope: { key: string }) => rows.get(scope.key),
  saveWorkspaceSnapshot: async (scope: { key: string }, _: string, value: unknown) => {
    if (value === null) rows.delete(scope.key);
    else rows.set(scope.key, value);
  },
}));
vi.mock("expo-secure-store", () => ({}));

const date = "2026-12-06";
const scope = { key: '["https://fieldtrack.example","org","employee"]' };
const summary: MobileTripSummary = {
  id: "trip-1",
  orgId: "org",
  ownerUserId: "employee",
  title: "Delhi route",
  status: "approved",
  startDate: date,
  endDate: date,
  purpose: "Store visits",
};
const trip: MobileTrip = {
  ...summary,
  status: "approved",
  origin: { latitude: 1, longitude: 2 },
  stops: [
    {
      id: "stop-1",
      storeId: "store-1",
      sequenceNumber: 1,
      storeName: "Market Store",
      status: "planned",
      addressLine1: "Market Road",
      city: "Delhi",
      latitude: 1,
      longitude: 2,
      geofence: { latitude: 1, longitude: 2, radiusMeters: 200, enabled: true },
    },
  ],
};
const scheduled = async () => summary;
const detail = async () => trip;
const offline = async () => {
  throw new MobileConnectionError();
};
const signal = () => new AbortController().signal;

beforeEach(() => rows.clear());

describe("Today itinerary cache", () => {
  it("restores read-only route details for the same date and account after a connection failure", async () => {
    await expect(
      loadTodayItinerary(scope, date, scheduled, detail, signal())
    ).resolves.toEqual({
      scheduled: summary,
      itinerary: trip,
      preview: null,
    });
    const restored = await loadTodayItinerary(scope, date, offline, detail, signal());
    expect(restored.preview?.stops).toEqual([
      {
        id: "stop-1",
        sequenceNumber: 1,
        storeName: "Market Store",
        status: "planned",
        addressLine1: "Market Road",
        city: "Delhi",
      },
    ]);
    expect(restored.itinerary).toBeNull();
    expect(restored.preview).not.toHaveProperty("origin");
    await expect(
      loadTodayItinerary({ key: "other account" }, date, offline, detail, signal())
    ).rejects.toBeInstanceOf(MobileConnectionError);
    await expect(
      loadTodayItinerary(scope, "2026-12-07", offline, detail, signal())
    ).rejects.toBeInstanceOf(MobileConnectionError);
  });

  it("restores the preview when the actual trip-list client loses its connection", async () => {
    await loadTodayItinerary(scope, date, scheduled, detail, signal());
    const client = new FieldTrackMobileApiClient({
      baseUrl: "https://fieldtrack.example",
      orgId: "org",
      authToken: "test",
    });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    try {
      await expect(
        loadTodayItinerary(
          scope,
          date,
          async () => (await client.listTrips({ ownerUserId: "employee" }))[0] ?? null,
          detail,
          signal()
        )
      ).resolves.toMatchObject({ preview: { title: "Delhi route" }, itinerary: null });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([401, 403, 404, 409])(
    "evicts the saved itinerary after HTTP %s",
    async (status) => {
      await loadTodayItinerary(scope, date, scheduled, detail, signal());
      const denied = async () => {
        throw new MobileRequestError("Access denied", status);
      };
      await expect(
        loadTodayItinerary(scope, date, scheduled, denied, signal())
      ).rejects.toMatchObject({ status });
      await expect(
        loadTodayItinerary(scope, date, offline, detail, signal())
      ).rejects.toBeInstanceOf(MobileConnectionError);
    }
  );

  it("does not show the old itinerary when the server points to a different trip", async () => {
    await loadTodayItinerary(scope, date, scheduled, detail, signal());
    await expect(
      loadTodayItinerary(
        scope,
        date,
        async () => ({ ...summary, id: "other-trip" }),
        offline,
        signal()
      )
    ).rejects.toBeInstanceOf(MobileConnectionError);
    await expect(
      loadTodayItinerary(scope, date, offline, detail, signal())
    ).rejects.toBeInstanceOf(MobileConnectionError);
  });

  it("clears a saved route when the schedule is empty and ignores canceled results", async () => {
    await loadTodayItinerary(scope, date, scheduled, detail, signal());
    await loadTodayItinerary(scope, date, async () => null, detail, signal());
    const request = new AbortController();
    const canceledDetail = async () => {
      request.abort();
      return trip;
    };
    await expect(
      loadTodayItinerary(scope, date, scheduled, canceledDetail, request.signal)
    ).rejects.toThrow();
    expect(rows.has(scope.key)).toBe(false);
  });
});
