import {
  formatDurationMinutes,
  formatUtcTimestamp,
} from "@/lib/ux/formatting-and-resilience";
import Link from "next/link";
import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Radio, User } from "lucide-react";
import { TripPlannerMap } from "@/components/maps/TripPlannerMap";
import type { UnverifiedDeviceLocation } from "@/modules/visits/domain";
import { getVisitVerificationDisplay } from "@/modules/visits/verification-display";
import { ErrorState } from "@/components/ui/States";
import { getApprovalStatusDescriptor, StatusBadge } from "@/components/ui/StatusBadge";
import { AiVisitReportDraftPanel } from "@/components/visits/AiVisitReportDraftPanel";
import {
  ActiveVisitDuration,
  VisitExecutionClient,
} from "@/components/visits/VisitExecutionClient";
import { requireActiveWorkspace } from "@/lib/auth/workspace-context";
import type {
  AiFeatureAvailabilityStatus,
  VisitAiReportDraft,
} from "@/modules/ai-reports/domain";
import { OpenAiResponsesReportProvider } from "@/modules/ai-reports/openai-provider";
import { SupabaseAiReportsRepository } from "@/modules/ai-reports/repository";
import { getVisitAiReportDraftsStateForOrg } from "@/modules/ai-reports/service";
import type { VisitPlannedVsActualDetail } from "@/modules/reporting/domain";
import { SupabaseReportingRepository } from "@/modules/reporting/repository";
import { getVisitPlannedVsActualForOrg } from "@/modules/reporting/service";
import { SupabaseVisitsRepository } from "@/modules/visits/repository";

interface VisitDetailPageProps {
  params: Promise<{ visitId: string }>;
}

function formatDuration(checkIn: string | null, checkOut: string | null): string | null {
  if (!checkIn || !checkOut) return null;
  const ms = new Date(checkOut).getTime() - new Date(checkIn).getTime();
  if (!Number.isFinite(ms) || ms <= 0 || Date.parse(checkOut) > Date.now()) return null;
  return formatDurationMinutes(Math.round(ms / 60_000));
}

function formatTimeWithLatency(
  serverIso: string | null,
  deviceIso: string | null,
  timeZone: string
): string {
  if (!serverIso) return "Not recorded";
  const serverStr = formatVisitTimestamp(serverIso, timeZone);
  if (!deviceIso) return serverStr;
  const latencyMs = new Date(serverIso).getTime() - new Date(deviceIso).getTime();
  const latencySec = Math.round(latencyMs / 1000);
  if (Math.abs(latencySec) < 5) return serverStr;
  return `${serverStr} (Device logged: ${formatVisitTimestamp(deviceIso, timeZone)}, sync latency: ${latencySec}s)`;
}

function formatVisitTimestamp(value: string, timeZone: string) {
  if (timeZone === "UTC" || !Number.isFinite(Date.parse(value))) {
    return formatUtcTimestamp(value);
  }
  return (
    new Intl.DateTimeFormat("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone,
    }).format(new Date(value)) + " IST"
  );
}

function locationText(location: UnverifiedDeviceLocation) {
  if (location.status === "permission_denied") return "Permission denied";
  if (location.latitude === null || location.longitude === null) return "Not recorded";
  return `${location.latitude.toFixed(5)}, ${location.longitude.toFixed(5)}${location.accuracyMeters === null ? "" : ` (accuracy ±${Math.round(location.accuracyMeters)} m)`}`;
}

