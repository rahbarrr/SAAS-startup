import type { OperationsReportSummary } from "@/modules/reporting/domain";

const statusColor = {
  draft: "var(--border-strong)",
  assigned: "#3B82F6",
  submitted_for_review: "#B45309",
  corrections_requested: "#9D67B4",
  cancelled: "#B91C1C",
  closed: "#0F766E",
  submitted: "var(--chart-pending, #b45309)",
  approved: "var(--chart-approved, #64748b)",
  in_progress: "var(--brand-primary)",
  completed: "var(--chart-completed, #0f766e)",
  changes_requested: "var(--chart-revision, #9d67b4)",
  rejected: "var(--chart-rejected, #b91c1c)",
} as const;

export function TripStatusDistribution({
  statuses,
  context,
}: {
  statuses: OperationsReportSummary["tripsByStatus"];
  context?: string;
}) {
  const total = statuses.reduce((sum, item) => sum + item.count, 0);
  let offset = 0;
  const segments = statuses
    .filter((item) => item.count > 0)
    .map((item) => {
      const start = offset;
      offset += item.count;
      return `${statusColor[item.status]} ${(100 * start) / total}% ${(100 * offset) / total}%`;
    });

  return (
    <section className="card report-trip-status" aria-labelledby="trip-status-title">
      <h2 className="card-title" id="trip-status-title">
        Trips by status
      </h2>
      <p className="card-meta">
        {context ?? "Trips in the selected period and territory"}
      </p>
      {total ? (
        <div className="report-status-layout">
          <div
            className="report-status-donut"
            style={{ background: `conic-gradient(${segments.join(", ")})` }}
            aria-hidden="true"
          >
            <strong>{total}</strong>
          </div>
          <dl className="report-status-legend" aria-label={`${total} trips by status`}>
            {statuses.map((item) => (
              <div key={item.status}>
                <dt>
                  <span
                    style={{ background: statusColor[item.status] }}
                    aria-hidden="true"
                  />
                  {item.label}
                </dt>
                <dd>{item.count}</dd>
              </div>
            ))}
          </dl>
        </div>
      ) : (
        <p className="card-meta">No trips in this selection</p>
      )}
    </section>
  );
}
