import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import * as SecureStore from "expo-secure-store";
import type { MobileAuthSession } from "../types";
import { enqueueLocationSample, drainLocationSamples, clearLocationSamples } from "./locationOutbox";
import type { LiveTrackingState } from "../types";
import { FieldTrackMobileApiClient, MobileRequestError } from "./api";
import { MobileAuthService } from "./auth";
import { ConsentManager } from "./consent";

export const FIELDTRACK_LIVE_TRACKING_TASK = "FIELDTRACK_LIVE_LOCATION_TASK";

const TRACKING_KEY = "fieldtrack_active_tracking_v1";
type TrackingScope = { baseUrl: string; orgId: string; userId: string; tripId: string; sessionId: string };
let trackingScope: TrackingScope | null = null;
function matchesSession(scope: TrackingScope, session: MobileAuthSession | null): session is MobileAuthSession {
  return !!session && session.baseUrl === scope.baseUrl && session.activeOrgId === scope.orgId &&
    session.user.id === scope.userId && session.activeTripId === scope.tripId;
}
async function loadTrackingScope(): Promise<TrackingScope | null> {
  const raw = await SecureStore.getItemAsync(TRACKING_KEY);
  return raw ? JSON.parse(raw) as TrackingScope : null;
}

let activeClient: FieldTrackMobileApiClient | undefined;

let currentLiveState: LiveTrackingState = {
  isTracking: false,
  activeTripId: null,
  sessionId: null,
  lastUpdateAt: null,
  lastLatitude: null,
  lastLongitude: null,
  accuracyMeters: null,
  syncStatus: "offline",
};

type TrackingStateListener = (state: LiveTrackingState) => void;
const stateListeners = new Set<TrackingStateListener>();

function notifyListeners(): void {
  for (const listener of stateListeners) {
    try {
      listener({ ...currentLiveState });
    } catch {
      // Non-blocking
    }
  }
}

/**
 * TaskManager background location executor.
 */
TaskManager.defineTask(FIELDTRACK_LIVE_TRACKING_TASK, async ({ data, error }) => {
  if (error) {
    console.warn("[FieldTrack Live Tracking] Location task error:", error.message);
    return;
  }

  const scope = await loadTrackingScope().catch(() => null);
  const saved = await MobileAuthService.getSavedSession();
  if (!scope || !matchesSession(scope, saved) || !(await ConsentManager.isGeofencingAuthorized())) {
    await LiveTrackingManager.stopTracking();
    return;
  }
  trackingScope = scope;
  currentLiveState = { ...currentLiveState, isTracking: true, activeTripId: scope.tripId, sessionId: scope.sessionId };
  if (!data) return;

  const { locations } = data as { locations: Location.LocationObject[] };
  if (!locations || locations.length === 0) return;

  const latest = locations[locations.length - 1];
  if (!latest?.coords || latest.mocked || !Number.isFinite(latest.timestamp)) return;

  const { latitude, longitude, accuracy, speed, heading } = latest.coords;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
      Math.abs(latitude) > 90 || Math.abs(longitude) > 180 ||
      accuracy === null || !Number.isFinite(accuracy) || accuracy < 0 || accuracy > 200) return;
  const recordedAt = new Date(latest.timestamp).toISOString();

  currentLiveState = {
    ...currentLiveState,
    lastUpdateAt: recordedAt,
    lastLatitude: latitude,
    lastLongitude: longitude,
    accuracyMeters: accuracy,
    syncStatus: "pending",
  };
  notifyListeners();

  const tripId = currentLiveState.activeTripId;
  if (!tripId) return;

  try {
    if ((await loadTrackingScope().catch(() => null))?.sessionId !== scope.sessionId ||
        !matchesSession(scope, await MobileAuthService.getSavedSession()) ||
        !(await ConsentManager.isGeofencingAuthorized())) return;
    await enqueueLocationSample(scope, {
      tripId, latitude, longitude, accuracyM: accuracy,
      speedMps: speed !== null && speed >= 0 ? speed : null,
      heading: heading !== null && heading >= 0 ? heading : null,
      recordedAt, source: "mobile_background",
    });
    const session = await MobileAuthService.refreshSessionIfNeeded();
    if (!matchesSession(scope, session) || !(await ConsentManager.isGeofencingAuthorized())) {
      await LiveTrackingManager.stopTracking();
      return;
    }
    const client = new FieldTrackMobileApiClient({
      baseUrl: session.baseUrl, authToken: session.accessToken, orgId: scope.orgId,
    });
    const pending = await drainLocationSamples(scope, client, async () => {
      const current = await loadTrackingScope().catch(() => null);
      return current?.sessionId === scope.sessionId &&
        matchesSession(scope, await MobileAuthService.getSavedSession()) &&
        await ConsentManager.isGeofencingAuthorized();
    });
    if ((await loadTrackingScope().catch(() => null))?.sessionId !== scope.sessionId) return;
    currentLiveState.syncStatus = pending ? "pending" : "synced";
    notifyListeners();
  } catch (cause) {
    if (cause instanceof MobileRequestError && [403, 404, 409].includes(cause.status)) {
      if ((await loadTrackingScope().catch(() => null))?.sessionId === scope.sessionId)
        await LiveTrackingManager.stopTracking();
      return;
    }
    if ((await loadTrackingScope().catch(() => null))?.sessionId !== scope.sessionId) return;
    currentLiveState.syncStatus = "offline";
    notifyListeners();
  }
});

