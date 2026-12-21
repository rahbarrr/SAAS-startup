"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { VisitActivityChart } from "./VisitActivityChart";
import { TripStatusDistribution } from "./TripStatusDistribution";
import { KpiCard } from "@/components/ui/KpiCard";
import { EmptyState, ErrorState } from "@/components/ui/States";
import { formatDurationMinutes } from "@/lib/ux/formatting-and-resilience";
import { useToast } from "@/components/ui/Toast";
import { buildManagerReportCsv } from "@/modules/reporting/csv";
import type { OperationsReportSummary } from "@/modules/reporting/domain";

function OutcomeRate({
  label,
  counts,
}: {
  label: string;
  counts: { completed: number; total: number } | null;
}) {
  const [baseline, setBaseline] = useState("");
  const rate = counts?.total ? Math.round((100 * counts.completed) / counts.total) : null;
  const baselineNumber = Number(baseline);
  return (
    <div className="card">
      <KpiCard
        title={label}
        value={rate === null ? "N/A" : `${rate}%`}
        subtitle={counts ? `${counts.completed} of ${counts.total}` : "Data unavailable"}
      />
      <label>
        Customer baseline (%)
        <input
          type="number"
          min={0}
          max={100}
          step="0.1"
          value={baseline}
          onChange={(event) => setBaseline(event.target.value)}
        />
      </label>
      {rate !== null &&
        baseline !== "" &&
        baselineNumber >= 0 &&
        baselineNumber <= 100 && (
          <p className="card-meta">
            {(rate - baselineNumber).toFixed(1)} percentage points from baseline
          </p>
        )}
    </div>
  );
}

export interface ReportsClientProps {
  initialReport: OperationsReportSummary;
  orgId?: string | null;
  userRole?: string;
}

