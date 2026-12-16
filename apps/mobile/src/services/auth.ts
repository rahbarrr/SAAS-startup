import * as SecureStore from "expo-secure-store";
import type { MobileAuthSession, MobileOrganizationMembership } from "../types";

export const MOBILE_SESSION_STORAGE_KEY = "fieldtrack_mobile_auth_session_v1";

/** Accept raw server-issued codes and the links used by email and Android sharing. */
export function invitationToken(input: string, baseUrl: string): string {
  const value = input.trim();
  const validToken = /^[A-Za-z0-9_-]{16,256}$/;
  if (validToken.test(value)) return value;
  const invalid = new Error("Paste an invitation link or token from this FieldTrack server.");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw invalid;
  }
  if (url.origin !== new URL(baseUrl).origin || url.username || url.password || url.hash)
    throw invalid;
  const direct = /^\/invite\/([A-Za-z0-9_-]{16,256})\/?$/.exec(url.pathname);
  if (direct && !url.search) return direct[1]!;
  const param = url.pathname === "/signup" ? "invite_token"
    : url.pathname === "/onboarding" ? "token" : null;
  const token = param && url.searchParams.get(param);
  if (!param || !token || !validToken.test(token) || [...url.searchParams].length !== 1)
    throw invalid;
  return token;
}

export const GEOFENCE_CONSENT_KEY = "fieldtrack_geofence_consent_v1";
export const ARRIVAL_NOTIFICATIONS_KEY = "fieldtrack_arrival_notifications";

function locationContext(session: MobileAuthSession | null) {
  if (!session?.activeOrgId || !session.baseUrl || !session.user?.id || !session.accessToken)
    return null;
  const membership = session.organizations?.find(({ organization, status }) =>
    organization.id === session.activeOrgId && organization.status === "active" && status === "active"
  );
  if (!membership) return null;
  return {
    scope: JSON.stringify([session.baseUrl, session.activeOrgId, session.user.id]),
    role: membership.role,
  };
}

/**
 * Normalizes backend organization membership payloads into `MobileOrganizationMembership[]`.
 * Supports both the canonical backend `UserOrganizationSummary` shape:
 *   `{ organization: { id, name, slug, status }, membership: { id, orgId, userId, role, status } }`
 * and the flat mobile shape:
 *   `{ organization: { id, name, slug }, role, status }`
 */
export function normalizeOrganizationMemberships(
  rawList: unknown
): MobileOrganizationMembership[] {
  if (!Array.isArray(rawList)) {
    return [];
  }

  const normalized: MobileOrganizationMembership[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const orgRaw =
      record.organization && typeof record.organization === "object"
        ? (record.organization as Record<string, unknown>)
        : null;
    if (!orgRaw || typeof orgRaw.id !== "string" || !orgRaw.id) continue;

    const orgStatus = orgRaw.status === "suspended" ? "suspended" : ("active" as const);
    if (orgStatus !== "active") continue;

    const nestedMembership =
      record.membership && typeof record.membership === "object"
        ? (record.membership as Record<string, unknown>)
        : null;

    const rawRole = nestedMembership?.role ?? record.role;
    const role: MobileOrganizationMembership["role"] =
      rawRole === "admin" || rawRole === "manager" ? rawRole : "field_employee";

    const rawStatus = nestedMembership?.status ?? record.status ?? "active";
    const status: MobileOrganizationMembership["status"] =
      rawStatus === "invited" || rawStatus === "deactivated" ? rawStatus : "active";

    if (status !== "active") continue;

    normalized.push({
      organization: {
        id: orgRaw.id,
        name:
          typeof orgRaw.name === "string" && orgRaw.name.trim().length > 0
            ? orgRaw.name
            : "Workspace",
        slug:
          typeof orgRaw.slug === "string" && orgRaw.slug.trim().length > 0
            ? orgRaw.slug
            : orgRaw.id,
        status: orgStatus,
      },
      ...(nestedMembership
        ? {
            membership: {
              id:
                typeof nestedMembership.id === "string"
                  ? nestedMembership.id
                  : `${orgRaw.id}:${role}`,
              orgId: orgRaw.id,
              userId:
                typeof nestedMembership.userId === "string"
                  ? nestedMembership.userId
                  : "",
              role,
              status,
            },
          }
        : {}),
      role,
      status,
    });
  }

  return normalized;
}

/**
 * Normalizes and validates an HTTP/HTTPS API base URL.
 */
export function normalizeApiBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  if (process.env.EXPO_PUBLIC_FIELDTRACK_CHANNEL === "production") {
    if (!trimmed.startsWith("https://") || trimmed !== process.env.EXPO_PUBLIC_API_BASE_URL)
      throw new Error("This app can only connect to the configured FieldTrack server.");
    return trimmed;
  }
  if (!trimmed) {
    throw new Error("Please enter the FieldTrack Server URL.");
  }
  if (!/^https?:\/\/[^\s/]+/i.test(trimmed)) {
    throw new Error(
      "Server URL must start with http:// or https://."
    );
  }
  return trimmed;
}

