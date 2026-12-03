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

it("projects future service and store-to-store routing from an accepted check-in", () => {
  const stops = [
    {
      id: "active",
      sequenceNumber: 1,
      status: "planned" as const,
      plannedAt: "2026-12-03T11:30:00Z",
      serviceMinutes: 30,
    },
    {
      id: "next",
      sequenceNumber: 2,
      status: "planned" as const,
      plannedAt: "2026-12-03T11:40:00Z",
      serviceMinutes: 15,
    },
  ];
  const visits = [
    { tripStopId: "active", checkedInAt: "2026-12-03T10:50:00Z", checkedOutAt: null },
  ];
  const now = Date.parse("2026-12-03T11:00:00Z");
  expect(
    calculateTripProgress(
      "in_progress",
      stops,
      visits,
      now,
      new Map([["next", { minutes: 25, source: "road_network_driving" }]])
    )
  ).toMatchObject({
    estimatedFinish: "2026-12-03T12:00:00.000Z",
    estimatedServiceMinutes: 35,
    estimatedTravelMinutes: 25,
    estimateSource: "road",
  });
  expect(
    calculateTripProgress(
      "in_progress",
      stops.map((stop) => ({ ...stop, plannedAt: null })),
      visits,
      now
    )
  ).toMatchObject({
    estimatedFinish: null,
    estimatedTravelMinutes: null,
    estimateSource: null,
  });
});

it("uses the last checkout as an anchor and labels straight-line fallback", () => {
  const stops = ["done", "next", "last"].map((id, index) => ({
    id,
    status: "planned" as const,
    sequenceNumber: index + 1,
    plannedAt: null,
    serviceMinutes: 15,
  }));
  const visits = [
    {
      tripStopId: "done",
      checkedInAt: "2026-12-03T10:30:00Z",
      checkedOutAt: "2026-12-03T10:50:00Z",
    },
  ];
  const now = Date.parse("2026-12-03T11:00:00Z");
  const legs = new Map([
    [
      "next",
      { minutes: 25, source: "road_network_driving" as const, providerName: "geoapify" },
    ],
    [
      "last",
      {
        minutes: 10,
        source: "straight_line_haversine" as const,
        providerName: "haversine",
      },
    ],
  ]);
  expect(calculateTripProgress("in_progress", stops, visits, now, legs)).toMatchObject({
    estimatedFinish: "2026-12-03T11:55:00.000Z",
    estimatedTravelMinutes: 35,
    estimateSource: "straight_line",
    routingProviders: ["geoapify", "haversine"],
  });
  legs.delete("last");
  expect(
    calculateTripProgress("in_progress", stops, visits, now, legs).estimatedFinish
  ).toBeNull();
});
