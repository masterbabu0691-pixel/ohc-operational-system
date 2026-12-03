// src/lib/camp-excel.ts
// Client Excel report for one camp (owner's sample "complete camp data.xlsx"):
//   Summary · Fitness_Categorized · Master_All_Data · Lab_Reports · Doctor_Examination
// Built from the same data as the A4 summary, so numbers always match the printouts.
// Lab columns come from the camp's package (+ Extra tests done). Abnormal values get a red cell.
// Clients that hide the fitness judgement get no fitness / remarks columns and no Fitness sheet.
import { loadCms } from "@/lib/cms-store";
import { fitnessText, stationName } from "@/lib/cms";
import { systemSettings } from "@/db/schema";
import { EXCEL_LAYOUT_KEY, groupOf, normalizeExcelLayout, type ExcelLayout, type SheetId } from "@/lib/excel-layout";
import ExcelJS from "exceljs";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { camps, clients } from "@/db/schema";
import { getCampServiceConfig } from "@/lib/camp-config";
import { loadLabLibrary } from "@/lib/lab-library";
import { CARD_LABELS, isUrineKey, resolveFieldKey } from "@/lib/lab-params";
import { buildSummaries, fitnessLabel, type SummaryData } from "@/lib/summary-report";

import { campTestCounts } from "@/lib/visit-test-change";
const NAVY = "FF002642";
const TEAL = "FF0E8F8A";
const ABN_FILL = "FFFDE2E2";
const ABN_FONT = "FFB91C1C";
const BORDER = { style: "thin" as const, color: { argb: "FF94A3B8" } };
const BOX = { top: BORDER, left: BORDER, bottom: BORDER, right: BORDER };

type Cell = { v: string | number; abnormal?: boolean };
const c = (v: string | number | null | undefined, abnormal = false): Cell => ({ v: v ?? "", abnormal });

function title(ws: ExcelJS.Worksheet, text: string, cols: number) {
  ws.mergeCells(1, 1, 1, Math.max(cols, 2));
  const cell = ws.getCell(1, 1);
  cell.value = text;
  cell.font = { bold: true, size: 13, color: { argb: "FFFFFFFF" } };
  cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: NAVY } };
  cell.alignment = { vertical: "middle", horizontal: "center" };
  ws.getRow(1).height = 26;
}

function headerRow(ws: ExcelJS.Worksheet, rowNo: number, labels: string[], fill = NAVY) {
  const row = ws.getRow(rowNo);
  labels.forEach((l, i) => {
    const cell = row.getCell(i + 1);
    cell.value = l;
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 10 };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: fill } };
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    cell.border = BOX;
  });
  row.height = 30;
}

function dataRow(ws: ExcelJS.Worksheet, rowNo: number, cells: Cell[]) {
  const row = ws.getRow(rowNo);
  cells.forEach((x, i) => {
    const cell = row.getCell(i + 1);
    cell.value = x.v;
    cell.border = BOX;
    cell.alignment = { vertical: "top", wrapText: true };
    if (x.abnormal) {
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: ABN_FILL } };
      cell.font = { bold: true, color: { argb: ABN_FONT } };
    }
  });
}

function widths(ws: ExcelJS.Worksheet, w: number[]) {
  w.forEach((x, i) => (ws.getColumn(i + 1).width = x));
}

/** Band header (row 2) spanning groups of columns, like the sample's Master sheet. */
function bands(ws: ExcelJS.Worksheet, groups: { label: string; span: number; fill: string }[]) {
  let col = 1;
  for (const g of groups) {
    if (g.span <= 0) continue;
    if (g.span > 1) ws.mergeCells(2, col, 2, col + g.span - 1);
    const cell = ws.getCell(2, col);
    cell.value = g.label;
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: g.fill } };
    cell.alignment = { horizontal: "center", vertical: "middle" };
    cell.border = BOX;
    col += g.span;
  }
  ws.getRow(2).height = 20;
}

const FITNESS_ORDER = ["TEMPORARILY_UNFIT_FOLLOW_UP", "UNFIT", "FIT_WITH_CONDITION", "FIT"] as const;

/** The Super Admin's Excel layout (Lists & Content); defaults = the owner's sample. */
export async function loadExcelLayout(): Promise<ExcelLayout> {
  const row = await db.select({ value: systemSettings.value }).from(systemSettings).where(eq(systemSettings.key, EXCEL_LAYOUT_KEY)).limit(1);
  return normalizeExcelLayout(row[0]?.value);
}

