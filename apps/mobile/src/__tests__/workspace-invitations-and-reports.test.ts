import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FieldTrackMobileApiClient } from "../services/api";
import { invitationToken, MobileAuthService } from "../services/auth";
import {
  clearOperationsReports,
  createDirectoryScope,
  operationsReportKey,
} from "../services/storeDirectoryCache";
import type { MobileAuthSession } from "../types";

const database = vi.hoisted(() => ({ execAsync: vi.fn(), runAsync: vi.fn() }));
vi.mock("expo-sqlite", () => ({ openDatabaseAsync: async () => database }));
vi.mock("expo-secure-store", () => ({
  setItemAsync: vi.fn(),
  deleteItemAsync: vi.fn(),
  getItemAsync: vi.fn(),
}));

const baseUrl = "https://fieldtrack.example";
const token = "sample_token-for-invitation-42";
const client = new FieldTrackMobileApiClient({
  baseUrl,
  orgId: "current",
  authToken: "session",
});
const original: MobileAuthSession = {
  baseUrl,
  accessToken: "session",
  activeOrgId: "current",
  activeTripId: "trip",
  user: { id: "user", email: "person@example.invalid" },
  organizations: [
    {
      organization: { id: "current", name: "Current", slug: "current", status: "active" },
      status: "active",
      role: "manager",
    },
  ],
};
const joined = {
  organization: { id: "new", name: "New" },
  role: "field_employee",
  status: "active",
};
const fetcher = vi.fn();

beforeEach(async () => {
  await MobileAuthService.saveSession(original);
  fetcher.mockReset();
  vi.stubGlobal("fetch", fetcher);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("workspace invitations", () => {
  it("accepts raw codes and the three official same-server invitation links", () => {
    for (const input of [
      ` ${token} `,
      `${baseUrl}/signup?invite_token=${token}`,
      `${baseUrl}/invite/${token}`,
      `${baseUrl}/onboarding?token=${token}`,
    ])
      expect(invitationToken(input, baseUrl)).toBe(token);
  });

  it("rejects malformed, untrusted or ambiguous links before making any request", async () => {
    for (const input of [
      "too_short",
      "a".repeat(257),
      `http://fieldtrack.example/invite/${token}`,
      `https://evil.example/invite/${token}`,
      `https://person@fieldtrack.example/invite/${token}`,
      `${baseUrl}/login?invite_token=${token}`,
      `${baseUrl}/signup?invite_token=${token}&invite_token=${token}`,
    ])
      await expect(client.acceptInvitation({ token: input })).rejects.toThrow(
        /invitation link or token/
      );
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("retries the membership read and keeps the existing workspace and trip", async () => {
    fetcher
      .mockResolvedValueOnce(
        Response.json({ data: { orgId: "new", role: "field_employee" } })
      )
      .mockResolvedValueOnce(Response.json({ data: original.organizations }))
      .mockResolvedValueOnce(
        Response.json({ data: [joined, ...original.organizations] })
      );
    const accepted = await client.acceptInvitation({
      token: `${baseUrl}/signup?invite_token=${token}`,
    });
    expect(fetcher).toHaveBeenCalledWith(
      `${baseUrl}/api/invitations/accept`,
      expect.objectContaining({
        body: JSON.stringify({ token }),
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer session" }),
      })
    );
    await expect(
      MobileAuthService.refreshOrganizations(original, accepted.orgId)
    ).rejects.toThrow(/not available/);
    const refreshed = await MobileAuthService.refreshOrganizations(
      original,
      accepted.orgId
    );
    expect(refreshed?.organizations.map(({ organization }) => organization.id)).toEqual([
      "new",
      "current",
    ]);
    expect(refreshed).toMatchObject({ activeOrgId: "current", activeTripId: "trip" });
    expect(fetcher.mock.calls.map(([, init]) => init.method)).toEqual([
      "POST",
      "GET",
      "GET",
    ]);
  });

  it("does not overwrite a new account after the previous invitation request", async () => {
    await MobileAuthService.saveSession({
      ...original,
      user: { ...original.user, id: "other" },
    });
    fetcher.mockResolvedValueOnce(Response.json({ data: [joined] }));
    await expect(
      MobileAuthService.refreshOrganizations(original, "new")
    ).resolves.toBeNull();
    expect((await MobileAuthService.getSavedSession())?.user.id).toBe("other");
  });
});

describe("management report territories", () => {
  it("encodes the territory separately from the date range and keeps only report summaries", async () => {
    const territory = "North & South + 1";
    const territorySummary = [
      {
        territory,
        storeCount: 3,
        visitedStores: 2,
        scheduledVisits: 4,
        completedVisits: 3,
        coveragePercentage: 67,
      },
    ];
    fetcher
      .mockResolvedValueOnce(
        Response.json({
          data: { territorySummary, repPerformance: [{ name: "private" }] },
        })
      )
      .mockResolvedValueOnce(Response.json({ data: { territorySummary } }));
    const report = await client.getOperationsReport("30d", territory);
    expect(report.territorySummary).toEqual(territorySummary);
    expect(report).not.toHaveProperty("repPerformance");
    const url = new URL(fetcher.mock.calls[0]?.[0] ?? "");
    expect(url.pathname).toBe("/api/orgs/current/reports");
    expect(Object.fromEntries(url.searchParams)).toEqual({ range: "30d", territory });
    await client.getOperationsReport("7d", "");
    expect(fetcher.mock.calls[1]?.[0]).toBe(
      `${baseUrl}/api/orgs/current/reports?range=7d`
    );
  });

  it("isolates filter snapshots and evicts all report ranges for one denied workspace", async () => {
    const scope = createDirectoryScope(baseUrl, "current", "user");
    const keys = [
      operationsReportKey(false, "7d", ""),
      operationsReportKey(false, "7d", "North"),
      operationsReportKey(false, "7d", "South"),
      operationsReportKey(true, "7d", "North"),
      operationsReportKey(false, "30d", "North"),
    ];
    expect(new Set(keys).size).toBe(keys.length);
    await clearOperationsReports(scope);
    expect(database.runAsync).toHaveBeenCalledWith(
      "DELETE FROM workspace_read_cache WHERE scope = ? AND resource LIKE 'report:%'",
      scope.key
    );
  });
});