/**
 * Resolves the default FieldTrack backend base URL on physical devices and simulators:
 * 1. `process.env.EXPO_PUBLIC_API_BASE_URL` if configured at build/bundle time.
 * 2. When connected to Metro on a LAN IP (e.g. `192.168.x.x:8081`), derives `http://<lan-ip>:3000`.
 * 3. Falls back to `http://localhost:3000`.
 */
export function resolveDefaultApiBaseUrl(options?: {
  envBaseUrl?: string;
  metroScriptUrl?: string | null;
}): string {
  if (process.env.EXPO_PUBLIC_FIELDTRACK_CHANNEL === "production")
    return process.env.EXPO_PUBLIC_API_BASE_URL ?? "";

  const envUrl =
    options?.envBaseUrl ??
    (typeof process !== "undefined"
      ? process.env.EXPO_PUBLIC_API_BASE_URL?.trim()
      : undefined);

  if (envUrl && envUrl.trim().length > 0) {
    return envUrl.trim().replace(/\/+$/, "");
  }

  try {
    const scriptUrl = options?.metroScriptUrl;

    if (scriptUrl) {
      const match = scriptUrl.match(/^https?:\/\/([^:/]+)/i);
      const host = match?.[1];
      if (host && host !== "localhost" && host !== "127.0.0.1") {
        return `http://${host}:3000`;
      }
    }
  } catch {
    // Non-blocking fallback
  }

  return "http://localhost:3000";
}

export class MobileAuthService {
  private static cachedSession: MobileAuthSession | null = null;
  private static locationRevision = 0;

  static async getLocationContext() {
    const revision = this.locationRevision;
    const session = await this.getSavedSession();
    if (revision !== this.locationRevision) return null;
    if (session?.expiresAt != null && session.expiresAt * 1000 <= Date.now()) return null;
    const context = locationContext(session);
    return context && { ...context, revision };
  }

  private static async clearLocationPreferences() {
    // Invalidate pending Android permission dialogs even on a return to the same workspace.
    this.locationRevision++;
    await Promise.all([
      SecureStore.deleteItemAsync(GEOFENCE_CONSENT_KEY),
      SecureStore.deleteItemAsync(ARRIVAL_NOTIFICATIONS_KEY),
    ]);
  }

  private static readonly refreshInFlight = new Map<
    string,
    Promise<MobileAuthSession | null>
  >();

  private static refreshScope(session: MobileAuthSession): string {
    return JSON.stringify([session.baseUrl, session.user.id, session.refreshToken]);
  }

