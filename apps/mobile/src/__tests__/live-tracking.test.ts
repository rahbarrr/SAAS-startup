import type { LocationObject } from "expo-location";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MobileTrip } from "../types";
import { locationSession } from "./locationSession";
import { FieldTrackMobileApiClient } from "../services/api";
import { LiveTrackingManager as tracker } from "../services/liveTracking";

const env = vi.hoisted(() => ({
  data: new Map<string, string>(),
  role: "field_employee",
  revision: 1,
  user: "emp-1",
  trip: "trip-1",
  start: vi.fn(),
  stop: vi.fn(),
  foreground: vi.fn(),
  background: vi.fn(),
  revoke: undefined as undefined | (() => Promise<void>),
  task: undefined as
    undefined | ((input: { data: { locations: LocationObject[] } }) => Promise<void>),
}));
vi.mock("expo-location", () => ({
  Accuracy: { High: 4 },
  hasStartedLocationUpdatesAsync: async () => true,
  startLocationUpdatesAsync: env.start,
  stopLocationUpdatesAsync: env.stop,
  requestForegroundPermissionsAsync: env.foreground,
  getForegroundPermissionsAsync: env.foreground,
  requestBackgroundPermissionsAsync: env.background,
  getBackgroundPermissionsAsync: env.background,
}));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async (key: string) => env.data.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => {
    env.data.set(key, value);
  },
  deleteItemAsync: async (key: string) => {
    env.data.delete(key);
  },
}));
vi.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "sha" },
  digestStringAsync: async (_: string, key: string) => key,
}));
vi.mock("expo-task-manager", () => ({
  defineTask: (_: string, cb: typeof env.task) => {
    env.task = cb;
  },
}));
vi.mock("../services/consent", () => ({
  ConsentManager: {
    onConsentRevoked: (cb: typeof env.revoke) => {
      env.revoke = cb;
    },
  },
}));
vi.mock("../services/auth", () => ({
  MobileAuthService: {
    getSavedSession: async () => ({
      ...locationSession,
      user: { id: env.user },
      activeTripId: env.trip,
    }),
    getLocationContext: async () => ({
      role: env.role,
      revision: env.revision,
      scope: JSON.stringify([locationSession.baseUrl, "org-1", env.user]),
    }),
  },
}));

const client = new FieldTrackMobileApiClient({
  baseUrl: locationSession.baseUrl,
  orgId: "org-1",
  authToken: "token",
});
const trip: MobileTrip = {
  id: "trip-1",
  orgId: "org-1",
  status: "in_progress",
  title: "Route",
  ownerUserId: "emp-1",
  stops: [],
};
const start = () => tracker.startTracking(trip, client, "emp-1");
const fix = (): LocationObject => ({
  timestamp: Date.now(),
  coords: {
    latitude: 28,
    longitude: 77,
    accuracy: 10,
    heading: null,
    altitude: null,
    altitudeAccuracy: null,
    speed: null,
  },
});
function send(point: LocationObject) {
  if (!env.task) throw new Error("Missing location task");
  return env.task({ data: { locations: [point] } });
}
beforeEach(() => {
  vi.clearAllMocks();
  env.data.clear();
  Object.assign(env, {
    role: "field_employee",
    revision: 1,
    user: "emp-1",
    trip: "trip-1",
  });
  env.foreground.mockResolvedValue({ granted: true });
  env.background.mockResolvedValue({ granted: true });
  vi.spyOn(FieldTrackMobileApiClient.prototype, "startTrackingSession").mockResolvedValue(
    { id: "gps-1", status: "active" }
  );
  vi.spyOn(FieldTrackMobileApiClient.prototype, "stopTrackingSession").mockResolvedValue(
    undefined
  );
  vi.spyOn(FieldTrackMobileApiClient.prototype, "sendLocationEvent").mockResolvedValue(
    undefined
  );
});
afterEach(async () => {
  await tracker.stopTracking();
  vi.restoreAllMocks();
});
describe("employee GPS sessions", () => {
  it("requires the current employee, matching active trip and explicit precise background permission", async () => {
    env.role = "manager";
    await expect(start()).rejects.toThrow();
    env.role = "field_employee";
    await expect(
      tracker.startTracking({ ...trip, status: "approved" }, client, "emp-1")
    ).rejects.toThrow();
    await expect(tracker.startTracking(trip, client, "other")).rejects.toThrow();
    env.trip = "another";
    await expect(start()).rejects.toThrow();
    env.trip = trip.id;
    env.foreground.mockResolvedValueOnce({
      granted: true,
      android: { accuracy: "coarse" },
    });
    await expect(start()).rejects.toThrow("Precise");
    env.background.mockResolvedValueOnce({ granted: false });
    await expect(start()).rejects.toThrow("background");
    expect(client.startTrackingSession).not.toHaveBeenCalled();
    expect(env.start).not.toHaveBeenCalled();
  });
  it("writes fresh fixes during consent only, and revocation ends both sessions", async () => {
    await send(fix());
    expect(client.sendLocationEvent).not.toHaveBeenCalled();
    await start();
    expect(env.start).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ timeInterval: 60000 })
    );
    await send({ ...fix(), mocked: true });
    await send({ ...fix(), timestamp: Date.now() - 70000 });
    expect(client.sendLocationEvent).not.toHaveBeenCalled();
    await send(fix());
    expect(client.sendLocationEvent).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ tripId: trip.id, source: "mobile_background" })
    );
    if (!env.revoke) throw new Error("Missing revocation handler");
    await env.revoke();
    expect(tracker.getState().isTracking).toBe(false);
    expect(client.stopTrackingSession).toHaveBeenCalledOnce();
    await send(fix());
    expect(client.sendLocationEvent).toHaveBeenCalledOnce();
    expect(env.data.size).toBe(0);
  });
  it("stops without sending when the workspace changes during a session", async () => {
    await start();
    env.revision++;
    await send(fix());
    expect(client.sendLocationEvent).not.toHaveBeenCalled();
    expect(tracker.getState().isTracking).toBe(false);
    expect(env.stop).toHaveBeenCalledOnce();
  });
  it("closes the server session when Android cannot start", async () => {
    env.start.mockRejectedValueOnce(new Error("Unavailable"));
    await expect(start()).rejects.toThrow("Unavailable");
    expect(client.stopTrackingSession).toHaveBeenCalledOnce();
    expect(tracker.getState().isTracking).toBe(false);
  });
  it("keeps only a scoped stop request on disconnection and never resumes recording", async () => {
    await start();
    vi.mocked(client.stopTrackingSession).mockRejectedValueOnce(new Error("offline"));
    expect(await tracker.stopTracking()).toBe(false);
    expect([...env.data.values()]).toEqual([JSON.stringify({ tripId: trip.id })]);
    env.user = "another";
    await tracker.retryPendingStop();
    expect(client.stopTrackingSession).toHaveBeenCalledOnce();
    env.user = "emp-1";
    await tracker.retryPendingStop();
    expect(client.stopTrackingSession).toHaveBeenCalledTimes(2);
    expect(env.data.size).toBe(0);
    expect(env.start).toHaveBeenCalledOnce();
  });
});
