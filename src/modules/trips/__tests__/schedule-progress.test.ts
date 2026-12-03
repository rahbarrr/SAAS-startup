import { expect, it } from "vitest";
import { calculateTripProgress } from "../progress";
it("uses accepted visits and plan order, distinguishes missing times and the 15-minute tolerance", () => {
  const stops = [1, 2, 3, 4].map((i) => ({
    id: String(i),
    status: "planned" as const,
    sequenceNumber: i,
    serviceMinutes: 20,
    plannedAt: i === 4 ? null : "2026-12-03T10:00:00Z",
  }));
  const visits = ["1", "2"].map((tripStopId) => ({
    tripStopId,
    checkedInAt: "2026-12-03T10:15:00Z",
    checkedOutAt: "2026-12-03T10:25:00Z",
  }));
  const p = calculateTripProgress(
    "in_progress",
    stops,
    visits,
    Date.parse("2026-12-03T11:00:00Z")
  );
  expect(p).toMatchObject({
    completed: 2,
    remaining: 2,
    nextStopId: "3",
    estimatedFinish: null,
    estimatedServiceMinutes: 40,
  });
  expect(p.rows.map((r) => r.schedule)).toEqual([
    "On time",
    "On time",
    "Behind schedule",
    "Unscheduled",
  ]);
});
