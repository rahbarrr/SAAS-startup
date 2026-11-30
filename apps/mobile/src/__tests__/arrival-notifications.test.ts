import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ preference: vi.fn(), permissions: vi.fn() }));
vi.mock("expo-notifications", () => ({ getPermissionsAsync: mocks.permissions }));
vi.mock("expo-secure-store", () => ({ getItemAsync: mocks.preference }));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));

import { arrivalsEnabled, matchesArrivalReminder } from "../services/arrivalNotifications";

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
  mocks.preference.mockResolvedValue("1");
  mocks.permissions.mockResolvedValueOnce({ granted: false });
  expect(await arrivalsEnabled()).toBe(false);
  mocks.permissions.mockResolvedValueOnce({ granted: true });
  expect(await arrivalsEnabled()).toBe(true);
});
