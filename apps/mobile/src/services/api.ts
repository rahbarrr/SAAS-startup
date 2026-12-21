import type {
  GeofenceEventSyncResponse,
  MobileJourneyMilestone,
  MobileOrganizationMembership,
  MobileTrip,
  MobileTripStop,
  MobileTripSummary,
  QueuedGeofenceEvent,
} from "../types";
import { invitationToken, normalizeApiBaseUrl, normalizeOrganizationMemberships } from "./auth";
import type { ManagerDailyBriefing } from "../../../../src/modules/ai-intelligence/domain";

export interface MobileApiConfig {
  baseUrl: string;
  authToken: string;
  orgId: string;
}

interface RawTripStopRecord {
  plannedAt?: string | null;
  serviceMinutes?: number | null;
  id: string;
  storeId: string;
  sequenceNumber: number;
  status: "planned" | "visited" | "skipped";
}

export interface RawTripDetailResponse {
  executionStores?: RawStoreRecord[];
  executionChecklist?: MobileTrip["executionChecklist"];
  progress?: MobileTrip["progress"];
  trip: {
    id: string;
    orgId: string;
    ownerUserId: string;
    title: string;
    startDate: string;
    endDate: string;
    purpose: string;
    startLocation?: string | null;
    origin?: MobileTrip["origin"];
    travelMode?: MobileTrip["travelMode"];
    destinationCity?: string | null;
    submittedAt?: string | null;
    decisionNote?: string | null;
    status: MobileTripSummary["status"];
    managerAssigned?: boolean;
    updatedAt?: string;
  };
  stops: RawTripStopRecord[];
  journeyMilestones?: MobileJourneyMilestone[];
  auditEvents?: Array<{
    id: string;
    eventType: string;
    createdAt: string;
    note?: string | null;
  }>;
}

export interface RawStoreRecord {
  geofence?: MobileTripStop["geofence"];
  id: string;
  name: string;
  addressLine1: string;
  city: string;
  region?: string;
  countryCode?: string;
  active?: boolean;
  latitude: number | null;
  longitude: number | null;
}

export interface MobileStoreActivity {
  id: string;
  tripId: string;
  title: string;
  plannedAt: string | null;
  startDate: string;
  checkedInAt: string | null;
  checkedOutAt: string | null;
}

export interface MobileAuditEvent {
  id: string;
  actionType: string;
  entityType: string;
  actorRole: MobileOrganizationMembership["role"] | null;
  createdAt: string;
}

export interface MobileTeamMember {
  fullName?: string | null;
  managerUserId?: string | null;
  id: string;
  userId: string;
  role: MobileOrganizationMembership["role"];
  status: MobileOrganizationMembership["status"];
}

export interface MobileAssignmentSummary {
  assignedStops: number;
  activeRoutes: number;
}

export interface MobileVisitSummary {
  id: string;
  tripStopId: string;
  storeName?: string;
  checkedInAt: string | null;
  checkInDeviceTimestamp?: string | null;
  verificationStatus?: "verified" | "pending_review" | "manual_override";
  checkedOutAt: string | null;
  status: "in_progress" | "submitted" | "reviewed";
  notes: string;
}

export interface MobileChecklistItem {
  id: string;
  questionKey: string;
  label: string;
  answerType: "boolean" | "text" | "number" | "select";
  answerValue: boolean | string | number | null;
  completedAt: string | null;
  required: boolean;
  flagged: boolean;
  answerText: string | null;
}

export interface MobileVisitDetail {
  visit: MobileVisitSummary;
  checklistItems: MobileChecklistItem[];
  evidence: {
    id: string;
    caption: string;
    fileType: "application/pdf" | "image/jpeg" | "image/png" | "image/webp";
  }[];
}

export interface MobileDashboardMetrics {
  dailyCompletions?: { date: string; count: number }[];
  fieldStaffCount?: number;
  activeTravelers?: number;
  exceptionPreview?: { tripId: string; storeName: string; reason: string };
  tripsAwaitingApproval: number;
  completedVisits: number;
  pendingVisits: number;
  exceptionsRequiringAttention: number;
  tripsByStatus?: { in_progress: number };
}

