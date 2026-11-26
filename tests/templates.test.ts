import { describe, expect, it, vi } from "vitest";
vi.mock("@/db", () => ({ db: {} }));
import { TEMPLATE_DESKS, cleanTemplateFields, defaultTemplates, mergeTemplates } from "@/lib/templates";
import { redactJudgement } from "@/lib/judgement";

describe("normal templates", () => {
  it("has a standard set for every templated desk", () => {
    const d = defaultTemplates();
    for (const desk of TEMPLATE_DESKS) for (const f of desk.fields) expect(d[desk.desk][f.key], `${desk.desk}.${f.key}`).toBeTruthy();
  });

  it("never templates measurements or lab values", () => {
    const keys = TEMPLATE_DESKS.flatMap((d) => d.fields.map((f) => f.key));
    for (const k of ["nurseBpSystolic", "bpSystolic", "pulseBpm", "spo2", "heightCm", "weightKg", "hb"]) expect(keys).not.toContain(k);
  });

  it("saved wording overrides defaults; empty saved text means no template; junk is ignored", () => {
    const m = mergeTemplates({ CHEST_XRAY: { findingsSummary: "  Custom  " }, ECG: { findingsSummary: "" }, NOT_A_DESK: { x: "y" }, AUDIOMETRY: { other: "z" } });
    expect(m.CHEST_XRAY.findingsSummary).toBe("Custom");
    expect(m.ECG.findingsSummary).toBe("");
    expect(m.AUDIOMETRY.findingsSummary).toBe(defaultTemplates().AUDIOMETRY.findingsSummary);
    expect(mergeTemplates("garbage")).toEqual(defaultTemplates());
  });

  it("stores only real template field names for the desk", () => {
    expect(cleanTemplateFields("FIELD_DOCTOR_EXAM", ["entFinding", "entFinding", "doctorName", 5])).toEqual(["entFinding"]);
    expect(cleanTemplateFields("VISION_SCREENING", "colorVision")).toEqual([]);
  });

  it("hiding judgement removes fitness + every remark for client logins only", () => {
    const review = { fitnessStatus: "UNFIT", recommendations: "Refer", labRemark: "High sugar", xrayRemark: "x", doctorName: "Dr A" };
    const hr = redactJudgement(review, "CLIENT_HR", true) as Record<string, unknown>;
    expect(hr).toMatchObject({ fitnessStatus: null, recommendations: null, labRemark: null, xrayRemark: null, doctorName: "Dr A", judgementHidden: true });
    expect(redactJudgement(review, "OFFICE_DOCTOR", true)).toBe(review); // Vyora staff still see them
    expect(redactJudgement(review, "CLIENT_HR", false)).toBe(review); // setting off
    expect(redactJudgement(null, "CLIENT_HR", true)).toBeNull();
  });
});