export class LiveTrackingManager {
  static subscribeState(listener: TrackingStateListener): () => void {
    stateListeners.add(listener);
    listener({ ...currentLiveState });
    return () => {
      stateListeners.delete(listener);
    };
  }

  static getState(): LiveTrackingState {
    return { ...currentLiveState };
  }

  /** Recover only an already registered OS task; never silently start a new one. */
  static async restoreTracking(): Promise<void> {
    const scope = await loadTrackingScope().catch(() => null);
    const saved = await MobileAuthService.getSavedSession();
    if (!scope || !matchesSession(scope, saved) ||
        !(await ConsentManager.isGeofencingAuthorized()) ||
        !(await Location.hasStartedLocationUpdatesAsync(FIELDTRACK_LIVE_TRACKING_TASK).catch(() => false))) {
      await this.stopTracking();
      return;
    }
    trackingScope = scope;
    currentLiveState = { ...currentLiveState, isTracking: true, activeTripId: scope.tripId,
      sessionId: scope.sessionId, syncStatus: "pending" };
    notifyListeners();
  }

  /**
   * Starts live location tracking for an authorized work trip.
   */
  static async startTracking(
    tripId: string,
    client: FieldTrackMobileApiClient
  ): Promise<LiveTrackingState> {
    const isAuthorized = await ConsentManager.isGeofencingAuthorized();
    if (!isAuthorized) {
      throw new Error(
        "Location tracking requires employee consent and granted permissions."
      );
    }

    const saved = await MobileAuthService.getSavedSession();
    if (!saved?.activeOrgId || saved.activeTripId !== tripId ||
        saved.baseUrl !== client.getBaseUrl() || saved.activeOrgId !== client.getOrgId()) {
      throw new Error("Tracking requires the currently selected authenticated trip.");
    }

    const trip = await client.getExecutableTrip(tripId);
    if (trip.status !== "in_progress" || trip.ownerUserId !== saved.user.id) {
      throw new Error("GPS tracking is limited to your in-progress trip.");
    }

    // Register tracking session on backend
    const sessionResult = await client.startTrackingSession({
      tripId,
      consentRecordedAt: new Date().toISOString(),
    });

    const scope: TrackingScope = { baseUrl: saved.baseUrl, orgId: saved.activeOrgId,
      userId: saved.user.id, tripId, sessionId: sessionResult.id };
    activeClient = client;
    // Start background location updates with balanced power/distance configuration
    try {
      await SecureStore.setItemAsync(TRACKING_KEY, JSON.stringify(scope));
      trackingScope = scope;
      await Location.startLocationUpdatesAsync(FIELDTRACK_LIVE_TRACKING_TASK, {
        accuracy: Location.Accuracy.Balanced,
        timeInterval: 60_000, // Every 60s when moving
        distanceInterval: 25, // Or every 25 meters
        showsBackgroundLocationIndicator: true, // iOS blue bar / Android persistent indicator
        foregroundService: {
          notificationTitle: "FieldTrack Live Tracking Active",
          notificationBody: "Sharing trip location during authorized work hours.",
          notificationColor: "#0F5132",
        },
        pausesUpdatesAutomatically: true,
      });
    } catch (cause) {
      trackingScope = null;
      await SecureStore.deleteItemAsync(TRACKING_KEY).catch(() => {});
      await client
        .stopTrackingSession({ tripId, reason: "Device tracking could not start" })
        .catch(() => {});
      throw cause;
    }

    currentLiveState = {
      isTracking: true,
      activeTripId: tripId,
      sessionId: sessionResult.id,
      lastUpdateAt: null,
      lastLatitude: null,
      lastLongitude: null,
      accuracyMeters: null,
      syncStatus: "synced",
    };
    notifyListeners();

    // Trigger an immediate reading
    try {
      const current = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });
      if (current?.coords && !current.mocked && currentLiveState.activeTripId === tripId) {
        currentLiveState.lastLatitude = current.coords.latitude;
        currentLiveState.lastLongitude = current.coords.longitude;
        currentLiveState.accuracyMeters = current.coords.accuracy;
        await enqueueLocationSample(scope, {
          tripId,
          latitude: current.coords.latitude,
          longitude: current.coords.longitude,
          accuracyM: current.coords.accuracy,
          speedMps: current.coords.speed,
          heading: current.coords.heading,
          recordedAt: new Date(current.timestamp).toISOString(),
          source: "mobile_foreground",
        });
        const pending = await drainLocationSamples(scope, client, async () =>
          (await loadTrackingScope().catch(() => null))?.sessionId === scope.sessionId &&
          matchesSession(scope, await MobileAuthService.getSavedSession()) &&
          await ConsentManager.isGeofencingAuthorized());
        if ((await loadTrackingScope().catch(() => null))?.sessionId === scope.sessionId)
          currentLiveState.syncStatus = pending ? "pending" : "synced";
      }
    } catch {
      if ((await loadTrackingScope().catch(() => null))?.sessionId === scope.sessionId)
        currentLiveState.syncStatus = "offline";
    }

    notifyListeners();
    return currentLiveState;
  }

  /**
   * Stops live location tracking.
   */
  static async stopTracking(
    client: FieldTrackMobileApiClient | undefined = activeClient,
    reason?: string
  ): Promise<void> {
    const scope = trackingScope ?? await loadTrackingScope().catch(() => null);
    const tripId = scope?.tripId ?? currentLiveState.activeTripId;
    trackingScope = null;
    activeClient = undefined;
    await SecureStore.deleteItemAsync(TRACKING_KEY).catch(() => {});
    if (scope) await clearLocationSamples(scope).catch(() => {});
    const saved = await MobileAuthService.getSavedSession();
    if (scope && matchesSession(scope, saved)) {
      client = new FieldTrackMobileApiClient({baseUrl: saved.baseUrl, authToken: saved.accessToken, orgId: scope.orgId});
    } else if (scope) {
      client = undefined;
    }
    currentLiveState = { ...currentLiveState, isTracking: false, activeTripId: null };
    try {
      const isRunning = await Location.hasStartedLocationUpdatesAsync(
        FIELDTRACK_LIVE_TRACKING_TASK
      );
      if (isRunning) {
        await Location.stopLocationUpdatesAsync(FIELDTRACK_LIVE_TRACKING_TASK);
      }
    } catch {
      // Non-blocking
    }

    if (tripId && client) {
      try {
        await client.stopTrackingSession({
          tripId,
          reason: reason ?? "Trip ended or user stopped tracking",
        });
      } catch {
        // Non-blocking backend session cleanup
      }
    }

    currentLiveState = {
      isTracking: false,
      activeTripId: null,
      sessionId: null,
      lastUpdateAt: null,
      lastLatitude: null,
      lastLongitude: null,
      accuracyMeters: null,
      syncStatus: "offline",
    };
    notifyListeners();
  }
}

ConsentManager.onConsentRevoked(() =>
  LiveTrackingManager.stopTracking(activeClient, "Consent revoked")
);
