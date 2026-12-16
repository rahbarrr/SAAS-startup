import * as Location from "expo-location";
import * as SecureStore from "expo-secure-store";
import { AppState } from "react-native";
import * as TaskManager from "expo-task-manager";
import type { GeofenceRegion, MobileTrip, MobileTripStop } from "../types";
import { showArrivalNotification } from "./arrivalNotifications";
import { MobileAuthService } from "./auth";
import { ConsentManager } from "./consent";
import { loadActiveVisitSnapshot } from "./visitDrafts";

export const FIELDTRACK_GEOFENCE_TASK = "FIELDTRACK_BACKGROUND_GEOFENCE_TASK";
import { DEFAULT_GEOFENCE_RADIUS_METERS, calculateDistanceMeters } from "./locationFix";
export { DEFAULT_GEOFENCE_RADIUS_METERS, calculateDistanceMeters } from "./locationFix";
export const MIN_GEOFENCE_RADIUS_METERS = 50;
export const MAX_GEOFENCE_RADIUS_METERS = 500;
export const MAX_CONCURRENT_REGIONS = 20;

let activeMonitoredTrip: MobileTrip | null = null;
let arrivalListener: ((stop: MobileTripStop) => void) | undefined;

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

const registrationKey = "fieldtrack_arrival_regions_v1";

// Expo confirms task registration but cannot confirm Play services accepted the zones.
export async function reminderProviderWarning(): Promise<string | null> {
  try {
    const status = await Location.getProviderStatusAsync();
    if (!status.locationServicesEnabled) return "Device location is off.";
    if (status.networkAvailable === false)
      return "Network location is off. Nearby reminders may not arrive.";
    return null;
  } catch {
    return "Could not verify location services.";
  }
}

type ArrivalRegistration = {
  scope: string;
  tripId: string;
  stops: Record<string, boolean>;
};

let pendingOperation = Promise.resolve<unknown>(undefined);

function serialize<T>(operation: () => Promise<T>): Promise<T> {
  const next = pendingOperation.then(operation);
  pendingOperation = next.catch(() => {});
  return next;
}

async function readRegistration(): Promise<ArrivalRegistration | null> {
  try {
    const stored = await SecureStore.getItemAsync(registrationKey);
    const registration: unknown = stored ? JSON.parse(stored) : null;
    if (!registration || typeof registration !== "object" ||
        !("scope" in registration) || typeof registration.scope !== "string" ||
        !("tripId" in registration) || typeof registration.tripId !== "string" ||
        !("stops" in registration) || !registration.stops ||
        typeof registration.stops !== "object" || Array.isArray(registration.stops))
      return null;
    const entries = Object.entries(registration.stops);
    if (entries.length > MAX_CONCURRENT_REGIONS ||
        !entries.every(([, prompted]) => typeof prompted === "boolean"))
      return null;
    return {
      scope: registration.scope,
      tripId: registration.tripId,
      stops: Object.fromEntries(entries),
    };
  } catch {
    return null;
  }
}

async function matchesSession({ scope, tripId }: ArrivalRegistration): Promise<boolean> {
  const session = await MobileAuthService.getSavedSession();
  return Boolean(session &&
    session.activeTripId === tripId &&
    (!session.expiresAt || session.expiresAt * 1000 > Date.now()) &&
    JSON.stringify([session.baseUrl, session.activeOrgId, session.user.id]) === scope &&
    session.organizations?.some(({ organization, status, role }) =>
      organization.id === session.activeOrgId && organization.status === "active" &&
      status === "active" && role === "field_employee"
    ));
}

async function clearGeofencing(): Promise<void> {
  activeMonitoredTrip = null;
  await SecureStore.deleteItemAsync(registrationKey).catch(() => {});
  try {
    if (await Location.hasStartedGeofencingAsync(FIELDTRACK_GEOFENCE_TASK))
      await Location.stopGeofencingAsync(FIELDTRACK_GEOFENCE_TASK);
  } catch {
    // The local registration is already cleared.
  }
}

