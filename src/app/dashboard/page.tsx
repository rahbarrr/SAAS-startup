import Link from "next/link";
import type { ReactNode } from "react";
import { PlusCircle, Map, ClipboardList, Info, Download, Route } from "lucide-react";
import { RefreshDashboard } from "@/components/dashboard/RefreshDashboard";
import { ManagerDashboardClient } from "@/components/dashboard/ManagerDashboardClient";
import { GoalRingCard } from "@/components/ui/GoalRingCard";
import { EmptyState, ErrorState } from "@/components/ui/States";
import { getApprovalStatusDescriptor, StatusBadge } from "@/components/ui/StatusBadge";
import { requireActiveWorkspace } from "@/lib/auth/workspace-context";
import type { OrganizationAuditEvent } from "@/modules/audit/domain";
import { SupabaseAuditRepository } from "@/modules/audit/repository";
import { listAuditEventsForOrg } from "@/modules/audit/service";
import {
  DASHBOARD_METRIC_DEFINITIONS,
  type DashboardMetricsSummary,
  type PlannedVsActualStopRow,
} from "@/modules/reporting/domain";
import { SupabaseReportingRepository } from "@/modules/reporting/repository";
import { getManagerDashboardForOrg } from "@/modules/reporting/service";
import type { OrganizationMembership } from "@/modules/tenancy/domain";
import { listMembersForOrg } from "@/modules/tenancy/service";
import type { Trip } from "@/modules/trips/domain";
import { SupabaseTripsRepository } from "@/modules/trips/repository";
import { listManagerApprovalInboxForOrg, listTripsForOrg } from "@/modules/trips/service";
import type { Visit } from "@/modules/visits/domain";
import { SupabaseVisitsRepository } from "@/modules/visits/repository";
import { listVisitsForOrg } from "@/modules/visits/service";

export const metadata = {
  title: "Operations Dashboard | FieldTrack",
  description: "FieldTrack operational oversight, field visits, approvals, and metrics.",
};

interface DashboardPageProps {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}

function pickSingleParam(value: string | string[] | undefined): string | undefined {
  if (typeof value === "string" && value.trim().length > 0) {
    return value.trim();
  }
  return undefined;
}

function buildEmptyMetricsSummary(referenceDateUtc: string): DashboardMetricsSummary {
  return {
    tripsAwaitingApproval: 0,
    approvedTrips: 0,
    approvedTripsBreakdown: {
      approvedNotStarted: 0,
      inProgress: 0,
      completedAllStopsCheckedOut: 0,
    },
    tripsByStatus: {
      draft: 0,
      submitted: 0,
      approved: 0,
      in_progress: 0,
      completed: 0,
      changes_requested: 0,
      rejected: 0,
    },
    completedVisits: 0,
    pendingVisits: 0,
    exceptionsRequiringAttention: 0,
    definitions: DASHBOARD_METRIC_DEFINITIONS,
    timezoneBoundaryNote:
      "All date boundaries (startDateFrom, startDateTo, trip start_date/end_date) are evaluated as ISO-8601 calendar dates in UTC (YYYY-MM-DD), and all check-in/check-out timestamps are recorded in UTC.",
    referenceDateUtc,
  };
}

