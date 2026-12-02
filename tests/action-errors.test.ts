import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/authz", () => {
  class AuthError extends Error {}
  return { AuthError };
});

import {
  CLINICAL_RANGES,
  ValidationError,
  calculateBmi,
  cleanText,
  optionalNumber,
  requireText,
  toActionError,
} from "@/lib/action-errors";

describe("no fabricated clinical values", () => {
  it("BMI is null when height or weight is missing (never a default)", () => {
    expect(calculateBmi(null, "70")).toBeNull();
    expect(calculateBmi("170", null)).toBeNull();
    expect(calculateBmi("0", "70")).toBeNull();
    expect(calculateBmi("170", "70")).toBe("24.2");
  });
  it("blank optional numbers are stored as NULL (not recorded)", () => {
    expect(optionalNumber("", "Pulse", CLINICAL_RANGES.pulseBpm)).toBeNull();
    expect(optionalNumber("   ", "Pulse", CLINICAL_RANGES.pulseBpm)).toBeNull();
    expect(optionalNumber(undefined, "Pulse", CLINICAL_RANGES.pulseBpm)).toBeNull();
  });
  it("implausible or non-numeric vitals are rejected, not stored", () => {
    expect(() => optionalNumber("999", "SpO2", CLINICAL_RANGES.spo2)).toThrow(ValidationError);
    expect(() => optionalNumber("abc", "Pulse", CLINICAL_RANGES.pulseBpm)).toThrow(ValidationError);
    expect(optionalNumber("72", "Pulse", CLINICAL_RANGES.pulseBpm)).toBe("72");
  });
  it("required text rejects whitespace", () => {
    expect(() => requireText("  ", "CVS finding")).toThrow("CVS finding is required.");
    expect(cleanText("  x ")).toBe("x");
    expect(cleanText("")).toBeNull();
  });
});

describe("error messages", () => {
  it("does not leak raw database errors to the browser", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const msg = toActionError(new Error('relation "users" column password_hash violates ...'));
    expect(msg).not.toContain("password_hash");
    expect(msg).toMatch(/^The operation could not be completed\. Please try again\. \(Ref: [A-Z0-9]{4,8}\)$/);
    spy.mockRestore();
  });
  it("maps unique violations to a safe message", () => {
    expect(toActionError({ code: "23505", detail: "Key (lab_kit_barcode)=(X) exists" })).toBe(
      "Duplicate value: a record with this value already exists."
    );
    expect(toActionError({ cause: { code: "23505" } })).toContain("Duplicate value");
  });
  it("passes validation messages through", () => {
    expect(toActionError(new ValidationError("Height is required."))).toBe("Height is required.");
  });
});