export interface MobileOperationsReport {
  timeWindow: { startDateFrom: string; startDateTo: string };
  kpis: { overdueVisitsCount: number; activeStoresCount: number };
  tripsByStatus: { status: string; label: string; count: number }[];
  weeklyVisitsTrend: { week: string; visits: number; target: number }[];
  territorySummary?: {
    territory: string;
    storeCount: number;
    visitedStores: number;
    scheduledVisits: number;
    completedVisits: number;
    coveragePercentage: number;
  }[];
}

export interface MobileNotification {
  auditEventId: string;
  tripId: string | null;
  actionHref?: string;
  title: string;
  message: string;
  isRead: boolean;
}

export class MobileConnectionError extends Error {
  constructor() {
    super("Could not reach FieldTrack. Check your connection and try again.");
  }
}

export class MobileRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly locationCode?: string
  ) {
    super(message);
  }
}

export class FieldTrackMobileApiClient {
  constructor(private readonly config: MobileApiConfig) {
    if (process.env.EXPO_PUBLIC_FIELDTRACK_CHANNEL === "production")
      this.config = { ...config, baseUrl: normalizeApiBaseUrl(config.baseUrl) };
  }

  getOrgId(): string {
    return this.config.orgId;
  }

  getBaseUrl(): string {
    return this.config.baseUrl;
  }

  private getAuthHeaders(): Record<string, string> {
    return {
      "Content-Type": "application/json",
      Authorization: `Bearer ${this.config.authToken}`,
    };
  }

  /**
   * Lists the authenticated user's active organizations.
   */
  async listOrganizations(): Promise<MobileOrganizationMembership[]> {
    const url = `${this.config.baseUrl}/api/orgs`;
    const response = await fetch(url, {
      method: "GET",
      headers: this.getAuthHeaders(),
    });

    const body = await response.json();
    if (!response.ok) {
      throw new Error(
        body?.error?.message ?? `Failed to load organizations (${response.status})`
      );
    }

    return normalizeOrganizationMemberships(body?.data);
  }

  /**
   * Creates a new organization workspace where the authenticated caller is the admin owner.
   */
  async createOrganization(params: {
    name: string;
    slug: string;
    industry?: string;
    companySize?: "1-10" | "11-50" | "51-200" | "201-1000" | "1000+";
    country?: string;
  }): Promise<{ id: string; name: string; slug: string }> {
    const url = `${this.config.baseUrl}/api/orgs`;
    const response = await fetch(url, {
      method: "POST",
      headers: this.getAuthHeaders(),
      body: JSON.stringify({
        name: params.name.trim(),
        slug: params.slug.trim().toLowerCase(),
        industry: params.industry?.trim() || "Field Operations",
        companySize: params.companySize ?? "1-10",
        country: params.country?.trim() || "India",
      }),
    });

    const body = await response.json();
    if (!response.ok || !body?.data?.id) {
      throw new Error(
        body?.error?.message ?? `Failed to create organization (${response.status})`
      );
    }

    return body.data as { id: string; name: string; slug: string };
  }

  /**
   * Accepts an organization invitation token for the authenticated caller.
   */
  async acceptInvitation(params: {
    token: string;
  }): Promise<{ orgId: string; role: string }> {
    const url = `${this.config.baseUrl}/api/invitations/accept`;
    const response = await fetch(url, {
      method: "POST",
      headers: this.getAuthHeaders(),
      body: JSON.stringify({
        token: invitationToken(params.token, this.config.baseUrl),
      }),
    });

    const body = await response.json();
    if (!response.ok || typeof body?.data?.orgId !== "string" || !body.data.orgId) {
      throw new Error(
        body?.error?.message ?? `Failed to accept invitation (${response.status})`
      );
    }

    return body.data as { orgId: string; role: string };
  }

  async listTrips(params?: { status?: string; ownerUserId?: string; limit?: number }) {
    return (await this.listTripsPage(params)).items;
  }

