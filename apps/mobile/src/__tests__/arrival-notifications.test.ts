import { beforeEach, describe, expect, it, vi } from "vitest";
import { ARRIVAL_NOTIFICATIONS_KEY, MobileAuthService } from "../services/auth";
import { locationSession } from "./locationSession";

const mocks = vi.hoisted(() => ({
  store: new Map<string, string>(),
  permissions: vi.fn(), request: vi.fn(), schedule: vi.fn(),
}));
vi.mock("expo-notifications", () => ({
  getPermissionsAsync: mocks.permissions, requestPermissionsAsync: mocks.request,
  scheduleNotificationAsync: mocks.schedule,
}));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async (key: string) => mocks.store.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => { mocks.store.set(key, value); },
  deleteItemAsync: async (key: string) => { mocks.store.delete(key); },
}));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));

import {
  arrivalsEnabled, matchesArrivalReminder, setArrivalsEnabled, showArrivalNotification,
} from "../services/arrivalNotifications";

beforeEach(async () => {
  mocks.store.clear();
  mocks.permissions.mockResolvedValue({ granted: true });
  mocks.request.mockResolvedValue({ granted: true });
  MobileAuthService.resetMemoryCache();
  await MobileAuthService.saveSession(locationSession);
});

describe("arrival reminder routing", () => {
  const expected = { scope: "workspace-user-a", tripId: "trip-a" };

  it("accepts only a reminder for the current workspace, user and trip", () => {
    const data = { kind: "fieldtrack-arrival", ...expected };
    expect(matchesArrivalReminder(data, expected)).toBe(true);
    expect(matchesArrivalReminder(data, { ...expected, scope: "workspace-user-b" })).toBe(
      false
    );
    expect(matchesArrivalReminder(data, { ...expected, tripId: "trip-b" })).toBe(false);
    expect(matchesArrivalReminder({ ...data, kind: "other" }, expected)).toBe(false);
    expect(matchesArrivalReminder({ kind: "fieldtrack-arrival" }, expected)).toBe(false);
  });
});

it("reports reminders as disabled when device permission was revoked", async () => {
  await setArrivalsEnabled(true);
  mocks.permissions.mockResolvedValueOnce({ granted: false });
  expect(await arrivalsEnabled()).toBe(false);
  mocks.permissions.mockResolvedValueOnce({ granted: true });
  expect(await arrivalsEnabled()).toBe(true);
});

it("never inherits device-wide opt-in and only sends to the opted-in workspace", async () => {
  mocks.store.set(ARRIVAL_NOTIFICATIONS_KEY, "1");
  expect(await arrivalsEnabled()).toBe(false);
  await setArrivalsEnabled(true);
  MobileAuthService.resetMemoryCache();
  expect(await arrivalsEnabled()).toBe(true);
  expect(await showArrivalNotification({ scope: "other", tripId: "trip-1" })).toBe(false);
  expect(mocks.schedule).not.toHaveBeenCalled();
  await MobileAuthService.updateActiveSelection({ activeOrgId: "org-2" });
  expect(await arrivalsEnabled()).toBe(false);
  await MobileAuthService.updateActiveSelection({ activeOrgId: "org-1" });
  expect(await arrivalsEnabled()).toBe(false);
  await setArrivalsEnabled(true);
  await MobileAuthService.clearSession();
  await MobileAuthService.saveSession(locationSession);
  expect(await arrivalsEnabled()).toBe(false);
});

it("does not apply a permission response after sign-out and reauthentication", async () => {
  mocks.request.mockImplementationOnce(async () => {
    await MobileAuthService.clearSession();
    await MobileAuthService.saveSession(locationSession);
    return { granted: true };
  });
  await expect(setArrivalsEnabled(true)).rejects.toThrow(/Workspace changed/);
  expect(await arrivalsEnabled()).toBe(false);
});