export function handleGeofenceTaskEvent(payload: GeofenceTaskPayload): Promise<void> {
  return serialize(async () => {
    const { data, error } = payload;
    const region = data?.region;
    if (error || !data || !region?.identifier) return;
    const parsed = parseRegionIdentifier(region.identifier);
    if (!parsed) return;

    const registration = await readRegistration();
    if (!registration ||
      registration.tripId !== parsed.tripId ||
      !Object.hasOwn(registration.stops, parsed.tripStopId) ||
      !(await matchesSession(registration))
    ) return;

    const trip = activeMonitoredTrip;
    const stop = trip?.id === parsed.tripId
      ? trip.stops.find((item) =>
          item.id === parsed.tripStopId &&
          (parsed.storeId === undefined || item.storeId === parsed.storeId) &&
          item.status === "planned")
      : undefined;
    const recordPrompt = async (prompted: boolean) => {
      registration.stops[parsed.tripStopId] = prompted;
      await SecureStore.setItemAsync(registrationKey, JSON.stringify(registration));
    };

    if (data.eventType === Location.GeofencingEventType.Exit) {
      await recordPrompt(false);
      return;
    }
    if (data.eventType !== Location.GeofencingEventType.Enter ||
        registration.stops[parsed.tripStopId])
      return;

    if (!(await ConsentManager.isGeofencingAuthorized(registration.scope))) {
      await clearGeofencing();
      return;
    }
    const position = await Location.getLastKnownPositionAsync({ maxAge: 30_000 }).catch(() => null);
    const point = position?.coords;
    if (position?.mocked || !point || point.accuracy === null ||
        !Number.isFinite(point.accuracy) || point.accuracy < 0 || point.accuracy > 50 ||
        !Number.isFinite(point.latitude) || !Number.isFinite(point.longitude))
      return;

    const center = stop?.geofence ?? stop ?? region;
    const radius = stop?.geofence?.radiusMeters ?? region.radius ?? DEFAULT_GEOFENCE_RADIUS_METERS;
    if (stop?.geofence?.enabled === false ||
        center.latitude === null || !Number.isFinite(center.latitude) ||
        center.longitude === null || !Number.isFinite(center.longitude) ||
        !Number.isFinite(radius) || radius <= 0 ||
        calculateDistanceMeters(point.latitude, point.longitude, center.latitude, center.longitude) > radius)
      return;

    if (!(await matchesSession(registration))) return;
    if (stop && arrivalListener && AppState.currentState === "active") {
      await recordPrompt(true);
      arrivalListener?.(stop);
    } else {
      if (await loadActiveVisitSnapshot(registration.scope, registration.tripId)) return;
      if (!(await matchesSession(registration))) return;
      await recordPrompt(true);
      const delivered = await showArrivalNotification(registration).catch(() => false);
      if (!delivered) await recordPrompt(false);
    }
  });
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

class GeofenceManagerImpl {
  subscribeToArrival(listener: (stop: MobileTripStop) => void): () => void {
    arrivalListener = listener;
    return () => {
      if (arrivalListener === listener) arrivalListener = undefined;
    };
  }

  /**
   * Registers geofences for an active authorized trip.
   */
  async registerTripGeofences(
    trip: MobileTrip,
    options?: { currentUserId?: string; scope?: string | null }
  ): Promise<{
    registeredCount: number;
    regions: GeofenceRegion[];
    skippedUnconfiguredCount: number;
    overlappingRegionWarnings: string[];
  }> {
    return serialize(async () => {
      const session = await MobileAuthService.getSavedSession();
      const isAuthorized = await ConsentManager.isGeofencingAuthorized(options?.scope);
      if (!isAuthorized) {
        throw new Error(
          "Cannot start geofencing: employee consent and both foreground & background location permissions are required."
        );
      }

      if (session?.activeOrgId !== trip.orgId || session.user.id !== trip.ownerUserId ||
          (options?.currentUserId && trip.ownerUserId !== options.currentUserId)) {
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
        await clearGeofencing();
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

      const previous = await readRegistration();
      const scope = JSON.stringify([session.baseUrl, session.activeOrgId, session.user.id]);
      const registration = {
        scope,
        tripId: trip.id,
        stops: Object.fromEntries(validStops.map(({ id }) => [
          id, previous?.scope === scope && previous.tripId === trip.id &&
            previous?.stops[id] === true,
        ])),
      };
      await SecureStore.setItemAsync(registrationKey, JSON.stringify(registration));

      try {
        await Location.startGeofencingAsync(FIELDTRACK_GEOFENCE_TASK, regions);
      } catch (error) {
        await clearGeofencing();
        throw error;
      }
      activeMonitoredTrip = trip;

      return {
        registeredCount: regions.length,
        regions,
        skippedUnconfiguredCount: plannedStops.length - validStops.length,
        overlappingRegionWarnings: [],
      };
    });
  }

  stopGeofencing(): Promise<void> {
    return serialize(clearGeofencing);
  }

  /**
   * Checks if geofencing is currently actively running on the device.
   */
  async isRunning(): Promise<boolean> {
    try {
      return await Location.hasStartedGeofencingAsync(FIELDTRACK_GEOFENCE_TASK);
    } catch {
      return false;
    }
  }

  /**
   * Returns the currently monitored trip stops if active.
   */
  getActiveTrip(): MobileTrip | null {
    return activeMonitoredTrip;
  }
}

export const GeofenceManager = new GeofenceManagerImpl();
