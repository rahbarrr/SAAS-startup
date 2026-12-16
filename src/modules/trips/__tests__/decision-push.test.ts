import { createClient } from "@supabase/supabase-js";
import { after, NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/orgs/[orgId]/trips/[tripId]/decision/route";
import { notifyTripOwnerOfDecision } from "@/modules/notifications/mobile-push";

const client = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createUserServerSupabaseClient: client }));
vi.mock("@/lib/auth/session", () => ({
  getAuthenticatedUser: async () => ({ id: "reviewer" }),
}));
vi.mock("@/modules/tenancy/authorization", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  resolveTenantContext: async () => ({
    orgId: "org",
    role: "admin",
    user: { id: "reviewer" },
  }),
  requireOrgPermission: vi.fn(),
}));
vi.mock("@/modules/notifications/mobile-push", () => ({
  notifyTripOwnerOfDecision: vi.fn(),
}));
vi.mock("next/server", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  after: vi.fn((task: () => void) => task()),
}));

const current = "decide_submitted_trip_with_push";
const legacy = "decide_submitted_trip";
const submittedAt = "2026-10-22T08:00:00Z";
const tripId = "50000000-0000-4000-8000-000000000002";
const rpc = vi.fn<(name: string, args: Record<string, unknown>) => Response>();

beforeEach(() => {
  vi.stubEnv("EXPO_PUSH_ACCESS_TOKEN", "fixture");
  vi.stubEnv("CRON_SECRET", "test");
  vi.stubEnv("FIELDTRACK_TRIP_PUSH_WORKER_ENABLED", "true");
  rpc.mockReset().mockImplementation(() => Response.json({}));
  client.mockReturnValue(
    createClient("https://supabase.example", "synthetic-public-key", {
      global: {
        fetch: async (input, init) => {
          const url = new URL(String(input));
          if (url.pathname.includes("/rpc/")) {
            return rpc(
              url.pathname.split("/").at(-1) ?? "",
              JSON.parse(String(init?.body))
            );
          }
          if (url.pathname.endsWith("/trips")) {
            return Response.json([
              {
                id: tripId,
                organization_id: "org",
                owner_user_id: "owner",
                submitted_at: submittedAt,
                status: rpc.mock.calls.length ? "approved" : "submitted",
              },
            ]);
          }
          return Response.json([]);
        },
      },
    })
  );
});
afterEach(() => vi.unstubAllEnvs());

function decide() {
  return POST(
    new NextRequest("https://example.test/decision", {
      method: "POST",
      body: JSON.stringify({ decision: "approved" }),
    }),
    { params: Promise.resolve({ orgId: "org", tripId }) }
  );
}

it("queues a decision with the observed submission timestamp without also sending directly", async () => {
  expect((await decide()).status).toBe(200);
  expect(rpc).toHaveBeenCalledExactlyOnceWith(
    current,
    expect.objectContaining({
      p_queue_push: true,
      p_expected_submitted_at: submittedAt,
    })
  );
  expect(after).not.toHaveBeenCalled();
});

it("falls back only when PostgREST cannot find the new decision RPC", async () => {
  rpc.mockReturnValueOnce(
    Response.json(
      {
        code: "PGRST202",
        message: "Could not find the function public." + current,
      },
      { status: 404 }
    )
  );
  expect((await decide()).status).toBe(200);
  expect(rpc.mock.calls.map(([name]) => name)).toEqual([current, legacy]);
  expect(rpc.mock.calls[1]?.[1]).toEqual({
    p_org_id: "org",
    p_trip_id: tripId,
    p_decision: "approved",
    p_note: "Trip marked as approved",
    p_metadata: { stop_count: 0 },
  });
  expect(notifyTripOwnerOfDecision).toHaveBeenCalledExactlyOnceWith("org", "owner");
});

it("keeps direct delivery until the worker has been provisioned", async () => {
  vi.stubEnv("FIELDTRACK_TRIP_PUSH_WORKER_ENABLED", undefined);
  expect((await decide()).status).toBe(200);
  expect(rpc).toHaveBeenCalledExactlyOnceWith(
    current,
    expect.objectContaining({ p_queue_push: false })
  );
  expect(notifyTripOwnerOfDecision).toHaveBeenCalledExactlyOnceWith("org", "owner");
});

it("keeps direct Expo delivery when the job endpoint is disabled", async () => {
  vi.stubEnv("CRON_SECRET", "");
  expect((await decide()).status).toBe(200);
  expect(rpc).toHaveBeenCalledExactlyOnceWith(
    current,
    expect.objectContaining({ p_queue_push: false })
  );
  expect(notifyTripOwnerOfDecision).toHaveBeenCalledExactlyOnceWith("org", "owner");
});

it("skips both push paths without Expo credentials", async () => {
  vi.stubEnv("EXPO_PUSH_ACCESS_TOKEN", " ");
  expect((await decide()).status).toBe(200);
  expect(rpc).toHaveBeenCalledExactlyOnceWith(
    current,
    expect.objectContaining({ p_queue_push: false })
  );
  expect(after).not.toHaveBeenCalled();
});

it.each(["42501", "40001", "PGRST202", "42883", "57014"])(
  "does not replay or notify after an unrelated RPC failure (%s)",
  async (code) => {
    rpc.mockReturnValueOnce(
      Response.json({ code, message: "Other failure" }, { status: 400 })
    );
    expect((await decide()).status).toBe(code === "42501" ? 403 : 409);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(after).not.toHaveBeenCalled();
  }
);