  async listTripsPage(params?: {
    status?: string;
    ownerUserId?: string;
    limit?: number;
    cursor?: string;
    search?: string;
    includeAssignmentSummary?: boolean;
    includeOwnerName?: boolean;
  }): Promise<{
    items: MobileTripSummary[];
    nextCursor: string | null;
    assignmentSummary?: MobileAssignmentSummary;
  }> {
    const query = new URLSearchParams({ limit: String(params?.limit ?? 50) });
    if (params?.status) query.set("status", params.status);
    if (params?.ownerUserId) query.set("ownerUserId", params.ownerUserId);
    if (params?.cursor) query.set("cursor", params.cursor);
    if (params?.search) query.set("search", params.search);
    if (params?.includeAssignmentSummary) query.set("includeAssignmentSummary", "1");
    if (params?.includeOwnerName) query.set("includeOwnerName", "1");

    const response = await fetch(
      `${this.config.baseUrl}/api/orgs/${this.config.orgId}/trips?${query}`,
      { method: "GET", headers: this.getAuthHeaders() }
    ).catch(() => {
      throw new MobileConnectionError();
    });
    const body = await response.json();
    if (!response.ok) {
      throw new MobileRequestError(
        body?.error?.message ?? `Failed to load field trips (${response.status})`,
        response.status
      );
    }

    const summary = body?.meta?.assignmentSummary;
    const assignmentSummary =
      Number.isSafeInteger(summary?.assignedStops) && summary.assignedStops >= 0 &&
      Number.isSafeInteger(summary?.activeRoutes) && summary.activeRoutes >= 0
        ? { assignedStops: summary.assignedStops, activeRoutes: summary.activeRoutes }
        : undefined;
    return {
      items: body?.data ?? [],
      nextCursor: body?.meta?.pagination?.nextCursor ?? null,
      ...(assignmentSummary && { assignmentSummary }),
    };
  }

  async listApprovalsPage({ cursor, search }: { cursor?: string; search?: string }) {
    const query = new URLSearchParams({
      status: "submitted",
      excludeOwnTrips: "true",
      limit: "50",
    });
    if (cursor) query.set("cursor", cursor);
    if (search) query.set("search", search);
    const response = await this.requestEnvelope<MobileTripSummary[]>(
      `approvals?${query}`
    );
    return {
      items: response.data,
      nextCursor: response.meta?.pagination?.nextCursor ?? null,
    };
  }

  private async request<T>(
    path: string,
    body?: object,
    method = body === undefined ? "GET" : "POST"
  ): Promise<T> {
    return (await this.requestEnvelope<T>(path, body, method)).data;
  }

  private async requestEnvelope<T>(
    path: string,
    body?: object,
    method = body === undefined ? "GET" : "POST",
    signal?: AbortSignal
  ): Promise<{ data: T; meta?: { pagination?: { nextCursor?: string | null } } }> {
    const response = await fetch(
      `${this.config.baseUrl}/api/orgs/${this.config.orgId}/${path}`,
      {
        method,
        signal,
        headers: this.getAuthHeaders(),
        body: body === undefined ? undefined : JSON.stringify(body),
      }
    ).catch(() => {
      throw new MobileConnectionError();
    });
    const result = await response.json();
    if (!response.ok) {
      throw new MobileRequestError(
        result?.error?.message ?? `FieldTrack request failed (${response.status})`,
        response.status
      );
    }
    return result;
  }

  async getDailyBriefing(signal: AbortSignal) {
    const { data } = await this.requestEnvelope<ManagerDailyBriefing>(
      "ai/briefing", undefined, "GET", signal
    );
    if (data?.orgId !== this.config.orgId) {
      throw new MobileRequestError("Briefing unavailable for this workspace.", 403);
    }
    if (!data.metrics || !data.dataCompleteness || !Array.isArray(data.recommendedActions)
        || !Array.isArray(data.criticalExceptions) || !Array.isArray(data.workloadImbalances)) {
      throw new Error("Incomplete briefing.");
    }
    return data;
  }

  async reviewBriefingAction(actionId: string, status: "accepted" | "dismissed") {
    const result = await this.request<{ actionId: string; status: string }>(
      "ai/briefing/action", { actionId, status }
    );
    if (result?.actionId !== actionId || result.status !== status) {
      throw new Error("The decision was not confirmed.");
    }
  }

