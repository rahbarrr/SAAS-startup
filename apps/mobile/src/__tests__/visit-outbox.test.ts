import { describe, expect, it, vi } from "vitest";
import {
  FieldTrackMobileApiClient,
  MobileConnectionError,
  MobileRequestError,
} from "../services/api";
import { syncVisitOperations, visitRetryDelay } from "../services/visitOutbox";
import { notifyBlockedSync } from "../services/workspacePush";

vi.mock("../services/workspacePush", () => ({ notifyBlockedSync: vi.fn() }));

const { db, clearVisitNoteDraft } = vi.hoisted(() => ({
  clearVisitNoteDraft: vi.fn(),
  db: { getAllAsync: vi.fn(), getFirstAsync: vi.fn(), runAsync: vi.fn() },
}));
vi.mock("../services/visitDrafts", () => ({
  getDatabase: async () => db,
  clearVisitNoteDraft,
  clearCompletedVisitSnapshots: vi.fn(),
}));
const connection = vi.hoisted(() => vi.fn().mockResolvedValue({ isConnected: true }));
vi.mock("@react-native-community/netinfo", () => ({
  default: { fetch: connection },
}));
vi.mock("expo/fetch", () => ({ fetch: vi.fn() }));
vi.mock("../services/pendingEvidence", () => ({}));
vi.mock("expo-secure-store", () => ({}));

