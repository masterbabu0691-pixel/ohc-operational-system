import { describe, expect, it } from "vitest";
import { cleanDesk, deskCodeFromName, deskProblems, evaluateDeskValues, isCustomStation, normalizeDesksConfig } from "@/lib/desks";
import { canAccessPath, stationReadRoles, stationWriteRoles, technicianStationAllowed, assignedDeskAllowed } from "@/lib/policy";

const dental = cleanDesk(
  {
    name: "Dental Check-up",
    timing: "DURING",
    allowReport: true,
    staffMode: "EXISTING",
    operatorRoles: ["NURSE", "NOT_A_ROLE"],
    fields: [
      { label: "Caries present", type: "yesno", abnormalValues: ["Yes", "Maybe"] },
      { label: "Missing teeth", type: "number", unit: "teeth", normalMin: 0, normalMax: 2 },
      { label: "Gum condition", type: "select", options: ["Good", "Fair", "Poor", "Good"], abnormalValues: ["Poor"] },
      { label: "Notes", type: "text" },
      { label: "", type: "text" },
    ],
  },
  []
);

describe("desks added in settings", () => {
  it("makes stable, unique codes and a matching test code", () => {
    expect(dental.code).toBe("DESK_DENTAL_CHECK_UP");
    expect(dental.serviceCode).toBe("SRV_DESK_DENTAL_CHECK_UP");
    expect(deskCodeFromName("Dental Check-up", ["DESK_DENTAL_CHECK_UP"])).toBe("DESK_DENTAL_CHECK_UP_2");
    expect(isCustomStation("DESK_TMT")).toBe(true);
    expect(isCustomStation("ECG")).toBe(false);
    expect(isCustomStation("DESK_bad code")).toBe(false);
  });

  it("cleans the settings (unknown roles, empty fields, duplicate choices, wrong abnormal answers)", () => {
    expect(dental.operatorRoles).toEqual(["NURSE"]);
    expect(dental.fields.map((f) => f.key)).toEqual(["cariesPresent", "missingTeeth", "gumCondition", "notes"]);
    expect(dental.fields[0].abnormalValues).toEqual(["Yes"]);
    expect(dental.fields[2].options).toEqual(["Good", "Fair", "Poor"]);
    expect(deskProblems(dental)).toEqual([]);
    expect(deskProblems(cleanDesk({ name: "X", staffMode: "NEW_ROLE", allowReport: false }, []))).toEqual([
      "Enter the name of the new role (e.g. Dental Technician).",
      "Allow a report upload or add at least one field.",
    ]);
  });

  it("keeps a field's key when its label is renamed (old results stay readable)", () => {
    const renamed = cleanDesk({ ...dental, fields: [{ ...dental.fields[0], label: "Tooth decay" }] }, []);
    expect(renamed.fields[0].key).toBe("cariesPresent");
    expect(renamed.code).toBe(dental.code);
  });

  it("checks entered values and flags abnormal answers", () => {
    const r = evaluateDeskValues(dental, { cariesPresent: "yes", missingTeeth: "4", gumCondition: "poor", notes: "  ok  ", extra: "dropped" });
    expect(r.values).toEqual({ cariesPresent: "Yes", missingTeeth: "4", gumCondition: "Poor", notes: "ok" });
    expect(r.abnormalKeys).toEqual(["cariesPresent", "missingTeeth", "gumCondition"]);
    expect(r.problems).toEqual([]);
    const bad = evaluateDeskValues(dental, { missingTeeth: "two", gumCondition: "Excellent", cariesPresent: "perhaps" });
    expect(bad.problems).toHaveLength(3);
    const normal = evaluateDeskValues(dental, { cariesPresent: "No", missingTeeth: "1", gumCondition: "Good" });
    expect(normal.abnormalKeys).toEqual([]);
  });

  it("never re-codes stored desks and drops invalid ones", () => {
    const cfg = normalizeDesksConfig({ desks: [dental, { ...dental }, { code: "ECG", name: "x" }, { code: "DESK_TMT", name: "TMT", staffMode: "NEW_ROLE", roleLabel: "TMT Tech" }] });
    expect(cfg.desks.map((d) => d.code)).toEqual(["DESK_DENTAL_CHECK_UP", "DESK_TMT"]);
  });
});

