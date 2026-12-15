import { describe, expect, it } from "vitest";
import type { LocationObject } from "expo-location";
import { assessCheckIn, usableFix } from "./locationFix";

const now = 1_800_000_000_000;
const stop = {
  latitude: 1,
  longitude: 1,
  geofence: { latitude: 0, longitude: 0, radiusMeters: 100, enabled: true },
};
function fix(meters = 0, accuracy = 5): LocationObject {
  return {
    timestamp: now,
    coords: {
      latitude: ((meters / 6_371_000) * 180) / Math.PI,
      longitude: 0,
      accuracy,
      altitude: null,
      altitudeAccuracy: null,
      heading: null,
      speed: null,
    },
  };
}

describe("GPS check-in eligibility", () => {
  it("uses the configured center and exact distance, even when display metres round down", () => {
    expect(assessCheckIn(stop, fix(99.99), now).issue).toBe("");
    expect(assessCheckIn(stop, fix(100.01), now)).toMatchObject({
      distance: 100,
      issue: expect.stringContaining("Outside the 100 m"),
    });
    expect(assessCheckIn({ latitude: 0, longitude: 0 }, fix(149.99), now).issue).toBe("");
    expect(
      assessCheckIn({ latitude: 0, longitude: 0 }, fix(150.01), now).issue
    ).toContain("Outside");
  });
  it("does not substitute store coordinates for disabled or missing fence coordinates", () => {
    expect(
      assessCheckIn(
        { ...stop, geofence: { ...stop.geofence, enabled: false } },
        fix(),
        now
      ).issue
    ).toContain("no active");
    expect(
      assessCheckIn(
        { ...stop, geofence: { ...stop.geofence, latitude: null } },
        fix(),
        now
      ).issue
    ).toContain("no active");
  });
  it("rejects a simulated fix and invalid coordinates", () => {
    expect(assessCheckIn(stop, { ...fix(), mocked: true }, now).issue).toContain(
      "simulated"
    );
    const bad = fix();
    bad.coords.longitude = NaN;
    expect(assessCheckIn(stop, bad, now).issue).toContain("unavailable");
    expect(usableFix(bad, 5000, now)).toBe(false);
  });
  it.each([0, -1, NaN, 50.01, Infinity])("blocks unreliable accuracy %s", (value) => {
    expect(assessCheckIn(stop, fix(0, value), now).issue).toContain("accurate");
  });
  it("checks freshness again at submission time", () => {
    const position = fix(0, 50);
    expect(assessCheckIn(stop, position, now + 60_000).issue).toBe("");
    expect(assessCheckIn(stop, position, now + 60_001).issue).toContain("expired");
    expect(assessCheckIn(stop, position, now - 10_001).issue).toContain("expired");
    expect(assessCheckIn(stop, { ...position, timestamp: NaN }, now).issue).toContain(
      "expired"
    );
  });
});
