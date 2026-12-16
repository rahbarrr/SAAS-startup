import { afterEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/jobs/trip-notifications/route";
const admin = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createAdminServerSupabaseClient: admin }));
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
const request = (secret: string) =>
  new Request("https://example.test/api/jobs/trip-notifications", {
    method: "POST",
    headers: { authorization: "Bearer " + secret },
  });
it("keeps the queue private and leaves events pending until Expo is configured", async () => {
  vi.stubEnv("CRON_SECRET", "test");
  vi.stubEnv("EXPO_PUSH_ACCESS_TOKEN", "");
  expect((await POST(request("invalid"))).status).toBe(401);
  expect((await POST(request("test"))).status).toBe(503);
  expect(admin).not.toHaveBeenCalled();
});
it("acknowledges accepted Expo tickets and retains retryable ticket errors", async () => {
  vi.stubEnv("CRON_SECRET", "test");
  vi.stubEnv("EXPO_PUSH_ACCESS_TOKEN", "fixture");
  const eq = vi.fn().mockReturnThis();
  const db = {
    rpc: vi.fn().mockResolvedValue({
      data: ["first", "second"].map((device_token) => ({
        device_token,
        event_id: "evt",
        attempts: 1,
      })),
    }),
    from: vi.fn().mockReturnValue({ update: () => ({ eq }) }),
  };
  admin.mockReturnValue(db);
  const send = vi.fn().mockResolvedValue(
    Response.json({
      data: [
        { status: "ok", id: "ticket" },
        { status: "error", details: { error: "MessageRateExceeded" } },
      ],
    })
  );
  vi.stubGlobal("fetch", send);
  expect(await (await POST(request("test"))).json()).toEqual({ accepted: 1 });
  expect(eq.mock.calls).toEqual([
    ["event_id", "evt"],
    ["device_token", "first"],
    ["attempts", 1],
  ]);
  expect(db.from).toHaveBeenCalledTimes(1);
});

it("checks accepted tickets without resending the notification", async () => {
  vi.stubEnv("CRON_SECRET", "test");
  vi.stubEnv("EXPO_PUSH_ACCESS_TOKEN", "fixture");
  const eq = vi.fn().mockReturnThis();
  admin.mockReturnValue({
    rpc: vi.fn().mockResolvedValue({
      data: [{ ticket_id: "a", event_id: "event", device_token: "device" }],
    }),
    from: () => ({ delete: () => ({ eq }) }),
  });
  const lookup = vi
    .fn()
    .mockResolvedValue(Response.json({ data: { a: { status: "ok" } } }));
  vi.stubGlobal("fetch", lookup);
  expect(await (await POST(request("test"))).json()).toEqual({ accepted: 0 });
  expect(lookup).toHaveBeenCalledTimes(1);
  expect(lookup).toHaveBeenCalledWith(
    expect.stringContaining("/getReceipts"),
    expect.any(Object)
  );
  expect(eq).toHaveBeenCalledWith("ticket_id", "a");
});

it("sends newly claimed events even when receipt lookup is down", async () => {
  vi.stubEnv("CRON_SECRET", "test");
  vi.stubEnv("EXPO_PUSH_ACCESS_TOKEN", "fixture");
  const eq = vi.fn().mockReturnThis();
  admin.mockReturnValue({
    rpc: vi.fn().mockResolvedValue({
      data: [
        { ticket_id: "pending", event_id: "older", device_token: "a" },
        { ticket_id: null, event_id: "new", device_token: "b", attempts: 1 },
      ],
    }),
    from: () => ({ update: () => ({ eq }) }),
  });
  const provider = vi.fn(async (url: string) =>
    url.endsWith("getReceipts")
      ? new Response(null, { status: 503 })
      : Response.json({ data: [{ status: "ok", id: "new-ticket" }] })
  );
  vi.stubGlobal("fetch", provider);
  expect((await POST(request("test"))).status).toBe(503);
  expect(provider).toHaveBeenCalledTimes(2);
  expect(eq).toHaveBeenCalledWith("event_id", "new");
});

it("revokes only the claimed registration on invalid Expo tickets and receipts", async () => {
  vi.stubEnv("CRON_SECRET", "test");
  vi.stubEnv("EXPO_PUSH_ACCESS_TOKEN", "fixture");
  const items = [
    { event_id: "old", device_token: "device-a", attempts: 2, ticket_id: "receipt" },
    { event_id: "new", device_token: "device-b", attempts: 1, ticket_id: null },
  ];
  const rpc = vi
    .fn()
    .mockResolvedValueOnce({ data: items })
    .mockResolvedValue({ error: null });
  const from = vi.fn();
  admin.mockReturnValue({ rpc, from });
  const invalid = { status: "error", details: { error: "DeviceNotRegistered" } };
  vi.stubGlobal("fetch", async (url: string) =>
    Response.json({
      data: url.endsWith("getReceipts") ? { receipt: invalid } : [invalid],
    })
  );
  expect(await (await POST(request("test"))).json()).toEqual({ accepted: 0 });
  expect(rpc).toHaveBeenCalledTimes(3);
  for (const item of items) {
    expect(rpc).toHaveBeenCalledWith("revoke_invalid_trip_push_device", {
      p_event_id: item.event_id,
      p_device_token: item.device_token,
      p_attempts: item.attempts,
      p_ticket_id: item.ticket_id,
    });
  }
  expect(from).not.toHaveBeenCalled();
});

it("reports a failed revocation without losing a later accepted ticket", async () => {
  vi.stubEnv("CRON_SECRET", "test");
  vi.stubEnv("EXPO_PUSH_ACCESS_TOKEN", "fixture");
  const eq = vi.fn().mockReturnThis();
  admin.mockReturnValue({
    rpc: vi
      .fn()
      .mockResolvedValueOnce({
        data: ["invalid", "valid"].map((device_token) => ({
          device_token,
          event_id: "event",
          attempts: 1,
          ticket_id: null,
        })),
      })
      .mockResolvedValueOnce({ error: { message: "backend fault" } }),
    from: () => ({ update: () => ({ eq }) }),
  });
  vi.stubGlobal("fetch", async () =>
    Response.json({
      data: [
        { status: "error", details: { error: "DeviceNotRegistered" } },
        { status: "ok", id: "accepted" },
      ],
    })
  );
  const response = await POST(request("test"));
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "Device cleanup failed" });
  expect(eq).toHaveBeenCalledWith("device_token", "valid");
});
