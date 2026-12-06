import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import * as SecureStore from "expo-secure-store";
import * as Notifications from "expo-notifications";
import { MobileAuthService } from "./auth";
import { loadTripSnapshot, saveTripSnapshot } from "./visitDrafts";
import type { GeofenceRegion, MobileTrip, MobileTripStop } from "../types";
import { ConsentManager } from "./consent";

export const FIELDTRACK_GEOFENCE_TASK = "FIELDTRACK_BACKGROUND_GEOFENCE_TASK";
export const DEFAULT_GEOFENCE_RADIUS_METERS = 150;
export const MIN_GEOFENCE_RADIUS_METERS = 50;
export const MAX_GEOFENCE_RADIUS_METERS = 500;
export const MAX_CONCURRENT_REGIONS = 20;

const GEOFENCE_SCOPE_KEY = "fieldtrack_geofence_scope_v1";
let activeMonitoredTrip: MobileTrip | null = null;
const promptedStops = new Set<string>();
let arrivalListener: ((stop: MobileTripStop) => void) | undefined;

/**
 * Calculates Haversine distance in meters between two WGS84 coordinates.
 */
export function calculateDistanceMeters(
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
  return Math.round(earthRadiusMeters * c);
}

/** Accept the previous iOS registration format until existing regions are replaced. */
export function parseRegionIdentifier(identifier: string): {
  tripId: string;
  tripStopId: string;
  storeId?: string;
} | null {
  const [tripId, tripStopId, storeId, ...extra] = identifier.split(":");
  if (!tripId || !tripStopId || storeId === "" || extra.length > 0) return null;
  return storeId ? { tripId, tripStopId, storeId } : { tripId, tripStopId };
}

/** Two UUIDs plus a separator stay below Android's geofence request ID limit. */
export function buildRegionIdentifier(tripId: string, tripStopId: string): string {
  return `${tripId}:${tripStopId}`;
}

export interface GeofenceTaskPayload {
  data?: {
    eventType?: Location.GeofencingEventType;
    region?: Location.LocationRegion;
  };
  error?: TaskManager.TaskManagerError | null;
}

/**
 * Core handler invoked by Expo TaskManager when the OS reports a geofence transition.
 * Exported for deterministic unit/integration testing of background task execution.
 */
export async function handleGeofenceTaskEvent({
  data,
  error,
}: GeofenceTaskPayload): Promise<void> {
  if (error || !data?.region?.identifier) return;
  const parsed = parseRegionIdentifier(data.region.identifier);
  let trip = activeMonitoredTrip;
  if (!trip) {
    const session = await MobileAuthService.getSavedSession();
    const raw = await SecureStore.getItemAsync(GEOFENCE_SCOPE_KEY).catch(() => null);
    if (!raw || !session?.activeOrgId || !session.activeTripId) return;
    const scope = JSON.stringify([session.baseUrl, session.activeOrgId, session.user.id]);
    if (raw !== JSON.stringify([scope, session.activeTripId])) return;
    trip = await loadTripSnapshot(scope, session.activeTripId).catch(() => null);
    if (!trip || trip.ownerUserId !== session.user.id || !["approved", "in_progress"].includes(trip.status)) return;
    activeMonitoredTrip = trip;
  }
  if (!parsed || !trip || parsed.tripId !== trip.id) return;
  const stop = trip.stops.find(
    (item) =>
      item.id === parsed.tripStopId &&
      (parsed.storeId === undefined || item.storeId === parsed.storeId) &&
      item.status === "planned"
  );
  if (!stop || stop.geofence?.enabled === false) return;
  const center = stop.geofence ?? stop;
  if (center.latitude === null || center.longitude === null) return;
  if (data.eventType === Location.GeofencingEventType.Exit) {
    promptedStops.delete(stop.id);
    return;
  }
  if (
    data.eventType !== Location.GeofencingEventType.Enter ||
    promptedStops.has(stop.id)
  )
    return;
  if (!(await ConsentManager.isGeofencingAuthorized())) {
    await GeofenceManager.stopGeofencing();
    return;
  }
  const position = await Location.getLastKnownPositionAsync({ maxAge: 30_000 }).catch(
    () => null
  );
  const point = position?.coords;
  if (
    position?.mocked ||
    !point ||
    point.accuracy === null ||
    !Number.isFinite(point.accuracy) ||
    point.accuracy < 0 ||
    point.accuracy > 50 ||
    !Number.isFinite(point.latitude) ||
    !Number.isFinite(point.longitude)
  )
    return;
  const distance = calculateDistanceMeters(
    point.latitude,
    point.longitude,
    center.latitude,
    center.longitude
  );
  if (
    distance > (stop.geofence?.radiusMeters ?? DEFAULT_GEOFENCE_RADIUS_METERS) ||
    activeMonitoredTrip?.id !== trip.id ||
    promptedStops.has(stop.id)
  )
    return;
  promptedStops.add(stop.id);
  if (arrivalListener) {
    arrivalListener(stop);
  } else {
    try {
      const permission = await Notifications.getPermissionsAsync();
      if (!permission.granted) { promptedStops.delete(stop.id); return; }
      await Notifications.scheduleNotificationAsync({
        content: { title: "FieldTrack", body: "A planned stop is nearby. Open FieldTrack to confirm your arrival." },
        trigger: null,
      });
    } catch { promptedStops.delete(stop.id); }
  }
}