export default async function VisitDetailPage(
  props: VisitDetailPageProps
): Promise<ReactNode> {
  const { visitId } = await props.params;
  const context = await requireActiveWorkspace();
  const { user, activeOrgId, tenancyRepository, supabase } = context;

  let detail: VisitPlannedVsActualDetail | null = null;
  let errorMessage: string | null = null;

  let aiAvailability: AiFeatureAvailabilityStatus = {
    enabled: true,
    configuredOnServer: true,
    enabledForOrg: true,
    configuredModel: "gpt-4o-mini",
    dailyOrgQuota: 50,
    dailyOrgUsed: 0,
    dailyOrgRemaining: 50,
    disabledReason: null,
  };
  let initialAiDrafts: VisitAiReportDraft[] = [];
  let isOwnerOrCanWrite = true;

  try {
    const reportingRepository = new SupabaseReportingRepository(supabase);
    detail = await getVisitPlannedVsActualForOrg({
      user,
      candidateOrgId: activeOrgId,
      candidateVisitId: visitId,
      tenancyRepository,
      reportingRepository,
    });

    isOwnerOrCanWrite = Boolean(detail && detail.visit.employeeUserId === user.id);

    const visitsRepository = new SupabaseVisitsRepository(supabase);
    const aiReportsRepository = new SupabaseAiReportsRepository(supabase);
    const aiProvider = new OpenAiResponsesReportProvider();
    const aiOverview = await getVisitAiReportDraftsStateForOrg({
      user,
      candidateOrgId: activeOrgId,
      candidateVisitId: visitId,
      tenancyRepository,
      visitsRepository,
      aiReportsRepository,
      aiProvider,
    });

    aiAvailability = aiOverview.availability;
    initialAiDrafts = aiOverview.drafts;
  } catch (err) {
    errorMessage =
      err instanceof Error
        ? err.message
        : "An unexpected error occurred while loading visit details.";
  }

  if (errorMessage || !detail) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
        <Link href="/visits" className="card-meta">
          ← Back to Store Visits
        </Link>
        <ErrorState
          title="Visit execution record unavailable"
          message={
            errorMessage ??
            "This store visit record does not exist in your active workspace or you do not have permission to view it."
          }
        />
      </div>
    );
  }

  const { visit, stop, trip, store } = detail;
  const execution = isOwnerOrCanWrite
    ? await new SupabaseVisitsRepository(supabase).getTripStopExecutionContext(
        activeOrgId,
        stop.id
      )
    : null;
  const canAddLateEvidence = Boolean(
    execution?.trip.managerAssigned &&
    ["in_progress", "corrections_requested"].includes(execution.trip.status)
  );
  const canWriteVisit =
    isOwnerOrCanWrite &&
    (!execution?.trip.managerAssigned || execution.trip.status === "in_progress");
  const profiles = await tenancyRepository.getProfilesByUserIds([visit.employeeUserId]);
  const profile = profiles[visit.employeeUserId];
  const timeZone = store?.countryCode === "IN" ? "Asia/Kolkata" : "UTC";
  const { verified, label: verificationLabel } = getVisitVerificationDisplay(visit);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
      <section className="page-header" aria-labelledby="visit-detail-heading">
        <div className="page-header-text">
          <Link
            href="/visits"
            className="auth-back-link"
            style={{ marginBottom: "0.25rem" }}
          >
            ← Back to Store Visits
          </Link>
          <h1 id="visit-detail-heading" className="page-title">
            Store Visit Execution: {store?.name ?? "Retail Store"}
          </h1>
          <p className="page-subtitle">
            Trip: <strong>{trip.title}</strong> • Stop #{stop.sequenceNumber} (
            {store?.region ?? "Region"})
          </p>
        </div>
        <div className="page-actions">
          <StatusBadge
            descriptor={
              visit.status === "submitted"
                ? {
                    label: "Submitted for review",
                    symbol: "•",
                    tone: "warning",
                    ariaLabel: "Visit status: Submitted for review",
                  }
                : getApprovalStatusDescriptor(visit.status)
            }
          />
        </div>
      </section>

      <div className="card-grid">
        <div className="card">
          <div className="card-header">
            <h2 className="card-title" style={{ fontSize: "1rem" }}>
              Planned vs Actual Execution
            </h2>
          </div>
          <dl
            style={{
              margin: 0,
              display: "grid",
              gridTemplateColumns: "auto 1fr",
              gap: "0.5rem 1rem",
              fontSize: "0.875rem",
            }}
          >
            <dt style={{ color: "var(--text-secondary)" }}>Planned Arrival:</dt>
            <dd style={{ margin: 0 }}>
              {stop.plannedAt
                ? formatVisitTimestamp(stop.plannedAt, timeZone)
                : "Unscheduled"}
            </dd>
            <dt style={{ color: "var(--text-secondary)" }}>Actual Check-In:</dt>
            <dd style={{ margin: 0 }}>
              {formatTimeWithLatency(
                visit.checkedInAt,
                visit.checkInDeviceTimestamp ?? null,
                timeZone
              )}{" "}
              {visit.checkedInAt ? (
                <span
                  style={{
                    fontSize: "0.75rem",
                    padding: "0.125rem 0.375rem",
                    borderRadius: "var(--radius-sm)",
                    background:
                      visit.checkInSource === "automatic_geofence"
                        ? "#ECFDF5"
                        : "var(--bg-subtle)",
                    color:
                      visit.checkInSource === "automatic_geofence"
                        ? "#065F46"
                        : "var(--text-secondary)",
                    fontWeight: 600,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.35rem",
                  }}
                >
                  {visit.checkInSource === "automatic_geofence" ? (
                    <>
                      <Radio size={12} strokeWidth={2.2} aria-hidden="true" />
                      <span>Auto Geofence</span>
                    </>
                  ) : (
                    <>
                      <User size={12} strokeWidth={2.2} aria-hidden="true" />
                      <span>Manual</span>
                    </>
                  )}
                </span>
              ) : null}
            </dd>
            <dt style={{ color: "var(--text-secondary)" }}>Actual Check-Out:</dt>
            <dd style={{ margin: 0 }}>
              {formatTimeWithLatency(
                visit.checkedOutAt,
                visit.checkOutDeviceTimestamp ?? null,
                timeZone
              )}{" "}
              {visit.checkedOutAt ? (
                <span
                  style={{
                    fontSize: "0.75rem",
                    padding: "0.125rem 0.375rem",
                    borderRadius: "var(--radius-sm)",
                    background:
                      visit.checkOutSource === "automatic_geofence"
                        ? "#ECFDF5"
                        : "var(--bg-subtle)",
                    color:
                      visit.checkOutSource === "automatic_geofence"
                        ? "#065F46"
                        : "var(--text-secondary)",
                    fontWeight: 600,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.35rem",
                  }}
                >
                  {visit.checkOutSource === "automatic_geofence" ? (
                    <>
                      <Radio size={12} strokeWidth={2.2} aria-hidden="true" />
                      <span>Auto Geofence</span>
                    </>
                  ) : (
                    <>
                      <User size={12} strokeWidth={2.2} aria-hidden="true" />
                      <span>Manual</span>
                    </>
                  )}
                </span>
              ) : null}
            </dd>
            <dt style={{ color: "var(--text-secondary)" }}>Recorded Visit Duration:</dt>
            <dd style={{ margin: 0, fontWeight: 600 }}>
              {visit.status === "in_progress" && visit.checkedInAt ? (
                <ActiveVisitDuration
                  key={visit.checkedInAt}
                  checkedInAt={visit.checkedInAt}
                />
              ) : (
                (formatDuration(visit.checkedInAt, visit.checkedOutAt) ?? "Pending")
              )}
            </dd>
            <dt style={{ color: "var(--text-secondary)" }}>Verification:</dt>
            <dd style={{ margin: 0 }}>
              <span
                className={`status-badge status-badge--${verified ? "success" : "warning"}`}
              >
                {verified ? (
                  <CheckCircle2 size={12} aria-hidden="true" />
                ) : (
                  <AlertTriangle size={12} aria-hidden="true" />
                )}
                {verificationLabel}
              </span>
              {visit.verificationNotes ? (
                <span
                  style={{
                    display: "block",
                    marginTop: "0.25rem",
                    color: "#92400E",
                    fontSize: "0.8125rem",
                  }}
                >
                  Note: {visit.verificationNotes}
                </span>
              ) : null}
            </dd>
            <dt style={{ color: "var(--text-secondary)" }}>Assigned Executive:</dt>
            <dd style={{ margin: 0, overflowWrap: "anywhere" }}>
              {profile?.fullName?.trim() || profile?.email || "Employee name unavailable"}
            </dd>
          </dl>
        </div>

        <div className="card">
          <div className="card-header">
            <h2 className="card-title" style={{ fontSize: "1rem" }}>
              Store Location &amp; Coordinates
            </h2>
          </div>
          <p style={{ margin: "0 0 0.5rem", fontSize: "0.875rem" }}>
            <strong>{store?.name}</strong>
            <br />
            {store?.addressLine1}
            {store?.addressLine2 ? `, ${store.addressLine2}` : ""}
            <br />
            {store?.city}, {store?.stateProvince} {store?.postalCode}
          </p>
          {store?.latitude != null && store.longitude != null ? (
            <TripPlannerMap
              title="Saved store location"
              height="220px"
              stops={[
                {
                  sequenceNumber: stop.sequenceNumber,
                  storeName: store.name,
                  city: store.city,
                  region: store.region,
                  addressLine1: store.addressLine1,
                  latitude: store.latitude,
                  longitude: store.longitude,
                  geofenceRadiusMeters: visit.geofenceRadiusMeters,
                },
              ]}
            />
          ) : (
            <p className="card-meta">No saved store coordinates.</p>
          )}
          <dl style={{ fontSize: "0.8125rem", overflowWrap: "anywhere" }}>
            <dt>Store coordinates</dt>
            <dd style={{ margin: "0 0 0.5rem" }}>
              {store?.latitude != null && store.longitude != null
                ? `${store.latitude.toFixed(5)}, ${store.longitude.toFixed(5)}`
                : "Not recorded"}
            </dd>
            <dt>Check-in GPS</dt>
            <dd style={{ margin: "0 0 0.5rem" }}>
              {locationText(visit.checkInLocation)}
            </dd>
            <dt>Check-out GPS</dt>
            <dd style={{ margin: "0 0 0.5rem" }}>
              {locationText(visit.checkOutLocation)}
            </dd>
          </dl>
          <p className="card-meta" style={{ margin: 0, fontSize: "0.75rem" }}>
            Recorded GPS samples are device-reported. They do not prove continuous
            presence inside the store.
          </p>
        </div>
      </div>

      {/* Interactive Visit Execution Client */}
      <VisitExecutionClient
        activeOrgId={activeOrgId}
        visitId={visit.id}
        isOwnerOrCanWrite={canWriteVisit || canAddLateEvidence}
        canAddLateEvidence={canAddLateEvidence}
        initialVisitStatus={visit.status}
        initialChecklistItems={detail.checklistItems}
        initialEvidence={detail.evidence.map((e) => ({
          id: e.id,
          storagePath: e.storagePath,
          fileType: e.fileType,
          fileSize: e.fileSize,
          caption: e.caption,
          createdAt: e.createdAt,
        }))}
        initialNotes={visit.notes ?? ""}
      />

      {/* AI Visit Summary Assistant */}
      <AiVisitReportDraftPanel
        orgId={activeOrgId}
        visitId={visit.id}
        availability={aiAvailability}
        initialDrafts={initialAiDrafts}
        completedChecklistItems={detail.checklistItems
          .filter((item) => item.completedAt !== null)
          .map((item) => ({ id: item.id, label: item.label }))}
        uploadedEvidenceItems={detail.evidence.map((item) => ({
          id: item.id,
          caption: item.caption,
          fileType: item.fileType,
        }))}
      />
    </div>
  );
}