export default async function DashboardPage(
  props: DashboardPageProps
): Promise<ReactNode> {
  const context = await requireActiveWorkspace();
  const showAndroidUpgradeNotice = process.env.FIELDTRACK_ANDROID_APK_STORAGE === "vercel";
  const iosInstallUrl = process.env.FIELDTRACK_IOS_TESTFLIGHT_URL?.trim();
  const { user, activeOrgId, activeOrg, role, tenancyRepository, supabase } = context;

  const resolvedParams = (await props.searchParams) ?? {};
  const startDateFrom = pickSingleParam(resolvedParams.startDateFrom);
  const startDateTo = pickSingleParam(resolvedParams.startDateTo);
  const employeeUserId = pickSingleParam(resolvedParams.employeeUserId);
  const tripStatus = pickSingleParam(resolvedParams.tripStatus);
  const visitStatus = pickSingleParam(resolvedParams.visitStatus);
  const storeId = pickSingleParam(resolvedParams.storeId);
  const onlyExceptions = pickSingleParam(resolvedParams.onlyExceptions);
  const cursor = pickSingleParam(resolvedParams.cursor);

  const referenceDateUtc = new Date().toISOString().slice(0, 10);
  let metrics: DashboardMetricsSummary = buildEmptyMetricsSummary(referenceDateUtc);
  let items: PlannedVsActualStopRow[] = [];
  let nextCursor: string | null = null;
  let accessNote: string | null = null;
  let dashboardError: string | null = null;

  let pendingApprovals: readonly Trip[] = [];
  let inProgressTrips: readonly Trip[] = [];
  let recentVisits: readonly Visit[] = [];
  let recentAuditEvents: readonly OrganizationAuditEvent[] = [];
  let scopedMembers: readonly OrganizationMembership[] = [];

  let employeeTrips: readonly Trip[] = [];
  let employeeVisits: readonly Visit[] = [];

  const tripsRepository = new SupabaseTripsRepository(supabase);
  const visitsRepository = new SupabaseVisitsRepository(supabase);

  try {
    if (role === "manager" || role === "admin") {
      const reportingRepository = new SupabaseReportingRepository(supabase);
      const dashboard = await getManagerDashboardForOrg({
        user,
        candidateOrgId: activeOrgId,
        rawQuery: {
          startDateFrom,
          startDateTo,
          employeeUserId,
          tripStatus,
          visitStatus,
          storeId,
          onlyExceptions,
          cursor,
        },
        tenancyRepository,
        reportingRepository,
      });
      metrics = dashboard.metrics;
      items = dashboard.items;
      nextCursor = dashboard.pagination.nextCursor;

      const auditRepository = new SupabaseAuditRepository(supabase);

      const [pendingResult, inProgressResult, visitsResult, auditResult, membersResult] =
        await Promise.all([
          listManagerApprovalInboxForOrg({
            user,
            candidateOrgId: activeOrgId,
            rawQuery: { status: "submitted", limit: 10 },
            tenancyRepository,
            tripsRepository,
          }),
          listTripsForOrg({
            user,
            candidateOrgId: activeOrgId,
            rawQuery: { status: "in_progress", limit: 10 },
            tenancyRepository,
            tripsRepository,
          }),
          listVisitsForOrg({
            user,
            candidateOrgId: activeOrgId,
            rawQuery: { limit: 5 },
            tenancyRepository,
            visitsRepository,
          }),
          role === "admin"
            ? listAuditEventsForOrg({
                user,
                candidateOrgId: activeOrgId,
                rawQuery: { limit: 5 },
                tenancyRepository,
                auditRepository,
              })
            : Promise.resolve({ items: [] }),
          listMembersForOrg({
            user,
            candidateOrgId: activeOrgId,
            rawQuery: { limit: 100 },
            repository: tenancyRepository,
            scopeToAssignedTeam: role === "manager",
          }),
        ]);

      pendingApprovals = pendingResult.items;
      inProgressTrips = inProgressResult.items;
      recentVisits = visitsResult.items;
      recentAuditEvents = auditResult.items;
      scopedMembers = membersResult.items;
    } else {
      // Role is field_employee — load employee's own trips and visits
      accessNote =
        "You are signed in as a field representative. Showing your assigned trips and recorded visits. Organization-wide dashboard aggregates and CSV export require an active manager or admin membership.";

      const [myTripsResult, myVisitsResult] = await Promise.all([
        listTripsForOrg({
          user,
          candidateOrgId: activeOrgId,
          rawQuery: { limit: 10 },
          tenancyRepository,
          tripsRepository,
        }),
        listVisitsForOrg({
          user,
          candidateOrgId: activeOrgId,
          rawQuery: { limit: 10 },
          tenancyRepository,
          visitsRepository,
        }),
      ]);

      employeeTrips = myTripsResult.items;
      employeeVisits = myVisitsResult.items;
    }
  } catch (err) {
    dashboardError =
      err instanceof Error
        ? err.message
        : "An unexpected error occurred while loading dashboard operational metrics.";
  }

  const exportQuery = new URLSearchParams();
  if (startDateFrom) exportQuery.set("startDateFrom", startDateFrom);
  if (startDateTo) exportQuery.set("startDateTo", startDateTo);
  if (employeeUserId) exportQuery.set("employeeUserId", employeeUserId);
  if (tripStatus) exportQuery.set("tripStatus", tripStatus);
  if (visitStatus) exportQuery.set("visitStatus", visitStatus);
  if (storeId) exportQuery.set("storeId", storeId);
  if (onlyExceptions) exportQuery.set("onlyExceptions", onlyExceptions);

  const nextPageQuery = new URLSearchParams(exportQuery);
  if (nextCursor) nextPageQuery.set("cursor", nextCursor);
  const exportHref = `/api/orgs/${activeOrgId}/dashboard/export${exportQuery.toString() ? `?${exportQuery.toString()}` : ""}`;

  const totalTrips =
    metrics.tripsByStatus.draft +
    metrics.tripsByStatus.submitted +
    metrics.tripsByStatus.approved +
    metrics.tripsByStatus.in_progress +
    metrics.tripsByStatus.completed +
    metrics.tripsByStatus.changes_requested +
    metrics.tripsByStatus.rejected;

  const totalVisitsVolume = Math.max(1, metrics.completedVisits + metrics.pendingVisits);
  const completedVisitsPct = Math.round(
    (metrics.completedVisits / totalVisitsVolume) * 100
  );
  const pendingVisitsPct = Math.round((metrics.pendingVisits / totalVisitsVolume) * 100);
  const approvedTripsPct =
    totalTrips > 0 ? Math.round((metrics.approvedTrips / totalTrips) * 100) : 100;
  const awaitingApprovalPct =
    totalTrips > 0 ? Math.round((metrics.tripsAwaitingApproval / totalTrips) * 100) : 0;

  const isEmployee = role === "field_employee";
  const visitTotal = isEmployee
    ? employeeVisits.length
    : metrics.completedVisits + metrics.pendingVisits;
  const completedVisits = isEmployee
    ? employeeVisits.filter(
        (visit) => visit.status === "submitted" || visit.status === "reviewed"
      ).length
    : metrics.completedVisits;
  const activity = isEmployee
    ? employeeTrips.slice(0, 4).map((trip) => ({
        id: trip.id,
        title: trip.title,
        detail: `${trip.startDate} – ${trip.endDate}`,
        status: trip.status,
        href: `/trips/${trip.id}`,
      }))
    : recentVisits.slice(0, 4).map((visit) => ({
        id: visit.id,
        title: visit.checkedOutAt
          ? "Store checkout"
          : visit.checkedInAt
            ? "Store check-in"
            : "Visit scheduled",
        detail: new Intl.DateTimeFormat("en", {
          dateStyle: "medium",
          timeStyle: "short",
          timeZone: "UTC",
        }).format(new Date(visit.checkedOutAt ?? visit.checkedInAt ?? visit.createdAt)),
        status: visit.status,
        href: `/visits/${visit.id}`,
      }));

  return (
    <div className="dashboard-overview">
      <header className="dashboard-overview-header">
        <div>
          <p className="dashboard-workspace-name">{activeOrg.name}</p>
          <h1>{isEmployee ? "My field dashboard" : "Operations dashboard"}</h1>
          <p className="card-meta">
            {isEmployee
              ? "Your routes and store visits"
              : "Trip approvals and field execution"}
          </p>
        </div>
        <div className="dashboard-overview-actions">
          <RefreshDashboard />
          {isEmployee ? (
            <Link href="/stores" className="btn btn-secondary">
              Browse stores
            </Link>
          ) : (
            <a href={exportHref} className="btn btn-secondary">
              <Download size={16} aria-hidden="true" /> Export CSV
            </a>
          )}
          <Link href="/trips/new" className="btn btn-primary">
            <PlusCircle size={16} aria-hidden="true" /> Plan a trip
          </Link>
        </div>
      </header>

      <section className="card" aria-labelledby="mobile-app-downloads">
        <h2 id="mobile-app-downloads">FieldTrack mobile app</h2>
        {process.env.FIELDTRACK_ANDROID_DOWNLOAD_ENABLED === "true" ? (
          <>
            <p className="card-meta">
              Install FieldTrack on a supported Android phone.
            </p>
            <a
              href="/dashboard/mobile-app/android"
              className="btn btn-secondary"
              aria-describedby={showAndroidUpgradeNotice ? "android-upgrade-help" : undefined}
            >
              <Download size={16} aria-hidden="true" /> Download Android APK
            </a>
            {showAndroidUpgradeNotice && (
              <p id="android-upgrade-help" className="card-meta">
                Upgrading from the test APK? Sync any pending work, then uninstall the test build before installing this release.
              </p>
            )}
          </>
        ) : (
          <p className="card-meta">Android dashboard download is pending upload.</p>
        )}
        {iosInstallUrl && /^https:\/\/testflight\.apple\.com\/join\/[a-z0-9]+$/i.test(iosInstallUrl) ? (
          <p>
            <a href={iosInstallUrl} className="btn btn-secondary">
              <Download size={16} aria-hidden="true" /> Install on iPhone with TestFlight
            </a>
          </p>
        ) : (
          <p className="card-meta">iPhone installation is not available yet.</p>
        )}
      </section>

      {!dashboardError && (
        <section className="dashboard-summary-grid" aria-label="Fieldwork overview">
          <article className="dashboard-visit-summary">
            <ClipboardList size={22} aria-hidden="true" />
            <h2>{isEmployee ? "My recent visits" : "Visit progress"}</h2>
            <p className="dashboard-visit-count">
              <strong>{completedVisits}</strong> of {visitTotal} completed
            </p>
            {visitTotal > 0 ? (
              <progress
                aria-label="Completed visits"
                max={visitTotal}
                value={completedVisits}
              />
            ) : (
              <p className="dashboard-visit-empty">No visits to summarize.</p>
            )}
            <Link href="/visits">
              View visits <span aria-hidden="true">→</span>
            </Link>
          </article>

          <section
            className="card dashboard-recent-activity"
            aria-labelledby="dashboard-recent-heading"
          >
            <div className="card-header">
              <div>
                <h2 id="dashboard-recent-heading" className="card-title">
                  {isEmployee ? "Recent trips" : "Recent visits"}
                </h2>
                <p className="card-meta">
                  {isEmployee ? "Your assigned routes" : "Visit timestamps in UTC"}
                </p>
              </div>
              <Route size={20} aria-hidden="true" />
            </div>
            {activity.length ? (
              <ul className="dashboard-recent-list">
                {activity.map((entry) => (
                  <li key={entry.id}>
                    <Link href={entry.href}>
                      <span>
                        <strong>{entry.title}</strong>
                        <small>{entry.detail}</small>
                      </span>
                      <StatusBadge
                        descriptor={getApprovalStatusDescriptor(entry.status)}
                      />
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="card-meta">
                {isEmployee ? "No recent trips." : "No recent visits."}
              </p>
            )}
          </section>
        </section>
      )}

      {dashboardError ? (
        <section className="card dashboard-exception-card">
          <ErrorState title="Dashboard data unavailable" message={dashboardError} />
          {exportQuery.size || cursor ? (
            <Link href="/dashboard" className="btn btn-secondary">
              Reset filters
            </Link>
          ) : null}
        </section>
      ) : null}

      {accessNote ? (
        <div role="note" className="alert alert--info">
          <Info size={16} aria-hidden="true" />
          <div>
            <strong>Role Scope Notice:</strong> {accessNote}
          </div>
        </div>
      ) : null}

      {/* Field Employee View */}
      {dashboardError ? null : role === "field_employee" ? (
        <div
          className="dashboard-employee-stack"
          style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}
        >
          <div className="kpi-grid kpi-grid--three">
            <GoalRingCard
              title="My Field Trips"
              subtitle="Assigned itineraries"
              value={employeeTrips.length}
              totalLabel="in active workspace"
              percentage={
                employeeTrips.length > 0
                  ? Math.round(
                      (employeeTrips.filter(
                        (t) =>
                          t.status === "approved" ||
                          t.status === "in_progress" ||
                          t.status === "completed"
                      ).length /
                        employeeTrips.length) *
                        100
                    )
                  : 0
              }
              tone="blue"
              icon={
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21" />
                  <line x1="9" y1="3" x2="9" y2="18" />
                  <line x1="15" y1="6" x2="15" y2="21" />
                </svg>
              }
              actionHref="/trips"
              actionLabel="View Trips →"
              primarySegmentLabel={`Assigned (${employeeTrips.length})`}
              secondarySegmentLabel="Active Scope"
            />

            <GoalRingCard
              title="Recorded Visits"
              subtitle="Recent store executions"
              value={employeeVisits.length}
              totalLabel="committed store visits"
              percentage={
                employeeVisits.length > 0
                  ? Math.round(
                      (employeeVisits.filter(
                        (v) => v.status === "submitted" || v.status === "reviewed"
                      ).length /
                        employeeVisits.length) *
                        100
                    )
                  : 0
              }
              tone="blue"
              icon={
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
                  <circle cx="12" cy="10" r="3" />
                </svg>
              }
              actionHref="/visits"
              actionLabel="View Visits →"
              primarySegmentLabel={`Submitted (${employeeVisits.length})`}
              secondarySegmentLabel="150m Geofence"
            />

            <GoalRingCard
              title="Stores Directory"
              subtitle="Browse retail accounts"
              value="Directory"
              totalLabel="150m geofence verified"
              percentage={100}
              tone="obsidian"
              icon={
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                  <polyline points="9 22 9 12 15 12 15 22" />
                </svg>
              }
              actionHref="/stores"
              actionLabel="Browse Stores →"
              primarySegmentLabel="Active Accounts"
              secondarySegmentLabel="GPS Enabled"
            />
          </div>

          {/* Quick Actions */}
          <div className="quick-actions">
            <Link href="/trips/new" className="quick-action">
              <div className="quick-action-icon">
                <PlusCircle size={20} aria-hidden="true" />
              </div>
              <div className="quick-action-text">
                <span>Plan Field Trip</span>
                <span className="quick-action-desc">Create multi-stop route</span>
              </div>
            </Link>
            <Link href="/trips" className="quick-action">
              <div className="quick-action-icon">
                <Map size={20} aria-hidden="true" />
              </div>
              <div className="quick-action-text">
                <span>My Field Itineraries</span>
                <span className="quick-action-desc">Check status and stops</span>
              </div>
            </Link>
            <Link href="/visits" className="quick-action">
              <div className="quick-action-icon">
                <ClipboardList size={20} aria-hidden="true" />
              </div>
              <div className="quick-action-text">
                <span>Store Visit Checklists</span>
                <span className="quick-action-desc">Execute on-site evidence</span>
              </div>
            </Link>
          </div>

          {/* Employee Trips List */}
          <section className="card" aria-labelledby="my-trips-heading">
            <div className="card-header">
              <h2 id="my-trips-heading" className="card-title">
                My Recent Field Trips
              </h2>
              <Link href="/trips" className="btn btn-sm btn-secondary">
                View All Trips →
              </Link>
            </div>

            {employeeTrips.length === 0 ? (
              <EmptyState
                title="No field trips planned yet"
                description="Create your first itinerary to schedule store visits and request approval."
                actionLabel="Plan New Trip"
                actionHref="/trips/new"
              />
            ) : (
              <div className="table-container">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th scope="col">Trip Title</th>
                      <th scope="col">Schedule</th>
                      <th scope="col">Status</th>
                      <th scope="col">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {employeeTrips.map((trip) => (
                      <tr key={trip.id}>
                        <td data-label="Trip">
                          <strong>{trip.title}</strong>
                        </td>
                        <td data-label="Schedule">
                          {trip.startDate} to {trip.endDate}
                        </td>
                        <td data-label="Status">
                          <StatusBadge
                            descriptor={getApprovalStatusDescriptor(trip.status)}
                          />
                        </td>
                        <td data-label="Action">
                          <Link
                            href={`/trips/${trip.id}`}
                            className="btn btn-sm btn-secondary"
                          >
                            View Itinerary →
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Employee Today's Schedule, Active Trip, Pending Tasks, GPS Tracking Status & Personal Visit History */}
          <div
            className="card-grid"
            style={{
              gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
              gap: "1rem",
            }}
          >
            <section className="card" aria-labelledby="employee-active-trip-heading">
              <div className="card-header">
                <h2 id="employee-active-trip-heading" className="card-title">
                  Today&apos;s Schedule &amp; Current Active Trip
                </h2>
              </div>
              {(() => {
                const activeTrip = employeeTrips.find(
                  (t) => t.status === "in_progress" || t.status === "approved"
                );
                if (!activeTrip) {
                  return (
                    <p className="card-meta" style={{ margin: 0 }}>
                      No active or approved trip scheduled for today ({referenceDateUtc}).
                      Use <Link href="/trips/new">Plan New Trip</Link> to request a field
                      route.
                    </p>
                  );
                }
                return (
                  <div
                    style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}
                  >
                    <strong>{activeTrip.title}</strong>
                    <span className="card-meta">
                      {activeTrip.startDate} → {activeTrip.endDate} • Status:{" "}
                      {activeTrip.status.replace("_", " ")}
                    </span>
                    <div style={{ display: "flex", gap: "0.5rem", marginTop: "0.25rem" }}>
                      <Link
                        href={`/trips/${activeTrip.id}`}
                        className="btn btn-sm btn-primary"
                      >
                        {activeTrip.status === "in_progress"
                          ? "Continue / End Trip →"
                          : "Start Trip / Check In →"}
                      </Link>
                    </div>
                  </div>
                );
              })()}
            </section>

            <section className="card" aria-labelledby="employee-tasks-gps-heading">
              <div className="card-header">
                <h2 id="employee-tasks-gps-heading" className="card-title">
                  Pending Tasks &amp; GPS Tracking Status
                </h2>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    fontSize: "0.85rem",
                  }}
                >
                  <span>GPS Tracking Status:</span>
                  <span className="status-badge status-badge--info">
                    {employeeTrips.some((t) => t.status === "in_progress")
                      ? "Active Trip Session (60s cadence)"
                      : "Standby (Point-in-time check-in only)"}
                  </span>
                </div>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    fontSize: "0.85rem",
                  }}
                >
                  <span>Pending Tasks / Drafts:</span>
                  <strong>
                    {
                      employeeTrips.filter(
                        (t) => t.status === "draft" || t.status === "changes_requested"
                      ).length
                    }{" "}
                    itineraries
                  </strong>
                </div>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    fontSize: "0.85rem",
                  }}
                >
                  <span>My Store Visits Recorded:</span>
                  <strong>{employeeVisits.length} visits</strong>
                </div>
                <div style={{ display: "flex", gap: "0.5rem", marginTop: "0.25rem" }}>
                  <Link href="/visits" className="btn btn-sm btn-secondary">
                    Store Check-in / History →
                  </Link>
                  <Link href="/notifications" className="btn btn-sm btn-secondary">
                    My Notifications →
                  </Link>
                </div>
              </div>
            </section>
          </div>
        </div>
      ) : (
        /* Manager / Admin View */
        <>
          {/* Role-Specific Executive Summary Strip (Admin vs Manager) */}
          <section
            className="card"
            aria-label={
              role === "admin"
                ? "Administrator organization overview"
                : "Manager assigned team overview"
            }
          >
            <div className="card-header">
              <div>
                <h2 className="card-title">
                  {role === "admin"
                    ? "Complete Organization Overview & Governance"
                    : "Assigned Team & Territory Operations"}
                </h2>
                <p className="card-meta">
                  {role === "admin"
                    ? `Full organization visibility across ${scopedMembers.length} loaded members, ${totalTrips} trips, and ${metrics.completedVisits + metrics.pendingVisits} store visits.`
                    : `Scoped operational visibility across ${scopedMembers.length} loaded team members, ${inProgressTrips.length} recently loaded active trips, and ${pendingApprovals.length} recently loaded pending approvals.`}
                </p>
              </div>
              <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                <Link href="/team" className="btn btn-sm btn-secondary">
                  {role === "admin"
                    ? `User & Role Management (${scopedMembers.length})`
                    : `Assigned Team (${scopedMembers.length})`}
                </Link>
                <Link href="/reports" className="btn btn-sm btn-secondary">
                  {role === "admin" ? "Organization Analytics" : "Team Reports"}
                </Link>
                {role === "admin" ? (
                  <>
                    <Link href="/ai-insights" className="btn btn-sm btn-secondary">
                      AI Insights
                    </Link>
                    <Link href="/audit" className="btn btn-sm btn-secondary">
                      Audit Logs
                    </Link>
                    <Link href="/settings" className="btn btn-sm btn-secondary">
                      Organization Settings
                    </Link>
                  </>
                ) : (
                  <Link href="/settings" className="btn btn-sm btn-secondary">
                    My Profile
                  </Link>
                )}
              </div>
            </div>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                gap: "0.75rem",
                marginTop: "0.5rem",
              }}
            >
              <div className="status-tile">
                <span className="status-tile-name">
                  {role === "admin" ? "Loaded Members" : "Loaded Team Members"}
                </span>
                <div className="status-tile-count">{scopedMembers.length}</div>
              </div>
              <div className="status-tile">
                <span className="status-tile-name">
                  {role === "admin" ? "Active Trips" : "Team Active Trips"}
                </span>
                <div className="status-tile-count">
                  {metrics.tripsByStatus.in_progress}
                </div>
              </div>
              <div className="status-tile">
                <span className="status-tile-name">Completed Trips</span>
                <div className="status-tile-count">{metrics.tripsByStatus.completed}</div>
              </div>
              <div className="status-tile">
                <span className="status-tile-name">Pending Approvals</span>
                <div className="status-tile-count">{metrics.tripsAwaitingApproval}</div>
              </div>
              <div className="status-tile">
                <span className="status-tile-name">Store Visits</span>
                <div className="status-tile-count">{metrics.completedVisits}</div>
              </div>
            </div>
          </section>

          {/* Section 5: Operational Circular Ring KPI Cards Grid (Reference Goal Ring Cards) */}
          <section
            className="kpi-grid"
            aria-label="Documented operational metrics summary"
          >
            <GoalRingCard
              title={metrics.definitions.tripsAwaitingApproval.label}
              subtitle="Awaiting manager review"
              value={metrics.tripsAwaitingApproval}
              totalLabel={`of ${totalTrips} scheduled trips`}
              percentage={awaitingApprovalPct}
              tone="obsidian"
              icon={
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="12" cy="12" r="10" />
                  <polyline points="12 6 12 12 16 14" />
                </svg>
              }
              badge={
                <Link href="/approvals" style={{ textDecoration: "none" }}>
                  <StatusBadge descriptor={getApprovalStatusDescriptor("submitted")} />
                </Link>
              }
              actionHref="/approvals"
              actionLabel="Review →"
              ruleSummary={metrics.definitions.tripsAwaitingApproval.formulaSummary}
              primarySegmentLabel={`Submitted (${metrics.tripsAwaitingApproval})`}
              secondarySegmentLabel={`Decided (${Math.max(0, totalTrips - metrics.tripsAwaitingApproval)})`}
            />

            <GoalRingCard
              title={metrics.definitions.approvedTrips.label}
              subtitle={`${metrics.approvedTripsBreakdown.approvedNotStarted} ready • ${metrics.approvedTripsBreakdown.inProgress} active`}
              value={metrics.approvedTrips}
              totalLabel={`of ${totalTrips} total trips`}
              percentage={approvedTripsPct}
              tone="blue"
              icon={
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                  <polyline points="22 4 12 14.01 9 11.01" />
                </svg>
              }
              badge={
                <Link
                  href="/dashboard?tripStatus=approved"
                  style={{ textDecoration: "none" }}
                >
                  <StatusBadge descriptor={getApprovalStatusDescriptor("approved")} />
                </Link>
              }
              actionHref="/dashboard?tripStatus=approved"
              actionLabel="Filter →"
              ruleSummary={metrics.definitions.approvedTrips.completionRuleNote}
              primarySegmentLabel={`Active/Done (${metrics.approvedTripsBreakdown.inProgress + metrics.approvedTripsBreakdown.completedAllStopsCheckedOut})`}
              secondarySegmentLabel={`Not Started (${metrics.approvedTripsBreakdown.approvedNotStarted})`}
            />

            <GoalRingCard
              title={metrics.definitions.completedVisits.label}
              subtitle="Completed & submitted visits"
              value={metrics.completedVisits}
              totalLabel={`of ${totalVisitsVolume} store stops`}
              percentage={completedVisitsPct}
              tone="blue"
              icon={
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
                  <circle cx="12" cy="10" r="3" />
                </svg>
              }
              badge={
                <Link
                  href="/dashboard?visitStatus=submitted"
                  style={{ textDecoration: "none" }}
                >
                  <StatusBadge descriptor={getApprovalStatusDescriptor("completed")} />
                </Link>
              }
              actionHref="/dashboard?visitStatus=submitted"
              actionLabel="Filter →"
              ruleSummary={metrics.definitions.completedVisits.formulaSummary}
              primarySegmentLabel={`Checked Out (${metrics.completedVisits})`}
              secondarySegmentLabel={`Remaining (${metrics.pendingVisits})`}
            />

            <GoalRingCard
              title={metrics.definitions.pendingVisits.label}
              subtitle="Scheduled or active in field"
              value={metrics.pendingVisits}
              totalLabel={`of ${totalVisitsVolume} store stops`}
              percentage={pendingVisitsPct}
              tone="obsidian"
              icon={
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                  <line x1="16" y1="2" x2="16" y2="6" />
                  <line x1="8" y1="2" x2="8" y2="6" />
                  <line x1="3" y1="10" x2="21" y2="10" />
                </svg>
              }
              badge={
                <Link
                  href="/dashboard?visitStatus=in_progress"
                  style={{ textDecoration: "none" }}
                >
                  <StatusBadge descriptor={getApprovalStatusDescriptor("in_progress")} />
                </Link>
              }
              actionHref="/dashboard?visitStatus=in_progress"
              actionLabel="Filter →"
              ruleSummary={metrics.definitions.pendingVisits.formulaSummary}
              primarySegmentLabel={`In Field (${metrics.pendingVisits})`}
              secondarySegmentLabel={`Done (${metrics.completedVisits})`}
            />

            <article className="card dashboard-exception-card">
              <h3 className="card-title">
                {metrics.definitions.exceptionsRequiringAttention.label}
              </h3>
              <strong>{metrics.exceptionsRequiringAttention}</strong>
              <p className="card-meta">
                {metrics.definitions.exceptionsRequiringAttention.formulaSummary}
              </p>
              <Link href="/dashboard?onlyExceptions=true" className="btn btn-secondary">
                View exceptions
              </Link>
            </article>
          </section>

          {/* Section 6: Trips by Status Lifecycle Visualization */}
          <section
            className="status-distribution-card"
            aria-labelledby="status-distribution-heading"
          >
            <div className="status-distribution-header">
              <div>
                <h2 id="status-distribution-heading" className="card-title">
                  Trip Lifecycle Distribution
                </h2>
                <p className="card-meta">
                  Fleet status breakdown across {totalTrips} scheduled itineraries in
                  active scope
                </p>
              </div>
              <div className="status-distribution-actions">
                <Link href="/trips" className="btn btn-sm btn-outline">
                  All Itineraries ({totalTrips}) →
                </Link>
              </div>
            </div>

            {/* Segmented Distribution Progress Bar */}
            <div
              className="status-bar-track"
              role="progressbar"
              aria-label="Trip status distribution"
              aria-valuenow={totalTrips}
            >
              {totalTrips > 0 ? (
                <>
                  {metrics.tripsByStatus.approved > 0 ? (
                    <div
                      className="status-bar-segment status-bar-segment--approved"
                      style={{
                        width: `${(metrics.tripsByStatus.approved / totalTrips) * 100}%`,
                      }}
                      title={`Approved: ${metrics.tripsByStatus.approved} (${Math.round((metrics.tripsByStatus.approved / totalTrips) * 100)}%)`}
                    />
                  ) : null}
                  {metrics.tripsByStatus.in_progress > 0 ? (
                    <div
                      className="status-bar-segment status-bar-segment--in-progress"
                      style={{
                        width: `${(metrics.tripsByStatus.in_progress / totalTrips) * 100}%`,
                      }}
                      title={`In Progress: ${metrics.tripsByStatus.in_progress} (${Math.round((metrics.tripsByStatus.in_progress / totalTrips) * 100)}%)`}
                    />
                  ) : null}
                  {metrics.tripsByStatus.completed > 0 ? (
                    <div
                      className="status-bar-segment status-bar-segment--completed"
                      style={{
                        width: `${(metrics.tripsByStatus.completed / totalTrips) * 100}%`,
                      }}
                      title={`Completed: ${metrics.tripsByStatus.completed} (${Math.round((metrics.tripsByStatus.completed / totalTrips) * 100)}%)`}
                    />
                  ) : null}
                  {metrics.tripsByStatus.submitted > 0 ? (
                    <div
                      className="status-bar-segment status-bar-segment--submitted"
                      style={{
                        width: `${(metrics.tripsByStatus.submitted / totalTrips) * 100}%`,
                      }}
                      title={`Submitted: ${metrics.tripsByStatus.submitted} (${Math.round((metrics.tripsByStatus.submitted / totalTrips) * 100)}%)`}
                    />
                  ) : null}
                  {metrics.tripsByStatus.changes_requested > 0 ? (
                    <div
                      className="status-bar-segment status-bar-segment--changes"
                      style={{
                        width: `${(metrics.tripsByStatus.changes_requested / totalTrips) * 100}%`,
                      }}
                      title={`Changes Requested: ${metrics.tripsByStatus.changes_requested} (${Math.round((metrics.tripsByStatus.changes_requested / totalTrips) * 100)}%)`}
                    />
                  ) : null}
                  {metrics.tripsByStatus.rejected > 0 ? (
                    <div
                      className="status-bar-segment status-bar-segment--rejected"
                      style={{
                        width: `${(metrics.tripsByStatus.rejected / totalTrips) * 100}%`,
                      }}
                      title={`Rejected: ${metrics.tripsByStatus.rejected} (${Math.round((metrics.tripsByStatus.rejected / totalTrips) * 100)}%)`}
                    />
                  ) : null}
                  {metrics.tripsByStatus.draft > 0 ? (
                    <div
                      className="status-bar-segment status-bar-segment--draft"
                      style={{
                        width: `${(metrics.tripsByStatus.draft / totalTrips) * 100}%`,
                      }}
                      title={`Draft: ${metrics.tripsByStatus.draft} (${Math.round((metrics.tripsByStatus.draft / totalTrips) * 100)}%)`}
                    />
                  ) : null}
                </>
              ) : (
                <div
                  className="status-bar-segment status-bar-segment--empty"
                  style={{ width: "100%" }}
                />
              )}
            </div>

            {/* Status Tiles Grid */}
            <div className="status-tiles-grid kpi-status-chips">
              <Link
                href="/dashboard?tripStatus=submitted"
                className={`status-tile ${tripStatus === "submitted" ? "status-tile--active" : ""}`}
              >
                <div className="status-tile-header">
                  <span className="status-tile-dot status-tile-dot--warning" />
                  <span className="status-tile-name">Submitted</span>
                </div>
                <div className="status-tile-count">{metrics.tripsByStatus.submitted}</div>
                <span className="status-tile-pct">
                  {totalTrips > 0
                    ? `${Math.round((metrics.tripsByStatus.submitted / totalTrips) * 100)}%`
                    : "0%"}
                </span>
              </Link>

              <Link
                href="/dashboard?tripStatus=approved"
                className={`status-tile ${tripStatus === "approved" ? "status-tile--active" : ""}`}
              >
                <div className="status-tile-header">
                  <span className="status-tile-dot status-tile-dot--primary" />
                  <span className="status-tile-name">Approved</span>
                </div>
                <div className="status-tile-count">{metrics.tripsByStatus.approved}</div>
                <span className="status-tile-pct">
                  {totalTrips > 0
                    ? `${Math.round((metrics.tripsByStatus.approved / totalTrips) * 100)}%`
                    : "0%"}
                </span>
              </Link>

              <Link
                href="/dashboard?tripStatus=in_progress"
                className={`status-tile ${tripStatus === "in_progress" ? "status-tile--active" : ""}`}
              >
                <div className="status-tile-header">
                  <span className="status-tile-dot status-tile-dot--info" />
                  <span className="status-tile-name">In Progress</span>
                </div>
                <div className="status-tile-count">
                  {metrics.tripsByStatus.in_progress}
                </div>
                <span className="status-tile-pct">
                  {totalTrips > 0
                    ? `${Math.round((metrics.tripsByStatus.in_progress / totalTrips) * 100)}%`
                    : "0%"}
                </span>
              </Link>

              <Link
                href="/dashboard?tripStatus=completed"
                className={`status-tile ${tripStatus === "completed" ? "status-tile--active" : ""}`}
              >
                <div className="status-tile-header">
                  <span className="status-tile-dot status-tile-dot--success" />
                  <span className="status-tile-name">Completed</span>
                </div>
                <div className="status-tile-count">{metrics.tripsByStatus.completed}</div>
                <span className="status-tile-pct">
                  {totalTrips > 0
                    ? `${Math.round((metrics.tripsByStatus.completed / totalTrips) * 100)}%`
                    : "0%"}
                </span>
              </Link>

              <Link
                href="/dashboard?tripStatus=draft"
                className={`status-tile ${tripStatus === "draft" ? "status-tile--active" : ""}`}
              >
                <div className="status-tile-header">
                  <span className="status-tile-dot status-tile-dot--neutral" />
                  <span className="status-tile-name">Draft</span>
                </div>
                <div className="status-tile-count">{metrics.tripsByStatus.draft}</div>
                <span className="status-tile-pct">
                  {totalTrips > 0
                    ? `${Math.round((metrics.tripsByStatus.draft / totalTrips) * 100)}%`
                    : "0%"}
                </span>
              </Link>

              <Link
                href="/dashboard?tripStatus=changes_requested"
                className={`status-tile ${tripStatus === "changes_requested" ? "status-tile--active" : ""}`}
              >
                <div className="status-tile-header">
                  <span className="status-tile-dot status-tile-dot--warning" />
                  <span className="status-tile-name">Changes Req.</span>
                </div>
                <div className="status-tile-count">
                  {metrics.tripsByStatus.changes_requested}
                </div>
                <span className="status-tile-pct">
                  {totalTrips > 0
                    ? `${Math.round((metrics.tripsByStatus.changes_requested / totalTrips) * 100)}%`
                    : "0%"}
                </span>
              </Link>

              <Link
                href="/dashboard?tripStatus=rejected"
                className={`status-tile ${tripStatus === "rejected" ? "status-tile--active" : ""}`}
              >
                <div className="status-tile-header">
                  <span className="status-tile-dot status-tile-dot--danger" />
                  <span className="status-tile-name">Rejected</span>
                </div>
                <div className="status-tile-count">{metrics.tripsByStatus.rejected}</div>
                <span className="status-tile-pct">
                  {totalTrips > 0
                    ? `${Math.round((metrics.tripsByStatus.rejected / totalTrips) * 100)}%`
                    : "0%"}
                </span>
              </Link>
            </div>
          </section>

          {/* Database-Driven Manager Operations Telemetry */}
          <ManagerDashboardClient
            pendingApprovals={pendingApprovals}
            inProgressTrips={inProgressTrips}
            recentVisits={recentVisits}
            timelineEvents={recentAuditEvents}
            showAudit={role === "admin"}
          />

          {/* Filter and CSV Export Section */}
          <section className="card" aria-labelledby="dashboard-filters-heading">
            <div className="card-header">
              <div>
                <h2 id="dashboard-filters-heading" className="card-title">
                  Filter Authorized Results &amp; Export CSV
                </h2>
                <p className="card-meta">
                  {metrics.timezoneBoundaryNote} Reference Date (UTC):{" "}
                  <code>{metrics.referenceDateUtc}</code>
                </p>
              </div>
              {exportHref ? (
                <a href={exportHref} className="btn btn-secondary">
                  Export Filtered Result Set (CSV)
                </a>
              ) : null}
            </div>

            <form
              method="get"
              action="/dashboard"
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "1rem",
                marginTop: "0.5rem",
              }}
            >
              {storeId && <input type="hidden" name="storeId" value={storeId} />}
              <div className="card-grid">
                <div className="form-group">
                  <label htmlFor="filter-start-from" className="form-label">
                    Trip Start Date From (UTC)
                  </label>
                  <input
                    id="filter-start-from"
                    name="startDateFrom"
                    type="date"
                    defaultValue={startDateFrom ?? ""}
                    className="form-input"
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="filter-start-to" className="form-label">
                    Trip Start Date To (UTC)
                  </label>
                  <input
                    id="filter-start-to"
                    name="startDateTo"
                    type="date"
                    defaultValue={startDateTo ?? ""}
                    className="form-input"
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="filter-trip-status" className="form-label">
                    Trip Status
                  </label>
                  <select
                    id="filter-trip-status"
                    name="tripStatus"
                    defaultValue={tripStatus ?? ""}
                    className="form-select"
                  >
                    <option value="">All Trip Statuses</option>
                    <option value="submitted">Submitted (Awaiting Approval)</option>
                    <option value="approved">Approved</option>
                    <option value="in_progress">In Progress</option>
                    <option value="completed">Completed</option>
                    <option value="changes_requested">Changes Requested</option>
                    <option value="rejected">Rejected</option>
                  </select>
                </div>

                <div className="form-group">
                  <label htmlFor="filter-visit-status" className="form-label">
                    Visit Status
                  </label>
                  <select
                    id="filter-visit-status"
                    name="visitStatus"
                    defaultValue={visitStatus ?? ""}
                    className="form-select"
                  >
                    <option value="">All Visit Statuses</option>
                    <option value="not_started">Not Started</option>
                    <option value="in_progress">In Progress</option>
                    <option value="submitted">Submitted (Checked Out)</option>
                    <option value="reviewed">Reviewed</option>
                  </select>
                </div>
              </div>

              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "0.75rem",
                  paddingTop: "0.5rem",
                  borderTop: "1px solid var(--border-default)",
                }}
              >
                <label
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.5rem",
                    cursor: "pointer",
                    minHeight: "var(--touch-target-min)",
                    fontSize: "0.875rem",
                    fontWeight: 500,
                  }}
                >
                  <input
                    type="checkbox"
                    name="onlyExceptions"
                    value="true"
                    defaultChecked={onlyExceptions === "true"}
                  />
                  <span>Show only records requiring attention / exceptions</span>
                </label>

                <div style={{ display: "flex", gap: "0.75rem" }}>
                  <button type="submit" className="btn btn-primary">
                    Apply Filters
                  </button>
                  <Link href="/dashboard" className="btn btn-secondary">
                    Clear Filters
                  </Link>
                </div>
              </div>
            </form>
          </section>

          {/* Planned vs Actual Stop Execution Table */}
          <section className="card" aria-labelledby="planned-vs-actual-heading">
            <div className="card-header">
              <div>
                <h2 id="planned-vs-actual-heading" className="card-title">
                  Planned vs Actual Trip Stop Execution ({items.length})
                </h2>
                <p className="card-meta">
                  Location is displayed strictly as a point-in-time check-in/out record,
                  not live tracking. Device coordinates are unverified device-reported
                  values.
                </p>
              </div>
              <span className="badge-info">Server-verified check-in/out records</span>
            </div>

            {items.length === 0 ? (
              <EmptyState
                title="No matching trip or visit records"
                description="No authorized records in your active organization match the selected filters."
                actionLabel="View Field Trips"
                actionHref="/trips"
              />
            ) : (
              <div className="table-container">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th scope="col">Trip</th>
                      <th scope="col">Stop</th>
                      <th scope="col">Store / Territory</th>
                      <th scope="col">Planned At (UTC)</th>
                      <th scope="col">Check-In / Out</th>
                      <th scope="col">Checklist</th>
                      <th scope="col">Evidence</th>
                      <th scope="col">Status</th>
                      <th scope="col">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((row) => (
                      <tr
                        key={row.tripStopId}
                        className={row.requiresAttention ? "is-attention" : undefined}
                      >
                        <td data-label="Trip">
                          <div style={{ display: "flex", flexDirection: "column" }}>
                            <strong style={{ fontSize: "0.875rem" }}>
                              {row.tripTitle}
                            </strong>
                            <span className="card-meta" style={{ fontSize: "0.75rem" }}>
                              Rep: {row.ownerUserId}
                            </span>
                          </div>
                        </td>
                        <td data-label="Stop">Stop #{row.sequenceNumber}</td>
                        <td data-label="Store">
                          <div style={{ display: "flex", flexDirection: "column" }}>
                            <span>{row.storeName}</span>
                            <span className="card-meta" style={{ fontSize: "0.75rem" }}>
                              {row.storeRegion}
                            </span>
                          </div>
                        </td>
                        <td data-label="Planned At">{row.plannedAt}</td>
                        <td data-label="Check-In / Out">
                          <div
                            style={{
                              display: "flex",
                              flexDirection: "column",
                              fontSize: "0.75rem",
                            }}
                          >
                            <span>In: {row.checkedInAt ?? "—"}</span>
                            <span>Out: {row.checkedOutAt ?? "—"}</span>
                          </div>
                        </td>
                        <td data-label="Checklist">
                          {row.requiredChecklistCompletedCount} /{" "}
                          {row.requiredChecklistTotalCount}
                          {row.flaggedChecklistCount > 0 ? (
                            <span
                              style={{
                                color: "var(--status-danger)",
                                marginLeft: "0.25rem",
                                fontWeight: 700,
                              }}
                            >
                              ({row.flaggedChecklistCount} flagged)
                            </span>
                          ) : null}
                        </td>
                        <td data-label="Evidence">{row.evidenceCount} attachments</td>
                        <td data-label="Status">
                          <span
                            className={
                              row.requiresAttention
                                ? "status-badge status-badge--danger"
                                : "status-badge status-badge--info"
                            }
                          >
                            {row.actualVisitStatus ?? row.plannedStopStatus}
                          </span>
                        </td>
                        <td data-label="Action">
                          <Link
                            href={`/trips/${row.tripId}`}
                            className="btn btn-sm btn-secondary"
                            style={{ padding: "0.2rem 0.5rem", fontSize: "0.75rem" }}
                          >
                            Trip →
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {nextCursor ? (
              <div style={{ padding: "1rem 0 0", textAlign: "center" }}>
                <Link
                  href={`/dashboard?${nextPageQuery.toString()}#planned-vs-actual-heading`}
                  className="btn btn-secondary"
                >
                  Load Next Page
                </Link>
              </div>
            ) : null}
          </section>
        </>
      )}
    </div>
  );
}