/**
 * Top-level background task registration required by Expo TaskManager.
 * Must be called at module evaluation time outside any React component.
 */
TaskManager.defineTask(FIELDTRACK_GEOFENCE_TASK, handleGeofenceTaskEvent);

// Automatically stop OS geofencing whenever employee consent is revoked
ConsentManager.onConsentRevoked(async () => {
  await GeofenceManager.stopGeofencing();
});

export class GeofenceManager {
  static subscribeToArrival(listener: (stop: MobileTripStop) => void): () => void {
    arrivalListener = listener;
    return () => {
      if (arrivalListener === listener) arrivalListener = undefined;
    };
  }

  /**
   * Registers geofences for an active authorized trip.
   */
  static async registerTripGeofences(
    trip: MobileTrip,
    options?: { currentUserId?: string }
  ): Promise<{
    registeredCount: number;
    regions: GeofenceRegion[];
    skippedUnconfiguredCount: number;
    overlappingRegionWarnings: string[];
  }> {
    const isAuthorized = await ConsentManager.isGeofencingAuthorized();
    if (!isAuthorized) {
      throw new Error(
        "Cannot start geofencing: employee consent and both foreground & background location permissions are required."
      );
    }

    if (options?.currentUserId && trip.ownerUserId !== options.currentUserId) {
      throw new Error(
        "Cannot start geofencing: only the assigned trip owner can register geofences for this trip."
      );
    }

    if (trip.status !== "approved" && trip.status !== "in_progress") {
      throw new Error(
        `Cannot start geofencing: trip status is '${trip.status}', but must be 'approved' or 'in_progress'.`
      );
    }

    const plannedStops = [...trip.stops]
      .filter((stop) => stop.status === "planned")
      .sort((a, b) => a.sequenceNumber - b.sequenceNumber);

    // Filter valid stops with finite WGS84 coordinates and cap at 20 regions
    const validStops = plannedStops
      .filter((stop) => {
        const center = stop.geofence ?? stop;
        return stop.geofence?.enabled !== false && center.latitude != null && center.longitude != null &&
          Math.abs(center.latitude) <= 90 && Math.abs(center.longitude) <= 180;
      })
      .slice(0, MAX_CONCURRENT_REGIONS);

    const skippedUnconfiguredCount = plannedStops.length - validStops.length;

    if (validStops.length === 0) {
      await this.stopGeofencing();
      return {
        registeredCount: 0,
        regions: [],
        skippedUnconfiguredCount,
        overlappingRegionWarnings: [],
      };
    }

    const regions: GeofenceRegion[] = validStops.map((stop: MobileTripStop) => ({
      identifier: buildRegionIdentifier(trip.id, stop.id),
      latitude: (stop.geofence ?? stop).latitude as number,
      longitude: (stop.geofence ?? stop).longitude as number,
      radius: stop.geofence?.radiusMeters ?? DEFAULT_GEOFENCE_RADIUS_METERS,
      notifyOnEnter: true,
      notifyOnExit: true,
    }));

    // Register with native OS geofencing provider via Expo Location
    const session = await MobileAuthService.getSavedSession();
    if (session) {
      if (session.user.id !== trip.ownerUserId || session.activeOrgId !== trip.orgId || session.activeTripId !== trip.id) {
        throw new Error("Geofence registration requires the selected authenticated trip.");
      }
      const scope = JSON.stringify([session.baseUrl, session.activeOrgId, session.user.id]);
      await saveTripSnapshot(scope, trip);
      await SecureStore.setItemAsync(GEOFENCE_SCOPE_KEY, JSON.stringify([scope, trip.id]));
    }
    try {
      await Location.startGeofencingAsync(FIELDTRACK_GEOFENCE_TASK, regions);
    } catch (error) {
      await SecureStore.deleteItemAsync(GEOFENCE_SCOPE_KEY).catch(() => {});
      throw error;
    }
    if (activeMonitoredTrip?.id !== trip.id) promptedStops.clear();
    activeMonitoredTrip = trip;

    return {
      registeredCount: regions.length,
      regions,
      skippedUnconfiguredCount,
      overlappingRegionWarnings: [],
    };
  }

  /**
   * Stops active geofencing and cleans up registered regions.
   * Called on trip completion, trip cancellation, or consent revocation.
   */
  static async stopGeofencing(): Promise<void> {
    activeMonitoredTrip = null;
    await SecureStore.deleteItemAsync(GEOFENCE_SCOPE_KEY).catch(() => {});
    try {
      const isRunning = await Location.hasStartedGeofencingAsync(
        FIELDTRACK_GEOFENCE_TASK
      );
      if (isRunning) {
        await Location.stopGeofencingAsync(FIELDTRACK_GEOFENCE_TASK);
      }
    } catch {
      // Non-blocking
    }

    activeMonitoredTrip = null;
    promptedStops.clear();
  }

  /**
   * Checks if geofencing is currently actively running on the device.
   */
  static async isRunning(): Promise<boolean> {
    try {
      return await Location.hasStartedGeofencingAsync(FIELDTRACK_GEOFENCE_TASK);
    } catch {
      return false;
    }
  }

  /**
   * Returns the currently monitored trip stops if active.
   */
  static getActiveTrip(): MobileTrip | null {
    return activeMonitoredTrip;
  }
}
