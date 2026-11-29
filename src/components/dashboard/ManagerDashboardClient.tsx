"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { StatusBadge, getApprovalStatusDescriptor } from "@/components/ui/StatusBadge";
import type { OrganizationAuditEvent } from "@/modules/audit/domain";
import type { Trip } from "@/modules/trips/domain";
import type { Visit } from "@/modules/visits/domain";

export interface ManagerDashboardClientProps {
  pendingApprovals: readonly Trip[];
  inProgressTrips: readonly Trip[];
  recentVisits: readonly Visit[];
  timelineEvents: readonly OrganizationAuditEvent[];
  showAudit: boolean;
}

function formatAuditAction(action: string): string {
  return action.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function ManagerDashboardClient({
  pendingApprovals = [],
  inProgressTrips = [],
  recentVisits = [],
  timelineEvents = [],
  showAudit,
}: ManagerDashboardClientProps): ReactNode {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
      <div className="dashboard-section-header">
        <div>
          <h2 className="dashboard-section-title">Work queues and activity</h2>
          <p className="dashboard-section-subtitle">
            Trips to review, trips in progress, and recent visits.
          </p>
        </div>
        <Link href="/dashboard/live-tracking" className="btn btn-secondary">
          Open live tracking
        </Link>
      </div>

      {/* 2-Column Operations Grid: Pending Approvals & Today's Active Trips */}
      <div className="dashboard-activity-grid">
        {/* Pending Approvals Queue */}
        <section className="neu-card" aria-labelledby="pending-approvals-heading">
          <div className="card-header">
            <div>
              <h2 id="pending-approvals-heading" className="card-title">
                Pending Approval Queue
              </h2>
              <p className="card-meta">Recent trips awaiting a review decision</p>
            </div>
            <span
              style={{
                background:
                  pendingApprovals.length > 0
                    ? "var(--status-warning-bg)"
                    : "var(--status-success-bg)",
                color:
                  pendingApprovals.length > 0
                    ? "var(--status-warning-text)"
                    : "var(--status-success-text)",
                padding: "0.2rem 0.5rem",
                borderRadius: "var(--radius-sm, 6px)",
                fontSize: "0.75rem",
                fontWeight: 600,
                border: "1px solid var(--border-default)",
              }}
            >
              {pendingApprovals.length} shown
            </span>
          </div>

          <Link href="/approvals" className="btn btn-sm btn-secondary">
            View approval inbox
          </Link>

          {pendingApprovals.length === 0 ? (
            <div
              style={{ padding: "2rem", textAlign: "center", color: "var(--text-muted)" }}
            >
              No pending approvals in this workspace.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
              {pendingApprovals.map((trip) => (
                <div
                  key={trip.id}
                  style={{
                    background: "var(--bg-surface)",
                    border: "1px solid var(--border-default)",
                    borderRadius: "var(--radius-md)",
                    padding: "1rem",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.625rem",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "flex-start",
                      gap: "0.5rem",
                    }}
                  >
                    <div>
                      <strong
                        style={{ fontSize: "0.9375rem", color: "var(--brand-dark)" }}
                      >
                        {trip.title}
                      </strong>
                      <p className="card-meta" style={{ margin: "0.125rem 0 0" }}>
                        Dates: {trip.startDate} to {trip.endDate}
                      </p>
                    </div>
                    <StatusBadge descriptor={getApprovalStatusDescriptor(trip.status)} />
                  </div>

                  <div
                    style={{
                      display: "flex",
                      justifyContent: "flex-end",
                      gap: "0.5rem",
                      marginTop: "0.25rem",
                    }}
                  >
                    <Link href={`/trips/${trip.id}`} className="btn btn-sm btn-primary">
                      Review Itinerary →
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Active & Today's Field Trips */}
        <section className="neu-card" aria-labelledby="active-trips-heading">
          <div className="card-header">
            <div>
              <h2 id="active-trips-heading" className="card-title">
                Active Itineraries &amp; Routes
              </h2>
              <p className="card-meta">Field trips currently in progress</p>
            </div>
            <Link href="/trips" className="btn btn-sm btn-outline">
              View All Trips
            </Link>
          </div>

          {inProgressTrips.length === 0 ? (
            <div
              style={{ padding: "2rem", textAlign: "center", color: "var(--text-muted)" }}
            >
              No field trips currently in progress.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
              {inProgressTrips.map((trip) => (
                <div
                  key={trip.id}
                  style={{
                    background: "var(--bg-subtle, #f8fafc)",
                    border: "1px solid var(--border-default)",
                    borderRadius: "var(--radius-md)",
                    padding: "1rem",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.5rem",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "flex-start",
                    }}
                  >
                    <div>
                      <strong style={{ fontSize: "0.9375rem" }}>{trip.title}</strong>
                      <p className="card-meta" style={{ margin: "0.125rem 0 0" }}>
                        Dates: {trip.startDate} to {trip.endDate}
                      </p>
                    </div>
                    <StatusBadge descriptor={getApprovalStatusDescriptor(trip.status)} />
                  </div>

                  <div
                    style={{
                      display: "flex",
                      justifyContent: "flex-end",
                      alignItems: "center",
                      fontSize: "0.8125rem",
                    }}
                  >
                    <Link
                      href={`/trips/${trip.id}`}
                      style={{
                        color: "var(--brand-primary)",
                        fontWeight: 600,
                        textDecoration: "none",
                      }}
                    >
                      View Details →
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Recent Store Visits & Live Timeline */}
      <div className="dashboard-activity-grid">
        {/* Recent Store Visits Feed */}
        <section className="neu-card" aria-labelledby="recent-visits-heading">
          <div className="card-header">
            <div>
              <h2 id="recent-visits-heading" className="card-title">
                Recent Store Visits &amp; Evidence
              </h2>
              <p className="card-meta">Committed store visits with check-in records</p>
            </div>
            <Link href="/visits" className="btn btn-sm btn-secondary">
              All Visits
            </Link>
          </div>

          {recentVisits.length === 0 ? (
            <div
              style={{ padding: "2rem", textAlign: "center", color: "var(--text-muted)" }}
            >
              No store visits recorded yet in this workspace.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
              {recentVisits.slice(0, 5).map((visit) => (
                <div
                  key={visit.id}
                  style={{
                    padding: "0.875rem",
                    borderRadius: "var(--radius-md)",
                    border: "1px solid var(--border-default)",
                    background: "var(--bg-surface, #FFFFFF)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.375rem",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                    }}
                  >
                    <strong style={{ fontSize: "0.875rem" }}>
                      Visit #{visit.id.slice(0, 8)}
                    </strong>
                    <span
                      style={{
                        fontSize: "0.6875rem",
                        fontWeight: 600,
                        color: "var(--brand-primary)",
                        textTransform: "capitalize",
                      }}
                    >
                      {visit.status.replace("_", " ")}
                    </span>
                  </div>

                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      fontSize: "0.8125rem",
                      color: "var(--text-muted)",
                    }}
                  >
                    <span>
                      Check-in:{" "}
                      {visit.checkedInAt
                        ? new Date(visit.checkedInAt).toLocaleDateString()
                        : "Pending"}
                    </span>
                    <span>
                      Check-out:{" "}
                      {visit.checkedOutAt
                        ? new Date(visit.checkedOutAt).toLocaleTimeString()
                        : "Pending"}
                    </span>
                  </div>

                  <div
                    style={{
                      display: "flex",
                      justifyContent: "flex-end",
                      marginTop: "0.25rem",
                    }}
                  >
                    <Link
                      href={`/visits/${visit.id}`}
                      style={{
                        color: "var(--brand-primary)",
                        fontWeight: 600,
                        fontSize: "0.75rem",
                        textDecoration: "none",
                      }}
                    >
                      View Visit Details &amp; Evidence →
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Live Operations Activity Timeline */}
        {showAudit && (
          <section className="neu-card" aria-labelledby="timeline-heading">
            <div className="card-header">
              <div>
                <h2 id="timeline-heading" className="card-title">
                  Recent audit activity
                </h2>
                <p className="card-meta">Latest recorded team actions</p>
              </div>
              <Link href="/audit" className="btn btn-sm btn-outline">
                Audit Trail
              </Link>
            </div>

            {timelineEvents.length === 0 ? (
              <div
                style={{
                  padding: "2rem",
                  textAlign: "center",
                  color: "var(--text-muted)",
                }}
              >
                No operational events recorded yet.
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
                {timelineEvents.slice(0, 5).map((item, index) => (
                  <div
                    key={item.id}
                    style={{ display: "flex", gap: "0.875rem", alignItems: "flex-start" }}
                  >
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                      }}
                    >
                      <div
                        style={{
                          width: "0.5rem",
                          height: "0.5rem",
                          borderRadius: "50%",
                          background: index === 0 ? "#10b981" : "#216a85",
                          boxShadow:
                            index === 0 ? "0 0 8px rgba(16, 185, 129, 0.55)" : "none",
                          marginTop: "0.35rem",
                        }}
                      />
                      {index < Math.min(timelineEvents.length, 5) - 1 ? (
                        <div
                          style={{
                            width: "1px",
                            height: "2.5rem",
                            background: "var(--border-default)",
                            marginTop: "0.25rem",
                          }}
                        />
                      ) : null}
                    </div>

                    <div style={{ flex: 1 }}>
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                        }}
                      >
                        <strong
                          style={{ fontSize: "0.8125rem", color: "var(--text-primary)" }}
                        >
                          {formatAuditAction(item.actionType)}
                        </strong>
                        <span style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                          {new Date(item.createdAt).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      </div>
                      <p
                        style={{
                          margin: "0.125rem 0 0",
                          fontSize: "0.75rem",
                          color: "var(--text-secondary)",
                        }}
                      >
                        Entity: {item.entityType} (
                        {item.entityId ? item.entityId.slice(0, 8) : "—"})
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
