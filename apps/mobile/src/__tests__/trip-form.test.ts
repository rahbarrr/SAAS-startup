import { describe, expect, it } from "vitest";
import {
  buildItinerary,
  localDate,
  plannedStops,
  routeFields,
  validateTripFields,
  type RouteFields,
} from "../services/tripForm";
import type { RawTripDetailResponse } from "../services/api";

describe("Android trip schedule", () => {
  const route: RouteFields = {
    startLocation: " Office ",
    destinationCity: "Delhi",
    travelMode: "car",
    latitude: "0",
    longitude: "77.2",
  };
  const day = "2026-12-15";
  const time = new Date(2026, 11, 15, 9, 30).toISOString();
  it("retains the device calendar date at midnight", () => {
    expect(localDate(new Date(2026, 0, 1, 0, 0))).toBe("2026-01-01");
    expect(localDate(new Date(2026, 11, 31, 23, 59))).toBe("2026-12-31");
  });
  it("keeps time and duration attached to their store after a reorder", () => {
    const plan = buildItinerary(
      route,
      ["b", "a"],
      { a: { city: "DELHI", plannedAt: time, minutes: "45" } },
      day,
      day
    );
    expect(plan.startLocation).toBe("Office");
    expect(plan.origin).toEqual({ latitude: 0, longitude: 77.2 });
    expect(plan.stops).toEqual([
      { storeId: "b", sequenceNumber: 1, plannedAt: null, serviceMinutes: null },
      { storeId: "a", sequenceNumber: 2, plannedAt: time, serviceMinutes: 45 },
    ]);
  });
  it("round trips the original schedule and travel mode when editing a saved trip", () => {
    const detail = {
      trip: { ...route, origin: { latitude: 0, longitude: 77.2 } },
      executionStores: [{ id: "a", name: "Depot", city: "Delhi" }],
      stops: [{ storeId: "a", plannedAt: time, serviceMinutes: 25 }],
    } as unknown as RawTripDetailResponse;
    const schedule = plannedStops(detail);
    expect(schedule.a?.name).toBe("Depot");
    const plan = buildItinerary(routeFields(detail.trip), ["a"], schedule, day, day);
    expect(plan).toMatchObject({
      origin: detail.trip.origin,
      travelMode: "car",
      stops: [{ plannedAt: time, serviceMinutes: 25 }],
    });
  });
  it("rejects an incomplete origin and omits road coordinates for rail travel", () => {
    for (const latitude of ["", "91", "NaN"]) {
      expect(() => buildItinerary({ ...route, latitude }, ["a"], {}, day, day)).toThrow(
        /coordinates/
      );
    }
    expect(
      buildItinerary({ ...route, travelMode: "train" }, ["a"], {}, day, day).origin
    ).toBeNull();
    expect(() => buildItinerary(routeFields(), ["a"], {}, day, day)).toThrow(
      /starting location/
    );
  });
  it("reports invalid durations, dates and destinations before upload", () => {
    for (const minutes of ["0", "1441", "1.5", "five"]) {
      expect(() => buildItinerary(route, ["a"], { a: { minutes } }, day, day)).toThrow(
        /duration/
      );
    }
    expect(() => buildItinerary(route, ["a"], { a: { city: "Pune" } }, day, day)).toThrow(
      /destination city/
    );
    expect(() =>
      buildItinerary(route, ["a"], { a: { plannedAt: time } }, "2026-12-16", "2026-12-17")
    ).toThrow(/trip dates/);
  });
});

describe("trip form validation", () => {
  const valid = {
    title: "Store audit",
    purpose: "",
    startDate: "2026-02-28",
    endDate: "2026-03-01",
  };
  it("accepts real ordered calendar dates", () => {
    expect(validateTripFields(valid)).toEqual({});
    expect(
      validateTripFields({ ...valid, startDate: "2028-02-29", endDate: "2028-02-29" })
    ).toEqual({});
  });
  it("identifies invalid calendar dates, reversed dates and short titles", () => {
    expect(validateTripFields({ ...valid, startDate: "2026-02-30" })).toHaveProperty(
      "startDate"
    );
    expect(validateTripFields({ ...valid, endDate: "2026-02-27" })).toHaveProperty(
      "endDate"
    );
    expect(validateTripFields({ ...valid, title: " x " })).toHaveProperty("title");
    expect(validateTripFields({ ...valid, purpose: "x".repeat(1001) })).toHaveProperty(
      "purpose"
    );
  });
});
