import * as Location from "expo-location";
import { AppState } from "react-native";
import { ConsentManager } from "./consent";
import { calculateDistanceMeters } from "./geofencing";
import type { FieldTrackMobileApiClient } from "./api";

type Origin = { latitude: number; longitude: number };
type Fix = Origin & { accuracy: number; capturedAt: string };

export async function observeOriginDeparture(
  origin: Origin,
  signal: AbortSignal
): Promise<Parameters<FieldTrackMobileApiClient["recordJourneyMilestone"]>[2]> {
  if (signal.aborted) throw new Error("Departure monitoring stopped.");
  const permission = await Location.requestForegroundPermissionsAsync();
  if (!permission.granted)
    throw new Error("Allow precise location or report departure manually.");
  if (signal.aborted || AppState.currentState !== "active") {
    throw new Error("Open the trip to verify departure.");
  }

  return new Promise<Fix[]>((resolve, reject) => {
    let subscription: Location.LocationSubscription | undefined;
    let finished = false;
    let inside: Fix | undefined;
    let outside: Fix | undefined;
    const stop = () => finish(undefined, "Departure monitoring stopped.");
    const background = AppState.addEventListener("change", (state) => {
      if (state !== "active") stop();
    });
    const unsubscribe = ConsentManager.onConsentRevoked(stop);
    const timeout = setTimeout(
      () =>
        finish(
          undefined,
          "No verified exit was detected. You can report departure manually."
        ),
      10 * 60_000
    );

    function finish(fixes?: Fix[], message?: string) {
      if (finished) return;
      finished = true;
      subscription?.remove();
      signal.removeEventListener("abort", stop);
      background.remove();
      unsubscribe();
      clearTimeout(timeout);
      if (fixes) resolve(fixes);
      else reject(new Error(message));
    }

    signal.addEventListener("abort", stop, { once: true });
    void Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.High,
        timeInterval: 5_000,
        distanceInterval: 0,
        mayShowUserSettingsDialog: false,
      },
      ({ coords, timestamp, mocked }) => {
        const { latitude, longitude, accuracy } = coords;
        if (
          mocked ||
          accuracy === null ||
          accuracy <= 0 ||
          accuracy > 30 ||
          Math.abs(Date.now() - timestamp) > 15_000
        )
          return;
        const distance = calculateDistanceMeters(
          origin.latitude,
          origin.longitude,
          latitude,
          longitude
        );
        const fix = {
          latitude,
          longitude,
          accuracy,
          capturedAt: new Date(timestamp).toISOString(),
        };
        if (distance + accuracy <= 150) {
          inside = fix;
          outside = undefined;
        } else if (inside && distance - accuracy >= 150) {
          if (!outside || timestamp - Date.parse(outside.capturedAt) > 120_000)
            outside = fix;
          else if (timestamp - Date.parse(outside.capturedAt) >= 30_000)
            finish([inside, outside, fix]);
        } else {
          outside = undefined;
        }
      }
    ).then(
      (result) => {
        if (finished) result.remove();
        else subscription = result;
      },
      () =>
        finish(undefined, "Location is unavailable. You can report departure manually.")
    );
  });
}
