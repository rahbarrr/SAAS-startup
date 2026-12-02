"use client";

import Link from "next/link";
import { useId, useState } from "react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type {
  OperationsReportSummary,
  PlannedVsActualStopRow,
} from "@/modules/reporting/domain";

export function VisitActivityChart({
  weeks,
  rows,
  loading,
  context,
}: {
  weeks: OperationsReportSummary["weeklyVisitsTrend"];
  rows?: readonly PlannedVsActualStopRow[];
  loading?: boolean;
  context?: string;
}) {
  const title = useId();
  const [selectedWeek, setSelectedWeek] = useState("");
  const week = weeks.find((item) => item.week === selectedWeek);
  const nextWeek = week
    ? new Date(Date.parse(week.week) + 7 * 86400000).toISOString().slice(0, 10)
    : "";
  const stops = week
    ? rows?.filter(
        (row) => row.tripStartDate >= week.week && row.tripStartDate < nextWeek
      )
    : undefined;

  return (
    <section className="card report-activity" aria-labelledby={title} aria-busy={loading}>
      <h2 id={title} className="card-title">
        Visit activity
      </h2>
      <p className="card-meta">
        {context ? `${context} · ` : ""}Planned and completed stops · UTC
      </p>
      {weeks.length > 0 ? (
        <div className="report-chart">
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <LineChart
              data={weeks}
              margin={{ top: 16, right: 16, bottom: 8, left: -24 }}
              accessibilityLayer
            >
              <CartesianGrid
                vertical={false}
                stroke="var(--border-default)"
                strokeDasharray="3 4"
              />
              <XAxis
                dataKey="week"
                tickLine={false}
                axisLine={false}
                tickFormatter={formatWeek}
                minTickGap={24}
                tick={{ fill: "var(--text-secondary)", fontSize: 12 }}
              />
              <YAxis
                allowDecimals={false}
                tickLine={false}
                axisLine={false}
                tick={{ fill: "var(--text-secondary)", fontSize: 12 }}
              />
              <Tooltip
                labelFormatter={(value) => `Week of ${formatWeek(String(value))}`}
                formatter={(value, name) => [value, `${name} stops`]}
                contentStyle={{
                  background: "var(--bg-surface)",
                  border: "1px solid var(--border-default)",
                  borderRadius: 8,
                  color: "var(--text-primary)",
                }}
              />
              <Legend iconType="plainline" />
              <Line
                name="Planned"
                dataKey="target"
                stroke="var(--text-muted)"
                strokeDasharray="5 4"
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
              <Line
                name="Completed"
                dataKey="visits"
                stroke="var(--brand-primary)"
                strokeWidth={2}
                dot={{ r: 3 }}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <p className="report-chart-empty card-meta">No planned stops in this period.</p>
      )}
      {rows && weeks.length > 0 && (
        <div className="report-week-drilldown">
          <label htmlFor={`${title}-week`}>Inspect a week</label>
          <select
            id={`${title}-week`}
            value={selectedWeek}
            disabled={loading}
            onChange={(event) => setSelectedWeek(event.target.value)}
          >
            <option value="">Select a week</option>
            {weeks.map((item) => (
              <option key={item.week} value={item.week}>
                {formatWeek(item.week)}
              </option>
            ))}
          </select>
          {week && stops && (
            <div className="report-week-records">
              <p className="card-meta">
                {week.visits} completed of {week.target} planned stops
              </p>
              <ul>
                {stops.map((row) => (
                  <li key={row.tripStopId}>
                    <Link
                      href={
                        row.actualVisitId
                          ? `/visits/${row.actualVisitId}`
                          : `/trips/${row.tripId}`
                      }
                    >
                      {row.storeName}
                    </Link>
                    <span>
                      {row.tripTitle} ·{" "}
                      {row.actualVisitStatus === "reviewed"
                        ? "Reviewed"
                        : row.actualVisitStatus === "submitted"
                          ? "Completed"
                          : row.actualVisitStatus === "in_progress"
                            ? "In progress"
                            : "Not started"}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      {weeks.length > 0 && (
        <details className="report-chart-data">
          <summary>View activity data</summary>
          <div
            className="table-container"
            tabIndex={0}
            role="region"
            aria-label="Weekly visit data"
          >
            <table className="data-table">
              <caption className="sr-only">
                Same counts shown in the visit activity chart
              </caption>
              <thead>
                <tr>
                  <th scope="col">Week of</th>
                  <th scope="col">Planned</th>
                  <th scope="col">Completed</th>
                  <th scope="col">Completion</th>
                </tr>
              </thead>
              <tbody>
                {weeks.map((week) => (
                  <tr key={week.week}>
                    <th scope="row">{week.week}</th>
                    <td>{week.target}</td>
                    <td>{week.visits}</td>
                    <td>{week.target ? `${week.compliance}%` : "N/A"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </section>
  );
}

const weekFormat = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
function formatWeek(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? weekFormat.format(new Date(value)) : value;
}
