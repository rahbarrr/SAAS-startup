import { describe, expect, it } from "vitest";
import { googleMapsFailureMessage } from "./googleMapsFailure";
import { coordinatesFromMap, validPickerCoordinates } from "./pickerCoordinates";

describe("store picker provider errors", () => {
  it.each([
    [new Error("BillingNotEnabledMapError"), "billing is unavailable"],
    [new Error("ClientBillingNotEnabledMapError"), "billing is unavailable"],
    [new Error("InvalidKeyMapError"), "could not authenticate"],
    [new Error("ApiNotActivatedMapError"), "not authorized"],
    [{ code: "PERMISSION_DENIED" }, "not authorized"],
    ["RefererNotAllowedMapError", "not authorized"],
    ["ApiTargetBlockedMapError", "not authorized"],
    ["REQUEST_DENIED", "not authorized"],
    ["AUTH_CALLBACK", "authorization, billing or usage limit"],
    [new Error("network error"), "Google Maps is unavailable"],
  ])("reports %s without displaying the provider error", (error, message) => {
    expect(googleMapsFailureMessage(error)).toContain(message);
  });
});

describe("store picker coordinates", () => {
  it("recognizes zero, India and international points", () => {
    expect(validPickerCoordinates(0, 0)).toEqual({ latitude: 0, longitude: 0 });
    expect(coordinatesFromMap(28.6139001, 77.209)).toEqual({
      latitude: 28.6139,
      longitude: 77.209,
    });
    expect(coordinatesFromMap(-33.8688, 151.2093)).toEqual({
      latitude: -33.8688,
      longitude: 151.2093,
    });
    expect(coordinatesFromMap(49.2827, -123.1207)).toEqual({
      latitude: 49.2827,
      longitude: -123.1207,
    });
  });

  it("wraps map clicks across the antimeridian", () => {
    expect(coordinatesFromMap(0, -190)).toEqual({ latitude: 0, longitude: 170 });
    expect(coordinatesFromMap(0, 190)).toEqual({ latitude: 0, longitude: -170 });
  });

  it("ignores incomplete, invalid and non-finite manual coordinates", () => {
    expect(validPickerCoordinates(null, 0)).toBeNull();
    expect(validPickerCoordinates(91, 0)).toBeNull();
    expect(validPickerCoordinates(0, -181)).toBeNull();
    expect(validPickerCoordinates(Infinity, 0)).toBeNull();
  });
});
