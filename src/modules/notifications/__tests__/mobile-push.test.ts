import { afterEach, expect, it, vi } from "vitest";
import { notifyTripOwnerOfDecision } from "../mobile-push";

const { admin } = vi.hoisted(() => ({ admin: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createAdminServerSupabaseClient: admin }));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("skips external delivery when the provider is unconfigured", async () => {
  vi.stubEnv("EXPO_PUSH_ACCESS_TOKEN", "");
  await notifyTripOwnerOfDecision("org", "owner");
  expect(admin).not.toHaveBeenCalled();
});

it("sends a generic banner and removes only the expired registration", async () => {
  vi.stubEnv("EXPO_PUSH_ACCESS_TOKEN", "test-token");
  const rows = ["active", "expired"].map((expo_token) => ({
    expo_token,
    registered_at: "date",
  }));
  const lookup = { eq: vi.fn().mockReturnThis(), data: rows };
  const removal = { eq: vi.fn().mockReturnThis() };
  admin.mockReturnValue({
    from: () => ({ select: () => lookup, delete: () => removal }),
  });
  const send = vi.fn().mockResolvedValue(
    Response.json({
      data: [
        { status: "ok", id: "ticket" },
        { status: "error", details: { error: "DeviceNotRegistered" } },
      ],
    })
  );
  vi.stubGlobal("fetch", send);
  await notifyTripOwnerOfDecision("org", "owner");
  expect(lookup.eq.mock.calls).toEqual([
    ["organization_id", "org"],
    ["user_id", "owner"],
    ["organization_members.status", "active"],
    ["organization_members.organizations.status", "active"],
  ]);
  const call = send.mock.calls[0];
  if (!call) throw new Error("Expected a notification dispatch");
  const messages = JSON.parse(call[1].body);
  expect(messages.map((message: { to: string }) => message.to)).toEqual([
    "active",
    "expired",
  ]);
  expect(messages[0].data).toEqual({ kind: "fieldtrack-workspace" });
  expect(removal.eq.mock.calls).toEqual([
    ["expo_token", "expired"],
    ["registered_at", "date"],
    ["organization_id", "org"],
    ["user_id", "owner"],
  ]);
});
