import * as Location from "expo-location";
import { AppState } from "react-native";

function isUsable(position: Location.LocationObject) {
  const accuracy = position.coords.accuracy;
  return (
    !position.mocked &&
    accuracy != null &&
    accuracy > 0 &&
    accuracy <= 50 &&
    Math.abs(Date.now() - position.timestamp) <= 5_000
  );
}

export async function captureCheckoutLocation(): Promise<Location.LocationObject | null> {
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
    const timeout = setTimeout(() => finish(null), 4_000);

    void Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.High,
        distanceInterval: 0,
        timeInterval: 500,
        mayShowUserSettingsDialog: false,
      },
      (position) => {
        if (isUsable(position)) finish(position);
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
