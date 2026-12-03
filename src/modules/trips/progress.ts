import type { TripStop, TripStatus } from "./domain";

export function calculateTripProgress(
  status: TripStatus,
  stops: readonly Pick<
    TripStop,
    "id" | "sequenceNumber" | "status" | "plannedAt" | "serviceMinutes"
  >[],
  visits: readonly {
    tripStopId: string;
    checkedInAt: string | null;
    checkedOutAt: string | null;
  }[],
  now = Date.now()
) {
  const visitsByStop = new Map(visits.map((v) => [v.tripStopId, v]));
  const rows = [...stops]
    .sort((a, b) => a.sequenceNumber - b.sequenceNumber)
    .map((stop) => {
      const visit = visitsByStop.get(stop.id);
      const state = visit?.checkedOutAt
        ? "completed"
        : visit?.checkedInAt
          ? "active"
          : stop.status === "visited"
            ? "completed"
            : stop.status === "skipped"
              ? "skipped"
              : status === "completed"
                ? "missed"
                : "pending";
      const planned = stop.plannedAt ? Date.parse(stop.plannedAt) : NaN;
      const diff =
        ((visit?.checkedInAt ? Date.parse(visit.checkedInAt) : now) - planned) / 60000;
      const schedule = !Number.isFinite(diff)
        ? "Unscheduled"
        : !visit?.checkedInAt && (state !== "pending" || status !== "in_progress")
          ? "Planned"
          : diff > 15
            ? "Behind schedule"
            : !visit?.checkedInAt
              ? "Upcoming"
              : diff < -15
                ? "Ahead of schedule"
                : "On time";
      return {
        id: stop.id,
        state,
        schedule,
        delayMinutes: schedule === "Behind schedule" ? Math.floor(diff) : 0,
        plannedAt: stop.plannedAt,
        serviceMinutes: stop.serviceMinutes ?? null,
        checkedInAt: visit?.checkedInAt ?? null,
        checkedOutAt: visit?.checkedOutAt ?? null,
        elapsedMinutes: visit?.checkedInAt
          ? Math.max(
              0,
              Math.floor(
                ((visit.checkedOutAt ? Date.parse(visit.checkedOutAt) : now) -
                  Date.parse(visit.checkedInAt)) /
                  60000
              )
            )
          : null,
      };
    });
  const remaining = rows.filter(
    (row) => row.state === "active" || row.state === "pending"
  );
  const last = remaining.at(-1);
  const first = remaining[0];
  const estimatedServiceMinutes = remaining.every((r) => r.serviceMinutes !== null)
    ? remaining.reduce(
        (sum, r) => sum + Math.max(0, (r.serviceMinutes ?? 0) - (r.elapsedMinutes ?? 0)),
        0
      )
    : null;
  const hasTimeline =
    first?.plannedAt &&
    last?.plannedAt &&
    estimatedServiceMinutes !== null &&
    remaining.every((row, i) => {
      if (!row.plannedAt) return false;
      const previous = remaining[i - 1];
      if (!previous) return true;
      if (!previous.plannedAt || previous.serviceMinutes === null) return false;
      return (
        Date.parse(row.plannedAt) >=
        Date.parse(previous.plannedAt) + previous.serviceMinutes * 60000
      );
    });
  const delay = first?.plannedAt
    ? Math.max(
        0,
        (first.checkedInAt ? Date.parse(first.checkedInAt) : now) -
          Date.parse(first.plannedAt),
        now - Date.parse(first.plannedAt) - (first.serviceMinutes ?? 0) * 60000
      )
    : 0;
  const estimatedFinish =
    hasTimeline && last?.plannedAt
      ? Date.parse(last.plannedAt) + (last.serviceMinutes ?? 0) * 60000 + delay
      : null;
  const completed = rows.filter((r) => r.state === "completed").length;
  return {
    active: rows.filter((r) => r.state === "active").length,
    percentComplete: rows.length ? Math.round((completed * 100) / rows.length) : 0,
    asOf: new Date(now).toISOString(),
    rows,
    total: rows.length,
    completed,
    remaining: remaining.length,
    skipped: rows.filter((r) => r.state === "skipped" || r.state === "missed").length,
    nextStopId: remaining.find((r) => r.state === "pending")?.id ?? null,
    estimatedServiceMinutes,
    estimatedFinish:
      estimatedFinish === null ? null : new Date(estimatedFinish).toISOString(),
  };
}
