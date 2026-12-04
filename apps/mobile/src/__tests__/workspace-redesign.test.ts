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

function luminance(hex: string) {
  const channels = hex
    .slice(1)
    .match(/../g)!
    .map((value) => {
      const srgb = parseInt(value, 16) / 255;
      return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
    });
  return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722;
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
        const [darker, lighter] = [luminance(foreground), luminance(background)].sort(
          (a, b) => a - b
        );
        expect(
          (lighter! + 0.05) / (darker! + 0.05),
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
    expect(Object.fromEntries(urls[0]!.searchParams)).toMatchObject({
      status: "submitted",
      excludeOwnTrips: "true",
      cursor: "first",
      search: "north + market",
    });
    expect(urls[1]!.searchParams.get("range")).toBe("7d");
    expect(Object.fromEntries(urls[2]!.searchParams)).toMatchObject({
      cursor: "second",
      search: "market & point",
    });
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
