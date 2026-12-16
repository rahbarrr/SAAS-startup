import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DevicePushToken } from "expo-notifications";
import type { MobileAuthSession } from "../types";

const mocks = vi.hoisted(() => ({
  emit: undefined as ((token: DevicePushToken) => void) | undefined,
  permissions: vi.fn(),
  schedule: vi.fn(),
  remove: vi.fn(),
  expoToken: vi.fn(),
  read: vi.fn(),
  write: vi.fn(),
  clear: vi.fn(),
  update: vi.fn(),
}));
vi.mock("expo-notifications", () => ({
  addPushTokenListener: (listener: (token: DevicePushToken) => void) => {
    mocks.emit = listener;
    return { remove: mocks.remove };
  },
  getPermissionsAsync: mocks.permissions,
  scheduleNotificationAsync: mocks.schedule,
  getExpoPushTokenAsync: mocks.expoToken,
}));
vi.mock("expo-secure-store", () => ({
  getItemAsync: mocks.read,
  setItemAsync: mocks.write,
  deleteItemAsync: mocks.clear,
}));
vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("../services/api", () => ({
  FieldTrackMobileApiClient: class {
    updatePushDevice = mocks.update;
  },
}));

import {
  notifyBlockedSync,
  setWorkspacePush,
  watchWorkspacePushToken,
} from "../services/workspacePush";

const session: MobileAuthSession = {
  baseUrl: "https://fieldtrack.example",
  accessToken: "test-session",
  user: { id: "employee-a", email: "employee-a@example.test" },
  organizations: [],
  activeOrgId: "workspace-a",
};
const deviceToken: DevicePushToken = { type: "android", data: "next-native-token" };
const original = {
  token: "ExpoPushToken[original]",
  userId: "employee-a",
  orgId: "workspace-a",
};
const rotated = { ...original, token: "ExpoPushToken[rotated]" };
let stored: string | null;
let dispose: ReturnType<typeof watchWorkspacePushToken>;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.emit = undefined;
  vi.stubEnv("EXPO_PUBLIC_WORKSPACE_PUSH_ENABLED", "true");
  vi.stubEnv("EXPO_PUBLIC_API_BASE_URL", session.baseUrl);
  stored = JSON.stringify(original);
  mocks.read.mockImplementation(async () => stored);
  mocks.write.mockImplementation(async (_key, value: string) => {
    stored = value;
  });
  mocks.clear.mockImplementation(async () => {
    stored = null;
  });
  mocks.permissions.mockResolvedValue({ granted: true });
  mocks.expoToken.mockResolvedValue({ data: rotated.token });
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  vi.unstubAllEnvs();
});

describe("blocked sync alerts", () => {
  const scope = JSON.stringify([session.baseUrl, original.orgId, original.userId]);

  it("posts a generic workspace notification without request or visit details", async () => {
    await notifyBlockedSync(scope, session.baseUrl);
    expect(mocks.schedule).toHaveBeenCalledWith({
      identifier: "fieldtrack-sync-attention",
      content: {
        title: "FieldTrack",
        body: "A saved action needs attention. Open Sync to review it.",
        data: { kind: "fieldtrack-sync", scope },
      },
      trigger: { channelId: "workspace" },
    });
  });

  it("respects the server, workspace, account, permission and opt-in", async () => {
    await notifyBlockedSync(scope, "https://other.example");
    await notifyBlockedSync(scope.replace("employee-a", "employee-b"), session.baseUrl);
    await notifyBlockedSync(scope.replace("workspace-a", "workspace-b"), session.baseUrl);
    mocks.permissions.mockResolvedValueOnce({ granted: false });
    await notifyBlockedSync(scope, session.baseUrl);
    stored = null;
    await notifyBlockedSync(scope, session.baseUrl);
    expect(mocks.schedule).not.toHaveBeenCalled();
  });
});

describe("workspace notification token rotation", () => {
  it("uses the supplied native token and revokes the rotated registration on disable", async () => {
    dispose = watchWorkspacePushToken(session);
    mocks.emit?.(deviceToken);
    await setWorkspacePush(session, false);

    expect(mocks.expoToken).toHaveBeenCalledWith(
      expect.objectContaining({ devicePushToken: deviceToken })
    );
    expect(mocks.update.mock.calls).toEqual([
      [original.token, false],
      [rotated.token, true],
      [rotated.token, false],
    ]);
    expect(stored).toBeNull();
  });

  it.each([
    null,
    { ...original, userId: "employee-b" },
    { ...original, orgId: "workspace-b" },
  ])(
    "ignores a rotation without an opt-in for this workspace and account (%j)",
    async (registration) => {
      stored = registration && JSON.stringify(registration);
      dispose = watchWorkspacePushToken(session);
      mocks.emit?.(deviceToken);
      await setWorkspacePush(session, false);
      expect(mocks.expoToken).not.toHaveBeenCalled();
      expect(mocks.update.mock.calls.filter(([, enabled]) => enabled)).toEqual([]);
    }
  );

  it("keeps a failed replacement available for revocation", async () => {
    mocks.update
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("Response lost"));
    dispose = watchWorkspacePushToken(session);
    mocks.emit?.(deviceToken);
    await setWorkspacePush(session, false);
    expect(mocks.update).toHaveBeenLastCalledWith(rotated.token, false);
    expect(stored).toBeNull();
  });

  it("drops queued events after unsubscribing", async () => {
    dispose = watchWorkspacePushToken(session);
    mocks.emit?.(deviceToken);
    dispose?.();
    dispose = undefined;
    await setWorkspacePush(session, false);
    expect(mocks.remove).toHaveBeenCalledOnce();
    expect(mocks.update.mock.calls).toEqual([[original.token, false]]);
  });
});