  async getDashboardMetrics() {
    const result = await this.request<{ metrics: MobileDashboardMetrics }>(
      "dashboard?limit=1&mobile=1"
    );
    return result.metrics;
  }

  getPersonalVisitReport() {
    return this.request<{ days: { date: string; count: number }[] }>(
      "reports?scope=personal"
    );
  }

  async getOperationsReport(range: "7d" | "30d" | "quarter", territory?: string, signal?: AbortSignal) {
    const query = new URLSearchParams({ range });
    if (territory) query.set("territory", territory);
    const { data } = await this.requestEnvelope<MobileOperationsReport>(
      `reports?${query}`, undefined, "GET", signal
    );
    // Keep employee profiles and store-level exports out of the mobile report cache.
    const { timeWindow, kpis, tripsByStatus, weeklyVisitsTrend, territorySummary } = data;
    return { timeWindow, kpis, tripsByStatus, weeklyVisitsTrend, territorySummary };
  }

  updatePushDevice(token: string, enabled: boolean) {
    return this.request<{ registered: boolean }>(
      "notifications/device",
      { token },
      enabled ? "PUT" : "DELETE"
    );
  }

  listNotifications({ onlyUnread = true, limit = 5 } = {}) {
    const query = new URLSearchParams({
      onlyUnread: String(onlyUnread),
      limit: String(limit),
    });
    return this.request<{
      items: MobileNotification[];
      unreadCount: number;
      totalCount: number;
    }>(`notifications?${query}`);
  }

  markNotificationRead(auditEventId: string) {
    return this.request("notifications", { auditEventId });
  }

  async listVisits(employeeUserId: string, status?: "in_progress") {
    return (await this.listVisitsPage(employeeUserId, { status })).items;
  }

  async listVisitsPage(
    employeeUserId: string,
    options?: { status?: "in_progress"; cursor?: string }
  ) {
    const query = new URLSearchParams({ employeeUserId, limit: "50" });
    if (options?.status) query.set("status", options.status);
    else query.set("include", "store");
    if (options?.cursor) query.set("cursor", options.cursor);
    const result = await this.requestEnvelope<MobileVisitSummary[]>(`visits?${query}`);
    return {
      items: result.data,
      nextCursor: result.meta?.pagination?.nextCursor ?? null,
    };
  }

  getVisit(visitId: string) {
    return this.request<MobileVisitDetail>(`visits/${visitId}`);
  }

  async getEvidenceLink(visitId: string, evidenceId: string): Promise<string> {
    const query = new URLSearchParams({ evidenceId });
    const result = await this.request<{ signedDownloadUrl: string }>(
      `visits/${encodeURIComponent(visitId)}/evidence?${query}`
    );
    return result.signedDownloadUrl;
  }

  saveChecklistAnswer(
    visitId: string,
    item: MobileChecklistItem,
    answerValue: MobileChecklistItem["answerValue"]
  ) {
    return this.request<MobileVisitDetail>(
      `visits/${visitId}`,
      {
        checklistItems: [
          {
            questionKey: item.questionKey,
            label: item.label,
            answerType: item.answerType,
            required: item.required,
            flagged: item.flagged,
            answerValue,
            completed: answerValue !== null && answerValue !== "",
          },
        ],
      },
      "PATCH"
    );
  }

  requestEvidenceUpload(
    visitId: string,
    fileSize: number,
    originalFileName: string,
    fileType: "application/pdf" | "image/jpeg" = "application/pdf"
  ) {
    return this.request<{ signedUploadUrl: string; storagePath: string }>(
      `visits/${visitId}/evidence`,
      { fileType, fileSize, originalFileName }
    );
  }

  confirmEvidenceUpload(
    visitId: string,
    input: {
      storagePath: string;
      fileSize: number;
      caption: string;
      fileType?: "application/pdf" | "image/jpeg";
      idempotencyKey: string;
    }
  ) {
    return this.request(`visits/${visitId}/evidence?action=confirm`, {
      ...input,
      fileType: input.fileType ?? "application/pdf",
    });
  }

