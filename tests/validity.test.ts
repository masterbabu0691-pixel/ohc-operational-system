import { describe, expect, it } from "vitest";
import { indiaDate, parseValidityMonths, printDate, validTill } from "@/lib/validity";

describe("certificate validity", () => {
  it("valid till = examination date + months - 1 day", () => {
    expect(validTill("2026-11-26", 6)).toBe("2027-05-25");
    expect(validTill("2026-11-26", 12)).toBe("2027-11-25");
    expect(validTill("2026-01-01", 12)).toBe("2026-12-31");
  });
  it("handles month ends and leap years", () => {
    expect(validTill("2026-01-31", 1)).toBe("2026-02-27"); // 28-02 clamp, minus 1 day
    expect(validTill("2027-08-31", 6)).toBe("2028-02-28"); // 29-02-2028 (leap) minus 1 day
  });
  it("parses months: blank = client default, invalid refused", () => {
    expect(parseValidityMonths("")).toBeNull();
    expect(parseValidityMonths(null)).toBeNull();
    expect(parseValidityMonths("6")).toBe(6);
    expect(() => parseValidityMonths("0")).toThrow();
    expect(() => parseValidityMonths("6.5")).toThrow();
    expect(() => parseValidityMonths("abc")).toThrow();
    expect(() => parseValidityMonths("61")).toThrow();
  });
  it("uses the India date (late-night UTC check-ins belong to the next India day)", () => {
    expect(indiaDate("2026-11-25T20:00:00Z")).toBe("2026-11-26");
    expect(printDate("2027-05-25")).toBe("25-05-2027");
  });
});
