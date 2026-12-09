import { describe, expect, it } from "vitest";
import { checkKitBarcode, kitMain } from "@/lib/kit-barcode";

const p = { uhid: "VYOHC-2026-000149", empCode: "ADH0283" };

describe("kit barcode check (phlebotomy)", () => {
  it("accepts 9-digit kits and tube stickers with one letter", () => {
    expect(checkKitBarcode("397518370", p, "NINE_DIGITS")).toEqual({ ok: true, code: "397518370", main: "397518370" });
    expect(checkKitBarcode(" 397518453f ", p, "NINE_DIGITS")).toEqual({ ok: true, code: "397518453F", main: "397518453" });
  });
  it("9-digit setting: rejects the UHID, the employee code and wrong lengths", () => {
    expect(checkKitBarcode("VYOHC-2026-000149", p, "NINE_DIGITS").ok).toBe(false);
    expect(checkKitBarcode("adh0283", p, "NINE_DIGITS").ok).toBe(false);
    expect(checkKitBarcode("397518941506", p, "NINE_DIGITS").ok).toBe(false);
    expect(checkKitBarcode("3975183", p, "NINE_DIGITS").ok).toBe(false);
    expect(checkKitBarcode("", p).ok).toBe(false);
  });
  it("ANY format (default): letters, digits, dashes – but never UHID / employee code", () => {
    expect(checkKitBarcode("E7561304", p).ok).toBe(true);
    expect(checkKitBarcode("lab-kit-0001", p)).toEqual({ ok: true, code: "LAB-KIT-0001", main: "LAB-KIT-0001" });
    expect(checkKitBarcode("ADH-0283", p).ok).toBe(false);
    expect(checkKitBarcode("AB", p).ok).toBe(false);
    expect(checkKitBarcode("ADH0283", p, "ANY").ok).toBe(false);
    expect(checkKitBarcode("VYOHC-2026-000001", p, "ANY").ok).toBe(false);
  });
  it("main number links kit and its tube stickers", () => {
    expect(kitMain("397518654P")).toBe("397518654");
    expect(kitMain("E7561304")).toBe("E7561304");
  });
});
