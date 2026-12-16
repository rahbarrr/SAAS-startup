import * as Crypto from "expo-crypto";
import * as Location from "expo-location";
import * as SecureStore from "expo-secure-store";
import * as TaskManager from "expo-task-manager";
import type { LiveTrackingState, MobileTrip } from "../types";
import { FieldTrackMobileApiClient, MobileRequestError } from "./api";
import { MobileAuthService } from "./auth";
import { ConsentManager } from "./consent";
import { usableFix } from "./locationFix";

export const FIELDTRACK_LIVE_TRACKING_TASK = "FIELDTRACK_LIVE_LOCATION_TASK";
async function closureKey(scope: string) {
  return (
    "fieldtrack_gps_close_v1_" +
    (await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, scope))
  );
}
const initial: LiveTrackingState = {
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
const listeners = new Set<TrackingStateListener>();
let state = initial;
let generation = 0;
let opening = false;
let stopping: Promise<boolean> | undefined;
let active:
  { scope: string; tripId: string; since: number; revision: number } | undefined;
function publish(next: LiveTrackingState) {
  state = next;
  for (const listener of listeners) listener({ ...state });
}

async function currentEmployee(scope: string, tripId: string) {
  const context = await MobileAuthService.getLocationContext();
  const session = await MobileAuthService.getSavedSession();
  if (
    !context ||
    context.role !== "field_employee" ||
    context.scope !== scope ||
    !session?.activeOrgId ||
    session.activeTripId !== tripId ||
    JSON.stringify([session.baseUrl, session.activeOrgId, session.user.id]) !== scope
  )
    return;
  return {
    revision: context.revision,
    client: new FieldTrackMobileApiClient({
      baseUrl: session.baseUrl,
      orgId: session.activeOrgId,
      authToken: session.accessToken,
    }),
  };
}

async function stopDeviceUpdates() {
  try {
    if (await Location.hasStartedLocationUpdatesAsync(FIELDTRACK_LIVE_TRACKING_TASK))
      await Location.stopLocationUpdatesAsync(FIELDTRACK_LIVE_TRACKING_TASK);
    return true;
  } catch {
    return false;
  }
}

// Only a closure request survives a process death. Never persist fixes or restart collection.
async function closeSession(reason: string): Promise<boolean> {
  try {
    const saved = await MobileAuthService.getSavedSession();
    if (!saved?.activeOrgId) return true;
    const scope = JSON.stringify([saved.baseUrl, saved.activeOrgId, saved.user.id]);
    const stopKey = await closureKey(scope);
    const marker = await SecureStore.getItemAsync(stopKey);
    if (!marker) return true;
    const { tripId } = JSON.parse(marker);
    const client = new FieldTrackMobileApiClient({
      baseUrl: saved.baseUrl,
      orgId: saved.activeOrgId,
      authToken: saved.accessToken,
    });
    await client.stopTrackingSession({ tripId, reason });
    if ((await SecureStore.getItemAsync(stopKey)) === marker)
      await SecureStore.deleteItemAsync(stopKey);
    return true;
  } catch {
    return false;
  }
}

async function record(
  position: Location.LocationObject,
  source: "mobile_background" | "mobile_foreground"
) {
  const session = active;
  if (
    !session ||
    !position?.coords ||
    !usableFix(position, 60_000) ||
    position.timestamp < session.since ||
    position.timestamp <= Date.parse(state.lastUpdateAt ?? "")
  )
    return;
  const employee = await currentEmployee(session.scope, session.tripId);
  const fg = await Location.getForegroundPermissionsAsync();
  const bg = await Location.getBackgroundPermissionsAsync();
  if (active !== session) return;
  if (
    !employee ||
    employee.revision !== session.revision ||
    !fg.granted ||
    fg.android?.accuracy === "coarse" ||
    !bg.granted
  ) {
    await LiveTrackingManager.stopTracking(undefined, "Location access changed");
    return;
  }
  const { latitude, longitude, accuracy } = position.coords;
  const recordedAt = new Date(position.timestamp).toISOString();
  publish({ ...state, syncStatus: "pending" });
  try {
    await employee.client.sendLocationEvent({
      tripId: session.tripId,
      latitude,
      longitude,
      accuracyM: accuracy,
      recordedAt,
      source,
    });
    if (active === session)
      publish({
        ...state,
        lastUpdateAt: recordedAt,
        accuracyMeters: accuracy,
        syncStatus: "synced",
      });
  } catch (cause) {
    if (active !== session) return;
    if (
      cause instanceof MobileRequestError &&
      [401, 403, 404, 409].includes(cause.status)
    ) {
      await LiveTrackingManager.stopTracking(undefined, "Trip access changed");
    } else publish({ ...state, syncStatus: "offline" });
  }
}

TaskManager.defineTask(FIELDTRACK_LIVE_TRACKING_TASK, async ({ data, error }) => {
  if (!active) {
    if (!opening) await LiveTrackingManager.stopTracking(undefined, "App restarted");
    return;
  }
  if (error) {
    await LiveTrackingManager.stopTracking(undefined, "Location service stopped");
    return;
  }
  const latest = (
    data as { locations?: Location.LocationObject[] } | undefined
  )?.locations?.at(-1);
  if (latest) await record(latest, "mobile_background");
});

class LiveTrackingManagerImpl {
  subscribeState(listener: TrackingStateListener) {
    listeners.add(listener);
    listener({ ...state });
    return () => {
      listeners.delete(listener);
    };
  }
  getState() {
    return { ...state };
  }

  async startTracking(
    trip: MobileTrip,
    client: FieldTrackMobileApiClient,
    employeeId: string
  ) {
    if (
      active ||
      opening ||
      trip.status !== "in_progress" ||
      trip.ownerUserId !== employeeId ||
      trip.orgId !== client.getOrgId()
    )
      throw new Error("Open your own trip in progress.");
    opening = true;
    const attempt = ++generation;
    const scope = JSON.stringify([client.getBaseUrl(), trip.orgId, employeeId]);
    const tripId = trip.id;
    let requested = false;
    try {
      await stopping;
      const employee = await currentEmployee(scope, tripId);
      if (!employee || attempt !== generation)
        throw new Error("Reopen your active trip.");
      const fg = await Location.requestForegroundPermissionsAsync();
      if (!fg.granted || fg.android?.accuracy === "coarse" || attempt !== generation)
        throw new Error("Precise location is required for trip GPS.");
      const bg = await Location.requestBackgroundPermissionsAsync();
      if (!bg.granted)
        throw new Error("Allow background location for this optional session.");
      const current = await currentEmployee(scope, tripId);
      if (attempt !== generation || current?.revision !== employee.revision)
        throw new Error("The active trip or workspace changed.");
      if (!(await closeSession("Close previous session")))
        throw new Error("Reconnect to close the previous GPS session first.");
      if (attempt !== generation) throw new Error("GPS request cancelled.");
      await SecureStore.setItemAsync(await closureKey(scope), JSON.stringify({ tripId }));
      requested = true;
      const since = Date.now();
      if (attempt !== generation) throw new Error("GPS request cancelled.");
      const result = await current.client.startTrackingSession({
        tripId,
        consentRecordedAt: new Date(since).toISOString(),
      });
      if (
        result.status !== "active" ||
        !result.id ||
        attempt !== generation ||
        (await currentEmployee(scope, tripId))?.revision !== employee.revision
      )
        throw new Error("The GPS session could not be confirmed.");
      await Location.startLocationUpdatesAsync(FIELDTRACK_LIVE_TRACKING_TASK, {
        accuracy: Location.Accuracy.High,
        timeInterval: 60_000,
        distanceInterval: 25,
        showsBackgroundLocationIndicator: true,
        pausesUpdatesAutomatically: true,
        foregroundService: {
          notificationTitle: "FieldTrack trip GPS is on",
          notificationBody: "Return to this trip to stop recording location.",
          killServiceOnDestroy: true,
        },
      });
      if (attempt !== generation) throw new Error("GPS request cancelled.");
      active = { scope, tripId, since, revision: employee.revision };
      publish({
        ...initial,
        isTracking: true,
        activeTripId: tripId,
        sessionId: result.id,
        syncStatus: "pending",
      });
    } catch (error) {
      if (requested) {
        await stopDeviceUpdates();
        await closeSession("GPS start cancelled or failed");
      }
      throw error;
    } finally {
      opening = false;
    }
  }

  async recordForegroundFix(fix: Location.LocationObject) {
    if (active) await record(fix, "mobile_foreground");
  }

  async retryPendingStop() {
    if (active || opening || stopping) return;
    stopping = closeSession("Close interrupted GPS session").finally(() => {
      stopping = undefined;
    });
    await stopping;
  }

  stopTracking(_client?: FieldTrackMobileApiClient, reason = "Trip GPS stopped") {
    generation++;
    active = undefined;
    publish(initial);
    if (stopping) return stopping;
    stopping = Promise.all([stopDeviceUpdates(), closeSession(reason)])
      .then(([device, server]) => device && server)
      .finally(() => {
        stopping = undefined;
      });
    return stopping;
  }
}

export const LiveTrackingManager = new LiveTrackingManagerImpl();

ConsentManager.onConsentRevoked(async () => {
  await LiveTrackingManager.stopTracking(undefined, "Consent revoked");
});
