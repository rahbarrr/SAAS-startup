import type { UnverifiedDeviceLocation, Visit } from "./domain";

function hasGps(location: UnverifiedDeviceLocation): boolean {
  return (
    location.status === "captured_unverified" &&
    location.latitude !== null &&
    location.longitude !== null &&
    Number.isFinite(location.latitude) &&
    Number.isFinite(location.longitude) &&
    Math.abs(location.latitude) <= 90 &&
    Math.abs(location.longitude) <= 180
  );
}

export function getVisitVerificationDisplay(
  visit: Pick<
    Visit,
    | "verificationStatus"
    | "checkedInAt"
    | "checkedOutAt"
    | "checkInLocation"
    | "checkOutLocation"
  >
): { verified: boolean; label: string } {
  if (visit.verificationStatus === "manual_override") {
    return { verified: false, label: "Manual override" };
  }
  if (visit.verificationStatus === "pending_review") {
    return { verified: false, label: "Pending review" };
  }
  if (
    visit.verificationStatus === "verified" &&
    visit.checkedInAt &&
    hasGps(visit.checkInLocation) &&
    (!visit.checkedOutAt || hasGps(visit.checkOutLocation))
  ) {
    return { verified: true, label: "Location checks passed" };
  }
  return { verified: false, label: "Not verified" };
}