  static async refreshSessionIfNeeded(): Promise<MobileAuthSession | null> {
    const session = await this.getSavedSession();
    if (!session?.expiresAt || session.expiresAt * 1000 > Date.now() + 120_000)
      return session;
    if (!session.refreshToken) {
      if (session.expiresAt * 1000 > Date.now()) return session;
      await this.clearSession();
      return null;
    }
    const scope = this.refreshScope(session);
    const pending = this.refreshInFlight.get(scope);
    if (pending) return pending;
    const token = session.refreshToken;
    const task = (async () => {
      const response = await fetch(`${session.baseUrl}/api/auth/mobile-refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: token }),
      });
      const saved = this.cachedSession;
      if (!saved || this.refreshScope(saved) !== scope) return saved;
      if (response.status === 401) {
        await this.clearSession();
        return null;
      }
      if (!response.ok) return saved;
      const body = (await response.json()).data;
      const current = this.cachedSession;
      if (!current || this.refreshScope(current) !== scope) return current;
      if (
        body?.userId !== current.user.id ||
        typeof body.accessToken !== "string" ||
        typeof body.refreshToken !== "string" ||
        typeof body.expiresAt !== "number"
      )
        return current;
      const updated: MobileAuthSession = {
        ...current,
        accessToken: body.accessToken,
        refreshToken: body.refreshToken,
        expiresAt: body.expiresAt,
      };
      await this.saveSession(updated);
      return updated;
    })().finally(() => {
      this.refreshInFlight.delete(scope);
    });
    this.refreshInFlight.set(scope, task);
    return task;
  }

  static resetMemoryCache(): void {
    this.cachedSession = null;
  }

  static async getSavedSession(): Promise<MobileAuthSession | null> {
    if (this.cachedSession) {
      return { ...this.cachedSession };
    }
    try {
      const raw = await SecureStore.getItemAsync(MOBILE_SESSION_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as MobileAuthSession;
        if (parsed?.accessToken && parsed?.user?.id && parsed?.baseUrl) {
          // A previous version could store a custom server. Never move its tokens to production.
          if (process.env.EXPO_PUBLIC_FIELDTRACK_CHANNEL === "production")
            parsed.baseUrl = normalizeApiBaseUrl(parsed.baseUrl);
          this.cachedSession = parsed;
          return { ...parsed };
        }
      }
    } catch {
      // Ignore storage read failure
    }
    return null;
  }

  static async saveSession(session: MobileAuthSession, newLogin = false): Promise<void> {
    if (process.env.EXPO_PUBLIC_FIELDTRACK_CHANNEL === "production")
      session = { ...session, baseUrl: normalizeApiBaseUrl(session.baseUrl) };
    const previous = locationContext(this.cachedSession);
    const next = locationContext(session);
    if (newLogin || previous?.scope !== next?.scope || previous?.role !== next?.role)
      await this.clearLocationPreferences();
    this.cachedSession = { ...session };
    try {
      await SecureStore.setItemAsync(MOBILE_SESSION_STORAGE_KEY, JSON.stringify(session));
    } catch {
      // Non-blocking if SecureStore value cannot be written
    }
  }

  static async clearSession(): Promise<void> {
    this.cachedSession = null;
    await Promise.all([
      this.clearLocationPreferences(),
      SecureStore.deleteItemAsync(MOBILE_SESSION_STORAGE_KEY),
    ]);
  }

  /**
   * Authenticates the employee against the FieldTrack backend (`POST /api/auth/login`),
   * resolves their active organization memberships, and stores the session in SecureStore.
   */
  static async signInWithPassword(params: {
    baseUrl: string;
    email: string;
    password: string;
  }): Promise<MobileAuthSession> {
    const baseUrl = normalizeApiBaseUrl(params.baseUrl);
    const email = params.email.trim();
    const password = params.password;

    if (!email || !email.includes("@")) {
      throw new Error("Please enter a valid work email address.");
    }
    if (!password) {
      throw new Error("Please enter your password.");
    }

    let response: Response;
    try {
      response = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email, password }),
      });
    } catch {
      throw new Error("Cannot reach FieldTrack. Check your connection and try again.");
    }

    let body: {
      data?: {
        accessToken?: string;
        refreshToken?: string | null;
        expiresAt?: number | null;
        user?: { id: string; email: string };
        organizations?: unknown[];
      } | null;
      error?: { code?: string; message?: string } | null;
    } | null = null;

    try {
      body = await response.json();
    } catch {
      throw new Error(
        `FieldTrack could not process sign-in (HTTP ${response.status}). Try again later.`
      );
    }

    if (!response.ok || !body?.data?.accessToken || !body?.data?.user) {
      throw new Error(
        body?.error?.message ?? `Sign-in failed (HTTP ${response.status}).`
      );
    }

    const activeOrgs = normalizeOrganizationMemberships(body.data.organizations);

    const session: MobileAuthSession = {
      baseUrl,
      accessToken: body.data.accessToken,
      refreshToken: body.data.refreshToken ?? null,
      expiresAt: body.data.expiresAt ?? null,
      user: body.data.user,
      organizations: activeOrgs,
      activeOrgId: activeOrgs[0]?.organization.id ?? null,
      activeTripId: null,
    };

    await this.saveSession(session, true);
    return session;
  }

  /**
   * Re-fetches the user's active organizations from `GET /api/orgs` using the Bearer token
   * and updates the persisted session. Self-heals cached sessions after workspace onboarding.
   */
  static async refreshOrganizations(
    session?: MobileAuthSession | null,
    joinedOrgId?: string
  ): Promise<MobileAuthSession | null> {
    const current = session ?? (await this.getSavedSession());
    if (!current) return null;

    const response = await fetch(`${normalizeApiBaseUrl(current.baseUrl)}/api/orgs`, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${current.accessToken}`,
      },
    });

    const body = await response.json();
    if (!response.ok) {
      throw new Error(
        body?.error?.message ?? `Failed to refresh workspaces (HTTP ${response.status}).`
      );
    }

    const activeOrgs = normalizeOrganizationMemberships(body?.data);
    // A token is single use. A failed refresh should retry the read, never the POST.
    const latest = joinedOrgId ? await this.getSavedSession() : current;
    if (!latest || latest.baseUrl !== current.baseUrl || latest.user.id !== current.user.id)
      return null;
    if (joinedOrgId && !activeOrgs.some(({ organization }) => organization.id === joinedOrgId))
      throw new Error("The joined workspace is not available yet.");
    const hasCurrentActiveOrg = activeOrgs.some(
      (item) => item.organization.id === latest.activeOrgId
    );
    const nextActiveOrgId = hasCurrentActiveOrg
      ? latest.activeOrgId
      : (joinedOrgId ?? activeOrgs[0]?.organization.id ?? null);

    const updated: MobileAuthSession = {
      ...latest,
      organizations: activeOrgs,
      activeOrgId: nextActiveOrgId,
      activeTripId: hasCurrentActiveOrg ? latest.activeTripId : null,
    };

    await this.saveSession(updated);
    return updated;
  }

  static async updateActiveSelection(params: {
    activeOrgId?: string | null;
    activeTripId?: string | null;
  }): Promise<MobileAuthSession | null> {
    const current = await this.getSavedSession();
    if (!current) return null;

    const updated: MobileAuthSession = {
      ...current,
      ...(params.activeOrgId !== undefined ? { activeOrgId: params.activeOrgId } : {}),
      ...(params.activeTripId !== undefined ? { activeTripId: params.activeTripId } : {}),
    };
    await this.saveSession(updated);
    return updated;
  }
}
