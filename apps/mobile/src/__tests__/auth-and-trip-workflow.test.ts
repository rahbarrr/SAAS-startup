import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  FieldTrackMobileApiClient,
  MobileConnectionError,
  MobileRequestError,
} from "../services/api";
import {
  MOBILE_SESSION_STORAGE_KEY,
  MobileAuthService,
  normalizeApiBaseUrl,
  normalizeOrganizationMemberships,
  resolveDefaultApiBaseUrl,
} from "../services/auth";

let store: Record<string, string> = {};

vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn((key: string) => Promise.resolve(store[key] ?? null)),
  setItemAsync: vi.fn((key: string, val: string) => {
    store[key] = val;
    return Promise.resolve();
  }),
  deleteItemAsync: vi.fn((key: string) => {
    Reflect.deleteProperty(store, key);
    return Promise.resolve();
  }),
}));

describe("production server selection", () => {
  const backend = "https://saas-startup1.vercel.app";
  const session = {
    baseUrl: backend,
    accessToken: "saved-token",
    refreshToken: "saved-refresh",
    user: { id: "employee", email: "employee@example.test" },
    organizations: [],
    activeOrgId: null,
    activeTripId: "trip",
  };

  beforeEach(() => {
    store = {};
    MobileAuthService.resetMemoryCache();
    vi.stubEnv("EXPO_PUBLIC_FIELDTRACK_CHANNEL", "production");
    vi.stubEnv("EXPO_PUBLIC_API_BASE_URL", backend);
    vi.stubGlobal("fetch", vi.fn());
    return () => {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
      MobileAuthService.resetMemoryCache();
    };
  });

  it("restores a valid pre-update session and active trip offline", async () => {
    store[MOBILE_SESSION_STORAGE_KEY] = JSON.stringify({ ...session, baseUrl: backend + "/" });
    expect(await MobileAuthService.refreshSessionIfNeeded()).toEqual(session);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["http://localhost:3000", "https://staging.example.test", backend + ".other.test"])(
    "rejects credentials and cached sessions for %s before sending anything",
    async (baseUrl) => {
      const old = { ...session, baseUrl, expiresAt: 1 };
      store[MOBILE_SESSION_STORAGE_KEY] = JSON.stringify(old);
      expect(resolveDefaultApiBaseUrl({ envBaseUrl: baseUrl })).toBe(backend);
      expect(await MobileAuthService.refreshSessionIfNeeded()).toBeNull();
      await expect(MobileAuthService.saveSession(old)).rejects.toThrow(/configured/);
      await expect(MobileAuthService.refreshOrganizations(old)).rejects.toThrow(/configured/);
      await expect(MobileAuthService.signInWithPassword({
        baseUrl, email: session.user.email, password: "example",
      })).rejects.toThrow(/configured/);
      expect(() => new FieldTrackMobileApiClient({
        baseUrl, orgId: "org", authToken: session.accessToken,
      })).toThrow(/configured/);
      expect(fetch).not.toHaveBeenCalled();
    }
  );
});

describe("FieldTrack Mobile Auth & Trip Loading Workflow", () => {
  beforeEach(async () => {
    store = {};
    MobileAuthService.resetMemoryCache();
    await MobileAuthService.clearSession();
    vi.restoreAllMocks();
  });

  it("uses the assigned workflow routes and preserves an evidence sync conflict", async () => {
    const plan = {
      title: "Assigned field visit",
      purpose: "Check stock",
      startDate: "2026-12-12",
      endDate: "2026-12-12",
      stops: [{ storeId: "store-1", sequenceNumber: 1 }],
    };
    const action = { action: "submit", expectedUpdatedAt: "2026-12-12T08:00:00Z" };
    const fetchTrip = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ data: { id: "trip-1" } }, { status: 201 }))
      .mockResolvedValueOnce(
        Response.json(
          {
            error: { message: "Complete all stops and synchronize their evidence first" },
          },
          { status: 409 }
        )
      );
    vi.stubGlobal("fetch", fetchTrip);
    const client = new FieldTrackMobileApiClient({
      baseUrl: "https://fieldtrack.example",
      orgId: "org-1",
      authToken: "test",
    });
    await expect(client.assignTrip("employee-1", plan)).resolves.toEqual({
      id: "trip-1",
    });
    await expect(client.runAssignedTripAction("trip-1", action)).rejects.toMatchObject({
      status: 409,
      message: "Complete all stops and synchronize their evidence first",
    });
    expect(fetchTrip).toHaveBeenNthCalledWith(
      1,
      "https://fieldtrack.example/api/orgs/org-1/trips/assign",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ employeeId: "employee-1", plan }),
      })
    );
    expect(fetchTrip).toHaveBeenNthCalledWith(
      2,
      "https://fieldtrack.example/api/orgs/org-1/trips/trip-1/lifecycle",
      expect.objectContaining({ method: "POST", body: JSON.stringify(action) })
    );
  });

  it("creates and edits a store through the scoped API and surfaces authorization errors", async () => {
    const input = {
      name: "Market Store",
      addressLine1: "2 Market Road",
      city: "Delhi",
      region: "North",
      countryCode: "IN",
      latitude: 0,
      longitude: 77.21,
    };
    const saved = { id: "test-store", ...input };
    const fetchStore = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ data: saved }, { status: 201 }))
      .mockResolvedValueOnce(
        Response.json({ error: { message: "Store access denied" } }, { status: 403 })
      );
    vi.stubGlobal("fetch", fetchStore);
    const client = new FieldTrackMobileApiClient({
      baseUrl: "https://fieldtrack.example",
      orgId: "org-1",
      authToken: "test",
    });

    await expect(client.saveStore(input)).resolves.toEqual(saved);
    expect(fetchStore).toHaveBeenNthCalledWith(
      1,
      "https://fieldtrack.example/api/orgs/org-1/stores",
      expect.objectContaining({ method: "POST", body: JSON.stringify(input) })
    );
    await expect(client.saveStore(input, saved.id)).rejects.toMatchObject({
      status: 403,
    });
    expect(fetchStore).toHaveBeenNthCalledWith(
      2,
      "https://fieldtrack.example/api/orgs/org-1/stores/test-store",
      expect.objectContaining({ method: "PATCH" })
    );
  });

  it("loads audit summaries with the server cursor and omits record metadata", async () => {
    const event = {
      id: "event-1",
      actionType: "member.role_changed",
      entityType: "member",
      actorRole: "admin",
      createdAt: "2026-12-05T00:00:00Z",
    };
    const fetchAudit = vi.fn().mockResolvedValue(
      Response.json({
        data: {
          items: [{ ...event, reason: "Private note", metadata: { userId: "internal" } }],
          pagination: { nextCursor: "page-2" },
        },
      })
    );
    vi.stubGlobal("fetch", fetchAudit);
    const client = new FieldTrackMobileApiClient({
      baseUrl: "https://fieldtrack.example",
      orgId: "org-1",
      authToken: "test",
    });
    await expect(client.listAuditPage("previous+page")).resolves.toEqual({
      items: [event],
      nextCursor: "page-2",
    });
    expect(fetchAudit).toHaveBeenCalledWith(
      "https://fieldtrack.example/api/orgs/org-1/audit?limit=25&cursor=previous%2Bpage",
      expect.objectContaining({ method: "GET" })
    );
  });

  it("sends membership changes and invitations to the scoped endpoints", async () => {
    const input = { userId: "member", role: "manager" as const, managerUserId: null };
    const fetchTeam = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ data: input }))
      .mockResolvedValueOnce(
        Response.json({ data: { inviteToken: "fixture-token" } }, { status: 201 })
      )
      .mockResolvedValueOnce(
        Response.json({ error: { message: "Forbidden" } }, { status: 403 })
      );
    vi.stubGlobal("fetch", fetchTeam);
    const client = new FieldTrackMobileApiClient({
      baseUrl: "https://fieldtrack.example",
      orgId: "org-1",
      authToken: "test",
    });
    await expect(client.updateTeamMember(input)).resolves.toEqual(input);
    await expect(client.inviteTeamMember("qa@example.test", "manager")).resolves.toEqual({
      inviteToken: "fixture-token",
    });
    await expect(client.updateTeamMember(input)).rejects.toMatchObject({ status: 403 });
    expect(fetchTeam).toHaveBeenNthCalledWith(
      1,
      "https://fieldtrack.example/api/orgs/org-1/members",
      expect.objectContaining({ method: "PATCH", body: JSON.stringify(input) })
    );
    expect(fetchTeam).toHaveBeenNthCalledWith(
      2,
      "https://fieldtrack.example/api/orgs/org-1/invitations",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          email: "qa@example.test",
          role: "manager",
          expiresInHours: 72,
        }),
      })
    );
  });

  it("projects the subscription summary without retaining payment identifiers", async () => {
    const fetchBilling = vi.fn().mockResolvedValue(
      Response.json({
        data: {
          subscription: {
            planTier: "pilot",
            status: "trialing",
            seatCount: 10,
            providerCustomerId: "private",
          },
          usage: { activeAndInvitedMembers: 3, activeStores: 5, monthlyVisits: 9 },
          access: { message: "Trial active" },
        },
      })
    );
    vi.stubGlobal("fetch", fetchBilling);
    const client = new FieldTrackMobileApiClient({
      baseUrl: "https://fieldtrack.example",
      orgId: "org-1",
      authToken: "test",
    });
    await expect(client.getWorkspaceBilling()).resolves.toEqual({
      plan: "pilot",
      status: "trialing",
      seats: 10,
      members: 3,
      stores: 5,
      visits: 9,
      access: "Trial active",
    });
    expect(fetchBilling).toHaveBeenCalledWith(
      "https://fieldtrack.example/api/orgs/org-1/billing",
      expect.objectContaining({ method: "GET" })
    );
  });

  it("requests personal visit totals without an employee identifier", async () => {
    const data = { days: [{ date: "2026-12-05", count: 2 }] };
    const fetchReport = vi.fn().mockResolvedValue(Response.json({ data }));
    vi.stubGlobal("fetch", fetchReport);
    const client = new FieldTrackMobileApiClient({
      baseUrl: "https://fieldtrack.example",
      orgId: "org-1",
      authToken: "test",
    });
    await expect(client.getPersonalVisitReport()).resolves.toEqual(data);
    expect(fetchReport).toHaveBeenCalledWith(
      "https://fieldtrack.example/api/orgs/org-1/reports?scope=personal",
      expect.objectContaining({ method: "GET" })
    );
  });

  it("refreshes the new account independently of an older pending request", async () => {
    const session = {
      baseUrl: "https://fieldtrack.example",
      accessToken: "old-access",
      refreshToken: "old-refresh",
      expiresAt: 1,
      user: { id: "old-user", email: "old@example.com" },
      organizations: [],
      activeOrgId: null,
    };
    let completeOld!: (response: Response) => void;
    const oldResponse = new Promise<Response>((resolve) => {
      completeOld = resolve;
    });
    const fetchRefresh = vi
      .fn()
      .mockReturnValueOnce(oldResponse)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              userId: "new-user",
              accessToken: "updated-access",
              refreshToken: "updated-refresh",
              expiresAt: Math.floor(Date.now() / 1000) + 3600,
            },
          })
        )
      );
    vi.stubGlobal("fetch", fetchRefresh);
    await MobileAuthService.saveSession(session);
    const refreshingOld = MobileAuthService.refreshSessionIfNeeded();
    await vi.waitFor(() => expect(fetchRefresh).toHaveBeenCalledTimes(1));
    await MobileAuthService.saveSession({
      ...session,
      accessToken: "new-access",
      refreshToken: "new-refresh",
      user: { id: "new-user", email: "new@example.com" },
    });
    const refreshingNew = MobileAuthService.refreshSessionIfNeeded();
    completeOld(new Response(null, { status: 401 }));
    await refreshingOld;
    await expect(refreshingNew).resolves.toMatchObject({ accessToken: "updated-access" });
    await expect(MobileAuthService.getSavedSession()).resolves.toMatchObject({
      user: { id: "new-user" },
      refreshToken: "updated-refresh",
    });
  });

  it("shares one refresh for the same expired session and clears it after a 401", async () => {
    await MobileAuthService.saveSession({
      baseUrl: "https://fieldtrack.example",
      accessToken: "expired",
      refreshToken: "revoked",
      expiresAt: 1,
      user: { id: "employee", email: "rep@example.com" },
      organizations: [],
      activeOrgId: null,
    });
    const fetchRefresh = vi.fn().mockResolvedValue(new Response(null, { status: 401 }));
    vi.stubGlobal("fetch", fetchRefresh);
    await expect(
      Promise.all([
        MobileAuthService.refreshSessionIfNeeded(),
        MobileAuthService.refreshSessionIfNeeded(),
      ])
    ).resolves.toEqual([null, null]);
    expect(fetchRefresh).toHaveBeenCalledTimes(1);
    MobileAuthService.resetMemoryCache();
    await expect(MobileAuthService.getSavedSession()).resolves.toBeNull();
  });

  it("preserves search and owner scope when following a trip cursor", async () => {
    const nextCursor = "next/page+token=";
    const fetchTrips = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [{ id: "trip-1" }],
            meta: { pagination: { nextCursor } },
          })
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [{ id: "trip-2" }],
            meta: { pagination: { nextCursor: null } },
          })
        )
      );
    vi.stubGlobal("fetch", fetchTrips);
    const client = new FieldTrackMobileApiClient({
      baseUrl: "https://fieldtrack.example",
      orgId: "org-1",
      authToken: "mobile-token",
    });

    const first = await client.listTripsPage({ ownerUserId: "emp-1", search: "Mumbai" });
    expect(first).toEqual({ items: [{ id: "trip-1" }], nextCursor });
    await expect(
      client.listTripsPage({
        ownerUserId: "emp-1",
        cursor: first.nextCursor ?? undefined,
        search: "Mumbai",
      })
    ).resolves.toEqual({ items: [{ id: "trip-2" }], nextCursor: null });
    const nextUrl = new URL(fetchTrips.mock.calls[1]?.[0] ?? "");
    expect(nextUrl.pathname).toBe("/api/orgs/org-1/trips");
    expect(nextUrl.searchParams.get("ownerUserId")).toBe("emp-1");
    expect(nextUrl.searchParams.get("cursor")).toBe(nextCursor);
    expect(nextUrl.searchParams.get("search")).toBe("Mumbai");
  });

  it("reads opt-in member counts separately from a paginated route list", async () => {
    const summary = { assignedStops: 33, activeRoutes: 0 };
    const fetchTrips = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({
      data: [{ id: "trip-1" }],
      meta: { pagination: { nextCursor: "next" }, assignmentSummary: summary },
    }))).mockResolvedValueOnce(new Response(JSON.stringify({
      data: [], meta: { assignmentSummary: { assignedStops: -1, activeRoutes: 0 } },
    })));
    vi.stubGlobal("fetch", fetchTrips);
    const client = new FieldTrackMobileApiClient({
      baseUrl: "https://fieldtrack.example", orgId: "org-1", authToken: "mobile-token",
    });

    await expect(client.listTripsPage({ ownerUserId: "emp-1", includeAssignmentSummary: true }))
      .resolves.toEqual({ items: [{ id: "trip-1" }], nextCursor: "next", assignmentSummary: summary });
    await expect(client.listTripsPage({ ownerUserId: "emp-1", cursor: "next" }))
      .resolves.toEqual({ items: [], nextCursor: null });
    const firstUrl = new URL(fetchTrips.mock.calls[0]?.[0] ?? "");
    expect(firstUrl.searchParams.get("ownerUserId")).toBe("emp-1");
    expect(firstUrl.searchParams.get("includeAssignmentSummary")).toBe("1");
    expect(new URL(fetchTrips.mock.calls[1]?.[0] ?? "").searchParams.has("includeAssignmentSummary")).toBe(false);
  });

  it("keeps visit history scoped to the employee when following a cursor", async () => {
    const fetchVisits = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [{ id: "visit-2" }],
          meta: { pagination: { nextCursor: "next-page" } },
        })
      )
    );
    vi.stubGlobal("fetch", fetchVisits);
    const client = new FieldTrackMobileApiClient({
      baseUrl: "https://fieldtrack.example",
      orgId: "org-1",
      authToken: "mobile-token",
    });
    await expect(
      client.listVisitsPage("emp-1", { cursor: "visit/page+1" })
    ).resolves.toEqual({ items: [{ id: "visit-2" }], nextCursor: "next-page" });
    const url = new URL(fetchVisits.mock.calls[0]?.[0] ?? "");
    expect(url.pathname).toBe("/api/orgs/org-1/visits");
    expect(url.searchParams.get("employeeUserId")).toBe("emp-1");
    expect(url.searchParams.get("cursor")).toBe("visit/page+1");
  });

  it("uses a workspace-scoped cursor for the trip store picker", async () => {
    const fetchStores = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [{ id: "store-101" }],
          meta: { pagination: { nextCursor: null } },
        })
      )
    );
    vi.stubGlobal("fetch", fetchStores);
    const client = new FieldTrackMobileApiClient({
      baseUrl: "https://fieldtrack.example",
      orgId: "org-1",
      authToken: "mobile-token",
    });
    await expect(client.listStoresPage("page+2")).resolves.toEqual({
      items: [{ id: "store-101" }],
      nextCursor: null,
    });
    const url = new URL(fetchStores.mock.calls[0]?.[0] ?? "");
    expect(url.pathname).toBe("/api/orgs/org-1/stores");
    expect(url.searchParams.get("cursor")).toBe("page+2");
  });

  it("requests a fresh workspace-scoped evidence link and propagates denied access", async () => {
    const signedDownloadUrl = "https://storage.example/authorized-file";
    const fetchEvidence = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: { signedDownloadUrl } }))
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "Forbidden" } }), { status: 403 })
      );
    vi.stubGlobal("fetch", fetchEvidence);
    const client = new FieldTrackMobileApiClient({
      baseUrl: "https://fieldtrack.example",
      orgId: "org-1",
      authToken: "mobile-token",
    });
    await expect(client.getEvidenceLink("visit-1", "file-1")).resolves.toBe(
      signedDownloadUrl
    );
    await expect(client.getEvidenceLink("visit-1", "file-1")).rejects.toMatchObject({
      status: 403,
    });
    expect(fetchEvidence).toHaveBeenCalledWith(
      "https://fieldtrack.example/api/orgs/org-1/visits/visit-1/evidence?evidenceId=file-1",
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: "Bearer mobile-token" }),
      })
    );
  });

  it("requests notification history with the selected filter and page size", async () => {
    const overview = {
      items: [{ auditEventId: "event-1", tripId: "trip-1", isRead: true }],
      totalCount: 25,
      unreadCount: 3,
    };
    const fetchInbox = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ data: overview })));
    vi.stubGlobal("fetch", fetchInbox);
    const client = new FieldTrackMobileApiClient({
      baseUrl: "https://fieldtrack.example",
      orgId: "org-1",
      authToken: "mobile-token",
    });
    await expect(
      client.listNotifications({ onlyUnread: false, limit: 20 })
    ).resolves.toEqual(overview);
    const url = new URL(fetchInbox.mock.calls[0]?.[0] ?? "");
    expect(url.pathname).toBe("/api/orgs/org-1/notifications");
    expect(url.searchParams.get("onlyUnread")).toBe("false");
    expect(url.searchParams.get("limit")).toBe("20");
  });

  it("loads a notification trip through the workspace API and preserves a denial", async () => {
    const fetchTrip = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: { message: "This trip is outside your assigned team." },
        }),
        { status: 403 }
      )
    );
    vi.stubGlobal("fetch", fetchTrip);
    const client = new FieldTrackMobileApiClient({
      baseUrl: "https://fieldtrack.example",
      orgId: "org-1",
      authToken: "mobile-token",
    });
    await expect(client.getTripReview("trip-1")).rejects.toMatchObject({ status: 403 });
    expect(fetchTrip).toHaveBeenCalledWith(
      "https://fieldtrack.example/api/orgs/org-1/trips/trip-1?include=execution",
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: "Bearer mobile-token" }),
      })
    );
  });

  it("loads dashboard totals for the selected workspace and propagates rejected access", async () => {
    const metrics = {
      tripsAwaitingApproval: 2,
      completedVisits: 8,
      pendingVisits: 4,
      exceptionsRequiringAttention: 1,
    };
    const fetchDashboard = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { metrics } })))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "Insufficient role" } }), {
          status: 403,
        })
      );
    vi.stubGlobal("fetch", fetchDashboard);
    const client = new FieldTrackMobileApiClient({
      baseUrl: "https://fieldtrack.example",
      orgId: "org-1",
      authToken: "mobile-token",
    });

    await expect(client.getDashboardMetrics()).resolves.toEqual(metrics);
    await expect(client.getDashboardMetrics()).rejects.toMatchObject({ status: 403 });
    expect(fetchDashboard).toHaveBeenCalledWith(
      "https://fieldtrack.example/api/orgs/org-1/dashboard?limit=1&mobile=1",
      expect.objectContaining({
        method: "GET",
        headers: expect.objectContaining({ Authorization: "Bearer mobile-token" }),
      })
    );
  });

  it("derives LAN API base URL from Metro scriptURL or explicit env var", () => {
    expect(
      resolveDefaultApiBaseUrl({
        envBaseUrl: "",
        metroScriptUrl:
          "http://192.168.43.142:8081/index.bundle?platform=android&dev=true",
      })
    ).toBe("http://192.168.43.142:3000");

    expect(
      resolveDefaultApiBaseUrl({
        envBaseUrl: "https://fieldtrack-preview.vercel.app/",
        metroScriptUrl: "http://192.168.43.142:8081/index.bundle",
      })
    ).toBe("https://fieldtrack-preview.vercel.app");

    expect(
      resolveDefaultApiBaseUrl({
        envBaseUrl: "",
        metroScriptUrl: "http://localhost:8081/index.bundle",
      })
    ).toBe("http://localhost:3000");

    expect(normalizeApiBaseUrl(" http://192.168.43.142:3000/ ")).toBe(
      "http://192.168.43.142:3000"
    );
    expect(() => normalizeApiBaseUrl("invalid-url")).toThrow(
      /Server URL must start with http:\/\/ or https:\/\//
    );
  });

  it("signs in via POST /api/auth/login, persists session in SecureStore, and survives cold restart", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          accessToken: "jwt_mobile_token_123",
          refreshToken: "refresh_123",
          expiresAt: 1999999999,
          user: {
            id: "emp-1",
            email: "rahul@fieldtrack.io",
          },
          organizations: [
            {
              organization: {
                id: "org-1",
                name: "Apex Retail Corp",
                slug: "apex-retail",
                status: "active",
              },
              membership: {
                id: "mem-1",
                orgId: "org-1",
                userId: "emp-1",
                role: "field_employee",
                status: "active",
              },
            },
          ],
        },
        error: null,
      }),
    });
    vi.stubGlobal("fetch", mockFetch);

    const session = await MobileAuthService.signInWithPassword({
      baseUrl: "http://192.168.43.142:3000/",
      email: "rahul@fieldtrack.io",
      password: "Password123!",
    });

    expect(mockFetch).toHaveBeenCalledWith(
      "http://192.168.43.142:3000/api/auth/login",
      expect.objectContaining({
        method: "POST",
      })
    );
    expect(session.accessToken).toBe("jwt_mobile_token_123");
    expect(session.user.email).toBe("rahul@fieldtrack.io");
    expect(session.activeOrgId).toBe("org-1");

    // Simulate cold restart
    MobileAuthService.resetMemoryCache();
    const restored = await MobileAuthService.getSavedSession();
    expect(restored?.accessToken).toBe("jwt_mobile_token_123");
    expect(restored?.activeOrgId).toBe("org-1");

    await MobileAuthService.updateActiveSelection({ activeTripId: "trip-99" });
    MobileAuthService.resetMemoryCache();
    expect((await MobileAuthService.getSavedSession())?.activeTripId).toBe("trip-99");

    await MobileAuthService.clearSession();
    expect(await MobileAuthService.getSavedSession()).toBeNull();
  });

  it("surfaces real authentication and network errors without faking sign-in", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({
        data: null,
        error: {
          code: "AUTH_INVALID_CREDENTIALS",
          message:
            "Invalid email or password. Please check your credentials and try again.",
        },
      }),
    });
    vi.stubGlobal("fetch", mockFetch);

    await expect(
      MobileAuthService.signInWithPassword({
        baseUrl: "http://192.168.43.142:3000",
        email: "rahul@fieldtrack.io",
        password: "wrong",
      })
    ).rejects.toThrow(/Invalid email or password/);

    expect(await MobileAuthService.getSavedSession()).toBeNull();
  });

  it("loads authorized trips and hydrates trip stops with store coordinates", async () => {
    const mockFetch = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes("/api/orgs/org-1/trips?")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              {
                id: "trip-1",
                orgId: "org-1",
                ownerUserId: "emp-1",
                title: "Mumbai Retail Audit",
                startDate: "2026-10-28",
                endDate: "2026-10-29",
                purpose: "Monthly store merchandising audit",
                status: "approved",
              },
            ],
            error: null,
          }),
        };
      }
      if (url.endsWith("/api/orgs/org-1/trips/trip-1?include=execution")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              trip: {
                id: "trip-1",
                orgId: "org-1",
                ownerUserId: "emp-1",
                title: "Mumbai Retail Audit",
                startDate: "2026-10-28",
                endDate: "2026-10-29",
                purpose: "Monthly store merchandising audit",
                status: "approved",
              },
              stops: [
                {
                  id: "stop-2",
                  storeId: "store-b",
                  sequenceNumber: 2,
                  status: "planned",
                },
                {
                  id: "stop-1",
                  storeId: "store-a",
                  sequenceNumber: 1,
                  status: "planned",
                },
              ],
            },
            error: null,
          }),
        };
      }
      if (url.includes("/api/orgs/org-1/stores")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              {
                id: "store-a",
                name: "Store A — Bandra",
                addressLine1: "10 Linking Rd",
                city: "Mumbai",
                latitude: 19.0596,
                longitude: 72.8295,
              },
              {
                id: "store-b",
                name: "Store B — Andheri",
                addressLine1: "42 SV Rd",
                city: "Mumbai",
                latitude: 19.1136,
                longitude: 72.8697,
              },
            ],
            error: null,
          }),
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal("fetch", mockFetch);

    const apiClient = new FieldTrackMobileApiClient({
      baseUrl: "http://192.168.43.142:3000",
      authToken: "jwt_mobile_token_123",
      orgId: "org-1",
    });

    const summaries = await apiClient.listTrips({ ownerUserId: "emp-1" });
    expect(summaries).toHaveLength(1);
    expect(summaries[0]?.title).toBe("Mumbai Retail Audit");

    const executableTrip = await apiClient.getExecutableTrip("trip-1");
    expect(executableTrip.id).toBe("trip-1");
    expect(executableTrip.stops).toHaveLength(2);
    // Sorted by sequenceNumber ascending
    expect(executableTrip.stops[0]?.id).toBe("stop-1");
    expect(executableTrip.stops[0]?.storeName).toBe("Store A — Bandra");
    expect(executableTrip.stops[0]?.latitude).toBe(19.0596);
    expect(executableTrip.stops[0]?.longitude).toBe(72.8295);
    expect(executableTrip.stops[1]?.id).toBe("stop-2");
    expect(executableTrip.stops[1]?.storeName).toBe("Store B — Andheri");
  });

  it("normalizes nested UserOrganizationSummary payloads and refreshes workspaces via GET /api/orgs", async () => {
    const nestedPayload = [
      {
        organization: {
          id: "org-nested-1",
          name: "Metro Field Ops",
          slug: "metro-field-ops",
          status: "active",
        },
        membership: {
          id: "mem-nested-1",
          orgId: "org-nested-1",
          userId: "emp-1",
          role: "admin",
          status: "active",
        },
      },
      {
        organization: {
          id: "org-suspended",
          name: "Suspended Org",
          slug: "suspended-org",
          status: "suspended",
        },
        membership: {
          id: "mem-2",
          orgId: "org-suspended",
          userId: "emp-1",
          role: "admin",
          status: "active",
        },
      },
      {
        organization: {
          id: "org-deactivated-member",
          name: "Active Org",
          slug: "active-org",
          status: "active",
        },
        membership: {
          id: "mem-3",
          orgId: "org-deactivated-member",
          userId: "emp-1",
          role: "field_employee",
          status: "deactivated",
        },
      },
    ];

    const normalized = normalizeOrganizationMemberships(nestedPayload);
    expect(normalized).toHaveLength(1);
    expect(normalized[0]?.organization.id).toBe("org-nested-1");
    expect(normalized[0]?.role).toBe("admin");
    expect(normalized[0]?.status).toBe("active");

    // Save a session with 0 organizations and verify refreshOrganizations self-heals it
    await MobileAuthService.saveSession({
      baseUrl: "http://192.168.43.142:3000",
      accessToken: "jwt_mobile_token_123",
      user: { id: "emp-1", email: "rahul@fieldtrack.io" },
      organizations: [],
      activeOrgId: null,
      activeTripId: null,
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          data: nestedPayload,
          error: null,
        }),
      })
    );

    const refreshed = await MobileAuthService.refreshOrganizations();
    expect(refreshed?.organizations).toHaveLength(1);
    expect(refreshed?.activeOrgId).toBe("org-nested-1");
  });

  it("supports workspace creation, invitation acceptance, and rejects draft/unauthorized trips without fabricating data", async () => {
    const mockFetch = vi
      .fn()
      .mockImplementation(async (url: string, init?: RequestInit) => {
        if (url.endsWith("/api/orgs") && init?.method === "POST") {
          const payload = JSON.parse(String(init?.body ?? "{}"));
          expect(payload).toMatchObject({
            name: "New Field Ops",
            slug: "new-field-ops",
            industry: "Field Operations",
            companySize: "1-10",
            country: "India",
          });
          return {
            ok: true,
            status: 201,
            json: async () => ({
              data: {
                id: "org-created-1",
                name: "New Field Ops",
                slug: "new-field-ops",
              },
              error: null,
            }),
          };
        }
        if (url.endsWith("/api/invitations/accept") && init?.method === "POST") {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              data: {
                orgId: "org-invited-1",
                role: "field_employee",
              },
              error: null,
            }),
          };
        }
        if (url.endsWith("/api/orgs/org-created-1/trips/trip-draft?include=execution")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              data: {
                trip: {
                  id: "trip-draft",
                  orgId: "org-created-1",
                  ownerUserId: "emp-1",
                  title: "Unapproved Draft Trip",
                  startDate: "2026-10-28",
                  endDate: "2026-10-29",
                  purpose: "Draft",
                  status: "draft",
                },
                stops: [],
              },
              error: null,
            }),
          };
        }
        if (url.includes("/api/orgs/org-created-1/stores")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ data: [], error: null }),
          };
        }
        throw new Error(`Unexpected URL: ${url}`);
      });
    vi.stubGlobal("fetch", mockFetch);

    const apiClient = new FieldTrackMobileApiClient({
      baseUrl: "http://192.168.43.142:3000",
      authToken: "jwt_mobile_token_123",
      orgId: "org-created-1",
    });

    const createdOrg = await apiClient.createOrganization({
      name: "New Field Ops",
      slug: "new-field-ops",
    });
    expect(createdOrg.id).toBe("org-created-1");

    const accepted = await apiClient.acceptInvitation({
      token: "raw_invite_token_abc",
    });
    expect(accepted.orgId).toBe("org-invited-1");

    // Draft trips cannot be executed for geofencing on mobile
    await expect(apiClient.getExecutableTrip("trip-draft")).rejects.toThrow(
      /Only approved or in-progress trips can be executed on mobile/
    );
  });

  it("resolves an assigned store beyond the first page of the directory", async () => {
    const client = new FieldTrackMobileApiClient({
      baseUrl: "https://fieldtrack.example",
      orgId: "org-1",
      authToken: "test",
    });
    const fetchPage = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        Response.json({
          data: {
            trip: { id: "trip-1", status: "approved" },
            stops: [{ storeId: "late-store", sequenceNumber: 1 }],
          },
        })
      )
      .mockResolvedValueOnce(
        Response.json({
          data: [{ id: "other" }],
          meta: { pagination: { nextCursor: "second" } },
        })
      )
      .mockResolvedValueOnce(
        Response.json({
          data: [
            { id: "late-store", name: "Route stop", latitude: 28.6, longitude: 77.2 },
          ],
          meta: { pagination: { nextCursor: "unneeded" } },
        })
      );
    const trip = await client.getExecutableTrip("trip-1");
    expect(trip.stops[0]).toMatchObject({ storeName: "Route stop", latitude: 28.6 });
    expect(fetchPage.mock.calls[2]?.[0]).toContain("cursor=second");
    expect(fetchPage).toHaveBeenCalledTimes(3);
  });

  it("distinguishes native offline trip loading from an access denial", async () => {
    const client = new FieldTrackMobileApiClient({
      baseUrl: "https://fieldtrack.example",
      orgId: "org-1",
      authToken: "test",
    });
    const fetchTrip = vi.spyOn(globalThis, "fetch");
    fetchTrip.mockRejectedValueOnce(new Error("fetch failed: java.net.ConnectException"));
    await expect(client.getExecutableTrip("trip-1")).rejects.toBeInstanceOf(
      MobileConnectionError
    );
    fetchTrip.mockResolvedValueOnce(
      Response.json({ error: { message: "Forbidden" } }, { status: 403 })
    );
    await expect(client.getExecutableTrip("trip-1")).rejects.toBeInstanceOf(
      MobileRequestError
    );
    expect(fetchTrip).toHaveBeenCalledTimes(2);
  });

  it("preserves server checklist metadata when saving a false answer", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({ data: { checklistItems: [] } }));
    const api = new FieldTrackMobileApiClient({
      baseUrl: "https://fieldtrack.example",
      authToken: "test-token",
      orgId: "org-1",
    });
    await api.saveChecklistAnswer(
      "visit-1",
      {
        id: "question-1",
        questionKey: "shelf_full",
        label: "Shelf is full",
        answerType: "boolean",
        answerValue: null,
        completedAt: null,
        required: false,
        flagged: true,
        answerText: null,
      },
      false
    );
    const request = fetchSpy.mock.calls[0]?.[1];
    expect(request?.method).toBe("PATCH");
    expect(JSON.parse(String(request?.body))).toEqual({
      checklistItems: [
        {
          questionKey: "shelf_full",
          label: "Shelf is full",
          answerType: "boolean",
          required: false,
          flagged: true,
          answerValue: false,
          completed: true,
        },
      ],
    });
  });
});
