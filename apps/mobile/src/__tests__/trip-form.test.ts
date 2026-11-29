import { describe, expect, it } from "vitest";
import { validateTripFields } from "../services/tripForm";

describe("trip form validation", () => {
  const valid = {
    title: "Store audit",
    purpose: "",
    startDate: "2026-02-28",
    endDate: "2026-03-01",
  };
  it("accepts real ordered calendar dates", () => {
    expect(validateTripFields(valid)).toEqual({});
    expect(
      validateTripFields({ ...valid, startDate: "2028-02-29", endDate: "2028-02-29" })
    ).toEqual({});
  });
  it("identifies invalid calendar dates, reversed dates and short titles", () => {
    expect(validateTripFields({ ...valid, startDate: "2026-02-30" })).toHaveProperty(
      "startDate"
    );
    expect(validateTripFields({ ...valid, endDate: "2026-02-27" })).toHaveProperty(
      "endDate"
    );
    expect(validateTripFields({ ...valid, title: " x " })).toHaveProperty("title");
    expect(validateTripFields({ ...valid, purpose: "x".repeat(1001) })).toHaveProperty(
      "purpose"
    );
  });
});
