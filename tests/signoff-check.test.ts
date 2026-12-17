import { describe, expect, it } from "vitest";
import { checkForOneClick, normalizeSignoffConfig } from "@/lib/signoff-check";
import type { SummaryData } from "@/lib/summary-report";

const NORMAL_TEXTS = ["Normal", "S1 S2 Normal, No Murmurs", "Soft, No Organomegaly", "Absent", "Bilateral Vesicular Breath Sounds Clear"];

function person(over: Partial<{ bmi: string; bp: string; hr: string; spo2: string; exam: Record<string, string>; vision: [string, string, string] | null; lab: { label: string; value: string; abnormal?: boolean }[] | null; urine: string | null; diag: { label: string; value: string; abnormal?: boolean }[]; desks: { code: string; label: string; value: string; abnormal: boolean }[]; signed: boolean; comorb: boolean; stations: string[] }> = {}): SummaryData {
  const exam = over.exam ?? { CardioVascular: "S1 S2 Normal, No Murmurs", Abdomen: "Soft, No Organomegaly", "Hernia / Hydrocele": "Absent", "Lungs & Chest": "Bilateral Vesicular Breath Sounds Clear" };
  return {
    signed: over.signed ?? false,
    person: [{ label: "BMI", value: over.bmi ?? "22.4" }],
    vitals: [
      { label: "Blood Pressure", value: `${over.bp ?? "120/80"} mmHg` },
      { label: "Heart Rate", value: `${over.hr ?? "76"} bpm` },
      { label: "SpO2", value: `${over.spo2 ?? "98"} %` },
    ],
    vision: over.vision === null ? null : [
      { label: "Vision Distance", value: over.vision?.[0] ?? "R 6/6 · L 6/6" },
      { label: "Vision Near", value: over.vision?.[1] ?? "R N6 · L N6" },
      { label: "Colour Vision", value: over.vision?.[2] ?? "Normal" },
    ],
    exam: Object.entries(exam).map(([label, value]) => ({ label, value })),
    history: { past: "", comorbidities: "", complaints: "", hasComorbidity: over.comorb ?? false },
    lab: over.lab === undefined ? [{ label: "Haemoglobin", value: "14.2" }] : over.lab,
    urine: over.urine === undefined ? "Normal" : over.urine,
    diagnostics: over.diag ?? [{ label: "Chest X-Ray", value: "Normal", abnormal: false }],
    desks: over.desks ?? [],
    xl: { myStations: over.stations ?? ["PATHOLOGY_LAB", "CHEST_XRAY", "OFFICE_DOCTOR_REVIEW", "REGISTRATION"] },
  } as unknown as SummaryData;
}
const arrivals = { PATHOLOGY_LAB: "COMPLETED", CHEST_XRAY: "COMPLETED", OFFICE_DOCTOR_REVIEW: "PENDING", REGISTRATION: "COMPLETED" };
const check = (s: SummaryData, minorFlags: string[] = [], arr: Record<string, string> = arrivals) => checkForOneClick(s, { arrivals: arr, minorFlags, normalTexts: NORMAL_TEXTS });