describe("visit outbox", () => {
  it("waits for a network, then accepts a private server acknowledgement without public internet", async () => {
    const client = new FieldTrackMobileApiClient({
      baseUrl: "https://fieldtrack.example", orgId: "org", authToken: "test",
    });
    const row = {
      id: "out", trip_id: "trip", attempts: 0, next_attempt: 0, failure: null,
      payload: JSON.stringify({
        kind: "check-out", params: { visitId: "visit", idempotencyKey: "checkout:visit" },
      }),
    };
    connection.mockResolvedValueOnce({ isConnected: false, isInternetReachable: false })
      .mockResolvedValueOnce({ isConnected: true, isInternetReachable: false })
      .mockResolvedValueOnce({ isConnected: true, isInternetReachable: false });
    db.getAllAsync.mockResolvedValueOnce([row]).mockResolvedValueOnce([row]);
    const send = vi.spyOn(client, "manualCheckOut")
      .mockRejectedValueOnce(new MobileConnectionError())
      .mockResolvedValueOnce(undefined);
    await syncVisitOperations("limited", client);
    expect(send).not.toHaveBeenCalled();
    await syncVisitOperations("limited", client);
    expect(db.runAsync).toHaveBeenLastCalledWith(
      expect.stringContaining("UPDATE visit_outbox"), 1, expect.any(Number), null, "limited", "out"
    );
    await syncVisitOperations("limited", client);
    expect(send).toHaveBeenCalledTimes(2);
    expect(db.runAsync).toHaveBeenLastCalledWith(
      expect.stringContaining("DELETE FROM visit_outbox"), "limited", "out"
    );
    clearVisitNoteDraft.mockClear();
  });

  it("alerts once on a terminal failure and keeps the blocked row if alerts fail", async () => {
    const client = new FieldTrackMobileApiClient({
      baseUrl: "https://fieldtrack.example", orgId: "org", authToken: "test",
    });
    const row = {
      id: "milestone", trip_id: "trip", attempts: 0, next_attempt: 0, failure: null,
      payload: JSON.stringify({ kind: "journey-milestone", milestone: "departure" }),
    };
    db.getAllAsync.mockResolvedValueOnce([row]).mockResolvedValueOnce([row])
      .mockResolvedValueOnce([{ ...row, failure: "Rejected" }]);
    vi.spyOn(client, "recordJourneyMilestone")
      .mockRejectedValueOnce(new MobileConnectionError())
      .mockRejectedValueOnce(new MobileRequestError("Rejected", 400));
    vi.mocked(notifyBlockedSync).mockRejectedValueOnce(new Error("Permission changed"));
    await syncVisitOperations("blocked", client);
    expect(notifyBlockedSync).not.toHaveBeenCalled();
    await syncVisitOperations("blocked", client);
    await syncVisitOperations("blocked", client);
    expect(notifyBlockedSync).toHaveBeenCalledTimes(1);
    expect(db.runAsync).toHaveBeenLastCalledWith(
      expect.stringContaining("UPDATE visit_outbox"), 1, 0, "Rejected", "blocked", row.id
    );
  });

  it("retries transient errors with capped attempts and leaves validation errors for review", () => {
    expect(visitRetryDelay(new TypeError("offline"), 1)).toBe(2_000);
    expect(visitRetryDelay(new MobileRequestError("rate limited", 429), 4)).toBe(16_000);
    expect(visitRetryDelay(new TypeError("offline"), 5)).toBeNull();
    expect(visitRetryDelay(new MobileConnectionError(), 5)).toBe(32_000);
    expect(visitRetryDelay(new MobileConnectionError(), 60)).toBe(60_000);
    expect(visitRetryDelay(new MobileRequestError("required answer", 400), 1)).toBeNull();
    expect(visitRetryDelay(new MobileRequestError("access removed", 403), 6)).toBeNull();
  });

  it("keeps checkout queued when the first request after a long outage has an expired token", async () => {
    const config = { baseUrl: "https://fieldtrack.example", orgId: "org" };
    const stale = new FieldTrackMobileApiClient({ ...config, authToken: "stale" });
    const fresh = new FieldTrackMobileApiClient({ ...config, authToken: "fresh" });
    vi.spyOn(stale, "manualCheckOut").mockRejectedValue(new MobileRequestError("expired", 401));
    const checkout = vi.spyOn(fresh, "manualCheckOut").mockResolvedValue(undefined);
    const row = {
      id: "out",
      trip_id: "trip",
      payload: JSON.stringify({
        kind: "check-out",
        params: { visitId: "visit", idempotencyKey: "checkout:visit" },
      }),
      attempts: 5,
      next_attempt: 0,
      failure: null,
    };
    db.getAllAsync.mockResolvedValueOnce([row]);

    await syncVisitOperations("refresh-test", stale);

    expect(db.runAsync).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE visit_outbox"), 6, expect.any(Number), null, "refresh-test", "out"
    );
    db.getAllAsync.mockResolvedValueOnce([{ ...row, attempts: 6 }]);
    await syncVisitOperations("refresh-test", fresh);
    expect(checkout).toHaveBeenCalledExactlyOnceWith({
      visitId: "visit", idempotencyKey: "checkout:visit",
    });
    expect(db.runAsync).toHaveBeenCalledWith(
      expect.stringContaining("DELETE FROM visit_outbox"), "refresh-test", "out"
    );
  });

  it("automatically retries a stored connection failure from an older build", async () => {
    const client = new FieldTrackMobileApiClient({
      baseUrl: "https://fieldtrack.example",
      authToken: "test-token",
      orgId: "org",
    });
    const transportFailure = new MobileConnectionError();
    const fetchVisit = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchVisit);
    try {
      const row = {
        id: "out",
        trip_id: "trip",
        payload: JSON.stringify({
          kind: "check-out",
          params: { visitId: "visit", idempotencyKey: "checkout:visit" },
        }),
        attempts: 5,
        next_attempt: 0,
        failure: transportFailure.message,
      };
      db.getAllAsync.mockResolvedValueOnce([row]);
      await syncVisitOperations("upgrade-test", client);
      expect(db.runAsync).toHaveBeenCalledWith(
        expect.stringContaining("UPDATE visit_outbox"),
        6,
        expect.any(Number),
        null,
        "upgrade-test",
        "out"
      );
      db.getAllAsync.mockResolvedValueOnce([{ ...row, failure: null }]);
      await syncVisitOperations("upgrade-test", client);
      expect(fetchVisit).toHaveBeenCalledTimes(2);
      expect(db.runAsync).toHaveBeenCalledWith(
        expect.stringContaining("DELETE FROM visit_outbox"),
        "upgrade-test",
        "out"
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("replays a queued self-reported departure through the authenticated journey endpoint", async () => {
    const client = new FieldTrackMobileApiClient({
      baseUrl: "https://fieldtrack.example",
      authToken: "test-token",
      orgId: "org",
    });
    const departure = {
      id: "server-event",
      actorUserId: "employee",
      kind: "departure" as const,
      source: "self_reported" as const,
      placeLabel: "Origin",
      occurredAt: "2026-12-03T10:30:00Z",
    };
    const report = vi
      .spyOn(client, "recordJourneyMilestone")
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(departure);
    const operation = {
      id: "milestone:trip:departure",
      trip_id: "trip",
      payload: JSON.stringify({ kind: "journey-milestone", milestone: "departure" }),
      attempts: 0,
      next_attempt: 0,
      failure: null,
    };
    db.getAllAsync.mockResolvedValue([operation]);
    await syncVisitOperations("journey-test", client);
    expect(db.runAsync).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE visit_outbox"),
      1,
      expect.any(Number),
      null,
      "journey-test",
      operation.id
    );
    await syncVisitOperations("journey-test", client);
    expect(report).toHaveBeenCalledWith("trip", "departure");
    expect(report).toHaveBeenCalledTimes(2);
    expect(db.runAsync).toHaveBeenCalledWith(
      expect.stringContaining("DELETE FROM visit_outbox"),
      "journey-test",
      operation.id
    );
  });

  it("deduplicates concurrent drains and preserves the operation order across an offline failure", async () => {
    const client = new FieldTrackMobileApiClient({
      baseUrl: "https://fieldtrack.example",
      authToken: "test-token",
      orgId: "org",
    });
    const checkIn = vi
      .spyOn(client, "manualCheckIn")
      .mockRejectedValueOnce(new TypeError("offline"));
    const checkout = vi.spyOn(client, "manualCheckOut").mockResolvedValue(undefined);
    const operations = [
      {
        id: "in",
        trip_id: "trip",
        payload: JSON.stringify({
          kind: "check-in",
          params: { tripStopId: "stop", idempotencyKey: "checkin:stop" },
        }),
        attempts: 0,
        next_attempt: 0,
        failure: null,
      },
      {
        id: "out",
        trip_id: "trip",
        payload: JSON.stringify({
          kind: "check-out",
          params: { visitId: "local:stop", idempotencyKey: "checkout:visit" },
        }),
        attempts: 0,
        next_attempt: 0,
        failure: null,
      },
    ];
    db.getAllAsync.mockResolvedValue(operations);
    const first = syncVisitOperations("test-scope", client);
    expect(syncVisitOperations("test-scope", client)).toBe(first);
    await first;
    expect(checkIn).toHaveBeenCalledTimes(1);
    expect(checkout).not.toHaveBeenCalled();
    expect(db.runAsync).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE visit_outbox"),
      1,
      expect.any(Number),
      null,
      "test-scope",
      "in"
    );
    db.getFirstAsync.mockResolvedValueOnce({ server_id: "visit" });
    checkIn.mockResolvedValueOnce({ visitId: "visit" });
    await syncVisitOperations("test-scope", client);
    expect(checkout).toHaveBeenCalledExactlyOnceWith({
      visitId: "visit",
      idempotencyKey: "checkout:visit",
    });
    expect(clearVisitNoteDraft).toHaveBeenCalledExactlyOnceWith(
      "test-scope",
      "local:stop"
    );
    expect(db.runAsync).toHaveBeenCalledWith(
      expect.stringContaining("DELETE FROM visit_outbox"),
      "test-scope",
      "out"
    );
  });
});
