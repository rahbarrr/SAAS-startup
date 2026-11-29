import { describe, expect, it, vi } from "vitest";

vi.mock("expo-notifications", () => ({}));
vi.mock("expo-secure-store", () => ({}));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));

import { matchesArrivalReminder } from "../services/arrivalNotifications";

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
