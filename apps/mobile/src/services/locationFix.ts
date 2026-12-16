import type { LocationObject } from "expo-location";
import type { MobileTripStop } from "../types";

export const DEFAULT_GEOFENCE_RADIUS_METERS = 150;
export const checkInMaxAge = 60_000;

/**
 * Calculates Haversine distance in meters between two WGS84 coordinates.
 */
export function exactDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const earthRadiusMeters = 6_371_000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return earthRadiusMeters * c;
}

export function calculateDistanceMeters(
  ...points: Parameters<typeof exactDistanceMeters>
) {
  return Math.round(exactDistanceMeters(...points));
}

function validPoint(point: {
  latitude: number | null;
  longitude: number | null;
}): point is { latitude: number; longitude: number } {
  return (
    point.latitude != null &&
    Number.isFinite(point.latitude) &&
    Math.abs(point.latitude) <= 90 &&
    point.longitude != null &&
    Number.isFinite(point.longitude) &&
    Math.abs(point.longitude) <= 180
  );
}

export function usableFix(position: LocationObject, maxAge: number, now = Date.now()) {
  const { accuracy } = position.coords;
  return (
    !position.mocked &&
    validPoint(position.coords) &&
    accuracy != null &&
    accuracy > 0 &&
    accuracy <= 50 &&
    Number.isFinite(position.timestamp) &&
    position.timestamp >= now - maxAge &&
    position.timestamp <= now + Math.min(10_000, maxAge)
  );
}

export function assessCheckIn(
  stop: Pick<MobileTripStop, "geofence" | "latitude" | "longitude">,
  fix: LocationObject | null,
  now = Date.now()
) {
  const center = stop.geofence ?? stop;
  const radius = stop.geofence?.radiusMeters ?? DEFAULT_GEOFENCE_RADIUS_METERS;
  let distance: number | null = null;
  let issue = "";
  if (!fix || !validPoint(fix.coords)) {
    issue = "Device location is unavailable. Enable precise location and retry.";
  } else if (fix.mocked) {
    issue = "Android flagged a simulated location. Use the device GPS and retry.";
  } else if (
    stop.geofence?.enabled === false ||
    !validPoint(center) ||
    !Number.isFinite(radius) ||
    radius <= 0
  ) {
    issue = "The store has no active check-in area. Contact your manager.";
  } else {
    const meters = exactDistanceMeters(
      fix.coords.latitude,
      fix.coords.longitude,
      center.latitude,
      center.longitude
    );
    distance = Math.round(meters);
    if (!(
      fix.coords.accuracy != null &&
      fix.coords.accuracy > 0 &&
      fix.coords.accuracy <= 50
    )) {
      issue =
        "The GPS reading must be accurate to within 50 m. Move outdoors and try again.";
    } else if (!usableFix(fix, checkInMaxAge, now)) {
      issue = "This reading has expired. Tap Retry GPS for a fresh location.";
    } else if (meters > radius) {
      issue = "Outside the " + radius + " m check-in area. Move closer and retry GPS.";
    }
  }
  return { distance, radius, issue };
}
