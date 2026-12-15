import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { ARRIVAL_NOTIFICATIONS_KEY, MobileAuthService } from "./auth";

export async function arrivalsEnabled(expectedScope?: string) {
  const context = await MobileAuthService.getLocationContext();
  if (!context || (expectedScope !== undefined && context.scope !== expectedScope)) return false;
  if ((await SecureStore.getItemAsync(ARRIVAL_NOTIFICATIONS_KEY)) !== context.scope) return false;
  const granted = (await Notifications.getPermissionsAsync()).granted;
  const current = await MobileAuthService.getLocationContext();
  return granted && current?.scope === context.scope && current.revision === context.revision;
}
export async function setArrivalsEnabled(enabled: boolean) {
  const context = await MobileAuthService.getLocationContext();
  if (!context) throw new Error("Select an active workspace to manage arrival reminders.");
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
  const current = await MobileAuthService.getLocationContext();
  if (current?.scope !== context.scope || current.revision !== context.revision)
    throw new Error("Workspace changed. Check arrival reminders in your current workspace.");
  if (enabled) await SecureStore.setItemAsync(ARRIVAL_NOTIFICATIONS_KEY, context.scope);
  else await SecureStore.deleteItemAsync(ARRIVAL_NOTIFICATIONS_KEY);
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
  if (!(await arrivalsEnabled(target.scope))) return false;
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
