export interface MobileTripStop {
  geofence?: {
    latitude: number | null;
    longitude: number | null;
    radiusMeters: number;
    enabled: boolean;
  };
  id: string;
  storeId: string;
  storeName: string;
  sequenceNumber: number;
  latitude: number | null;
  longitude: number | null;
  addressLine1: string;
  city: string;
  status: "planned" | "visited" | "skipped";
}

export interface MobileJourneyMilestone {
  id: string;
  actorUserId: string;
  kind: "departure" | "arrival";
  source: "self_reported" | "verified_store_check_in" | "verified_origin_exit";
  placeLabel: string;
  occurredAt: string;
}

export interface MobileTrip {
  managerAssigned?: boolean;
  executionChecklist?:
    | {
        questionKey: string;
        label: string;
        answerType: "boolean" | "text" | "number";
        required: boolean;
      }[]
    | null;
  progress?: {
    completed: number;
    remaining: number;
    skipped: number;
    nextStopId: string | null;
    estimatedFinish: string | null;
    asOf?: string;
    estimatedTravelMinutes?: number | null;
    estimateSource?: "schedule" | "road" | "straight_line" | null;
    rows: {
      id: string;
      schedule: string;
      state?: "pending" | "active" | "completed" | "missed" | "skipped";
      checkedInAt?: string | null;
      checkedOutAt?: string | null;
      elapsedMinutes?: number | null;
    }[];
  };
  id: string;
  orgId: string;
  title: string;
  status: "approved" | "in_progress" | "completed";
  ownerUserId: string;
  startDate?: string;
  endDate?: string;
  purpose?: string;
  startLocation?: string | null;
  origin?: { latitude: number; longitude: number } | null;
  travelMode?: string | null;
  destinationCity?: string | null;
  journeyMilestones?: MobileJourneyMilestone[];
  stops: MobileTripStop[];
}

export type MobileTripLifecycleStatus =
  | "assigned"
  | "submitted_for_review"
  | "corrections_requested"
  | "cancelled"
  | "closed"
  | "draft"
  | "submitted"
  | "approved"
  | "changes_requested"
  | "rejected"
  | "in_progress"
  | "completed";

export interface MobileTripSummary {
  managerAssigned?: boolean;
  id: string;
  orgId: string;
  ownerUserId: string;
  ownerName?: string;
  startLocation?: string | null;
  destinationCity?: string | null;
  title: string;
  startDate: string;
  endDate: string;
  purpose: string;
  status: MobileTripLifecycleStatus;
}

export interface MobileAuthenticatedUser {
  id: string;
  email: string;
}

export interface MobileOrganizationMembership {
  organization: {
    id: string;
    name: string;
    slug: string;
    status?: "active" | "suspended";
  };
  membership?: {
    id: string;
    orgId: string;
    userId: string;
    role: "admin" | "manager" | "field_employee";
    status: "active" | "invited" | "deactivated";
  };
  role: "admin" | "manager" | "field_employee";
  status: "active" | "invited" | "deactivated";
}

export interface MobileAuthSession {
  baseUrl: string;
  accessToken: string;
  refreshToken?: string | null;
  expiresAt?: number | null;
  user: MobileAuthenticatedUser;
  organizations: MobileOrganizationMembership[];
  activeOrgId: string | null;
  activeTripId?: string | null;
}

export interface GeofenceRegion {
  identifier: string; // `${tripId}:${tripStopId}:${storeId}`
  latitude: number;
  longitude: number;
  radius: number;
  notifyOnEnter: boolean;
  notifyOnExit: boolean;
}

export interface GeofenceConsentState {
  consented: boolean;
  consentedAt: string | null;
  revokedAt: string | null;
  foregroundGranted: boolean;
  backgroundGranted: boolean;
}

export type GeofenceEventType = "geofence_entry" | "geofence_exit";

export interface QueuedGeofenceEvent {
  clientEventId: string;
  eventType: GeofenceEventType;
  tripId: string;
  tripStopId: string;
  storeId: string;
  deviceRecordedAt: string;
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  geofenceRadiusMeters: number;
  dwellTimeSeconds?: number | null;
  attempts: number;
  status: "queued" | "syncing" | "synced" | "failed";
  lastError?: string;
  lastAttemptAt?: string | null;
  nextRetryAt?: string | null;
}

export interface GeofenceEventSyncResponse {
  success: boolean;
  visitId?: string;
  status: "processed" | "pending_review" | "rejected" | "duplicate";
  serverReceivedAt: string;
  syncDelayMs: number;
  message?: string;
}

export interface QueuedCheckInEvent {
  clientEventId: string;
  tripStopId: string;
  storeName: string;
  latitude: number | null;
  longitude: number | null;
  accuracyMeters: number | null;
  deviceRecordedAt: string;
  status: "pending_verification" | "verified" | "failed";
  lastError?: string;
}

export interface LiveTrackingState {
  isTracking: boolean;
  activeTripId: string | null;
  sessionId: string | null;
  lastUpdateAt: string | null;
  lastLatitude: number | null;
  lastLongitude: number | null;
  accuracyMeters: number | null;
  syncStatus: "synced" | "pending" | "offline";
}