  async listStoresPage(
    cursor?: string,
    limit = 30,
    search?: string,
    signal?: AbortSignal
  ) {
    const query = new URLSearchParams({ limit: String(limit) });
    if (cursor) query.set("cursor", cursor);
    if (search) query.set("search", search);
    const result = await this.requestEnvelope<RawStoreRecord[]>(
      `stores?${query}`,
      undefined,
      "GET",
      signal
    );
    return {
      items: result.data,
      nextCursor: result.meta?.pagination?.nextCursor ?? null,
    };
  }

  saveStore(
    input: Pick<
      RawStoreRecord,
      | "name"
      | "addressLine1"
      | "city"
      | "region"
      | "countryCode"
      | "latitude"
      | "longitude"
    >,
    id?: string
  ) {
    const path = id ? `stores/${encodeURIComponent(id)}` : "stores";
    return this.request<RawStoreRecord>(path, input, id ? "PATCH" : "POST");
  }

  async findStoreAddresses(
    address: string,
    city: string,
    countryCode: string,
    signal: AbortSignal
  ) {
    return (
      await this.requestEnvelope<
        (Pick<RawStoreRecord, "id" | "city" | "latitude" | "longitude"> & {
          formatted: string;
          address: string;
        })[]
      >(
        "stores/location",
        { action: "address", address, city, countryCode },
        "POST",
        signal
      )
    ).data;
  }

  getStoreActivity(storeId: string, kind: "scheduled" | "history", offset = 0) {
    return this.request<{ items: MobileStoreActivity[]; nextOffset: number | null }>(
      `stores/${encodeURIComponent(storeId)}/activity?kind=${kind}&offset=${offset}`
    );
  }

  async getWorkspaceBilling(signal?: AbortSignal) {
    const {
      data: { subscription, usage, access },
    } = await this.requestEnvelope<{
      subscription: { planTier: string; status: string; seatCount: number };
      usage: {
        activeAndInvitedMembers: number;
        activeStores: number;
        monthlyVisits: number;
      };
      access: { message: string };
    }>("billing", undefined, "GET", signal);
    return {
      plan: subscription.planTier,
      status: subscription.status,
      seats: subscription.seatCount,
      members: usage.activeAndInvitedMembers,
      stores: usage.activeStores,
      visits: usage.monthlyVisits,
      access: access.message,
    };
  }

  async listAuditPage(cursor?: string, signal?: AbortSignal) {
    const query = new URLSearchParams({ limit: "25" });
    if (cursor) query.set("cursor", cursor);
    const { data } = await this.requestEnvelope<{
      items: MobileAuditEvent[];
      pagination: { nextCursor: string | null };
    }>(`audit?${query}`, undefined, "GET", signal);
    const items = data.items.map(
      ({ id, actionType, entityType, actorRole, createdAt }) => ({
        id,
        actionType,
        entityType,
        actorRole,
        createdAt,
      })
    );
    return { items, nextCursor: data.pagination.nextCursor };
  }

  updateTeamMember(input: {
    userId: string;
    role?: MobileTeamMember["role"];
    status?: Exclude<MobileTeamMember["status"], "invited">;
    managerUserId?: string | null;
  }) {
    return this.request<MobileTeamMember>("members", input, "PATCH");
  }

  inviteTeamMember(email: string, role: "manager" | "field_employee") {
    return this.request<{
      inviteToken: string;
      emailDelivery?: { delivered: boolean; provider: string };
    }>("invitations", { email, role, expiresInHours: 72 });
  }

  async listTeamPage(
    cursor?: string,
    signal?: AbortSignal,
    filters?: {
      search?: string;
      role?: MobileTeamMember["role"];
      status?: MobileTeamMember["status"];
    }
  ) {
    const query = new URLSearchParams({ limit: "30", names: "1" });
    if (cursor) query.set("cursor", cursor);
    if (filters?.search) query.set("search", filters.search);
    if (filters?.role) query.set("role", filters.role);
    if (filters?.status) query.set("status", filters.status);
    const { data, meta } = await this.requestEnvelope<MobileTeamMember[]>(
      `members?${query}`,
      undefined,
      "GET",
      signal
    );
    return { items: data, nextCursor: meta?.pagination?.nextCursor ?? null };
  }

