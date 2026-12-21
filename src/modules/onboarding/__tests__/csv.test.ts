import { describe, expect, it } from "vitest";
import { parseOnboardingCsv } from "../csv";

describe("workspace import CSV", () => {
  it("reads quoted commas, escaped quotes, and multiline values with physical row numbers", () => {
    expect(
      parseOnboardingCsv(
        '\uFEFFname,address\r\n"Shop, West","5 ""A"" Rd\r\nSuite 2"\r\nShop B,6 Rd'
      )
    ).toEqual([
      { line: 1, values: ["name", "address"] },
      { line: 2, values: ["Shop, West", '5 "A" Rd\nSuite 2'] },
      { line: 4, values: ["Shop B", "6 Rd"] },
    ]);
  });

  it("rejects malformed quoting and oversized imports", () => {
    expect(() => parseOnboardingCsv('email\n"open')).toThrow("Line 2");
    expect(() => parseOnboardingCsv("email\n" + "row\n".repeat(101))).toThrow("100 rows");
  });
});
