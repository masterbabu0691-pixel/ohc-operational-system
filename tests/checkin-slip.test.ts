import { describe, expect, it } from "vitest";
import { BitArray, Code128Reader, DecodeHintType } from "@zxing/library";
import {
  DEFAULT_SLIP_SETTINGS,
  code128Modules,
  code128Svg,
  normalizeSlipSettings,
  slipDesks,
  slipHtml,
  slipTests,
  slipTime,
  type SlipData,
} from "@/lib/checkin-slip";

/** Reads our barcode back with the same reader the phone camera uses. */
function decode(text: string): string {
  const bits = code128Modules(text);
  const row = new BitArray(bits.length);
  for (let i = 0; i < bits.length; i++) if (bits[i] === "1") row.set(i);
  return new Code128Reader().decodeRow(0, row, new Map([[DecodeHintType.PURE_BARCODE, true]])).getText();
}

const slip: SlipData = {
  uhid: "VYOHC-2026-002190",
  empCode: "LT0001",
  fullName: "TEST Ramesh <Patel>",
  gender: "MALE",
  age: 34,
  department: "Production",
  heightCm: "170",
  weightKg: "68",
  bmi: "23.5",
  company: "TEST Company",
  agency: "Direct Payroll",
  campName: "TEST Camp",
  checkedInAt: "2026-12-07T05:12:00.000Z",
  desks: [
    { station: "NURSING_STATION", label: "Nursing Station", done: false },
    { station: "CHEST_XRAY", label: "Chest X-Ray", done: true },
  ],
  tests: { blood: ["CBC", "Serum Zinc"], urine: ["Urine R/M"], other: [] },
};

describe("check-in slip settings", () => {
  it("fills missing / wrong values with the defaults", () => {
    expect(normalizeSlipSettings(null)).toEqual(DEFAULT_SLIP_SETTINGS);
    expect(normalizeSlipSettings({ paper: "58", showKitBox: false, showBarcode: "yes" })).toEqual({ ...DEFAULT_SLIP_SETTINGS, paper: "58", showKitBox: false });
    expect(normalizeSlipSettings({ paper: "100" }).paper).toBe("80");
  });
});

describe("desks to visit", () => {
  const label = (s: string) => s.toLowerCase();
  it("walking order, field doctor last, no reception / post-camp / not-applicable desks", () => {
    const rows = [
      { station: "FIELD_DOCTOR_EXAM", arrivalStatus: "PENDING" },
      { station: "PATHOLOGY_LAB", arrivalStatus: "PENDING" },
      { station: "OFFICE_DOCTOR_REVIEW", arrivalStatus: "PENDING" },
      { station: "VITALS_ANTHROPOMETRY", arrivalStatus: "COMPLETED" },
      { station: "CHEST_XRAY", arrivalStatus: "PENDING" },
      { station: "AUDIOMETRY", arrivalStatus: "NA" },
      { station: "DESK_DENTAL", arrivalStatus: "PENDING" },
      { station: "DESK_PRE_FORM", arrivalStatus: "PENDING" },
      { station: "PHLEBOTOMY", arrivalStatus: "COMPLETED" },
      { station: "NURSING_STATION", arrivalStatus: "PENDING" },
      { station: "NURSING_STATION", arrivalStatus: "PENDING" },
    ];
    const out = slipDesks(rows, label, (s) => (s === "DESK_PRE_FORM" ? "PRE" : s === "DESK_DENTAL" ? "DURING" : null));
    expect(out.map((d) => d.station)).toEqual(["NURSING_STATION", "PHLEBOTOMY", "CHEST_XRAY", "DESK_DENTAL", "FIELD_DOCTOR_EXAM"]);
    expect(out.find((d) => d.station === "PHLEBOTOMY")?.done).toBe(true);
  });
});

