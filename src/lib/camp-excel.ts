// src/lib/camp-excel.ts
// Client Excel report for one camp (owner's sample "complete camp data.xlsx"):
//   Summary · Fitness_Categorized · Master_All_Data · Lab_Reports · Doctor_Examination
// Built from the same data as the A4 summary, so numbers always match the printouts.
// Lab columns come from the camp's package (+ Extra tests done). Abnormal values get a red cell.
// Clients that hide the fitness judgement get no fitness / remarks columns and no Fitness sheet.
import { loadCms } from "@/lib/cms-store";
import { fitnessText, stationName } from "@/lib/cms";
import ExcelJS from "exceljs";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { camps, clients } from "@/db/schema";
import { getCampServiceConfig } from "@/lib/camp-config";
import { loadLabLibrary } from "@/lib/lab-library";
import { CARD_LABELS, isUrineKey, resolveFieldKey } from "@/lib/lab-params";
import { buildSummaries, fitnessLabel, type SummaryData } from "@/lib/summary-report";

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

export async function buildCampExcel(campId: string): Promise<{ buffer: Buffer; fileName: string; count: number }> {
  const info = (
    await db
      .select({ campName: camps.name, clientName: clients.name, clientCode: clients.code, hideJudgement: clients.hideJudgementOnReports, completedAt: camps.completedAt, completedBy: camps.completedByName, completionNote: camps.completionNote })
      .from(camps)
      .innerJoin(clients, eq(camps.clientId, clients.id))
      .where(eq(camps.id, campId))
      .limit(1)
  )[0];
  if (!info) throw new Error("Camp not found.");
  const [data, library, config, content] = await Promise.all([buildSummaries(campId, {}), loadLabLibrary(), getCampServiceConfig(campId), loadCms()]);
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
  const st = (d: SummaryData, station: string) => d.xl.stations[station] ?? (pkgStations.has(station) ? "Pending" : "—");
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
  {
    const ws = wb.addWorksheet("Summary");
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
  if (showFitness) {
    const ws = wb.addWorksheet("Fitness_Categorized");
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

  // ---------------- 3. Master_All_Data
  {
    const ws = wb.addWorksheet("Master_All_Data");
    const identity = ["Sr No", "UHID", "Emp Code", "Employee Name", "Age", "Sex", "Contact No"];
    const fitness = showFitness ? ["Fitness Status", "Doctor Conclusion", "Diagnostic Remarks"] : ["Diagnostic Remarks"];
    const status = ["Vitals", "Doctor Exam", ...(pkgStations.has("PATHOLOGY_LAB") ? ["Blood Sample", "Urine Sample", "Lab Report"] : []), ...diagStations.map((x) => x.label)];
    const vitals = ["Height (cm)", "Weight (kg)", "BMI", "Heart Rate", "BP", "SpO2 (%)"];
    const doctor = ["Past History", "Comorbidities", "Eye (R)", "Eye (L)", "Color Blindness", "ENT", "Oral", "Head & Neck", "Lungs / Chest", "Cardiovascular", "Skin / Varicose"];
    const lab = ["Blood Group", ...labHead];
    const head = [...identity, ...fitness, ...status, ...vitals, ...doctor, ...lab, ...deskCols.map((x) => `${x.label} result`)];
    title(ws, `${info.clientName.toUpperCase()} — COMPLETE EMPLOYEE-WISE OCCUPATIONAL HEALTH MASTER DATA (${N} EMPLOYEES)`, head.length);
    bands(ws, [
      { label: "EMPLOYEE IDENTITY", span: identity.length, fill: NAVY },
      { label: showFitness ? "FITNESS & REMARKS" : "REMARKS", span: fitness.length, fill: TEAL },
      { label: "STATION STATUS", span: status.length, fill: NAVY },
      { label: "VITALS", span: vitals.length, fill: TEAL },
      { label: "DOCTOR EXAMINATION", span: doctor.length, fill: NAVY },
      { label: "LAB REPORT VALUES", span: lab.length, fill: TEAL },
      ...(deskCols.length ? [{ label: "OTHER DESKS", span: deskCols.length, fill: NAVY }] : []),
    ]);
    headerRow(ws, 3, head);
    data.forEach((d, i) => {
      const v = vit(d);
      dataRow(ws, 4 + i, [
        c(i + 1), c(d.uhid), c(d.card.empCode), c(d.person[0].value), c(d.xl.age), c(d.xl.sex), c(d.xl.phone),
        ...(showFitness ? [c(fitText(d)), c(d.conclusion?.advice || "")] : []),
        c(d.xl.diagnosticRemarks),
        c(st(d, "VITALS_ANTHROPOMETRY")), c(st(d, "FIELD_DOCTOR_EXAM")),
        ...(pkgStations.has("PATHOLOGY_LAB") ? [c(d.xl.bloodCollected ? "Collected" : "Pending"), c(d.xl.urineCollected ? "Collected" : hasUrine ? "Pending" : "—"), c(st(d, "PATHOLOGY_LAB"))] : []),
        ...diagStations.map((x) => c(st(d, x.st))),
        c(v.ht), c(v.wt), c(v.bmi), c(v.pulse), c(v.bp), c(v.spo2),
        c(d.history.past), c(d.history.comorbidities, d.history.hasComorbidity), c(eye(d, "R")), c(eye(d, "L")), c(colour(d)),
        c(exam(d, "ENT")), c(exam(d, "Oral")), c(exam(d, "Head & Neck")), c(exam(d, "Lungs & Chest")), c(exam(d, "CardioVascular")), c(exam(d, "Skin & Varicose")),
        c(d.card.bloodGroup === "–" ? "" : d.card.bloodGroup),
        ...labCells(d),
        ...deskCols.map((x) => deskCell(d, x.st)),
      ]);
    });
    widths(ws, head.map((h) => (["Employee Name", "Doctor Conclusion", "Diagnostic Remarks", "Past History", "Comorbidities"].includes(h) ? 28 : h === "UHID" ? 20 : Math.max(10, Math.min(18, h.length + 3)))));
    ws.views = [{ state: "frozen", xSplit: 4, ySplit: 3 }];
  }

  // ---------------- 4. Lab_Reports
  {
    const ws = wb.addWorksheet("Lab_Reports");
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
  {
    const ws = wb.addWorksheet("Doctor_Examination");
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

  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  const safe = (s: string) => s.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "");
  return { buffer, fileName: `${safe(info.clientName)}_${safe(info.campName)}_camp_report.xlsx`, count: N };
}