export async function buildCampExcel(campId: string, opts?: { watermark?: string }): Promise<{ buffer: Buffer; fileName: string; count: number }> {
  const info = (
    await db
      .select({ campName: camps.name, clientName: clients.name, clientCode: clients.code, hideJudgement: clients.hideJudgementOnReports, completedAt: camps.completedAt, completedBy: camps.completedByName, completionNote: camps.completionNote })
      .from(camps)
      .innerJoin(clients, eq(camps.clientId, clients.id))
      .where(eq(camps.id, campId))
      .limit(1)
  )[0];
  if (!info) throw new Error("Camp not found.");
  const [data, library, config, content, layout] = await Promise.all([buildSummaries(campId, {}), loadLabLibrary(), getCampServiceConfig(campId), loadCms(), loadExcelLayout()]);
  const sheetOn = (id: SheetId) => layout.sheets.find((x) => x.id === id)?.on !== false;
  const sheetName = (id: SheetId) => layout.sheets.find((x) => x.id === id)!.name;
  // Names chosen by Super Admin in Lists & Content.
  const fitnessLabel = (f: string | null | undefined) => fitnessText(content, f);
  const showFitness = !info.hideJudgement;
  const libByKey = new Map(library.map((p) => [p.canonicalKey, p]));
  const known = new Set(library.map((p) => p.canonicalKey));

  // Lab columns: tests in the camp package + any value recorded (Extra tests), package order by library.
  const keys = new Set<string>();
  for (const s of config.services) {
    if (s.station !== "PATHOLOGY_LAB") continue;
    const fields = (s.schemaDefinition as { fields?: string[] })?.fields ?? [];
    for (const f of fields) keys.add(resolveFieldKey(f, known));
  }
  for (const d of data) for (const k of Object.keys(d.xl.lab)) keys.add(k);
  const labKeys = Array.from(keys)
    .filter((k) => k && k !== "bloodGroup" && !isUrineKey(k))
    .sort((a, b) => (libByKey.get(a)?.sortOrder ?? 999) - (libByKey.get(b)?.sortOrder ?? 999));
  const hasUrine = data.some((d) => d.urine) || config.services.some((s) => (s.schemaDefinition as { fields?: string[] })?.fields?.some((f) => /urine/i.test(f)));
  const labHead = [...labKeys.map((k) => CARD_LABELS[k] || libByKey.get(k)?.displayLabel || k), ...(hasUrine ? ["Urine R/M"] : [])];
  const labCells = (d: SummaryData): Cell[] => [
    ...labKeys.map((k) => c(d.xl.lab[k]?.value ?? "", d.xl.lab[k]?.abnormal)),
    ...(hasUrine ? [c(d.urine ?? "", Boolean(d.urine && d.urine !== "Normal"))] : []),
  ];

  const pkgStations = new Set(config.services.map((s) => s.station));
  const hasPfr = config.services.some((s) => s.code === "SRV_PFR") || data.some((d) => d.card.cells.some((x) => x.label === "PFR"));
  const diagStations = [
    { st: "CHEST_XRAY", label: stationName(content, "CHEST_XRAY", "short") },
    { st: "SPIROMETRY_PFT", label: stationName(content, "SPIROMETRY_PFT", "short") },
    { st: "AUDIOMETRY", label: stationName(content, "AUDIOMETRY") },
    { st: "ECG", label: stationName(content, "ECG", "short") },
  ].filter((x) => pkgStations.has(x.st) || data.some((d) => d.xl.stations[x.st]));
  // Desks added in settings (in the package or done by anyone in this camp).
  const deskCols = Array.from(new Map(data.flatMap((d) => d.desks.map((x) => [x.code, x.label] as [string, string]))).entries()).map(([st, label]) => ({ st, label }));
  diagStations.push(...deskCols);
  const deskCell = (d: SummaryData, code: string): Cell => {
    const x = d.desks.find((y) => y.code === code);
    return c(x?.value ?? "—", Boolean(x?.abnormal));
  };
  // 0026: a package test this person was not selected for = "Not advised" (never "Pending").
  const st = (d: SummaryData, station: string) =>
    d.xl.stations[station] ?? (d.xl.myStations.includes(station) ? "Pending" : pkgStations.has(station) ? "Not advised" : "—");
  const fitText = (d: SummaryData) => (d.signed && d.xl.fitness ? fitnessLabel(d.xl.fitness) : "Pending");
  const vit = (d: SummaryData) => d.card.vitals;
  const exam = (d: SummaryData, label: string) => d.exam.find((r) => r.label === label)?.value ?? "";
  const eye = (d: SummaryData, side: "R" | "L") => {
    const v = d.vision?.[0]?.value || "";
    const m = side === "R" ? /R\s+([^·]+)/.exec(v) : /L\s+(.+)$/.exec(v);
    return (m?.[1] || "").trim();
  };
  const colour = (d: SummaryData) => d.vision?.[2]?.value || "";

  const wb = new ExcelJS.Workbook();
  wb.creator = "Vyora Healthcare OHC";
  wb.created = new Date();
  const N = data.length;

  // ---------------- 1. Summary
  if (sheetOn("summary")) {
    const ws = wb.addWorksheet(sheetName("summary"));
    title(ws, `VYORA HEALTHCARE PRIVATE LIMITED — ${info.clientName.toUpperCase()} CAMP SUMMARY`, 3);
    ws.getCell(2, 1).value = `Client: ${info.clientName}  |  Camp: ${info.campName}  |  Total Employees: ${N}`;
    ws.getCell(2, 1).font = { bold: true };
    let r = 4;
    if (showFitness) {
      ws.getCell(r, 1).value = "1. FITNESS CLASSIFICATION SUMMARY";
      ws.getCell(r, 1).font = { bold: true, color: { argb: NAVY } };
      r++;
      headerRow(ws, r, ["Fitness Category", "Employee Count", "Action / Status"]);
      r++;
      const count = (f: string) => data.filter((d) => d.signed && d.xl.fitness === f).length;
      const rows: [string, number, string][] = [
        ["FIT", count("FIT"), "Cleared for Duty"],
        ["FIT WITH CONDITION", count("FIT_WITH_CONDITION"), "Fit with Medical Advisory / Restriction"],
        ["UNFIT", count("UNFIT"), "Temporarily / Permanently Unfit"],
        ["FOLLOW-UP", count("TEMPORARILY_UNFIT_FOLLOW_UP"), "Physician Follow-Up Required"],
        ["PENDING (not signed yet)", data.filter((d) => !d.signed).length, "Final report not signed yet"],
      ];
      for (const x of rows) dataRow(ws, r++, [c(x[0]), c(x[1]), c(x[2])]);
      dataRow(ws, r, [c("TOTAL EMPLOYEES"), c(N), c("")]);
      ws.getRow(r).font = { bold: true };
      r += 2;
    }
    ws.getCell(r, 1).value = `${showFitness ? "2" : "1"}. STATION-WISE HEADCOUNT (EXACT NUMBERS)`;
    ws.getCell(r, 1).font = { bold: true, color: { argb: NAVY } };
    r++;
    headerRow(ws, r, ["Station / Investigation", "Done / Collected", "In Progress / Arrived"]);
    r++;
    const done = (station: string) => data.filter((d) => d.xl.stations[station] === "Done").length;
    const arrived = (station: string) => data.filter((d) => d.xl.stations[station] === "Arrived").length;
    const rows: [string, number, number, boolean][] = [
      ["Vitals Recorded", done("VITALS_ANTHROPOMETRY"), arrived("VITALS_ANTHROPOMETRY"), true],
      ["Vision Screening", done("VISION_SCREENING"), arrived("VISION_SCREENING"), pkgStations.has("VISION_SCREENING")],
      ["Doctor Examination", done("FIELD_DOCTOR_EXAM"), arrived("FIELD_DOCTOR_EXAM"), true],
      ["Blood Sample Collection", data.filter((d) => d.xl.bloodCollected).length, 0, pkgStations.has("PATHOLOGY_LAB") || pkgStations.has("PHLEBOTOMY")],
      ["Urine Sample Collection", data.filter((d) => d.xl.urineCollected).length, 0, hasUrine],
      // Samples added in settings (Stool, ...): collected / still to come
      ...Array.from(new Set(data.flatMap((d) => Object.keys(d.xl.extraSamples)))).map(
        (name) => [`${name} Sample Collection`, data.filter((d) => d.xl.extraSamples[name] === true).length, data.filter((d) => d.xl.extraSamples[name] === false).length, true] as [string, number, number, boolean]
      ),
      ["Lab Reports Entered", done("PATHOLOGY_LAB"), arrived("PATHOLOGY_LAB"), pkgStations.has("PATHOLOGY_LAB")],
      ...diagStations.map((x) => [stationName(content, x.st) !== x.st.replace(/_/g, " ") ? stationName(content, x.st) : x.label, done(x.st), arrived(x.st), true] as [string, number, number, boolean]),
      ["Final Fitness Sign-Off", data.filter((d) => d.signed).length, 0, true],
    ];
    for (const x of rows.filter((x) => x[3])) dataRow(ws, r++, [c(x[0]), c(x[1]), c(x[2])]);
    r++;
    // Coordinator's camp completion sign-off
    ws.getCell(r, 1).value = info.completedAt
      ? `Camp completed - data verified by ${info.completedBy} on ${new Date(info.completedAt).toLocaleDateString("en-IN")}${info.completionNote ? ` (Note: ${info.completionNote})` : ""}`
      : "Camp completion: not signed by the Camp Coordinator yet";
    ws.getCell(r, 1).font = { bold: true, color: { argb: info.completedAt ? "FF047857" : "FFB45309" } };
    widths(ws, [38, 20, 40]);
  }

  // ---------------- 2. Fitness_Categorized
  if (showFitness && sheetOn("fitness")) {
    const ws = wb.addWorksheet(sheetName("fitness"));
    const head = ["Fitness Category", "Sr No", "UHID", "Emp Code", "Employee Name", "Age", "Contact No", "Doctor Conclusion", "Diagnostic Remarks", "Tests Done"];
    title(ws, `${info.clientName.toUpperCase()} — EMPLOYEE FITNESS CLASSIFICATION`, head.length);
    headerRow(ws, 2, head);
    let r = 3;
    const groups: [string, SummaryData[]][] = [
      ...FITNESS_ORDER.map((f) => [fitnessLabel(f), data.filter((d) => d.signed && d.xl.fitness === f)] as [string, SummaryData[]]),
      ["PENDING (NOT SIGNED YET)", data.filter((d) => !d.signed)],
    ];
    for (const [label, list] of groups) {
      if (list.length === 0) continue;
      ws.mergeCells(r, 1, r, head.length);
      const cell = ws.getCell(r, 1);
      cell.value = `${label}  (Count: ${list.length})`;
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: TEAL } };
      r++;
      list.forEach((d, i) =>
        dataRow(ws, r++, [c(label), c(i + 1), c(d.uhid), c(d.card.empCode), c(d.person[0].value), c(d.xl.age), c(d.xl.phone), c(d.conclusion?.advice || ""), c(d.xl.diagnosticRemarks), c(d.xl.testsDone)])
      );
    }
    widths(ws, [24, 7, 20, 12, 26, 6, 15, 36, 36, 22]);
    ws.views = [{ state: "frozen", ySplit: 2 }];
  }

  // ---------------- 3. Master_All_Data (columns, names and order from the Super Admin's layout)
  if (sheetOn("master")) {
    const ws = wb.addWorksheet(sheetName("master"));
    type Col = { group: string; label: string; cell: (d: SummaryData, i: number) => Cell; wide?: boolean };
    const hasLab = pkgStations.has("PATHOLOGY_LAB");
    const fixed: Record<string, Omit<Col, "label" | "group"> & { when?: boolean }> = {
      srNo: { cell: (_d, i) => c(i + 1) },
      uhid: { cell: (d) => c(d.uhid) },
      empCode: { cell: (d) => c(d.card.empCode) },
      name: { cell: (d) => c(d.person[0].value), wide: true },
      age: { cell: (d) => c(d.xl.age) },
      sex: { cell: (d) => c(d.xl.sex) },
      phone: { cell: (d) => c(d.xl.phone) },
      fitnessStatus: { cell: (d) => c(fitText(d)), when: showFitness },
      conclusion: { cell: (d) => c(d.conclusion?.advice || ""), when: showFitness, wide: true },
      remarks: { cell: (d) => c(d.xl.diagnosticRemarks), wide: true },
      stVitals: { cell: (d) => c(st(d, "VITALS_ANTHROPOMETRY")) },
      stExam: { cell: (d) => c(st(d, "FIELD_DOCTOR_EXAM")) },
      stBlood: { cell: (d) => c(d.xl.bloodCollected ? "Collected" : "Pending"), when: hasLab },
      stUrine: { cell: (d) => c(d.xl.urineCollected ? "Collected" : hasUrine ? "Pending" : "—"), when: hasLab },
      stLab: { cell: (d) => c(st(d, "PATHOLOGY_LAB")), when: hasLab },
      height: { cell: (d) => c(vit(d).ht) },
      weight: { cell: (d) => c(vit(d).wt) },
      bmi: { cell: (d) => c(vit(d).bmi) },
      pulse: { cell: (d) => c(vit(d).pulse) },
      bp: { cell: (d) => c(vit(d).bp) },
      spo2: { cell: (d) => c(vit(d).spo2) },
      pastHistory: { cell: (d) => c(d.history.past), wide: true },
      comorbidities: { cell: (d) => c(d.history.comorbidities, d.history.hasComorbidity), wide: true },
      eyeR: { cell: (d) => c(eye(d, "R")) },
      eyeL: { cell: (d) => c(eye(d, "L")) },
      colour: { cell: (d) => c(colour(d)) },
      ent: { cell: (d) => c(exam(d, "ENT")) },
      oral: { cell: (d) => c(exam(d, "Oral")) },
      headNeck: { cell: (d) => c(exam(d, "Head & Neck")) },
      lungs: { cell: (d) => c(exam(d, "Lungs & Chest")) },
      cvs: { cell: (d) => c(exam(d, "CardioVascular")) },
      skin: { cell: (d) => c(exam(d, "Skin & Varicose")) },
      bloodGroup: { cell: (d) => c(d.card.bloodGroup === "–" ? "" : d.card.bloodGroup) },
    };
    const cols: Col[] = [];
    for (const col of layout.master) {
      if (!col.on) continue;
      const group = col.id === "remarks" && !showFitness ? "REMARKS" : groupOf(col.id);
      if (col.id === "@diagStatus") {
        for (const x of diagStations) cols.push({ group, label: x.label, cell: (d) => c(st(d, x.st)) });
        // 0027: Peak Flow value (from whichever desk did it) when this camp has the PFR test
        if (hasPfr) cols.push({ group, label: "PFR (L/min)", cell: (d) => { const v = d.card.cells.find((x) => x.label === "PFR")?.value ?? ""; return c(v.replace(/ L\/min$/, "")); } });
      } else if (col.id === "@labValues") {
        labHead.forEach((h, k) => cols.push({ group, label: h, cell: (d) => labCells(d)[k] }));
      } else if (col.id === "@deskResults") {
        for (const x of deskCols) cols.push({ group, label: `${x.label} result`, cell: (d) => deskCell(d, x.st) });
      } else {
        const f = fixed[col.id];
        if (!f || f.when === false) continue;
        cols.push({ group, label: col.label, cell: f.cell, wide: f.wide });
      }
    }
    const head = cols.map((x) => x.label);
    title(ws, `${info.clientName.toUpperCase()} — COMPLETE EMPLOYEE-WISE OCCUPATIONAL HEALTH MASTER DATA (${N} EMPLOYEES)`, head.length);
    // Band headings: one per run of columns of the same group (works with any column order).
    const runs: { label: string; span: number; fill: string }[] = [];
    for (const x of cols) {
      const last = runs[runs.length - 1];
      if (last && last.label === x.group) last.span++;
      else runs.push({ label: x.group, span: 1, fill: runs.length % 2 ? TEAL : NAVY });
    }
    bands(ws, runs);
    headerRow(ws, 3, head);
    data.forEach((d, i) => dataRow(ws, 4 + i, cols.map((x) => x.cell(d, i))));
    widths(ws, cols.map((x) => (x.wide ? 28 : x.label === "UHID" ? 20 : Math.max(10, Math.min(18, x.label.length + 3)))));
    const nameAt = cols.findIndex((x) => x.cell === fixed.name.cell);
    ws.views = [{ state: "frozen", xSplit: nameAt >= 0 ? nameAt + 1 : 0, ySplit: 3 }];
  }

  // ---------------- 4. Lab_Reports
  if (sheetOn("lab")) {
    const ws = wb.addWorksheet(sheetName("lab"));
    const head = ["Sr No", "UHID", "Employee Name", "Age", "Blood Sample", "Urine Sample", "Lab Status", "Blood Group", ...labHead, "Diagnostic Remarks"];
    title(ws, `${info.clientName.toUpperCase()} — EMPLOYEE-WISE LAB REPORT VALUES (${N} EMPLOYEES)`, head.length);
    headerRow(ws, 2, head);
    data.forEach((d, i) =>
      dataRow(ws, 3 + i, [
        c(i + 1), c(d.uhid), c(d.person[0].value), c(d.xl.age),
        c(d.xl.bloodCollected ? "Collected" : "Pending"), c(d.xl.urineCollected ? "Collected" : hasUrine ? "Pending" : "—"), c(st(d, "PATHOLOGY_LAB")),
        c(d.card.bloodGroup === "–" ? "" : d.card.bloodGroup),
        ...labCells(d),
        c(d.xl.diagnosticRemarks),
      ])
    );
    widths(ws, head.map((h) => (h === "Employee Name" || h === "Diagnostic Remarks" ? 28 : h === "UHID" ? 20 : 12)));
    ws.views = [{ state: "frozen", xSplit: 3, ySplit: 2 }];
  }

  // ---------------- 5. Doctor_Examination
  if (sheetOn("doctor")) {
    const ws = wb.addWorksheet(sheetName("doctor"));
    const head = [
      "Sr No", "UHID", "Employee Name", "Age", "Vitals Status", "Exam Status", "Height (cm)", "Weight (kg)", "BMI", "Heart Rate", "BP", "SpO2 (%)",
      "Past History", "Comorbidities", "Eye (R)", "Eye (L)", "Color Blindness", "ENT", "Oral", "Head & Neck", "Lungs / Chest", "Cardiovascular", "Skin / Varicose",
      ...(showFitness ? ["Fitness Status", "Doctor Conclusion"] : []), "Diagnostic Remarks",
    ];
    title(ws, `${info.clientName.toUpperCase()} — EMPLOYEE-WISE VITALS & DOCTOR EXAMINATION (${N} EMPLOYEES)`, head.length);
    headerRow(ws, 2, head);
    data.forEach((d, i) => {
      const v = vit(d);
      dataRow(ws, 3 + i, [
        c(i + 1), c(d.uhid), c(d.person[0].value), c(d.xl.age), c(st(d, "VITALS_ANTHROPOMETRY")), c(st(d, "FIELD_DOCTOR_EXAM")),
        c(v.ht), c(v.wt), c(v.bmi), c(v.pulse), c(v.bp), c(v.spo2),
        c(d.history.past), c(d.history.comorbidities, d.history.hasComorbidity), c(eye(d, "R")), c(eye(d, "L")), c(colour(d)),
        c(exam(d, "ENT")), c(exam(d, "Oral")), c(exam(d, "Head & Neck")), c(exam(d, "Lungs & Chest")), c(exam(d, "CardioVascular")), c(exam(d, "Skin & Varicose")),
        ...(showFitness ? [c(fitText(d)), c(d.conclusion?.advice || "")] : []),
        c(d.xl.diagnosticRemarks),
      ]);
    });
    widths(ws, head.map((h) => (["Employee Name", "Doctor Conclusion", "Diagnostic Remarks", "Past History", "Comorbidities"].includes(h) ? 28 : h === "UHID" ? 20 : 13)));
    ws.views = [{ state: "frozen", xSplit: 3, ySplit: 2 }];
  }

  // ---------------- 6. Test counts (0026): per test – assigned / done / extra (camp-day additions) for billing
  {
    const counts = await campTestCounts(campId);
    if (counts.length) {
      const ws = wb.addWorksheet("Test_Counts");
      const head = ["Test", "Planned for", "Assigned", "Done", "Extra (added on camp day)"];
      title(ws, `${info.clientName.toUpperCase()} — TESTS PER EMPLOYEE (COUNTS FOR BILLING)`, head.length);
      headerRow(ws, 2, head);
      counts.forEach((r, i) => dataRow(ws, 3 + i, [c(r.name), c(r.selectedOnly ? "Selected employees" : "Everyone"), c(r.assigned), c(r.done), c(r.extra, r.extra > 0)]));
      widths(ws, [32, 20, 12, 12, 24]);
    }
  }

  // Client downloads (owner 02-12-2026): every sheet's printed footer + the file properties name who downloaded it.
  if (opts?.watermark) {
    wb.description = opts.watermark;
    wb.eachSheet((ws) => {
      ws.headerFooter = { ...(ws.headerFooter || {}), oddFooter: `&8${opts.watermark!.replace(/&/g, "&&")}`, evenFooter: `&8${opts.watermark!.replace(/&/g, "&&")}` };
    });
    // …and a visible line under the first sheet (the footer only shows when printed).
    const first = wb.worksheets[0];
    if (first) {
      const row = first.getRow(first.rowCount + 2);
      row.getCell(1).value = opts.watermark;
      row.getCell(1).font = { italic: true, size: 9, color: { argb: "FF64748B" } };
    }
  }
  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  const safe = (s: string) => s.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "");
  return { buffer, fileName: `${safe(info.clientName)}_${safe(info.campName)}_camp_report.xlsx`, count: N };
}
