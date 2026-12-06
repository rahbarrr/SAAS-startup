import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  checkPermission: vi.fn(),
  watch: vi.fn(),
  removeListener: vi.fn(),
  listen: vi.fn(),
}));
vi.mock("expo-location", () => ({
  Accuracy: { High: 4 },
  getForegroundPermissionsAsync: mocks.checkPermission,
  watchPositionAsync: mocks.watch,
}));
vi.mock("react-native", () => ({
  AppState: { currentState: "active", addEventListener: mocks.listen },
}));

import { captureCheckoutLocation } from "./checkoutLocation";

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe("foreground checkout location", () => {
  it("accepts a fresh, accurate fix and releases the listener", async () => {
    const remove = vi.fn();
    const position = {
      timestamp: Date.now(),
      coords: { accuracy: 15, latitude: 28.58, longitude: 77.2 },
    };
    mocks.checkPermission.mockResolvedValue({ granted: true });
    mocks.listen.mockReturnValue({ remove: mocks.removeListener });
    mocks.watch.mockImplementation(async (_, update) => {
      update({ ...position, timestamp: position.timestamp - 30_000 });
      update({ ...position, mocked: true });
      update(position);
      return { remove };
    });
    await expect(captureCheckoutLocation()).resolves.toEqual(position);
    expect(remove).toHaveBeenCalledOnce();
    expect(mocks.removeListener).toHaveBeenCalledOnce();
  });

  it("returns unavailable within the time budget", async () => {
    vi.useFakeTimers();
    const remove = vi.fn();
    mocks.checkPermission.mockResolvedValue({ granted: true });
    mocks.listen.mockReturnValue({ remove: mocks.removeListener });
    mocks.watch.mockResolvedValue({ remove });
    const pending = captureCheckoutLocation();
    await vi.advanceTimersByTimeAsync(4_000);
    await expect(pending).resolves.toBeNull();
    expect(remove).toHaveBeenCalledOnce();
  });

  it("does not start looking for location without a granted permission", async () => {
    mocks.checkPermission.mockResolvedValue({ granted: false });
    await expect(captureCheckoutLocation()).resolves.toBeNull();
    expect(mocks.watch).not.toHaveBeenCalled();
  });
});
