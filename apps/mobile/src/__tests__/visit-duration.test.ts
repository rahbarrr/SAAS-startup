import { describe, expect, it } from "vitest";
import { formatVisitDuration } from "../services/visitDuration";

describe("accepted visit duration", () => {
  const checkIn = "2026-12-01T09:00:00Z";
  it("recomputes from the persisted timestamp after resume", () => {
    expect(formatVisitDuration(checkIn, Date.parse("2026-12-01T09:24:18Z"))).toBe(
      "00:24:18"
    );
    expect(formatVisitDuration(checkIn, Date.parse("2026-12-02T10:01:02Z"))).toBe(
      "25:01:02"
    );
  });
  it("does not fabricate elapsed time from invalid or future timestamps", () => {
    expect(formatVisitDuration("invalid", Date.now())).toBeNull();
    expect(formatVisitDuration(checkIn, Date.parse("2026-12-01T08:59:59Z"))).toBeNull();
    expect(formatVisitDuration(checkIn, Date.parse(checkIn))).toBe("00:00:00");
  });
});