describe("who may work at a desk added in settings", () => {
  const tmt = cleanDesk({ code: "DESK_TMT", name: "TMT", staffMode: "NEW_ROLE", roleLabel: "TMT Technician", fields: [{ label: "METs", type: "number" }] }, []);

  it("existing staff: the chosen roles plus coordinators", () => {
    const roles = stationWriteRoles(dental.code, dental);
    expect(roles).toContain("NURSE");
    expect(roles).toContain("CAMP_COORDINATOR");
    expect(roles).not.toContain("DIAGNOSTIC_TECHNICIAN");
    expect(roles).not.toContain("DESK_STAFF");
  });

  it("new role: only DESK_STAFF pinned to that desk", () => {
    expect(stationWriteRoles(tmt.code, tmt)).toContain("DESK_STAFF");
    expect(technicianStationAllowed({ role: "DESK_STAFF", assignedStation: "DESK_TMT" }, "DESK_TMT")).toBe(true);
    expect(technicianStationAllowed({ role: "DESK_STAFF", assignedStation: "DESK_TMT" }, "DESK_DENTAL_CHECK_UP")).toBe(false);
    expect(technicianStationAllowed({ role: "DESK_STAFF", assignedStation: null }, "DESK_TMT")).toBe(false);
    expect(canAccessPath("DESK_STAFF", "/desk")).toBe(true);
    // 0027 (owner 03-12-2026): staff may be given any non-doctor desk, so the desk PAGES open; the server
    // still lets them work only the desks they were given:
    expect(canAccessPath("DESK_STAFF", "/nurse")).toBe(true);
    expect(technicianStationAllowed({ role: "DESK_STAFF", assignedStation: "DESK_TMT" }, "NURSING_STATION")).toBe(false);
    expect(assignedDeskAllowed({ role: "DESK_STAFF", assignedStation: "DESK_TMT", extraStations: ["SPIROMETRY_PFT"] }, "SPIROMETRY_PFT")).toBe(true);
    expect(assignedDeskAllowed({ role: "NURSE", assignedStation: null, extraStations: ["SPIROMETRY_PFT"] }, "SPIROMETRY_PFT")).toBe(true);
    expect(assignedDeskAllowed({ role: "NURSE", assignedStation: null, extraStations: ["FIELD_DOCTOR_EXAM"] }, "FIELD_DOCTOR_EXAM")).toBe(false);
    expect(assignedDeskAllowed({ role: "FIELD_DOCTOR", assignedStation: null, extraStations: ["SPIROMETRY_PFT"] }, "SPIROMETRY_PFT")).toBe(false);
    expect(canAccessPath("DESK_STAFF", "/admin")).toBe(false);
  });

  it("fails closed without the desk's settings, and a switched-off desk is read-only", () => {
    expect(stationWriteRoles("DESK_TMT")).toEqual([]);
    const off = { ...tmt, active: false };
    expect(stationWriteRoles(off.code, off)).toEqual([]);
    expect(stationReadRoles(off.code, off)).toContain("OFFICE_DOCTOR");
    expect(stationReadRoles(off.code, off)).not.toContain("DESK_STAFF");
  });
});

describe("desk results on reports", () => {
  it("writes the full result and the short card text", async () => {
    const { deskResultText, deskCardText } = await import("@/lib/desks");
    const rec = { structuredData: { cariesPresent: "No", missingTeeth: "4", gumCondition: "Good" }, abnormalKeys: ["missingTeeth"], findingsSummary: "Advised dentist", isAbnormal: true, reportStatus: "COMPLETE" };
    expect(deskResultText(dental, rec)).toBe("Caries present: No · Missing teeth: 4 teeth (abnormal) · Gum condition: Good — Advised dentist");
    expect(deskCardText(dental, rec)).toBe("Missing teeth 4");
    expect(deskCardText(dental, { ...rec, isAbnormal: false, abnormalKeys: [] })).toBe("4 teeth"); // 17-12: measured value, not "Normal"
    expect(deskResultText(dental, null)).toBe("Not done");
    expect(deskResultText(dental, { reportStatus: "REPORT_PENDING" })).toBe("Report pending");
  });
});

describe("desk uploads (owner 04-12-2026)", () => {
  const base = { name: "Dental", staffMode: "EXISTING", operatorRoles: ["NURSE"], timing: "DURING" };
  it("older desks keep their upload setting; new choice none / any / photo + required", () => {
    expect(cleanDesk({ ...base, allowReport: true }, [])).toMatchObject({ reportMode: "any", allowReport: true, reportRequired: false });
    expect(cleanDesk({ ...base, allowReport: false, fields: [{ label: "Caries", type: "yesno" }] }, [])).toMatchObject({ reportMode: "none", allowReport: false });
    expect(cleanDesk({ ...base, reportMode: "photo", reportRequired: true }, [])).toMatchObject({ reportMode: "photo", allowReport: true, reportRequired: true });
    expect(cleanDesk({ ...base, reportMode: "none", reportRequired: true, fields: [{ label: "x", type: "text" }] }, [])).toMatchObject({ reportRequired: false });
  });
  it("named upload fields: camera-only option, required check, file ids kept", () => {
    const d = cleanDesk({ ...base, fields: [{ label: "Dental photo", type: "upload", uploadMode: "photo", required: true }, { label: "Consent form", type: "upload" }] }, []);
    expect(d.fields.map((f) => [f.type, f.uploadMode])).toEqual([["upload", "photo"], ["upload", "any"]]);
    expect(evaluateDeskValues(d, {}).problems.join()).toMatch(/Dental photo.*attach the photo/);
    const ok = evaluateDeskValues(d, { dentalPhoto: "fil_abc123, fil_def456", consentForm: "" });
    expect(ok.problems).toEqual([]);
    expect(ok.values).toEqual({ dentalPhoto: "fil_abc123,fil_def456" });
    expect(evaluateDeskValues(d, { dentalPhoto: "<script>" }).problems.length).toBe(1);
  });
});

describe("health card shows measured values (owner 17-12-2026)", () => {
  it("PFR prints the number, not 'Normal'", async () => {
    const { deskCardText } = await import("@/lib/desks");
    const desk = { code: "DESK_PFR", name: "PFR", fields: [{ key: "pfr", type: "number", label: "PFR", unit: "" }] } as never;
    expect(deskCardText(desk, { structuredData: { pfr: "450" }, isAbnormal: false, reportStatus: "COMPLETE" } as never)).toBe("450");
    const two = { code: "DESK_X", name: "X", fields: [{ key: "a", type: "number", label: "Sys", unit: "mmHg" }, { key: "b", type: "number", label: "Dia", unit: "mmHg" }] } as never;
    expect(deskCardText(two, { structuredData: { a: "120", b: "80" }, isAbnormal: false, reportStatus: "COMPLETE" } as never)).toBe("Sys 120 mmHg, Dia 80 …");
    const yesno = { code: "DESK_Y", name: "Y", fields: [{ key: "ok", type: "yesno", label: "OK" }] } as never;
    expect(deskCardText(yesno, { structuredData: { ok: "Yes" }, isAbnormal: false, reportStatus: "COMPLETE" } as never)).toBe("Normal");
  });
});
