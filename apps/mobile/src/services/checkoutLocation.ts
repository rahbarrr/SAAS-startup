import * as Location from "expo-location";
import { AppState } from "react-native";

import { usableFix } from "./locationFix";

export function captureCheckoutLocation() {
  return foregroundFix(4_000, (position) => usableFix(position, 5_000));
}

export async function foregroundFix(
  timeoutMs: number,
  accept: (position: Location.LocationObject) => boolean
): Promise<Location.LocationObject | null> {
  if (AppState.currentState !== "active") return null;

  const granted = await Location.getForegroundPermissionsAsync()
    .then(({ granted }) => granted)
    .catch(() => false);
  if (!granted || AppState.currentState !== "active") return null;

  return new Promise((resolve) => {
    let subscription: Location.LocationSubscription | undefined;
    let finished = false;

    function finish(position: Location.LocationObject | null) {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      foreground.remove();
      subscription?.remove();
      resolve(position);
    }

    const foreground = AppState.addEventListener("change", (state) => {
      if (state !== "active") finish(null);
    });
    const timeout = setTimeout(() => finish(null), timeoutMs);

    void Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.High,
        distanceInterval: 0,
        timeInterval: 500,
        mayShowUserSettingsDialog: false,
      },
      (position) => {
        if (accept(position)) finish(position);
      }
    ).then(
      (activeSubscription) => {
        if (finished) activeSubscription.remove();
        else subscription = activeSubscription;
      },
      () => finish(null)
    );
  });
}
