import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

const key = "fieldtrack_arrival_notifications";
export async function arrivalsEnabled() {
  return await SecureStore.getItemAsync(key) === "1";
}
export async function setArrivalsEnabled(enabled: boolean) {
  if (enabled) {
    if (Platform.OS === "android") await Notifications.setNotificationChannelAsync("arrivals", {name: "Store arrivals", importance: Notifications.AndroidImportance.DEFAULT});
    if (!(await Notifications.requestPermissionsAsync()).granted) throw new Error("Enable notifications in device settings to receive arrival reminders.");
  }
  await SecureStore.setItemAsync(key, enabled ? "1" : "0");
}
export async function showArrivalNotification() {
  if (!(await arrivalsEnabled())) return;
  await Notifications.scheduleNotificationAsync({
    content: {title:"FieldTrack", body:"A planned stop is nearby. Open your trip to check in."},
    trigger: Platform.OS === "android" ? {channelId:"arrivals"} : null,
  });
}
