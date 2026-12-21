import { describe, expect, it } from "vitest";
import { normalizeSlipSettings } from "@/lib/checkin-slip";
import { code128Data, rawBtIntentUrl, shortDesk, shortTest, slipEscPos } from "@/lib/slip-escpos";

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
    expect(t).toContain("{BVYOHC-{C");
    expect(t).toContain("RAVI TESTKAR - DEMO");
    expect(t).toContain("[ ] Nurse vitals");
    expect(t).toContain("Blood: CBC, Zinc");
    expect(t).toContain("Stick barcode here"); // owner 21-12-2026: clear rectangle
    expect(t).toContain("VYORA HEALTHCARE PVT. LTD.");
    expect(Array.from(b.slice(-4))).toEqual([0x1d, 0x56, 0x42, 0]);
    // plain text plus only the printer (PC437) tick and box-line characters (owner 21-12-2026)
    const allowed = new Set([0xfb, 0xda, 0xc4, 0xbf, 0xb3, 0xc0, 0xd9]);
    expect(Array.from(b).every((x) => x < 128 || allowed.has(x))).toBe(true);
  });
  it("every line fits 32 columns - prints cleanly on 58 mm and 80 mm (owner 16-12-2026)", () => {
    const desks = Array.from({ length: 9 }, (_, i) => ({ station: "S" + i, label: "Vision Screening_ Computerized " + i, done: i % 2 === 0 }));
    for (const paper of ["58", "80"] as const) {
      const t = txt(slipEscPos({ ...slip, campName: "A very long camp name that will need to wrap on the narrow paper", desks }, normalizeSlipSettings({ paper })));
      const lines = t.replace(/\x1b@|\x1b[aE3][\s\S]|\x1d![\s\S]/g, "").split("\n");
      expect(lines.filter((l) => /^[ -~]+$/.test(l)).every((l) => l.length <= 32)).toBe(true);
    }
  });
  it("UHID is printed only double HEIGHT (never double width - it split on 58 mm)", () => {
    const t = txt(slipEscPos(slip, normalizeSlipSettings({})));
    expect(t).not.toContain("\x1d!\x11");
    expect(t).toContain("\x1d!\x01VYOHC-2026-000149");
  });
  it("short names and a narrow barcode", () => {
    expect(shortDesk("Nursing Station")).toBe("Nurse");
    expect(shortDesk("Chest X-Ray")).toBe("X-Ray");
    expect(shortDesk("PFT (Spirometry)")).toBe("PFT");
    expect(shortTest("Complete Blood Count (CBC)")).toBe("CBC");
    expect(shortTest("Fasting Blood Sugar")).toBe("FBS");
    expect(shortTest("SGPT (ALT)")).toBe("SGPT");
    // digits in set C: shorter bars, the UHID fits a 58 mm printer
    expect(code128Data("VYOHC-2026-002217")).toEqual([0x7b, 0x42, 86, 89, 79, 72, 67, 45, 0x7b, 0x43, 20, 26, 0x7b, 0x42, 45, 0x7b, 0x43, 0, 22, 17]);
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
