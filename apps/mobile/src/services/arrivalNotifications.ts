import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

const key = "fieldtrack_arrival_notifications";
export async function arrivalsEnabled() {
  if ((await SecureStore.getItemAsync(key)) !== "1") return false;
  return (await Notifications.getPermissionsAsync()).granted;
}
export async function setArrivalsEnabled(enabled: boolean) {
  if (enabled) {
    if (Platform.OS === "android")
      await Notifications.setNotificationChannelAsync("arrivals", {
        name: "Store arrivals",
        importance: Notifications.AndroidImportance.DEFAULT,
      });
    if (!(await Notifications.requestPermissionsAsync()).granted)
      throw new Error(
        "Enable notifications in device settings to receive arrival reminders."
      );
  }
  await SecureStore.setItemAsync(key, enabled ? "1" : "0");
}
type ArrivalReminderTarget = { scope: string; tripId: string };

export function matchesArrivalReminder(
  data: Record<string, unknown>,
  target: ArrivalReminderTarget
): boolean {
  return (
    data.kind === "fieldtrack-arrival" &&
    data.scope === target.scope &&
    data.tripId === target.tripId
  );
}

export async function showArrivalNotification(target: ArrivalReminderTarget) {
  if (!(await arrivalsEnabled())) return false;
  await Notifications.scheduleNotificationAsync({
    content: {
      title: "FieldTrack",
      body: "A planned stop is nearby. Open your trip to check in.",
      data: { kind: "fieldtrack-arrival", scope: target.scope, tripId: target.tripId },
    },
    trigger: Platform.OS === "android" ? { channelId: "arrivals" } : null,
  });
  return true;
}