export function ReportsClient({ initialReport, orgId }: ReportsClientProps) {
  const { showToast } = useToast();
  const [report, setReport] = useState<OperationsReportSummary>(initialReport);
  const initialRange =
    initialReport.timeWindow.range === "7d" ||
    initialReport.timeWindow.range === "30d" ||
    initialReport.timeWindow.range === "quarter" ||
    initialReport.timeWindow.range === "ytd"
      ? initialReport.timeWindow.range
      : "30d";
  const [selectedRange, setSelectedRange] = useState<"7d" | "30d" | "quarter" | "ytd">(
    initialRange
  );
  const [selectedTerritory, setSelectedTerritory] = useState("all");
  const [isLoading, setIsLoading] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const currentRequest = useRef<AbortController | null>(null);
  const [appliedTerritory, setAppliedTerritory] = useState("all");
  const [territories, setTerritories] = useState(() =>
    initialReport.territorySummary.map((item) => item.territory)
  );

  const fetchReport = useCallback(
    async (range: string, territory: string) => {
      if (!orgId) {
        return;
      }

      currentRequest.current?.abort();
      const controller = new AbortController();
      currentRequest.current = controller;
      setIsLoading(true);
      setErrorMessage(null);

      try {
        const query = new URLSearchParams({
          range,
          ...(territory !== "all" ? { territory } : {}),
        });

        const res = await fetch(`/api/orgs/${orgId}/reports?${query.toString()}`, {
          signal: controller.signal,
        });
        const envelope = await res.json();

        if (!res.ok || !envelope.data) {
          throw new Error(envelope.error?.message || "Failed to load operations report.");
        }

        if (!controller.signal.aborted) {
          setReport(envelope.data);
          setAppliedTerritory(territory);
          setTerritories((existing) =>
            Array.from(
              new Set([
                ...existing,
                ...envelope.data.territorySummary.map(
                  (item: { territory: string }) => item.territory
                ),
              ])
            )
          );
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        const msg =
          err instanceof Error
            ? err.message
            : "An unexpected error occurred while loading reports.";
        setErrorMessage(msg);
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    },
    [orgId]
  );

  useEffect(() => () => currentRequest.current?.abort(), []);

  const handleExportCsv = () => {
    setIsExporting(true);
    try {
      const csvString = buildManagerReportCsv(report.rows);
      const blob = new Blob([csvString], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.setAttribute("href", url);
      link.setAttribute(
        "download",
        `fieldtrack-operations-${report.timeWindow.range}-${new Date().toISOString().slice(0, 10)}.csv`
      );
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      showToast("Report downloaded", "success");
    } catch {
      showToast("Unable to assemble CSV report export.", "error");
    } finally {
      setIsExporting(false);
    }
  };

  const filteredReps = report.repPerformance;

  const hasCompletedVisits = report.rows.some(
    (row) => row.actualVisitStatus === "submitted" || row.actualVisitStatus === "reviewed"
  );

  return (
    <div
      className="mobile-page-stack reports-workspace"
      style={{ display: "flex", flexDirection: "column", gap: "1.75rem" }}
    >
      {/* Top Controls Bar */}
      <div
        className="card reports-top-controls-bar"
        style={{
          display: "flex",
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "0.75rem",
          padding: "0.875rem 1.125rem",
        }}
      >
        <div
          className="reports-date-range-row"
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: "0.625rem",
            minWidth: 0,
            maxWidth: "100%",
          }}
        >
          <span
            className="reports-date-range-label"
            style={{
              fontSize: "0.8125rem",
              fontWeight: 600,
              color: "var(--brand-dark)",
            }}
          >
            Window:
          </span>
          <div
            className="tabs-container reports-date-tabs"
            style={{
              display: "flex",
              gap: "0.25rem",
              background: "var(--border-subtle)",
              padding: "0.2rem",
              borderRadius: "var(--radius-md)",
            }}
          >
            {[
              { id: "7d" as const, label: "7 Days" },
              { id: "30d" as const, label: "30 Days" },
              { id: "quarter" as const, label: "Quarter" },
              { id: "ytd" as const, label: "YTD" },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                aria-pressed={selectedRange === tab.id}
                disabled={!orgId}
                className={`tab-btn ${selectedRange === tab.id ? "active" : ""}`}
                onClick={() => {
                  setSelectedRange(tab.id);
                  void fetchReport(tab.id, selectedTerritory);
                }}
                style={{
                  padding: "0.35rem 0.6875rem",
                  fontSize: "0.78125rem",
                  fontWeight: selectedRange === tab.id ? 600 : 500,
                  color:
                    selectedRange === tab.id
                      ? "var(--brand-primary)"
                      : "var(--text-secondary)",
                  background: selectedRange === tab.id ? "var(--surface)" : "transparent",
                  border: "none",
                  borderRadius: "var(--radius-sm)",
                  cursor: "pointer",
                  boxShadow: selectedRange === tab.id ? "var(--shadow-sm)" : "none",
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>
          {isLoading ? (
            <span
              style={{
                fontSize: "0.75rem",
                color: "var(--brand-primary)",
                fontWeight: 600,
              }}
            >
              Updating…
            </span>
          ) : null}
        </div>

        <div
          className="reports-filter-actions-row"
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.5rem",
            flexWrap: "wrap",
          }}
        >
          <select
            value={selectedTerritory}
            onChange={(e) => {
              setSelectedTerritory(e.target.value);
              void fetchReport(selectedRange, e.target.value);
            }}
            disabled={!orgId}
            className="input-field"
            style={{ width: "auto", minWidth: "150px", flex: "1 1 auto", height: "38px" }}
            aria-label="Filter performance by territory"
          >
            <option value="all">All Territories</option>
            {territories.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={
              isLoading || !!errorMessage || isExporting || report.rows.length === 0
            }
            className="btn btn-secondary"
            style={{
              display: "flex",
              alignItems: "center",
              gap: "0.375rem",
              flex: "0 0 auto",
            }}
          >
            <svg
              width="15"
              height="15"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"
              />
            </svg>
            {isExporting ? "Generating..." : "Export CSV"}
          </button>
        </div>
      </div>

      {errorMessage ? (
        <ErrorState
          title="Failed to Load Operations Report"
          message={errorMessage}
          onRetry={() => void fetchReport(selectedRange, selectedTerritory)}
        />
      ) : null}

      <p className="card-meta" role="status" aria-live="polite">
        Showing {report.timeWindow.label} ·{" "}
        {appliedTerritory === "all" ? "All territories" : appliedTerritory} · UTC
        {isLoading
          ? " · Updating; previous results remain visible"
          : errorMessage
            ? " · Previous results; requested filters could not be applied"
            : ""}
      </p>
      <section
        className="operations-metrics"
        aria-label="Report totals"
        aria-busy={isLoading}
      >
        <KpiCard
          title="Visit completion"
          value={report.rows.length ? report.kpis.visitCompletionRate + "%" : "N/A"}
          subtitle={report.rows.length + " planned stops"}
        />
        <KpiCard
          title="Audit compliance"
          value={hasCompletedVisits ? report.kpis.auditComplianceScore + "%" : "N/A"}
          subtitle="Completed visits without flagged items"
        />
        <KpiCard
          title="Field hours"
          value={report.kpis.totalFieldHours}
          subtitle={
            report.kpis.invalidVisitDurationCount
              ? `${report.kpis.invalidVisitDurationCount} excluded from duration totals`
              : "Recorded time on site"
          }
        />
        <KpiCard
          title="Evidence capture"
          value={
            hasCompletedVisits && report.kpis.evidenceCompletionRate != null
              ? report.kpis.evidenceCompletionRate + "%"
              : "N/A"
          }
          subtitle="Completed visits with evidence"
        />
      </section>

      <section
        className="operations-metrics"
        aria-label="Review and exceptions"
        aria-busy={isLoading}
      >
        <KpiCard
          title="Overdue stops"
          value={report.kpis.overdueVisitsCount ?? "N/A"}
          subtitle="Unfinished planned stops past the trip end date"
        />
        <KpiCard
          title="Trips awaiting review"
          value={report.kpis.pendingReviewCount ?? "N/A"}
          subtitle="Submitted for completed-work review"
        />
        <KpiCard
          title="Flagged visits"
          value={report.kpis.flaggedVisitsCount ?? "N/A"}
          subtitle="At least one checklist item flagged"
        />
      </section>

      {report.outcomes && (
        <section aria-labelledby="report-outcomes">
          <h2 id="report-outcomes">Visit outcomes</h2>
          <p className="card-meta">
            {report.outcomes.completedVisits} completed of {report.outcomes.plannedStops}{" "}
            planned stops
            {" · "}Latest server-recorded visit activity:{" "}
            {report.outcomes.latestVisitActivity ? (
              <time dateTime={report.outcomes.latestVisitActivity}>
                {report.outcomes.latestVisitActivity.slice(0, 16).replace("T", " ")} UTC
              </time>
            ) : (
              "No recorded activity"
            )}
          </p>
          <div className="operations-metrics">
            <OutcomeRate
              label="Required checklist completion"
              counts={report.outcomes.requiredAnswers}
            />
            <OutcomeRate label="Evidence coverage" counts={report.outcomes.evidence} />
            <OutcomeRate
              label="Follow-up resolution"
              counts={report.outcomes.followUps}
            />
            <KpiCard
              title="Approved spend"
              value={
                report.outcomes.approvedSpend?.length
                  ? report.outcomes.approvedSpend
                      .map(({ currency, amountMinor }) =>
                        new Intl.NumberFormat(undefined, {
                          style: "currency",
                          currency,
                        }).format(amountMinor / 100)
                      )
                      .join(" · ")
                  : report.outcomes.approvedSpend
                    ? "No approved expenses"
                    : "N/A"
              }
              subtitle="Approved visit expenses grouped by currency"
            />
          </div>
        </section>
      )}
      <details className="card">
        <summary>Open visits and trips that need attention</summary>
        <ul>
          {report.outcomes?.pendingReviewTrips.map((trip) => (
            <li key={trip.id}>
              <Link href={`/trips/${trip.id}`}>{trip.title}</Link> · Awaiting review
            </li>
          ))}
          {report.rows
            .filter((row) => row.requiresAttention)
            .map((row) => (
              <li key={row.tripStopId}>
                <Link
                  href={
                    row.actualVisitId
                      ? `/visits/${row.actualVisitId}`
                      : `/trips/${row.tripId}`
                  }
                >
                  {row.storeName} · {row.tripTitle}
                </Link>
                {" · "}
                {row.attentionReasons.join(" · ")}
              </li>
            ))}
        </ul>
        {!report.rows.some((row) => row.requiresAttention) &&
          !report.outcomes?.pendingReviewTrips.length && (
            <p>No matching exceptions or trips awaiting review.</p>
          )}
      </details>

      {report.rows.length === 0 ? (
        <EmptyState
          title="No operational records for this period"
          description={`No field trips or visits were recorded for ${report.timeWindow.label} in the selected territory.`}
          actionLabel="View Trips"
          actionHref="/trips"
        />
      ) : (
        <>
          {/* Charts Section: Trips by Status + Weekly Execution Trend */}
          <div className="report-chart-grid">
            <VisitActivityChart
              key={`${report.timeWindow.startDateFrom}:${report.timeWindow.startDateTo}:${appliedTerritory}`}
              weeks={report.weeklyVisitsTrend}
              rows={report.rows}
              loading={isLoading}
            />
            <TripStatusDistribution statuses={report.tripsByStatus} />
          </div>

          {/* Field Rep Performance Table */}
          <div className="card">
            <div
              className="card-header"
              style={{
                padding: "1.25rem",
                borderBottom: "1px solid var(--border-subtle)",
              }}
            >
              <div>
                <h2
                  style={{
                    fontSize: "1.125rem",
                    fontFamily: "var(--font-heading)",
                    color: "var(--brand-dark)",
                    margin: "0 0 0.25rem",
                  }}
                >
                  Team execution
                </h2>
                <p
                  style={{
                    fontSize: "0.8125rem",
                    color: "var(--text-secondary)",
                    margin: 0,
                  }}
                >
                  Performance metrics for field representatives across assigned
                  territories
                </p>
              </div>
              <span style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                Showing {filteredReps.length} of {report.repPerformance.length}{" "}
                representatives
              </span>
            </div>

            <div className="table-responsive">
              <table className="table" style={{ width: "100%" }}>
                <thead>
                  <tr>
                    <th>Representative</th>
                    <th>Assigned Territory</th>
                    <th>Completed Visits</th>
                    <th>Pending / Overdue</th>
                    <th>Completion %</th>
                    <th>Avg. Duration</th>
                    <th>Exceptions</th>
                  </tr>
                </thead>
                <tbody>
                  {!filteredReps.length && (
                    <tr>
                      <td colSpan={7}>No representative records in this selection</td>
                    </tr>
                  )}
                  {filteredReps.map((rep) => (
                    <tr key={rep.userId}>
                      <td data-label="Representative">
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "0.625rem",
                          }}
                        >
                          <div
                            style={{
                              width: "32px",
                              height: "32px",
                              borderRadius: "50%",
                              background: "rgba(27, 53, 128, 0.1)",
                              color: "var(--brand-primary)",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              fontWeight: 600,
                              fontSize: "0.75rem",
                            }}
                          >
                            {rep.name
                              .split(" ")
                              .map((n) => n[0])
                              .join("")}
                          </div>
                          <div>
                            <div
                              style={{
                                fontWeight: 600,
                                color: "var(--text-primary)",
                              }}
                            >
                              {rep.name}
                            </div>
                            <div
                              style={{
                                fontSize: "0.75rem",
                                color: "var(--text-muted)",
                              }}
                            >
                              {rep.role}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td data-label="Territory">
                        <span
                          style={{
                            fontSize: "0.8125rem",
                            color: "var(--text-secondary)",
                          }}
                        >
                          {rep.territory}
                        </span>
                      </td>
                      <td data-label="Completed Visits">
                        <span
                          style={{
                            fontWeight: 600,
                            color: "var(--brand-dark)",
                          }}
                        >
                          {rep.completedVisits} / {rep.plannedStops}
                        </span>
                      </td>
                      <td data-label="Pending / Overdue">
                        <span
                          style={{
                            fontSize: "0.8125rem",
                            color: "var(--text-secondary)",
                          }}
                        >
                          {rep.outstandingAssignments ?? 0} pending
                          {(rep.overdueStops ?? 0) > 0 ? (
                            <span
                              style={{
                                color: "var(--danger-red, #ef4444)",
                                marginLeft: "0.25rem",
                                fontWeight: 600,
                              }}
                            >
                              ({rep.overdueStops} overdue)
                            </span>
                          ) : null}
                        </span>
                      </td>
                      <td data-label="Completion %">
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "0.5rem",
                          }}
                        >
                          <div
                            style={{
                              width: "50px",
                              height: "6px",
                              background: "var(--border-subtle)",
                              borderRadius: "3px",
                              overflow: "hidden",
                            }}
                          >
                            <div
                              style={{
                                width: `${rep.completionRate}%`,
                                height: "100%",
                                background: "var(--success-green)",
                              }}
                            />
                          </div>
                          <span style={{ fontSize: "0.8125rem", fontWeight: 600 }}>
                            {rep.completionRate}%
                          </span>
                        </div>
                      </td>
                      <td data-label="Avg. Duration">
                        <span
                          style={{
                            fontSize: "0.8125rem",
                            color: "var(--text-secondary)",
                          }}
                        >
                          {rep.avgVisitDurationMin === null
                            ? "—"
                            : formatDurationMinutes(rep.avgVisitDurationMin)}
                        </span>
                      </td>
                      <td data-label="Exceptions">
                        {rep.exceptionsFlagged > 0 ? (
                          <span
                            className="status-badge"
                            style={{
                              background: "rgba(217, 119, 6, 0.12)",
                              color: "var(--status-warning-text)",
                              border: "1px solid rgba(217, 119, 6, 0.25)",
                            }}
                          >
                            {rep.exceptionsFlagged} Flagged
                          </span>
                        ) : (
                          <span
                            className="status-badge"
                            style={{
                              background: "rgba(5, 150, 105, 0.12)",
                              color: "var(--status-success-text)",
                              border: "1px solid rgba(5, 150, 105, 0.25)",
                            }}
                          >
                            Clean
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Territory Summary Grid */}
          <div className="card" style={{ padding: "1.25rem" }}>
            <div className="card-header" style={{ marginBottom: "1rem" }}>
              <div>
                <h2
                  style={{
                    fontSize: "1.125rem",
                    fontFamily: "var(--font-heading)",
                    color: "var(--brand-dark)",
                    margin: "0 0 0.25rem",
                  }}
                >
                  Regional store coverage
                </h2>
                <p
                  style={{
                    fontSize: "0.8125rem",
                    color: "var(--text-secondary)",
                    margin: 0,
                  }}
                >
                  Regional breakdown of assigned retail doors and visit compliance
                </p>
              </div>
            </div>

            <div
              className="table-responsive"
              role="region"
              aria-label="Regional coverage data"
              tabIndex={0}
            >
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">Region</th>
                    <th scope="col">Stores</th>
                    <th scope="col">Assigned visits</th>
                    <th scope="col">Completed</th>
                    <th scope="col">Store coverage</th>
                    <th scope="col">Compliance</th>
                    <th scope="col">Missed</th>
                  </tr>
                </thead>
                <tbody>
                  {report.territorySummary.map((territory) => (
                    <tr key={territory.territory}>
                      <th scope="row">{territory.territory}</th>
                      <td>{territory.storeCount}</td>
                      <td>{territory.scheduledVisits}</td>
                      <td>{territory.completedVisits}</td>
                      <td>
                        {territory.storeCount
                          ? `${territory.coveragePercentage}%`
                          : "N/A"}
                        <span className="report-coverage-track" aria-hidden="true">
                          <span style={{ width: `${territory.coveragePercentage}%` }} />
                        </span>
                      </td>
                      <td>{territory.compliance}</td>
                      <td>{territory.missedVisits ?? 0}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="card-meta">
              Store coverage is visited stores / assigned stores. Completion counts are
              visits.
            </p>
          </div>

          {/* Store Visit Frequency Table */}
          {report.storeVisitAnalytics && report.storeVisitAnalytics.length > 0 ? (
            <div className="card" style={{ padding: "1.25rem" }}>
              <div className="card-header" style={{ marginBottom: "1rem" }}>
                <div>
                  <h2
                    style={{
                      fontSize: "1.125rem",
                      fontFamily: "var(--font-heading)",
                      color: "var(--brand-dark)",
                      margin: "0 0 0.25rem",
                    }}
                  >
                    Store visit frequency
                  </h2>
                  <p
                    style={{
                      fontSize: "0.8125rem",
                      color: "var(--text-secondary)",
                      margin: 0,
                    }}
                  >
                    Account-level door frequency, completion rates, and last visit
                    timestamps
                  </p>
                </div>
              </div>

              <div className="table-responsive">
                <table className="table" style={{ width: "100%" }}>
                  <thead>
                    <tr>
                      <th>Store Name</th>
                      <th>Territory</th>
                      <th>Planned Visits</th>
                      <th>Completed</th>
                      <th>Missed</th>
                      <th>Completion %</th>
                      <th>Last Visited</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.storeVisitAnalytics.map((s) => (
                      <tr key={s.storeId}>
                        <td
                          data-label="Store Name"
                          style={{ fontWeight: 600, color: "var(--brand-dark)" }}
                        >
                          {s.storeName}
                        </td>
                        <td data-label="Territory">{s.storeRegion}</td>
                        <td data-label="Planned Visits">{s.plannedVisitsCount}</td>
                        <td
                          data-label="Completed"
                          style={{ fontWeight: 600, color: "var(--status-success-text)" }}
                        >
                          {s.completedVisitsCount}
                        </td>
                        <td
                          data-label="Missed"
                          style={{
                            fontWeight: 600,
                            color:
                              s.missedVisitsCount > 0
                                ? "var(--status-warning-text)"
                                : "var(--text-muted)",
                          }}
                        >
                          {s.missedVisitsCount}
                        </td>
                        <td data-label="Completion %">{s.completionRate}%</td>
                        <td
                          data-label="Last Visited"
                          style={{
                            fontSize: "0.8125rem",
                            color: "var(--text-secondary)",
                          }}
                        >
                          {s.lastVisitedAt ? s.lastVisitedAt.slice(0, 10) : "Never"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </>
      )}

      {/* Operational Reporting Governance Notice */}
      <div
        style={{
          padding: "0.875rem 1.25rem",
          background: "rgba(27, 53, 128, 0.04)",
          borderRadius: "var(--radius-md)",
          border: "1px solid var(--border-subtle)",
          fontSize: "0.8125rem",
          color: "var(--text-secondary)",
          display: "flex",
          alignItems: "center",
          gap: "0.75rem",
        }}
      >
        <svg
          width="20"
          height="20"
          fill="none"
          viewBox="0 0 24 24"
          stroke="var(--brand-primary)"
          style={{ flexShrink: 0 }}
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
          />
        </svg>
        <span>
          Reports use trip start dates in UTC. Visit totals and CSV exports share the same
          selected period and territory. Only records available to your role are included.
        </span>
      </div>
    </div>
  );
}
