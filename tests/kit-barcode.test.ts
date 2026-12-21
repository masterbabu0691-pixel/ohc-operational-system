import { describe, expect, it } from "vitest";
import { checkKitBarcode, kitMain } from "@/lib/kit-barcode";

const p = { uhid: "VYOHC-2026-000149", empCode: "ADH0283" };

describe("kit barcode check (phlebotomy)", () => {
  it("9-digit setting: exactly 9 digits; a tube sticker (P / F) or an extra digit → scan again (owner 21-12-2026)", () => {
    expect(checkKitBarcode("397518370", p, "NINE_DIGITS")).toEqual({ ok: true, code: "397518370", main: "397518370" });
    const f = checkKitBarcode(" 397518453f ", p, "NINE_DIGITS");
    expect(f.ok).toBe(false);
    expect(!f.ok && f.error).toMatch(/tube sticker.*SCAN AGAIN/);
    expect(checkKitBarcode("3975183705", p, "NINE_DIGITS").ok).toBe(false);
    expect(checkKitBarcode("1234567", p, "SEVEN_DIGITS").ok).toBe(true);
    expect(checkKitBarcode("12345678", p, "SEVEN_DIGITS").ok).toBe(false);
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

import { inferKitLength } from "@/lib/kit-barcode";
describe("scanner adds one extra digit (owner 10-12-2026)", () => {
  const p2 = { uhid: "VYOHC-2026-000149", empCode: "ADH0283" };
  it("fixed length is strict: 10 digits on a 9-digit setting → scan again (owner 21-12-2026)", () => {
    expect(checkKitBarcode("3975183705", p2, "NINE_DIGITS").ok).toBe(false);
  });
  it("any format: learns the camp's kit length from saved kits", () => {
    const kits = ["397518370", "397518371", "397518372P", "397518373", "397518374"];
    expect(inferKitLength(kits)).toBe(9);
    expect(inferKitLength(kits.slice(0, 3))).toBeNull();
    expect(inferKitLength(["E7561304", "LAB-1", "x", "y", "z"])).toBeNull();
    expect(checkKitBarcode("3975183705", p2, "ANY", 9)).toMatchObject({ ok: true, code: "397518370", trimmed: "5" });
    expect(checkKitBarcode("3975183705", p2, "ANY", null)).toMatchObject({ ok: true, code: "3975183705" });
    expect(checkKitBarcode("39751837055", p2, "ANY", 9)).toMatchObject({ ok: true, code: "39751837055" });
  });
});