  saveTripDraft(
    input: {
      title: string;
      purpose: string;
      startDate: string;
      endDate: string;
      stops: Array<{ storeId: string; sequenceNumber: number; plannedAt?: string | null; serviceMinutes?: number | null }>;
      travelMode?: import("./tripForm").TravelMode | null;
      origin?: MobileTrip["origin"];
      startLocation?: string;
      destinationCity?: string;
    },
    tripId?: string
  ) {
    return this.request<RawTripDetailResponse>(
      tripId ? `trips/${tripId}` : "trips",
      input,
      tripId ? "PATCH" : "POST"
    );
  }

  assignTrip(
    employeeId: string,
    plan: Parameters<FieldTrackMobileApiClient["saveTripDraft"]>[0]
  ) {
    return this.request<{ id: string }>("trips/assign", { employeeId, plan });
  }

  saveUnplannedStopEvidence(
    tripId: string,
    stopId: string,
    input: {
      evidenceId: string;
      fileType: "image/jpeg" | "application/pdf";
      caption: string;
      confirm: boolean;
    }
  ) {
    return this.request<{ confirmed: boolean; signedUploadUrl: string | null }>(
      `trips/${encodeURIComponent(tripId)}/unplanned-stops/${encodeURIComponent(stopId)}/evidence`,
      input
    );
  }

  runAssignedTripAction<T = unknown>(tripId: string, input: Record<string, unknown>) {
    return this.request<T>(`trips/${encodeURIComponent(tripId)}/lifecycle`, input);
  }

  async getTripReview(tripId: string, signal?: AbortSignal) {
    return (
      await this.requestEnvelope<RawTripDetailResponse>(
        `trips/${encodeURIComponent(tripId)}?include=execution`,
        undefined,
        "GET",
        signal
      )
    ).data;
  }

  submitTrip(tripId: string) {
    return this.request(`trips/${tripId}/submit`, {});
  }

  decideTrip(
    tripId: string,
    decision: "approved" | "rejected" | "changes_requested",
    note: string,
    expectedSubmittedAt?: string | null
  ) {
    return this.request(`trips/${tripId}/decision`, {
      decision,
      note,
      expectedSubmittedAt: expectedSubmittedAt ?? undefined,
    });
  }

  /**
   * Loads an approved or in-progress trip along with its ordered stops and store coordinates.
   */
  async getExecutableTrip(tripId: string): Promise<MobileTrip> {
    const detail = await this.request<RawTripDetailResponse>(
      `trips/${encodeURIComponent(tripId)}?include=execution`
    );
    if (
      detail.trip.status !== "approved" &&
      detail.trip.status !== "in_progress" &&
      detail.trip.status !== "completed"
    ) {
      throw new MobileRequestError(
        `Trip '${detail.trip.title}' is in '${detail.trip.status}' status. Only approved or in-progress trips can be executed on mobile.`,
        409
      );
    }

    const storesMap = new Map(
      (detail.executionStores ?? []).map((store) => [store.id, store])
    );
    const neededStores = new Set(detail.stops.map((stop) => stop.storeId));
    let cursor: string | undefined;
    while (!detail.executionStores && neededStores.size > 0) {
      const page = await this.listStoresPage(cursor, 100);
      for (const store of page.items) {
        if (neededStores.delete(store.id)) storesMap.set(store.id, store);
      }
      if (!page.nextCursor || page.nextCursor === cursor) break;
      cursor = page.nextCursor;
    }

    const stops: MobileTripStop[] = [...(detail.stops ?? [])]
      .sort((a, b) => a.sequenceNumber - b.sequenceNumber)
      .map((stop) => {
        const store = storesMap.get(stop.storeId);
        return {
          id: stop.id,
          storeId: stop.storeId,
          storeName: store?.name ?? `Store #${stop.sequenceNumber}`,
          sequenceNumber: stop.sequenceNumber,
          latitude: store?.latitude ?? null,
          longitude: store?.longitude ?? null,
          geofence: store?.geofence,
          addressLine1: store?.addressLine1 ?? "Address unavailable",
          city: store?.city ?? "",
          status: stop.status,
        };
      });

    return {
      progress: detail.progress,
      id: detail.trip.id,
      orgId: detail.trip.orgId,
      title: detail.trip.title,
      status: detail.trip.status,
      managerAssigned: detail.trip.managerAssigned,
      executionChecklist: detail.executionChecklist,
      ownerUserId: detail.trip.ownerUserId,
      startDate: detail.trip.startDate,
      endDate: detail.trip.endDate,
      purpose: detail.trip.purpose,
      startLocation: detail.trip.startLocation,
      origin: detail.trip.origin,
      travelMode: detail.trip.travelMode,
      destinationCity: detail.trip.destinationCity,
      journeyMilestones: detail.journeyMilestones,
      stops,
    };
  }

