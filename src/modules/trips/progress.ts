import type { TripStop, TripStatus } from "./domain";
import type { DistanceMeasurementType } from "@/modules/routing/domain";

export type TravelEstimate = {
  minutes: number;
  source: DistanceMeasurementType;
  providerName?: string;
};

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
  now = Date.now(),
  travelTo: ReadonlyMap<string, TravelEstimate> = new Map()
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
  const { remaining, previous } = remainderWithTravel(rows);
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
  const followingStops = previous ? remaining : remaining.slice(1);
  const legs = followingStops.map((row) => travelTo.get(row.id));
  const firstArrival = first?.checkedInAt
    ? now
    : previous?.checkedOutAt
      ? Date.parse(previous.checkedOutAt)
      : first?.plannedAt
        ? Date.parse(first.plannedAt)
        : null;
  let finish = estimatedFinish;
  let travelMinutes: number | null = null;
  let estimateSource: "schedule" | "road" | "straight_line" | null =
    finish === null ? null : "schedule";
  if (
    firstArrival !== null &&
    estimatedServiceMinutes !== null &&
    legs.length > 0 &&
    legs.every((leg) => leg !== undefined)
  ) {
    travelMinutes = legs.reduce((sum, leg) => sum + leg.minutes, 0);
    estimateSource = legs.every((leg) => leg.source === "road_network_driving")
      ? "road"
      : "straight_line";
    let cursor = firstArrival;
    for (const [index, row] of remaining.entries()) {
      const travel = index > 0 || previous ? (travelTo.get(row.id)?.minutes ?? 0) : 0;
      cursor = Math.max(
        now,
        cursor + travel * 60000,
        row.plannedAt && !row.checkedInAt ? Date.parse(row.plannedAt) : 0
      );
      cursor +=
        Math.max(0, (row.serviceMinutes ?? 0) - (row.elapsedMinutes ?? 0)) * 60000;
    }
    finish = cursor;
  }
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
    estimatedTravelMinutes: travelMinutes,
    estimateSource,
    routingProviders:
      travelMinutes === null
        ? []
        : [
            ...new Set(
              legs.flatMap((leg) => (leg?.providerName ? [leg.providerName] : []))
            ),
          ],
    estimatedFinish: finish === null ? null : new Date(finish).toISOString(),
  };
}

export function remainderWithTravel<
  T extends { state: string; checkedOutAt: string | null },
>(rows: readonly T[]) {
  const remaining = rows.filter(
    (row) => row.state === "active" || row.state === "pending"
  );
  const first = remaining[0];
  const previous =
    first?.state === "pending"
      ? rows
          .slice(0, rows.indexOf(first))
          .reverse()
          .find((row) => row.state === "completed" && row.checkedOutAt)
      : undefined;
  return { remaining, previous };
}
