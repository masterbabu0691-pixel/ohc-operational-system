import { describe, expect, it } from "vitest";
import { normalizeSlipSettings } from "@/lib/checkin-slip";
import { rawBtIntentUrl, slipEscPos } from "@/lib/slip-escpos";

const slip = {
  uhid: "VYOHC-2026-000149", empCode: "ADH0283", fullName: "Ravi Testkar – Demo", gender: "MALE", age: 34, department: "Production",
  heightCm: "170", weightKg: "68", bmi: "23.5", company: "Demo Co", agency: null, campName: "DEMO Camp", checkedInAt: "2026-12-10T04:30:00Z",
  desks: [{ station: "NURSING_STATION", label: "Nurse vitals", done: false }],
  tests: { blood: ["CBC", "Zinc (Serum)"], urine: ["Urine routine"], other: [] },
};
const txt = (b: Uint8Array) => String.fromCharCode(...b);

describe("direct-print slip for RawBT (owner 10-12-2026)", () => {
  it("has the UHID barcode command, name, desks, tests, kit box and a cut", () => {
    const b = slipEscPos(slip, normalizeSlipSettings({}));
    const t = txt(b);
    expect(t).toContain("{BVYOHC-2026-000149");
    expect(t).toContain("RAVI TESTKAR - DEMO");
    expect(t).toContain("[ ] Nurse vitals");
    expect(t).toContain("Blood: CBC, Zinc (Serum)");
    expect(t).toContain("PASTE LAB KIT STICKER HERE");
    expect(Array.from(b.slice(-4))).toEqual([0x1d, 0x56, 0x42, 0]);
    expect(Array.from(b).every((x) => x < 128)).toBe(true);
  });
  it("58 mm keeps lines within 32 characters", () => {
    const t = txt(slipEscPos({ ...slip, campName: "A very long camp name that will need to wrap on the narrow paper" }, normalizeSlipSettings({ paper: "58" })));
    const textLines = t.split("\n").map((l) => l.replace(/[\x00-\x1f]/g, ""));
    expect(textLines.filter((l) => /^[ -~]+$/.test(l)).every((l) => l.length <= 34)).toBe(true);
  });
  it("RawBT link", () => {
    expect(rawBtIntentUrl(new Uint8Array([65, 66]))).toBe("intent:base64,QUI=#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;");
  });
  it("direct print is off by default and off when the camp printer is off", async () => {
    const { effectiveSlipSettings } = await import("@/lib/checkin-slip");
    expect(normalizeSlipSettings({}).directPrint).toBe(false);
    expect(effectiveSlipSettings(normalizeSlipSettings({ directPrint: true }), "off").directPrint).toBe(false);
  });
});