  recordJourneyMilestone(
    tripId: string,
    kind: MobileJourneyMilestone["kind"],
    fixes?: readonly {
      latitude: number;
      longitude: number;
      accuracy: number;
      capturedAt: string;
    }[]
  ) {
    return this.request<MobileJourneyMilestone>(
      `trips/${encodeURIComponent(tripId)}/milestones`,
      { kind, ...(fixes ? { fixes } : {}) }
    );
  }

  /**
   * Dispatches a queued geofence event (arrival or departure) to the server.
   */
  async sendGeofenceEvent(
    event: QueuedGeofenceEvent
  ): Promise<GeofenceEventSyncResponse> {
    const url = `${this.config.baseUrl}/api/orgs/${this.config.orgId}/visits/geofence-event`;

    const response = await fetch(url, {
      method: "POST",
      headers: this.getAuthHeaders(),
      body: JSON.stringify({
        eventType: event.eventType,
        tripId: event.tripId,
        tripStopId: event.tripStopId,
        storeId: event.storeId,
        clientEventId: event.clientEventId,
        deviceRecordedAt: event.deviceRecordedAt,
        latitude: event.latitude,
        longitude: event.longitude,
        accuracyMeters: event.accuracyMeters,
        geofenceRadiusMeters: event.geofenceRadiusMeters,
        dwellTimeSeconds: event.dwellTimeSeconds,
      }),
    });

    const body = await response.json();

    if (!response.ok) {
      return {
        success: false,
        status: "rejected",
        serverReceivedAt: new Date().toISOString(),
        syncDelayMs: 0,
        message: body?.error?.message ?? `HTTP ${response.status}`,
      };
    }

    return {
      success: body?.data?.success === true,
      visitId: body?.data?.visitId,
      status: body?.data?.status ?? "processed",
      serverReceivedAt: body?.data?.serverReceivedAt ?? new Date().toISOString(),
      syncDelayMs: body?.data?.syncDelayMs ?? 0,
      message: body?.data?.message,
    };
  }

  /**
   * Manual check-in fallback if geofencing is disabled or unavailable.
   */
  async manualCheckIn(params: {
    tripStopId: string;
    latitude?: number | null;
    longitude?: number | null;
    accuracyMeters?: number | null;
    idempotencyKey?: string;
    deviceRecordedAt?: string;
    geofenceRadiusMeters?: number;
  }): Promise<{ visitId: string; detail?: MobileVisitDetail }> {
    const url = `${this.config.baseUrl}/api/orgs/${this.config.orgId}/visits`;

    const response = await fetch(url, {
      method: "POST",
      headers: this.getAuthHeaders(),
      body: JSON.stringify({
        tripStopId: params.tripStopId,
        idempotencyKey: params.idempotencyKey,
        deviceRecordedAt: params.deviceRecordedAt,
        geofenceRadiusMeters: params.geofenceRadiusMeters ?? 150,
        eventSource: "manual",
        location: {
          latitude: params.latitude ?? null,
          longitude: params.longitude ?? null,
          accuracyMeters: params.accuracyMeters ?? null,
          status:
            params.latitude !== null && params.latitude !== undefined
              ? "captured_unverified"
              : "unavailable",
        },
      }),
    }).catch(() => {
      throw new MobileConnectionError();
    });

    const body = await response.json();
    if (!response.ok) {
      throw new MobileRequestError(
        body?.error?.message ?? `Check-in failed (${response.status})`,
        response.status,
        typeof body?.error?.details?.locationCode === "string"
          ? body.error.details.locationCode
          : undefined
      );
    }

    const visitId = body?.data?.visit?.id;
    if (typeof visitId !== "string")
      throw new Error("Check-in response is missing the visit ID.");
    const detail = body.data as MobileVisitDetail;
    return { visitId, detail: Array.isArray(detail.checklistItems) ? detail : undefined };
  }

