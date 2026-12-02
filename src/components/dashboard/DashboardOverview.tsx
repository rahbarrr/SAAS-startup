import { formatUtcDateRange } from "@/lib/ux/formatting-and-resilience";
import Link from "next/link";
import { ArrowRight, CircleAlert, Ellipsis, Plus, Route } from "lucide-react";
import { RefreshDashboard } from "./RefreshDashboard";
import { VisitActivityChart } from "@/components/reports/VisitActivityChart";
import { TripStatusDistribution } from "@/components/reports/TripStatusDistribution";
import { ErrorState } from "@/components/ui/States";
import { getApprovalStatusDescriptor, StatusBadge } from "@/components/ui/StatusBadge";
import type {
  DashboardMetricsSummary,
  OperationsReportSummary,
  PlannedVsActualStopRow,
} from "@/modules/reporting/domain";
import type { OrganizationMembership, OrgRole } from "@/modules/tenancy/domain";
import type { Trip } from "@/modules/trips/domain";
import type { Visit } from "@/modules/visits/domain";

function schedule(trip: Trip) {
  return formatUtcDateRange(trip.startDate, trip.endDate);
}

function TripRows({ trips }: { trips: readonly Trip[] }) {
  if (!trips.length) return <p className="card-meta">No trips in this queue.</p>;
  return (
    <ul className="overview-rows">
      {trips.map((trip) => (
        <li key={trip.id}>
          <Link href={`/trips/${trip.id}`}>
            <span className="overview-row-title">
              <strong>{trip.title}</strong>
              <small>{schedule(trip)}</small>
            </span>
            <StatusBadge descriptor={getApprovalStatusDescriptor(trip.status)} />
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function DashboardOverview({
  role,
  organization,
  metrics,
  pendingApprovals,
  trips,
  visits,
  exceptions,
  members,
  report,
  error,
  exportHref,
}: {
  role: OrgRole;
  organization: string;
  metrics: DashboardMetricsSummary;
  pendingApprovals: readonly Trip[];
  trips: readonly Trip[];
  visits: readonly Visit[];
  exceptions: readonly PlannedVsActualStopRow[];
  members: readonly OrganizationMembership[];
  report: OperationsReportSummary | null;
  error: string | null;
  exportHref: string;
}) {
  const employee = role === "field_employee";
  const admin = role === "admin";
  const totalVisits = metrics.completedVisits + metrics.pendingVisits;
  const completion = totalVisits
    ? `${Math.round((100 * metrics.completedVisits) / totalVisits)}%`
    : "—";
  const nextTrip =
    trips.find((trip) => trip.status === "in_progress") ??
    trips.find(
      (trip) => trip.status === "approved" && trip.endDate >= metrics.referenceDateUtc
    );
  const userMetrics = employee
    ? [
        { label: "Recent trips", value: trips.length, href: "/trips" },
        {
          label: "Recent completed visits",
          value: visits.filter((visit) => visit.status !== "in_progress").length,
          href: "/visits",
        },
      ]
    : admin
      ? [
          {
            label: "Active members in directory",
            value: members.filter((member) => member.status === "active").length,
            href: "/team",
          },
          {
            label: "Stores in current quarter",
            value: report?.kpis.activeStoresCount ?? "—",
            href: "/stores",
          },
          { label: "Visit completion", value: completion, href: "/reports" },
          {
            label: "Invitations in directory",
            value: members.filter((member) => member.status === "invited").length,
            href: "/team",
          },
        ]
      : [
          {
            label: "Active trips",
            value: metrics.tripsByStatus.in_progress,
            href: "/dashboard?tripStatus=in_progress",
          },
          { label: "Completed visits", value: metrics.completedVisits, href: "/visits" },
          { label: "Visit completion", value: completion, href: "/reports" },
          {
            label: "Pending approvals",
            value: metrics.tripsAwaitingApproval,
            href: "/approvals",
          },
        ];
  return (
    <div className="field-overview">
      <header className="field-overview-header">
        <div>
          <p className="card-meta">{organization}</p>
          <h1>
            {employee
              ? "My fieldwork"
              : admin
                ? "Organization overview"
                : "Operations overview"}
          </h1>
        </div>
        <div className="field-overview-actions">
          <Link className="btn btn-primary" href="/trips/new">
            <Plus size={17} aria-hidden="true" /> Plan a trip
          </Link>
          <details className="overview-menu">
            <summary className="btn btn-secondary" aria-label="More dashboard actions">
              <Ellipsis size={20} aria-hidden="true" />
            </summary>
            <div className="overview-menu-content">
              <RefreshDashboard />
              {employee ? (
                <Link href="/stores">Browse stores</Link>
              ) : (
                <a href={exportHref}>Export CSV</a>
              )}
              <Link href="/dashboard?view=details">Detailed dashboard</Link>
              {admin && <Link href="/audit">Audit trail</Link>}
            </div>
          </details>
        </div>
      </header>

      {error ? (
        <ErrorState title="Dashboard data unavailable" message={error} />
      ) : (
        <>
          {employee && (
            <section className="card overview-next" aria-labelledby="overview-next">
              <Route size={21} aria-hidden="true" />
              <div>
                <h2 id="overview-next" className="card-title">
                  {nextTrip ? nextTrip.title : "No upcoming trip"}
                </h2>
                <p className="card-meta">
                  {nextTrip
                    ? schedule(nextTrip)
                    : "Create an itinerary to schedule your next store visit."}
                </p>
              </div>
              <Link
                className="btn btn-secondary"
                href={nextTrip ? `/trips/${nextTrip.id}` : "/trips"}
              >
                {nextTrip ? "Open itinerary" : "Browse trips"}
              </Link>
            </section>
          )}

          <section className="field-overview-kpis" aria-label="Workspace totals">
            {userMetrics.map((metric) => (
              <Link className="card overview-kpi" href={metric.href} key={metric.label}>
                <span>{metric.label}</span>
                <strong>{metric.value}</strong>
              </Link>
            ))}
          </section>

          {!employee && (
            <div className="field-overview-charts">
              {report ? (
                <>
                  {admin ? (
                    <section className="card overview-region">
                      <h2 className="card-title">Regional store coverage</h2>
                      <p className="card-meta">
                        Visited stores · {report.timeWindow.label}
                      </p>
                      {report.territorySummary.length > 0 ? (
                        <ul>
                          {report.territorySummary.slice(0, 5).map((item) => (
                            <li key={item.territory}>
                              <span>{item.territory}</span>
                              <strong>{item.coveragePercentage}%</strong>
                              <progress
                                max={100}
                                value={item.coveragePercentage}
                                aria-label={`${item.territory} store coverage`}
                              />
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="card-meta">No coverage data for this period.</p>
                      )}
                      <Link href="/reports">
                        View reports <ArrowRight size={15} aria-hidden="true" />
                      </Link>
                    </section>
                  ) : (
                    <VisitActivityChart
                      weeks={report.weeklyVisitsTrend}
                      context={report.timeWindow.label}
                    />
                  )}
                  <TripStatusDistribution
                    statuses={report.tripsByStatus}
                    context={report.timeWindow.label}
                  />
                </>
              ) : (
                <section className="card overview-chart-unavailable">
                  <h2 className="card-title">Visit analytics unavailable</h2>
                  <p className="card-meta">Open reports to retry.</p>
                  <Link href="/reports">Open reports</Link>
                </section>
              )}
            </div>
          )}

          <div className="field-overview-queues">
            {!employee && (
              <section className="card overview-priority">
                <div className="overview-panel-header">
                  <h2 className="card-title">
                    {admin ? "Workspace attention" : "Approval queue"}
                  </h2>
                  <Link href="/approvals">All approvals</Link>
                </div>
                <TripRows trips={pendingApprovals.slice(0, 3)} />
                <Link
                  className="overview-exception"
                  href="/dashboard?onlyExceptions=true"
                >
                  <CircleAlert size={18} aria-hidden="true" />
                  <span>Visit exceptions</span>
                  <strong>{metrics.exceptionsRequiringAttention}</strong>
                  <ArrowRight size={16} aria-hidden="true" />
                </Link>
                {exceptions.length > 0 && (
                  <ul className="overview-rows overview-exception-rows">
                    {exceptions.slice(0, 2).map((row) => (
                      <li key={row.tripStopId}>
                        <Link
                          href={
                            row.actualVisitId
                              ? `/visits/${row.actualVisitId}`
                              : `/trips/${row.tripId}`
                          }
                        >
                          <span className="overview-row-title">
                            <strong>{row.storeName}</strong>
                            <small>{row.attentionReasons[0] ?? "Review visit"}</small>
                          </span>
                          <ArrowRight size={16} aria-hidden="true" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
            <section className="card overview-recent">
              <div className="overview-panel-header">
                <h2 className="card-title">Recent trips</h2>
                <Link href="/trips">All trips</Link>
              </div>
              <TripRows trips={trips.slice(0, 4)} />
            </section>
          </div>

          {!employee && (
            <Link href="/reports" className="card overview-reports-link">
              <span>
                <strong>Reports</strong>
                <small>Visit trends, coverage and CSV exports</small>
              </span>
              <ArrowRight size={19} aria-hidden="true" />
            </Link>
          )}
        </>
      )}
    </div>
  );
}
