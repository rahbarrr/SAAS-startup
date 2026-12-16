import { describe, expect, it, vi } from "vitest";
import { FieldTrackMobileApiClient } from "../services/api";
import { mobileThemes } from "../theme";

vi.mock("react-native", () => ({ useColorScheme: vi.fn() }));
vi.mock("expo-secure-store", () => ({}));

const client = new FieldTrackMobileApiClient({
  baseUrl: "https://fieldtrack.example",
  authToken: "qa-session",
  orgId: "active-org",
});

function requestAt<T>(requests: T[], index: number) {
  const request = requests[index];
  if (!request) throw new Error("Expected request " + index);
  return request;
}

function luminance(hex: string) {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error("Expected a six-digit hex color");
  function channel(start: number) {
    const srgb = parseInt(hex.slice(start, start + 2), 16) / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  }
  return channel(1) * 0.2126 + channel(3) * 0.7152 + channel(5) * 0.0722;
}

describe("Android workspace redesign", () => {
  it.each(Object.entries(mobileThemes))(
    "%s theme text pairs meet 4.5:1",
    (_name, { colors }) => {
      const pairs = [
        [colors.textPrimary, colors.canvasBg],
        [colors.textSecondary, colors.canvasBg],
        [colors.textMuted, colors.surfaceCard],
        [colors.textMuted, colors.canvasBg],
        [colors.link, colors.primarySoft],
        [colors.textSecondary, colors.primarySoft],
        [colors.onPrimary, colors.primary],
        [colors.emeraldText, colors.emeraldSoft],
        [colors.warningText, colors.warningSoft],
        [colors.dangerText, colors.dangerSoft],
      ] as const;
      for (const [foreground, background] of pairs) {
        const values = [luminance(foreground), luminance(background)];
        const darker = Math.min(...values);
        const lighter = Math.max(...values);
        expect(
          (lighter + 0.05) / (darker + 0.05),
          `${foreground} on ${background}`
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  );

  it("uses the existing authenticated approvals, reports and store search routes", async () => {
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(
        async () =>
          new Response(
            JSON.stringify({ data: [], meta: { pagination: { nextCursor: "next" } } })
          )
      );
    expect(
      (await client.listApprovalsPage({ cursor: "first", search: "north + market" }))
        .nextCursor
    ).toBe("next");
    await client.getOperationsReport("7d");
    await client.listStoresPage("second", 30, "market & point");
    const urls = fetcher.mock.calls.map(([url, options]) => {
      expect(options?.headers).toMatchObject({ Authorization: "Bearer qa-session" });
      return new URL(String(url));
    });
    expect(urls.map(({ pathname }) => pathname)).toEqual([
      "/api/orgs/active-org/approvals",
      "/api/orgs/active-org/reports",
      "/api/orgs/active-org/stores",
    ]);
    expect(Object.fromEntries(requestAt(urls, 0).searchParams)).toMatchObject({
      status: "submitted",
      excludeOwnTrips: "true",
      cursor: "first",
      search: "north + market",
    });
    expect(requestAt(urls, 1).searchParams.get("range")).toBe("7d");
    expect(Object.fromEntries(requestAt(urls, 2).searchParams)).toMatchObject({
      cursor: "second",
      search: "market & point",
    });
  });
  it("checks the workspace on briefing reads and propagates denied access", async () => {
    const { signal } = new AbortController();
    const briefing = {
      orgId: "active-org",
      metrics: {},
      dataCompleteness: {},
      recommendedActions: [],
      criticalExceptions: [],
      workloadImbalances: [],
    };
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ data: briefing }))
      .mockResolvedValueOnce(Response.json({ data: { ...briefing, orgId: "other-org" } }))
      .mockResolvedValueOnce(Response.json({ error: {} }, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ data: { orgId: "active-org" } }));
    await expect(client.getDailyBriefing(signal)).resolves.toEqual(briefing);
    expect(fetcher).toHaveBeenCalledWith(
      "https://fieldtrack.example/api/orgs/active-org/ai/briefing",
      expect.objectContaining({
        method: "GET",
        signal,
        headers: expect.objectContaining({ Authorization: "Bearer qa-session" }),
      })
    );
    await expect(client.getDailyBriefing(signal)).rejects.toMatchObject({ status: 403 });
    await expect(client.getDailyBriefing(signal)).rejects.toMatchObject({ status: 401 });
    await expect(client.getDailyBriefing(signal)).rejects.toThrow("Incomplete briefing");
  });

  it("requires a matching audit acknowledgement for each briefing decision", async () => {
    const decision = { actionId: "review-visit", status: "dismissed" } as const;
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ data: { ...decision, actionId: "other" } }))
      .mockResolvedValueOnce(Response.json({ data: { ...decision, status: "accepted" } }))
      .mockResolvedValueOnce(Response.json({ data: decision }));
    const submit = () => client.reviewBriefingAction(decision.actionId, decision.status);
    await expect(submit()).rejects.toThrow("not confirmed");
    await expect(submit()).rejects.toThrow("not confirmed");
    await expect(submit()).resolves.toBeUndefined();
    expect(fetcher).toHaveBeenCalledWith(
      "https://fieldtrack.example/api/orgs/active-org/ai/briefing/action",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify(decision),
        headers: expect.objectContaining({ Authorization: "Bearer qa-session" }),
      })
    );
  });

  it("keeps the in-progress filter on team searches and paginated results", async () => {
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        Response.json({ data: [], meta: { pagination: { nextCursor: "page3" } } })
      );
    const params = { status: "in_progress", search: "Market & Co", cursor: "page+2" };
    expect((await client.listTripsPage({ ...params, includeOwnerName: true })).nextCursor).toBe("page3");
    const url = new URL(String(fetcher.mock.calls[0]?.[0]));
    expect(url.pathname).toBe("/api/orgs/active-org/trips");
    expect(Object.fromEntries(url.searchParams)).toEqual({ ...params, limit: "50", includeOwnerName: "1" });
  });

  it("requests store names only for visit history, preserving the active visit query", async () => {
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ data: [{ storeName: "Market" }] }))
      .mockResolvedValueOnce(Response.json({ data: [] }));
    expect((await client.listVisitsPage("employee")).items[0]?.storeName).toBe("Market");
    await client.listVisits("employee", "in_progress");
    const urls = fetcher.mock.calls.map(([url]) => new URL(String(url)).searchParams);
    expect(requestAt(urls, 0).get("include")).toBe("store");
    expect(requestAt(urls, 1).has("include")).toBe(false);
    expect(requestAt(urls, 1).get("status")).toBe("in_progress");
  });

  it("lets a superseded store search cancel its HTTP request", async () => {
    const request = new AbortController();
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (_url, options) => {
        options?.signal?.throwIfAborted();
        return new Response(JSON.stringify({ data: [] }));
      });
    request.abort();
    await expect(
      client.listStoresPage(undefined, 30, "market", request.signal)
    ).rejects.toThrow();
    expect(fetcher.mock.calls[0]?.[1]?.signal).toBe(request.signal);
  });
});
