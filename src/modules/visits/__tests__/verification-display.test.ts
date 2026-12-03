import { describe, expect, it } from "vitest";
import { buildUnverifiedDeviceLocation } from "../domain";
import { getVisitVerificationDisplay } from "../verification-display";

const captured = buildUnverifiedDeviceLocation({
  lat: 19.07,
  lng: 73.09,
  accuracyMeters: 8,
  status: "captured_unverified",
});
const unavailable = buildUnverifiedDeviceLocation({
  lat: null,
  lng: null,
  accuracyMeters: null,
  status: "unavailable",
});
const visit = {
  verificationStatus: "verified" as const,
  checkedInAt: "2026-12-02T10:00:00Z",
  checkedOutAt: "2026-12-02T11:00:00Z",
  checkInLocation: captured,
  checkOutLocation: captured,
};

describe("visit verification display", () => {
  it("shows verified checks only when recorded GPS samples exist", () => {
    expect(getVisitVerificationDisplay(visit).verified).toBe(true);
    expect(
      getVisitVerificationDisplay({ ...visit, checkOutLocation: unavailable })
    ).toEqual({ verified: false, label: "Not verified" });
    expect(
      getVisitVerificationDisplay({ ...visit, checkInLocation: unavailable }).verified
    ).toBe(false);
  });

  it("does not mistake an override or pending review for verification", () => {
    expect(
      getVisitVerificationDisplay({ ...visit, verificationStatus: "manual_override" })
    ).toEqual({ verified: false, label: "Manual override" });
    expect(
      getVisitVerificationDisplay({ ...visit, verificationStatus: "pending_review" })
    ).toEqual({ verified: false, label: "Pending review" });
  });

  it("does not require a checkout sample for an active visit", () => {
    expect(
      getVisitVerificationDisplay({
        ...visit,
        checkedOutAt: null,
        checkOutLocation: unavailable,
      }).verified
    ).toBe(true);
  });
});
