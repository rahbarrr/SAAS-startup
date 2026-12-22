import { describe, expect, it, vi } from "vitest";
import {
  FieldTrackMobileApiClient,
  MobileConnectionError,
  MobileRequestError,
} from "../services/api";
import { canRecoverUnverifiedCheckIn, recoverUnverifiedCheckIn, syncVisitOperations, visitRetryDelay } from "../services/visitOutbox";
import { notifyBlockedSync } from "../services/workspacePush";

vi.mock("../services/workspacePush", () => ({ notifyBlockedSync: vi.fn() }));

const { db, clearVisitNoteDraft } = vi.hoisted(() => ({
  clearVisitNoteDraft: vi.fn(),
  db: { getAllAsync: vi.fn(), getFirstAsync: vi.fn(), runAsync: vi.fn() },
}));
vi.mock("../services/visitDrafts", () => ({
  getDatabase: async () => db,
  clearVisitNoteDraft,
  saveVisitChecklistSnapshot: vi.fn(),
  saveActiveVisitSnapshot: vi.fn(),
  clearCompletedVisitSnapshots: vi.fn(),
}));
const connection = vi.hoisted(() => vi.fn().mockResolvedValue({ isConnected: true }));
vi.mock("@react-native-community/netinfo", () => ({
  default: { fetch: connection },
}));
vi.mock("expo/fetch", () => ({ fetch: vi.fn() }));
vi.mock("../services/pendingEvidence", () => ({ removePendingEvidence: vi.fn() }));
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
      expect.stringContaining("UPDATE visit_outbox"), 1, expect.any(Number), null, null, "limited", "out"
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
      expect.stringContaining("UPDATE visit_outbox"), 1, 0, "Rejected", null, "blocked", row.id
    );
  });

  it("converts a rejected GPS check-in in place and preserves the original capture time", async () => {
    const deviceRecordedAt = "2026-12-12T09:00:00.000Z";
    const row = {
      id: "checkin:stop",
      trip_id: "trip",
      created_at: Date.parse(deviceRecordedAt),
      attempts: 1,
      next_attempt: 0,
      failure:
        "You are outside this store’s geofence. Move closer and get a fresh GPS reading.",
      payload: JSON.stringify({
        kind: "check-in",
        allowStaleLocationReview: true,
        params: { tripStopId: "stop", deviceRecordedAt, idempotencyKey: "checkin:stop" },
      }),
    };
    expect(canRecoverUnverifiedCheckIn({ ...row, failure: "Trip unavailable" })).toBe(
      false
    );
    expect(
      canRecoverUnverifiedCheckIn({
        ...row,
        failure: "Move closer to the store and retry.",
        payload: JSON.stringify({
          ...JSON.parse(row.payload),
          locationFailure: "LOCATION_OUTSIDE_GEOFENCE",
        }),
      })
    ).toBe(true);
    db.runAsync.mockResolvedValueOnce({ changes: 1 });
    await recoverUnverifiedCheckIn(
      "employee-org",
      row,
      "  Store entrance is around the block. "
    );
    expect(db.runAsync).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE visit_outbox SET payload"),
      JSON.stringify({
        kind: "manual-visit",
        stopId: "stop",
        note: "Store entrance is around the block.",
        deviceRecordedAt,
      }),
      "employee-org",
      row.id,
      row.payload,
      row.failure
    );
  });

  it("confirms evidence before submitting even if the employee queued the submission first", async () => {
    const client = new FieldTrackMobileApiClient({
      baseUrl: "https://fieldtrack.example",
      authToken: "test-token",
      orgId: "org",
    });
    const order: string[] = [];
    vi.spyOn(client, "confirmEvidenceUpload").mockImplementation(async () => {
      order.push("evidence");
    });
    const request = vi
      .spyOn(client, "runAssignedTripAction")
      .mockImplementation(async () => {
        order.push("submission");
        return undefined as never;
      });
    vi.spyOn(client, "getTripReview").mockResolvedValue({
      trip: {
        id: "trip",
        orgId: "org",
        ownerUserId: "employee",
        title: "Trip",
        startDate: "2026-12-12",
        endDate: "2026-12-12",
        purpose: "",
        status: "in_progress",
      },
      stops: [],
    });
    const row = { trip_id: "trip", attempts: 0, next_attempt: 0, failure: null };
    db.getAllAsync.mockResolvedValue([
      {
        ...row,
        id: "submit-trip:trip",
        payload: JSON.stringify({ kind: "submit-trip", expectedUpdatedAt: "revision" }),
      },
      {
        ...row,
        id: "photo",
        payload: JSON.stringify({
          kind: "evidence",
          visitId: "visit",
          fileType: "image/jpeg",
          fileSize: 15,
          filename: "photo.jpg",
          storagePath: "confirmed-upload",
        }),
      },
    ]);
    await syncVisitOperations("submit-test", client);
    expect(order).toEqual(["evidence", "submission"]);
    expect(request).toHaveBeenCalledExactlyOnceWith("trip", {
      action: "submit",
      expectedUpdatedAt: "revision",
    });
  });

  it("replays an unplanned stop with its original identifier and capture time", async () => {
    const client = new FieldTrackMobileApiClient({
      baseUrl: "https://fieldtrack.example",
      authToken: "test-token",
      orgId: "org",
    });
    const send = vi.spyOn(client, "runAssignedTripAction").mockResolvedValue(undefined);
    const stop = {
      stopId: "offline-stop",
      name: "Rest stop",
      category: "transport",
      reason: "Road diversion",
      deviceRecordedAt: "2026-12-01T09:00:00.000Z",
    };
    db.getAllAsync.mockResolvedValueOnce([
      {
        id: "unplanned-stop:offline-stop",
        trip_id: "trip",
        attempts: 1,
        next_attempt: 0,
        failure: null,
        payload: JSON.stringify({ kind: "unplanned-stop", stop }),
      },
    ]);
    await syncVisitOperations("unplanned-stop-test", client);
    expect(send).toHaveBeenCalledExactlyOnceWith("trip", {
      action: "capture_unplanned_stop",
      ...stop,
    });
    expect(db.runAsync).toHaveBeenCalledWith(
      "DELETE FROM visit_outbox WHERE scope = ? AND id = ?",
      "unplanned-stop-test",
      "unplanned-stop:offline-stop"
    );
  });

  it("reconciles already uploaded unplanned-stop evidence without uploading twice", async () => {
    const client = new FieldTrackMobileApiClient({
      baseUrl: "https://fieldtrack.example",
      authToken: "test-token",
      orgId: "org",
    });
    const save = vi.spyOn(client, "saveUnplannedStopEvidence").mockResolvedValue({
      confirmed: true,
      signedUploadUrl: null,
    });
    db.getAllAsync.mockResolvedValueOnce([
      {
        id: "attachment",
        trip_id: "trip",
        attempts: 1,
        next_attempt: 0,
        failure: null,
        payload: JSON.stringify({
          kind: "evidence",
          visitId: "stop",
          unplannedStopId: "stop",
          fileType: "image/jpeg",
          filename: "visit.jpg",
          fileSize: 15,
        }),
      },
    ]);
    await syncVisitOperations("unplanned-evidence-test", client);
    expect(save).toHaveBeenCalledExactlyOnceWith("trip", "stop", {
      evidenceId: "attachment",
      fileType: "image/jpeg",
      caption: "visit.jpg",
      confirm: false,
    });
    expect(db.runAsync).toHaveBeenCalledWith(
      "DELETE FROM visit_outbox WHERE scope = ? AND id = ?",
      "unplanned-evidence-test",
      "attachment"
    );
  });

  it("syncs an explicitly unverified visit without requesting GPS verification", async () => {
    const client = new FieldTrackMobileApiClient({
      baseUrl: "https://fieldtrack.example",
      authToken: "test-token",
      orgId: "org",
    });
    const gpsCheckIn = vi.spyOn(client, "manualCheckIn");
    const recordVisit = vi
      .spyOn(client, "runAssignedTripAction")
      .mockImplementation(async <T>() => ({ id: "visit" }) as T);
    const deviceRecordedAt = new Date().toISOString();
    vi.spyOn(client, "getVisit").mockResolvedValue({
      visit: {
        id: "visit",
        tripStopId: "stop",
        status: "in_progress",
        checkedInAt: deviceRecordedAt,
        checkedOutAt: null,
        notes: "",
        verificationStatus: "pending_review",
      },
      checklistItems: [],
      evidence: [],
    });
    db.getAllAsync.mockResolvedValueOnce([
      {
        id: "manual-visit:stop",
        trip_id: "trip",
        attempts: 0,
        next_attempt: 0,
        failure: null,
        payload: JSON.stringify({
          kind: "manual-visit",
          stopId: "stop",
          note: "Location permission denied",
          deviceRecordedAt,
        }),
      },
    ]);

    await syncVisitOperations("manual-location-test", client);

    expect(gpsCheckIn).not.toHaveBeenCalled();
    expect(recordVisit).toHaveBeenCalledExactlyOnceWith("trip", {
      action: "manual_visit",
      stopId: "stop",
      note: "Location permission denied",
      deviceRecordedAt,
      idempotencyKey: "manual-visit:stop",
    });
    expect(db.runAsync).toHaveBeenCalledWith(
      expect.stringContaining("INSERT OR REPLACE INTO visit_ids"),
      "manual-location-test",
      "local:stop",
      "visit"
    );
    expect(db.runAsync).toHaveBeenCalledWith(
      "DELETE FROM visit_outbox WHERE scope = ? AND id = ?",
      "manual-location-test",
      "manual-visit:stop"
    );
  });

  it("holds dependent actions on a failed trip while syncing a different trip", async () => {
    const client = new FieldTrackMobileApiClient({
      baseUrl: "https://fieldtrack.example",
      authToken: "test-token",
      orgId: "org",
    });
    const milestone = vi
      .spyOn(client, "recordJourneyMilestone")
      .mockImplementation(async () => undefined as never);
    const row = {
      attempts: 1,
      next_attempt: 0,
      failure: null,
      payload: JSON.stringify({ kind: "journey-milestone", milestone: "arrival" }),
    };
    db.getAllAsync.mockResolvedValueOnce([
      { ...row, id: "failed", trip_id: "blocked-trip", failure: "GPS unavailable" },
      { ...row, id: "dependent", trip_id: "blocked-trip" },
      { ...row, id: "independent", trip_id: "other-trip" },
    ]);

    await syncVisitOperations("trip-isolation-test", client);

    expect(milestone).toHaveBeenCalledExactlyOnceWith("other-trip", "arrival");
  });

  it("keeps the original device time and idempotency key when expired GPS is sent for review", async () => {
    const client = new FieldTrackMobileApiClient({
      baseUrl: "https://fieldtrack.example",
      authToken: "test-token",
      orgId: "org",
    });
    const deviceRecordedAt = new Date(Date.now() - 10 * 60_000).toISOString();
    const params = {
      tripStopId: "stop",
      idempotencyKey: "checkin:stop",
      deviceRecordedAt,
    };
    vi.spyOn(client, "manualCheckIn").mockRejectedValueOnce(
      new MobileRequestError(
        "Refresh your reading before check-in.",
        400,
        "LOCATION_STALE"
      )
    );
    const fetchReview = vi
      .spyOn(client, "runAssignedTripAction")
      .mockImplementation(async <T>() => ({ id: "visit" }) as T);
    vi.spyOn(client, "getVisit").mockResolvedValue({
      visit: {
        id: "visit",
        tripStopId: "stop",
        status: "submitted",
        checkedInAt: null,
        checkedOutAt: null,
        notes: "",
        verificationStatus: "pending_review",
      },
      checklistItems: [],
      evidence: [],
    });
    db.getAllAsync.mockResolvedValueOnce([
      {
        id: "checkin:stop",
        trip_id: "trip",
        attempts: 0,
        next_attempt: 0,
        failure: null,
        payload: JSON.stringify({
          kind: "check-in",
          params,
          allowStaleLocationReview: true,
        }),
      },
    ]);
    await syncVisitOperations("offline-location-test", client);
    expect(fetchReview).toHaveBeenCalledExactlyOnceWith(
      "trip",
      expect.objectContaining({
        action: "manual_visit",
        stopId: "stop",
        deviceRecordedAt,
        idempotencyKey: "checkin:stop",
      })
    );
    expect(db.runAsync).toHaveBeenCalledWith(
      expect.stringContaining("INSERT OR REPLACE INTO visit_ids"),
      "offline-location-test",
      "local:stop",
      "visit"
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
      expect.stringContaining("UPDATE visit_outbox"), 6, expect.any(Number), null, null, "refresh-test", "out"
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
      operations[0]?.payload,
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
