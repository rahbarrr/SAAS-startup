import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import appConfig from "../../app.json";
import { FieldTrackMobileApiClient } from "./api";
import type { MobileAuthSession } from "../types";

const key = "fieldtrack_workspace_push_device";
export function supportsWorkspacePush(session: MobileAuthSession) {
  return process.env.EXPO_PUBLIC_WORKSPACE_PUSH_ENABLED === "true" &&
    session.baseUrl.replace(/\/+$/, "") === process.env.EXPO_PUBLIC_API_BASE_URL?.replace(/\/+$/, "") &&
    !!session.activeOrgId;
}

export async function setWorkspacePush(session: MobileAuthSession, enabled: boolean) {
  if (!session.activeOrgId) return;
  if (enabled && !supportsWorkspacePush(session)) throw new Error("Workspace push is not configured for this build.");
  const client = new FieldTrackMobileApiClient({
    baseUrl: session.baseUrl, orgId: session.activeOrgId, authToken: session.accessToken,
  });
  if (!enabled) {
    const stored = await SecureStore.getItemAsync(key);
    if (stored) {
      const registration = JSON.parse(stored) as { token: string; orgId: string; userId: string };
      if (registration.userId !== session.user.id) return;
      const registeredClient = new FieldTrackMobileApiClient({
        baseUrl: session.baseUrl, orgId: registration.orgId, authToken: session.accessToken,
      });
      await registeredClient.updatePushDevice(registration.token, false);
      await SecureStore.deleteItemAsync(key);
    }
    return;
  }
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("workspace", {
      name: "Workspace updates", importance: Notifications.AndroidImportance.HIGH,
    });
  }
  const existingPermission = await Notifications.getPermissionsAsync();
  if (!existingPermission.granted && !(await Notifications.requestPermissionsAsync()).granted) {
    throw new Error("Allow notifications in device settings to receive workspace updates.");
  }
  const { data: token } = await Notifications.getExpoPushTokenAsync({
    projectId: appConfig.expo.extra.eas.projectId,
  });
  const previous = await SecureStore.getItemAsync(key);
  if (previous) {
    const registration = JSON.parse(previous) as { token: string; orgId: string; userId: string };
    if (registration.userId === session.user.id && registration.token !== token) {
      const oldClient = new FieldTrackMobileApiClient({
        baseUrl: session.baseUrl, orgId: registration.orgId, authToken: session.accessToken,
      });
      await oldClient.updatePushDevice(registration.token, false);
    }
  }
  // Persist first so a request whose response is lost can still be revoked.
  await SecureStore.setItemAsync(key, JSON.stringify({ token, orgId: session.activeOrgId, userId: session.user.id }));
  await client.updatePushDevice(token, true);
}