describe("one-click sign-off check (owner 16-12-2026)", () => {
  it("all normal, all done → ready (the doctor's own sign-off desk does not count as pending)", () => {
    expect(check(person())).toEqual({ state: "ready", flags: [], majorFlags: [], waiting: [], blanks: [] });
  });
  it("already signed → signed", () => {
    expect(check(person({ signed: true })).state).toBe("signed");
  });
  it("a pending test or report or missing lab value → not ready", () => {
    expect(check(person(), [], { ...arrivals, CHEST_XRAY: "ARRIVED" }).state).toBe("not_ready");
    expect(check(person({ diag: [{ label: "Chest X-Ray", value: "Report pending" }] })).waiting).toContain("Chest X-Ray: report pending");
    expect(check(person({ lab: [{ label: "Zinc", value: "–" }] })).state).toBe("not_ready");
  });
  it("NA / skipped tests do not block", () => {
    expect(check(person(), [], { ...arrivals, CHEST_XRAY: "NA" }).state).toBe("ready");
  });
  it("abnormal items → manual, each named", () => {
    const r = check(person({ bmi: "31.2", bp: "150/96", lab: [{ label: "Haemoglobin", value: "9.1", abnormal: true }], urine: "Pus cells 8-10", diag: [{ label: "ECG", value: "LVH", abnormal: true }], comorb: true }));
    expect(r.state).toBe("manual");
    expect(r.flags).toEqual(["BMI", "Blood Pressure", "Co-morbidity", "Haemoglobin", "Urine", "ECG"]);
  });
  it("Super Admin's minor flags still allow one click; others do not", () => {
    expect(check(person({ bmi: "27" }), ["bmi"]).state).toBe("ready");
    const r = check(person({ bmi: "27", bp: "150/90" }), ["BMI"]);
    expect(r.state).toBe("manual");
    expect(r.majorFlags).toEqual(["Blood Pressure"]);
  });
  it("vision: 6/9 and N8 are normal; 6/12, N10 and colour deficiency are flagged; not tested is not flagged", () => {
    expect(check(person({ vision: ["R 6/9 · L 6/6", "R N8 · L N6", "Normal"] })).flags).toEqual([]);
    expect(check(person({ vision: ["R 6/12 · L 6/6", "R N6 · L N6", "Normal"] })).flags).toEqual(["Vision"]);
    expect(check(person({ vision: ["R – · L –", "R – · L –", "Not tested"] })).flags).toEqual([]);
    expect(check(person({ vision: ["R 6/6 · L 6/6", "R N6 · L N6", "Red - Green Deficiency"] })).flags).toEqual(["Colour Vision"]);
  });
  it("exam: template text or a clear normal word = normal; anything typed by the doctor goes to manual", () => {
    expect(check(person({ exam: { Abdomen: "Soft, No Organomegaly", ENT: "NAD", Skin: "normal" } })).flags).toEqual([]);
    expect(check(person({ exam: { "Lungs & Chest": "Absent breath sounds left base" } })).flags).toEqual(["Lungs & Chest"]);
    expect(check(person({ exam: { "Hernia / Hydrocele": "Open Hernioplasty done" } })).flags).toEqual(["Hernia / Hydrocele"]);
  });
  it("blood pressure, heart rate and SpO2 limits", () => {
    expect(check(person({ bp: "139/89", hr: "100", spo2: "95" })).flags).toEqual([]);
    expect(check(person({ bp: "88/58", hr: "45", spo2: "93" })).flags).toEqual(["Blood Pressure", "Heart Rate", "SpO2"]);
  });
  it("settings: trimmed, unique, never empty strings", () => {
    expect(normalizeSignoffConfig({ minorFlags: [" BMI ", "bmi", "", null, "Vision"] })).toEqual({ minorFlags: ["BMI", "Vision"] });
    expect(normalizeSignoffConfig(null)).toEqual({ minorFlags: [] });
  });
});

describe("waiting reasons read clearly (owner 17-12-2026)", () => {
  it("no lab result at all → 'Lab: results not received'; some values → named", () => {
    expect(check(person({ lab: [{ label: "Lab", value: "Not done" }] })).waiting).toContain("Lab: results not received");
    expect(check(person({ lab: [{ label: "Zinc", value: "–" }, { label: "CBC", value: "12" }] })).waiting).toContain("Lab: Zinc missing");
  });
});

describe("client allows signing with tests not done (owner 17-12-2026)", () => {
  const notDone = { ...arrivals, CHEST_XRAY: "PENDING", PATHOLOGY_LAB: "ARRIVED" };
  it("switch OFF: a test not done blocks", () => {
    expect(check(person({ lab: [{ label: "Lab", value: "Not done" }] }), [], notDone).state).toBe("not_ready");
  });
  it("switch ON: tests not done become blanks; lab not done does not also say 'results not received'", () => {
    const r = checkForOneClick(person({ lab: [{ label: "Lab", value: "Not done" }] }), { arrivals: notDone, minorFlags: [], normalTexts: NORMAL_TEXTS, allowNotDone: true });
    expect(r.state).toBe("ready");
    expect(r.blanks.sort()).toEqual(["CHEST_XRAY", "PATHOLOGY_LAB"]);
    expect(r.waiting).toEqual([]);
  });
  it("switch ON still waits for a report not attached and for missing lab values of a lab that WAS done", () => {
    expect(checkForOneClick(person({ diag: [{ label: "Chest X-Ray", value: "Report pending" }] }), { arrivals, minorFlags: [], normalTexts: NORMAL_TEXTS, allowNotDone: true }).state).toBe("not_ready");
    expect(checkForOneClick(person({ lab: [{ label: "Zinc", value: "–" }] }), { arrivals, minorFlags: [], normalTexts: NORMAL_TEXTS, allowNotDone: true }).waiting).toContain("Lab: Zinc missing");
  });
});
