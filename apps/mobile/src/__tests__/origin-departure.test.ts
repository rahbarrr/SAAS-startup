import { afterEach, expect, it, vi } from "vitest";

const { startWatch, remove, removeBackground, unsubscribe, requestPermission } =
  vi.hoisted(() => ({
    startWatch: vi.fn(),
    remove: vi.fn(),
    removeBackground: vi.fn(),
    unsubscribe: vi.fn(),
    requestPermission: vi.fn(),
  }));
vi.mock("expo-location", () => ({
  Accuracy: { High: 4 },
  requestForegroundPermissionsAsync: requestPermission,
  watchPositionAsync: startWatch,
}));
vi.mock("react-native", () => ({
  AppState: {
    currentState: "active",
    addEventListener: () => ({ remove: removeBackground }),
  },
}));
vi.mock("../services/consent", () => ({
  ConsentManager: { onConsentRevoked: () => unsubscribe },
}));
vi.mock("../services/geofencing", () => ({
  calculateDistanceMeters: (_lat: number, _lon: number, latitude: number) =>
    latitude === 19 ? 0 : 250,
}));

import { observeOriginDeparture } from "../services/originDeparture";
const origin = { latitude: 19, longitude: 72 };
afterEach(() => vi.clearAllMocks());

it("submits three fixes only after the device is observed outside twice, 30 seconds apart", async () => {
  requestPermission.mockResolvedValue({ granted: true });
  startWatch.mockResolvedValue({ remove });
  const result = observeOriginDeparture(origin, new AbortController().signal);
  await Promise.resolve();
  expect(startWatch.mock.calls[0]?.[0]).toMatchObject({
    mayShowUserSettingsDialog: false,
  });
  const notify = startWatch.mock.calls[0]?.[1];
  const time = Date.now();
  notify({ coords: { ...origin, accuracy: 10 }, timestamp: time - 40_000 });
  notify({
    coords: { latitude: 19.003, longitude: 72, accuracy: 10 },
    timestamp: time - 31_000,
  });
  // Advancing the device clock also keeps each reading recent at collection time.
  const now = vi.spyOn(Date, "now");
  now.mockReturnValue(time);
  notify({ coords: { ...origin, accuracy: 10 }, timestamp: time });
  now.mockReturnValue(time + 5_000);
  notify({
    coords: { latitude: 19.003, longitude: 72, accuracy: 10 },
    timestamp: time + 5_000,
  });
  now.mockReturnValue(time + 38_000);
  notify({
    coords: { latitude: 19.003, longitude: 72, accuracy: 10 },
    timestamp: time + 38_000,
  });
  now.mockRestore();
  await expect(result).resolves.toHaveLength(3);
  expect(remove).toHaveBeenCalledOnce();
  expect(removeBackground).toHaveBeenCalledOnce();
  expect(unsubscribe).toHaveBeenCalledOnce();
});

it("stops the watch when the worker cancels verification", async () => {
  requestPermission.mockResolvedValue({ granted: true });
  startWatch.mockResolvedValue({ remove });
  const controller = new AbortController();
  const result = observeOriginDeparture(origin, controller.signal);
  const stopped = expect(result).rejects.toThrow("monitoring stopped");
  await Promise.resolve();
  controller.abort();
  await stopped;
  expect(remove).toHaveBeenCalledOnce();
});