  /**
   * Manual check-out fallback.
   */
  async manualCheckOut(params: {
    visitId: string;
    notes?: string;
    latitude?: number | null;
    longitude?: number | null;
    accuracyMeters?: number | null;
    idempotencyKey?: string;
    deviceRecordedAt?: string;
  }): Promise<void> {
    const url = `${this.config.baseUrl}/api/orgs/${this.config.orgId}/visits/${params.visitId}/checkout`;

    const response = await fetch(url, {
      method: "POST",
      headers: this.getAuthHeaders(),
      body: JSON.stringify({
        notes: params.notes,
        idempotencyKey: params.idempotencyKey,
        deviceRecordedAt: params.deviceRecordedAt ?? new Date().toISOString(),
        eventSource: "manual",
        location: {
          latitude: params.latitude ?? null,
          longitude: params.longitude ?? null,
          accuracyMeters: params.accuracyMeters ?? null,
          status:
            params.latitude !== null && params.latitude !== undefined
              ? "captured_unverified"
              : "unavailable",
        },
      }),
    }).catch(() => {
      throw new MobileConnectionError();
    });

    if (!response.ok) {
      const body = await response.json();
      throw new MobileRequestError(
        body?.error?.message ?? `Check-out failed (${response.status})`,
        response.status
      );
    }
  }

  /**
   * Starts an authorized live tracking session for an approved or in_progress trip.
   */
  async startTrackingSession(params: {
    tripId: string;
    consentRecordedAt?: string;
  }): Promise<{ id: string; status: string }> {
    const url = `${this.config.baseUrl}/api/orgs/${this.config.orgId}/location/sessions`;
    const response = await fetch(url, {
      method: "POST",
      headers: this.getAuthHeaders(),
      body: JSON.stringify({
        tripId: params.tripId,
        consentRecordedAt: params.consentRecordedAt ?? new Date().toISOString(),
      }),
    });

    const body = await response.json();
    if (!response.ok) {
      throw new Error(
        body?.error?.message ?? `Failed to start tracking session (${response.status})`
      );
    }
    return body.data;
  }

  /**
   * Stops an active live tracking session.
   */
  async stopTrackingSession(params: { tripId: string; reason?: string }): Promise<void> {
    const url = `${this.config.baseUrl}/api/orgs/${this.config.orgId}/location/sessions`;
    const response = await fetch(url, {
      method: "DELETE",
      headers: this.getAuthHeaders(),
      body: JSON.stringify(params),
    });

    if (!response.ok) {
      const body = await response.json();
      throw new Error(
        body?.error?.message ?? `Failed to stop tracking session (${response.status})`
      );
    }
  }

  /**
   * Sends a live GPS location update to the backend.
   */
  async sendLocationEvent(params: {
    tripId: string;
    latitude: number;
    longitude: number;
    accuracyM?: number | null;
    speedMps?: number | null;
    heading?: number | null;
    recordedAt?: string;
    source?:
      "mobile_foreground" | "mobile_background" | "manual_refresh" | "geofence_trigger";
  }): Promise<void> {
    const url = `${this.config.baseUrl}/api/orgs/${this.config.orgId}/location/events`;
    const response = await fetch(url, {
      method: "POST",
      headers: this.getAuthHeaders(),
      body: JSON.stringify({
        tripId: params.tripId,
        latitude: params.latitude,
        longitude: params.longitude,
        accuracyM: params.accuracyM ?? null,
        speedMps: params.speedMps ?? null,
        heading: params.heading ?? null,
        recordedAt: params.recordedAt ?? new Date().toISOString(),
        source: params.source ?? "mobile_foreground",
      }),
    });

    if (!response.ok) {
      const body = await response.json();
      throw new MobileRequestError(
        body?.error?.message ?? `Failed to send location update (${response.status})`,
        response.status
      );
    }
  }
}
