import { describe, expect, it } from "vitest";
import {
  formatTimestamp,
  formatTripDates,
  formatTripStatus,
} from "../services/formatting";

describe("operational labels", () => {
  it("renders single-day schedules as one UTC calendar date", () => {
    const date = new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeZone: "UTC",
    }).format(new Date("2026-12-02"));
    expect(formatTripDates("2026-12-02", "2026-12-02")).toBe(date);
  });

  it("falls back for invalid or reversed schedules and unknown timestamps", () => {
    expect(formatTripDates("2026-12-03", "2026-12-02")).toBe("Schedule unavailable");
    expect(formatTripDates("invalid", "2026-12-02")).toBe("Schedule unavailable");
    expect(formatTimestamp("invalid")).toBe("—");
  });

  it("connects approval and native trip status labels", () => {
    expect(formatTripStatus("submitted")).toBe("Pending review");
    expect(formatTripStatus("changes_requested")).toBe("Changes requested");
  });
});