describe("phlebotomy tests", () => {
  it("only laboratory tests, grouped by sample", () => {
    expect(
      slipTests([
        { name: "CBC", station: "PATHOLOGY_LAB", subCategory: "Blood Test" },
        { name: "Urine R/M", station: "PATHOLOGY_LAB", subCategory: "Urine Test" },
        { name: "Stool Routine", station: "PATHOLOGY_LAB", subCategory: "Other" },
        { name: "Chest X-Ray", station: "CHEST_XRAY", subCategory: "X-Ray" },
        { name: "CBC", station: "PATHOLOGY_LAB", subCategory: "Blood Test" },
      ])
    ).toEqual({ blood: ["CBC"], urine: ["Urine R/M"], other: ["Stool Routine"] });
  });
});

describe("UHID barcode (Code 128)", () => {
  it("the camera reader reads back exactly what was printed", () => {
    for (const t of ["VYOHC-2026-002190", "VYOHC-2026-000001", "397518945", "ab c~"]) expect(decode(t)).toBe(t);
  });
  it("refuses characters a barcode cannot hold", () => {
    expect(() => code128Modules("")).toThrow();
    expect(() => code128Modules("ä")).toThrow();
  });
  it("draws whole bars only", () => {
    const svg = code128Svg("VYOHC-2026-002190");
    expect(svg).toContain("crispEdges");
    expect(svg).not.toMatch(/x="\d+\.\d/);
  });
});

describe("printed slip", () => {
  it("shows the person, desks with tick boxes, tests and the kit box; text is escaped", () => {
    const html = slipHtml(slip, DEFAULT_SLIP_SETTINGS);
    expect(html).toContain("VYOHC-2026-002190");
    expect(html).toContain("TEST Ramesh &lt;Patel&gt;");
    expect(html).not.toContain("<Patel>");
    expect(html).toContain("VISIT THESE DESKS");
    expect(html).toContain("&#10003;"); // X-ray already done
    expect(html).toContain("<b>Blood:</b> CBC, Serum Zinc");
    expect(html).toContain("Stick barcode here"); // owner 21-12-2026: clear rectangle
    expect(html).toContain("VYORA HEALTHCARE PVT. LTD.");
    expect(html).toContain("TEST Company · Direct Payroll");
    expect(html).toContain("size: 80mm auto");
    expect(html).toContain("<svg");
  });
  it("leaves out what the client switched off; 58 mm paper", () => {
    const html = slipHtml(slip, { ...DEFAULT_SLIP_SETTINGS, paper: "58", showCompany: false, showBarcode: false, showKitBox: false, showTests: false, showBodyMeasures: false, showTickBoxes: false });
    expect(html).toContain("size: 58mm auto");
    expect(html).not.toContain("TEST Company");
    expect(html).not.toContain("<svg");
    expect(html).not.toContain("KIT STICKER");
    expect(html).not.toContain("PHLEBOTOMY TESTS");
    expect(html).not.toContain("BMI");
    expect(html).not.toContain('class="box"');
    expect(html).toContain("&bull; Nursing Station");
  });
  it("no kit box when the person has no lab test", () => {
    expect(slipHtml({ ...slip, tests: { blood: [], urine: [], other: [] } }, DEFAULT_SLIP_SETTINGS)).not.toContain("KIT STICKER");
  });
  it("time in India", () => {
    expect(slipTime("2026-12-07T05:12:00.000Z")).toBe("07-12-2026 10:42");
  });
});

import { effectiveSlipSettings as eff, normalizeSlipSettings as norm } from "@/lib/checkin-slip";
describe("thermal printer on/off (owner 09-12-2026)", () => {
  it("client setting by default; camp coordinator switch wins; off never prints automatically", () => {
    const client = norm({ enabled: true, autoPrint: true });
    expect(eff(client, "client").autoPrint).toBe(true);
    expect(eff(client, "off")).toMatchObject({ enabled: false, autoPrint: false });
    const clientOff = norm({ enabled: false, autoPrint: true });
    expect(eff(clientOff, null)).toMatchObject({ enabled: false, autoPrint: false });
    expect(eff(clientOff, "on")).toMatchObject({ enabled: true, autoPrint: true });
    expect(norm({}).enabled).toBe(true);
  });
});
