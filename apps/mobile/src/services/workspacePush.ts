import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import appConfig from "../../app.json";
import { FieldTrackMobileApiClient } from "./api";
import type { MobileAuthSession } from "../types";

const key = "fieldtrack_workspace_push_device";
let pendingUpdate: Promise<void> = Promise.resolve();

function queueUpdate(update: () => Promise<void>) {
  const result = pendingUpdate.then(update);
  pendingUpdate = result.catch(() => {});
  return result;
}

async function readRegistration() {
  const stored = await SecureStore.getItemAsync(key);
  if (!stored) return null;
  try {
    const value: unknown = JSON.parse(stored);
    if (
      value && typeof value === "object" &&
      "token" in value && typeof value.token === "string" &&
      "orgId" in value && typeof value.orgId === "string" &&
      "userId" in value && typeof value.userId === "string"
    ) {
      return { token: value.token, orgId: value.orgId, userId: value.userId };
    }
  } catch {
    return null;
  }
  return null;
}

function pushClient(session: MobileAuthSession, orgId: string) {
  return new FieldTrackMobileApiClient({
    baseUrl: session.baseUrl, orgId, authToken: session.accessToken,
  });
}

async function registerToken(
  session: MobileAuthSession,
  orgId: string,
  previous: Awaited<ReturnType<typeof readRegistration>>,
  devicePushToken?: Notifications.DevicePushToken,
) {
  const { data: token } = await Notifications.getExpoPushTokenAsync({
    projectId: appConfig.expo.extra.eas.projectId,
    devicePushToken,
  });
  if (previous?.userId === session.user.id && previous.orgId === orgId && previous.token !== token) {
    await pushClient(session, orgId).updatePushDevice(previous.token, false);
  }
  // Keep the token available for revocation even if the PUT response is lost.
  await SecureStore.setItemAsync(key, JSON.stringify({ token, orgId, userId: session.user.id }));
  await pushClient(session, orgId).updatePushDevice(token, true);
}

function pushEnabledForServer(baseUrl: string) {
  return process.env.EXPO_PUBLIC_WORKSPACE_PUSH_ENABLED === "true" &&
    baseUrl.replace(/\/+$/, "") === process.env.EXPO_PUBLIC_API_BASE_URL?.replace(/\/+$/, "");
}

export function supportsWorkspacePush(session: MobileAuthSession) {
  return pushEnabledForServer(session.baseUrl) && !!session.activeOrgId;
}

export function setWorkspacePush(session: MobileAuthSession, enabled: boolean) {
  const orgId = session.activeOrgId;
  if (!supportsWorkspacePush(session) || !orgId) return Promise.resolve();
  return queueUpdate(async () => {
    const registration = await readRegistration();
    if (!enabled) {
      if (registration?.userId !== session.user.id) return;
      await pushClient(session, registration.orgId).updatePushDevice(registration.token, false);
      await SecureStore.deleteItemAsync(key);
      return;
    }
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("workspace", {
        name: "Workspace updates", importance: Notifications.AndroidImportance.DEFAULT,
      });
    }
    if (!(await Notifications.requestPermissionsAsync()).granted) {
      throw new Error("Allow notifications in device settings to receive workspace updates.");
    }
    await registerToken(session, orgId, registration);
  });
}

export async function notifyBlockedSync(scope: string, baseUrl: string) {
  if (!pushEnabledForServer(baseUrl)) return;
  const registration = await readRegistration();
  if (!registration || JSON.stringify([baseUrl, registration.orgId, registration.userId]) !== scope) return;
  if (!(await Notifications.getPermissionsAsync()).granted) return;
  await Notifications.scheduleNotificationAsync({
    identifier: "fieldtrack-sync-attention",
    content: {
      title: "FieldTrack",
      body: "A saved action needs attention. Open Sync to review it.",
      data: { kind: "fieldtrack-sync", scope },
    },
    trigger: Platform.OS === "android" ? { channelId: "workspace" } : null,
  });
}

export function watchWorkspacePushToken(session: MobileAuthSession) {
  const orgId = session.activeOrgId;
  if (!supportsWorkspacePush(session) || !orgId) return;
  let disposed = false;
  const subscription = Notifications.addPushTokenListener((devicePushToken) => {
    void queueUpdate(async () => {
      if (disposed) return;
      const registration = await readRegistration();
      if (registration?.orgId !== orgId || registration.userId !== session.user.id) return;
      if (!(await Notifications.getPermissionsAsync()).granted || disposed) return;
      await registerToken(session, orgId, registration, devicePushToken);
    }).catch(() => {});
  });
  return () => {
    disposed = true;
    subscription.remove();
  };
}
