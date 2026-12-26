// src/lib/summary-report.ts
// Builds the A4 Medical Examination Report (summary) for one or many patients of a camp, from
// stored data only. The CLIENT's settings always apply, because the printout is the client's copy:
//   hide client name / hide agency name / hide fitness judgement & remarks.
// Only the patient's package tests are printed (tests done anyway are included and marked).
import { loadCms } from "@/lib/cms-store";
import { fitnessText, stationName } from "@/lib/cms";
import { loadDesksConfig } from "@/lib/desk-store";
import { loadSamplesConfig, neededSamplesFor } from "@/lib/sample-store";
import { deskCardText, deskResultText } from "@/lib/desks";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { agencies, camps, clients, diagnosticRecords, doctorReviews, employees, fieldDoctorExams, services, stationChecklist, users } from "@/db/schema";
import { getCampServiceConfig } from "@/lib/camp-config";
import { loadLabLibrary } from "@/lib/lab-library";
import { CARD_LABELS, LEGACY_KEY_ALIASES, isParamAbnormal, isUrineKey, urineSummary, displayUnit } from "@/lib/lab-params";
import { indiaDate, validTill as computeValidTill } from "@/lib/validity";
import { getStorage } from "@/lib/storage";
import { files } from "@/db/schema";

import { visitTests } from "@/lib/visit-tests";
import { REPORT_FOLLOWS_TEXT, reportFollowsStations } from "@/lib/report-follows";
import { labTestStates } from "@/lib/lab-pending";
export interface SummaryRow {
  label: string;
  value: string;
  abnormal?: boolean;
}

export interface SummaryData {
  employeeId: string;
  signed: boolean;
  serialNo: string | null;
  uhid: string;
  examinationDate: string;
  validTill: string;
  validityMonths: number;
  clientName: string | null; // null = hidden by client setting
  clientCode: string | null;
  agencyName: string | null; // null = hidden by client setting
  person: SummaryRow[]; // name, age/sex, emp code, etc. (pairs)
  history: { past: string; comorbidities: string; complaints: string; hasComorbidity: boolean };
  vitals: SummaryRow[];
  vision: SummaryRow[] | null;
  exam: SummaryRow[];
  lab: SummaryRow[] | null;
  urine: string | null;
  diagnostics: SummaryRow[];
  /** Desks added in settings (in the package or done): name, full result, abnormal. */
  desks: { code: string; label: string; value: string; abnormal: boolean }[];
  conclusion: { fitness: string; advice: string } | null; // null = hidden by client setting / not signed
  doctor: { name: string; qualification: string; regNo: string; signatureDataUrl: string | null } | null;
  /** Report texts chosen by Super Admin (Lists & Content). */
  texts: { summaryTitle: string; cardTitle: string; cardSubtitle: string; ohcNote: string };
  /** Fitness word for the round stamp — only for clients who want it (and not hiding judgement). */
  stampWord: string | null;
  /** Health card (I-card) content. */
  card: {
    empCode: string;
    name: string;
    ageSex: string;
    bloodGroup: string;
    /** Date of joining – only when the client asked for it to be printed (Client Manager). */
    doj: string | null;
    vitals: { ht: string; wt: string; bmi: string; pulse: string; spo2: string; bp: string };
    vision: string | null;
    systemic: string;
    /** Band 2: every test of the package individually with its result; abnormal first. */
    cells: SummaryRow[];
    remarks: string | null; // null = hidden by client setting (no fitness word on the card)
  };
  /** Client Excel report extras. */
  xl: {
    age: string;
    sex: string;
    phone: string;
    /** Raw fitness value (null = not signed yet) — hidden-judgement clients get null too. */
    fitness: string | null;
    /** Lab values by parameter key (normalised): value + abnormal. */
    lab: Record<string, { value: string; abnormal: boolean }>;
    /** Station status by station: "Done" | "Arrived" | "Pending" | "Not in package". */
    stations: Record<string, string>;
    /** 0026: desks of this person's own tests (a package desk not in here = "Not advised"). */
    myStations: string[];
    bloodCollected: boolean;
    urineCollected: boolean;
    /** Samples added in settings that this person needs: name -> collected. */
    extraSamples: Record<string, boolean>;
    diagnosticRemarks: string;
    testsDone: string;
  };
}

const NORMALISH = /\b(normal|nad|clear|intact|soft|absent|no abnormality|within normal)\b/i;
const looksNormal = (t: string | null | undefined) => Boolean(t && NORMALISH.test(t) && !/abnormal/i.test(t));
/** Short card text for a diagnostic result: "Normal" when not abnormal, else the finding (short) + "*". */
function cardDiag(r: { findingsSummary: string | null; isAbnormal: boolean; reportStatus: string } | undefined, station: string) {
  if (!r) return "Not done";
  if (r.reportStatus === "REPORT_PENDING") return "Pending";
  if (!r.isAbnormal) return station === "ECG" && /sinus/i.test(r.findingsSummary || "") ? "NSR" : "Normal";
  const t = (r.findingsSummary || "Abnormal").trim();
  return t.length > 22 ? t.slice(0, 21) + "…" : t;
}

const FITNESS_LABEL: Record<string, string> = {
  FIT: "FIT",
  FIT_WITH_CONDITION: "FIT WITH CONDITION",
  TEMPORARILY_UNFIT_FOLLOW_UP: "TEMPORARILY UNFIT – FOLLOW UP",
  UNFIT: "UNFIT",
};
export const fitnessLabel = (f: string | null | undefined) => (f ? FITNESS_LABEL[f] ?? f.replace(/_/g, " ") : "");
void FITNESS_LABEL; // defaults now live in lib/cms.ts (Super Admin can rename them)

const DIAG = [
  { station: "CHEST_XRAY", label: "Chest X-Ray" },
  { station: "ECG", label: "ECG" },
  { station: "SPIROMETRY_PFT", label: "PFT (Spirometry)" },
  { station: "AUDIOMETRY", label: "Audiometry" },
];

/** Owner 17-12-2026 (live was slow): the same doctor's signature was downloaded again for EVERY signed person
 *  (177 downloads per Atladra call). Now each signature file is read once per call and reused. */
async function signatureDataUrl(fileId: string | null | undefined, cache?: Map<string, Promise<string | null>>): Promise<string | null> {
  if (!fileId) return null;
  if (cache) {
    let p = cache.get(fileId);
    if (!p) {
      p = signatureDataUrl(fileId);
      cache.set(fileId, p);
    }
    return p;
  }
  const f = (await db.select({ key: files.storageKey, mime: files.mimeType }).from(files).where(eq(files.id, fileId)).limit(1))[0];
  if (!f) return null;
  try {
    const bytes = await getStorage().get(f.key);
    return `data:${f.mime};base64,${bytes.toString("base64")}`;
  } catch {
    return null;
  }
}

/**
 * Summaries for a camp. `employeeIds` limits to those patients (else all checked-in);
 * `signedOnly` skips patients whose final report is not signed yet.
 * The caller must already have checked camp access.
 */
export async function buildSummaries(campId: string, opts: { employeeIds?: string[]; signedOnly?: boolean }): Promise<SummaryData[]> {
  const follows = await reportFollowsStations(campId);
  const camp = (
    await db
      .select({
        clientName: clients.name,
        clientCode: clients.code,
        hideClientName: clients.hideClientNameOnReports,
        hideAgencyName: clients.hideAgencyNameOnReports,
        hideJudgement: clients.hideJudgementOnReports,
        defaultValidityMonths: clients.defaultValidityMonths,
        showFitnessInStamp: clients.showFitnessInStamp,
        printDoj: clients.printDoj,
      })
      .from(camps)
      .innerJoin(clients, eq(camps.clientId, clients.id))
      .where(eq(camps.id, campId))
      .limit(1)
  )[0];
  if (!camp) return [];

  const where = opts.employeeIds?.length
    ? and(eq(employees.campId, campId), inArray(employees.id, opts.employeeIds))
    : and(eq(employees.campId, campId), eq(employees.checkInStatus, "CHECKED_IN"));
  const emps = await db
    .select({ e: employees, agencyName: agencies.name })
    .from(employees)
    .leftJoin(agencies, eq(employees.agencyId, agencies.id))
    .where(where)
    .orderBy(employees.uhid);
  if (emps.length === 0) return [];
  const ids = emps.map((x) => x.e.id);

  const [exams, reviews, diags, campConfig, live, library, checklist, desksConfig] = await Promise.all([
    db.select().from(fieldDoctorExams).where(inArray(fieldDoctorExams.employeeId, ids)),
    db.select().from(doctorReviews).where(inArray(doctorReviews.employeeId, ids)),
    db
      .select({
        employeeId: diagnosticRecords.employeeId,
        station: diagnosticRecords.station,
        structuredData: diagnosticRecords.structuredData,
        findingsSummary: diagnosticRecords.findingsSummary,
        isAbnormal: diagnosticRecords.isAbnormal,
        abnormalKeys: diagnosticRecords.abnormalKeys,
        reportStatus: diagnosticRecords.reportStatus,
        createdAt: diagnosticRecords.createdAt,
      })
      .from(diagnosticRecords)
      .where(and(eq(diagnosticRecords.campId, campId), inArray(diagnosticRecords.employeeId, ids)))
      .orderBy(desc(diagnosticRecords.createdAt)),
    getCampServiceConfig(campId),
    db.select({ id: services.id, station: services.station, code: services.code }).from(services),
    loadLabLibrary(),
    db
      .select({ employeeId: stationChecklist.employeeId, station: stationChecklist.station, status: stationChecklist.status, arrival: stationChecklist.arrivalStatus })
      .from(stationChecklist)
      .where(and(eq(stationChecklist.campId, campId), inArray(stationChecklist.employeeId, ids))),
    loadDesksConfig(),
  ]);
  const sigCache = new Map<string, Promise<string | null>>();
  const content = await loadCms();
  const fitnessLabel = (f: string | null | undefined) => fitnessText(content, f);
  const nm = (station: string, kind: "label" | "short" = "label") => stationName(content, station, kind);
  const samplesCfg = await loadSamplesConfig();
  const neededByEmp = await neededSamplesFor(campId, ids, samplesCfg);
  const labStates = await labTestStates(campId, ids);
  const doctorIds = Array.from(new Set(reviews.map((r) => r.doctorId)));
  const doctors = doctorIds.length
    ? await db.select({ id: users.id, name: users.name, qualification: users.qualification }).from(users).where(inArray(users.id, doctorIds))
    : [];
  const stationOf = new Map<string, string>(live.map((s) => [s.id, s.station as string]));
  const codeOf = new Map<string, string>(live.map((s) => [s.id, s.code]));
  for (const s of campConfig.services) {
    stationOf.set(s.id, s.station);
    codeOf.set(s.id, s.code);
  }
  const libByKey = new Map(library.map((p) => [p.canonicalKey, p]));
  // 0027: Peak Flow (PFR) is read from the desk that does it in this camp (the PFT desk unless the Super Admin moved it).
  const pfrStation = campConfig.services.find((x) => x.code === "SRV_PFR")?.station ?? live.find((x) => x.code === "SRV_PFR")?.station ?? "SPIROMETRY_PFT";
  const pfrOf = (rec: { structuredData?: unknown } | undefined): string | undefined => {
    const d = (rec?.structuredData ?? {}) as Record<string, unknown>;
    if (d.pfr !== undefined && String(d.pfr).trim()) return String(d.pfr);
    // a desk added in settings: its PFR / PEFR / peak-flow field
    const k = Object.keys(d).find((x) => /pfr|pefr|peak/i.test(x));
    return k && String(d[k]).trim() ? String(d[k]) : undefined;
  };

  const out: SummaryData[] = [];
  for (const { e, agencyName } of emps) {
    const review = reviews.find((r) => r.employeeId === e.id) ?? null;
    const signed = Boolean(review?.isSigned);
    if (opts.signedOnly && !signed) continue;
    const fx = exams.find((x) => x.employeeId === e.id) ?? null;
    const latest = new Map<string, (typeof diags)[number]>();
    for (const d of diags) if (d.employeeId === e.id && !latest.has(d.station)) latest.set(d.station, d);
    // 0026: the person's own tests (default = "for everyone" tests); not-assigned tests are not printed.
    const pkgIds = visitTests(e.assignedServiceIds, campConfig.serviceIds, campConfig.optionalServiceIds);
    const pkgStations = new Set(pkgIds.map((id) => stationOf.get(id)).filter(Boolean) as string[]);

    // Certificate dates: fixed at sign-off; before that a draft from the same rule.
    const examinationDate = review?.examinationDate ?? indiaDate(e.checkedInAt ?? fx?.examinedAt ?? new Date());
    const months = review?.validityMonths ?? e.validityMonths ?? camp.defaultValidityMonths ?? 12;
    const vt = review?.validTill ?? computeValidTill(examinationDate, months);

    const bp = `${e.doctorBpSystolic || e.nurseBpSystolic || "–"}/${e.doctorBpDiastolic || e.nurseBpDiastolic || "–"}`;
    const lab = latest.get("PATHOLOGY_LAB");
    const labValues = Object.fromEntries(
      Object.entries((lab?.structuredData as Record<string, string>) || {})
        .filter(([, v]) => String(v ?? "").trim())
        .map(([k, v]) => [LEGACY_KEY_ALIASES[k] ?? k, String(v)])
    );
    const labRows: SummaryRow[] = Object.entries(labValues)
      .filter(([k]) => !isUrineKey(k))
      .sort(([a], [b]) => (libByKey.get(a)?.sortOrder ?? 999) - (libByKey.get(b)?.sortOrder ?? 999))
      .map(([k, v]) => {
        const p = libByKey.get(k);
        return {
          label: p?.displayLabel || k,
          value: `${v}${displayUnit(k, v, p?.unit) ? " " + displayUnit(k, v, p?.unit) : ""}`,
          abnormal: (lab?.abnormalKeys ?? []).includes(k) || isParamAbnormal(v, p, e.gender),
        };
      });
    // owner 26-12-2026: tests of an INTERIM lab report without their value (e.g. Zinc still in the lab) print "Report awaited"
    for (const t of labStates.get(e.id) ?? []) if (t.status === "awaited") labRows.push({ label: t.name, value: "Report awaited", abnormal: false });

    const comorb =
      fx?.hasComorbidities && fx.comorbidities?.length
        ? fx.comorbidities.map((c) => `${c.name} — ${c.medicine}, ${c.durationValue} ${c.durationUnit}`).join("; ")
        : fx?.hasComorbidities === false
        ? "None"
        : e.coMorbidities || "Not recorded";
    const past = fx?.pastHistory?.length
      ? fx.pastHistory.map((p) => (p.note ? `${p.item}: ${p.note}` : p.item)).join("; ")
      : e.pastHistory || "Not recorded";

    const showVision = pkgStations.has("VISION_SCREENING") || Boolean(e.nurseVisionDistanceRight || e.nurseColorVision);

    // Health card Band 2: each lab value, urine, then each diagnostic (and PFR when in the package).
    const labCells: SummaryRow[] = Object.entries(labValues)
      .filter(([k]) => !isUrineKey(k))
      .sort(([a], [b]) => (libByKey.get(a)?.sortOrder ?? 999) - (libByKey.get(b)?.sortOrder ?? 999))
      .map(([k, v]) => ({ label: CARD_LABELS[k] || libByKey.get(k)?.displayLabel || k, value: v, abnormal: (lab?.abnormalKeys ?? []).includes(k) || isParamAbnormal(v, libByKey.get(k), e.gender) }));
    const urineText = urineSummary(labValues, library, e.gender);
    const diagCells: SummaryRow[] = [];
    const add = (station: string, label: string) => {
      if (!(pkgStations.has(station) || latest.has(station))) return;
      const r = latest.get(station);
      diagCells.push({ label, value: cardDiag(r, station), abnormal: Boolean(r?.isAbnormal) });
    };
    add("CHEST_XRAY", nm("CHEST_XRAY", "short"));
    add("ECG", nm("ECG", "short"));
    add("SPIROMETRY_PFT", nm("SPIROMETRY_PFT", "short"));
    const pfrVal = pfrOf(latest.get(pfrStation)) ?? (pfrStation !== "SPIROMETRY_PFT" ? pfrOf(latest.get("SPIROMETRY_PFT")) : undefined);
    if (pfrVal || pkgIds.some((id) => codeOf.get(id) === "SRV_PFR")) {
      diagCells.push({ label: "PFR", value: pfrVal ? `${pfrVal} L/min` : "Not done" });
    }
    add("AUDIOMETRY", nm("AUDIOMETRY", "short"));
    // Desks added in settings: in the package, or done anyway.
    const deskRows = desksConfig.desks
      .filter((d) => pkgStations.has(d.code) || latest.has(d.code))
      .map((d) => {
        const r = latest.get(d.code);
        return { desk: d, r, value: deskResultText(d, r), abnormal: Boolean(r?.isAbnormal) };
      });
    for (const x of deskRows) diagCells.push({ label: x.desk.name, value: deskCardText(x.desk, x.r), abnormal: x.abnormal });
    const deskName = new Map(desksConfig.desks.map((d) => [d.code as string, d.name]));
    const allCells = [
      ...labCells,
      ...(urineText ? [{ label: "Urine", value: urineText === "Normal" ? "Normal" : urineText, abnormal: urineText !== "Normal" }] : []),
      ...diagCells,
    ];
    const cardCells = [...allCells.filter((c) => c.abnormal), ...allCells.filter((c) => !c.abnormal)];
    const sys = fx
      ? ([["CVS", fx.cvsFinding], ["RS", fx.rsFinding], ["CNS", fx.cnsFinding], ["Abd", fx.abdomenFinding]] as [string, string][])
      : [];
    const sysAbn = sys.filter(([, v]) => !looksNormal(v));
    const systemic = !fx ? "Not examined" : sysAbn.length === 0 ? "CVS, RS, CNS, Abd – Normal" : sys.map(([k, v]) => `${k}: ${looksNormal(v) ? "Normal" : v}`).join(" · ");
    const doc = review ? doctors.find((d) => d.id === review.doctorId) : null;

    // DOJ is always stored; printed only for clients who switched "Print date of joining" on.
    const doj = camp.printDoj && e.dateOfJoining ? String(e.dateOfJoining).slice(0, 10).split("-").reverse().join("-") : null;
    out.push({
      employeeId: e.id,
      texts: content.texts,
      signed,
      serialNo: review?.serialNo ?? null,
      uhid: e.uhid,
      examinationDate,
      validTill: vt,
      validityMonths: months,
      clientName: camp.hideClientName ? null : camp.clientName,
      clientCode: camp.hideClientName ? null : camp.clientCode,
      agencyName: camp.hideAgencyName ? null : agencyName || "Direct Payroll",
      person: [
        { label: "Name", value: e.fullName },
        { label: "Age / Sex", value: `${e.age ? `${e.age} Y` : "–"} / ${e.gender ? e.gender[0] + e.gender.slice(1).toLowerCase() : "–"}` },
        { label: "Emp Code", value: e.empCode },
        { label: "Marital Status", value: e.maritalStatus || "–" },
        { label: "Department", value: e.department || "–" },
        { label: "Designation", value: e.designation || "–" },
        ...(doj ? [{ label: "Date of Joining", value: doj }] : []),
        { label: "Contact No", value: e.phone || "–" },
        { label: "Blood Group", value: e.bloodGroup || "–" },
        { label: "Height / Weight", value: `${e.heightCm || "–"} cm / ${e.weightKg || "–"} kg` },
        { label: "BMI", value: e.bmi || "–" },
      ],
      history: { past, comorbidities: comorb, complaints: fx?.presentComplaints || "Not recorded", hasComorbidity: Boolean(fx?.hasComorbidities) },
      vitals: [
        { label: "Blood Pressure", value: `${bp} mmHg` },
        { label: "Heart Rate", value: `${e.doctorPulseBpm || e.nursePulseBpm || "–"} bpm` },
        { label: "SpO2", value: `${e.doctorSpo2 || e.nurseSpo2 || "–"} %` },
      ],
      vision: showVision
        ? [
            { label: "Vision Distance", value: `R ${e.nurseVisionDistanceRight || "–"} · L ${e.nurseVisionDistanceLeft || "–"}` },
            { label: "Vision Near", value: `R ${e.nurseVisionNearRight || "–"} · L ${e.nurseVisionNearLeft || "–"}` },
            { label: "Colour Vision", value: e.nurseColorVision || "Not tested" },
          ]
        : null,
      exam: fx
        ? [
            { label: "ENT", value: fx.entFinding },
            { label: "Oral", value: fx.oralFinding },
            { label: "Head & Neck", value: fx.headNeckFinding },
            { label: "Lungs & Chest", value: fx.rsFinding },
            { label: "CardioVascular", value: fx.cvsFinding },
            { label: "Abdomen", value: fx.abdomenFinding },
            { label: "CNS", value: fx.cnsFinding },
            { label: "Musculoskeletal", value: fx.musculoskeletal },
            { label: "Skin & Varicose", value: fx.skinInspection },
            { label: "Hernia / Hydrocele", value: fx.herniaHydrocele },
          ]
        : [{ label: "Physical examination", value: "Not examined" }],
      lab: pkgStations.has("PATHOLOGY_LAB") || lab ? (labRows.length ? labRows : [{ label: "Lab", value: lab ? "–" : "Not done" }]) : null,
      urine: urineSummary(labValues, library, e.gender),
      diagnostics: DIAG.filter((d) => pkgStations.has(d.station) || latest.has(d.station)).map((d) => {
        const r = latest.get(d.station);
        return {
          label: nm(d.station),
          // owner 18-12-2026: report allowed to follow after sign-off → "Reports as attached" (stays the same after it arrives)
          value: !r
            ? "Not done"
            : (r.reportStatus === "REPORT_PENDING" && follows.has(d.station)) || (r.structuredData as Record<string, unknown> | null)?.attachedAfterSignoff === true
              ? REPORT_FOLLOWS_TEXT
              : r.reportStatus === "REPORT_PENDING"
                ? "Report pending"
                : r.findingsSummary || "–",
          abnormal: Boolean(r?.isAbnormal),
        };
      }).concat(deskRows.map((x) => ({ label: x.desk.name, value: x.value, abnormal: x.abnormal }))),
      desks: deskRows.map((x) => ({ code: x.desk.code, label: x.desk.name, value: x.value, abnormal: x.abnormal })),
      xl: {
        age: e.age ? String(e.age) : "",
        sex: e.gender ? e.gender[0] + e.gender.slice(1).toLowerCase() : "",
        phone: e.phone || "",
        fitness: signed && review && !camp.hideJudgement ? review.fitnessStatus : null,
        lab: Object.fromEntries(
          Object.entries(labValues).map(([k, v]) => [k, { value: v, abnormal: (lab?.abnormalKeys ?? []).includes(k) || isParamAbnormal(v, libByKey.get(k), e.gender) }])
        ),
        myStations: Array.from(pkgStations),
        stations: Object.fromEntries(
          checklist
            .filter((c) => c.employeeId === e.id)
            .map((c) => [c.station, c.status === "COMPLETED" || c.arrival === "COMPLETED" ? "Done" : c.arrival === "ARRIVED" ? "Arrived" : "Pending"])
        ),
        bloodCollected: Boolean(e.bloodCollected),
        urineCollected: Boolean(e.urineCollected),
        extraSamples: Object.fromEntries(
          (neededByEmp.get(e.id) ?? []).map((k) => [samplesCfg.samples.find((x) => x.key === k)?.name ?? k, Boolean((e.extraSamples ?? {})[k])])
        ),
        diagnosticRemarks: Array.from(latest.values())
          .filter((d) => d.station !== "PATHOLOGY_LAB" && d.isAbnormal && (d.findingsSummary || deskName.has(d.station)))
          .map((d) => {
            const desk = desksConfig.desks.find((x) => x.code === d.station);
            return desk ? `${desk.name}: ${deskResultText(desk, d)}` : `${d.station.replace(/_/g, " ")}: ${d.findingsSummary}`;
          })
          .join("; "),
        testsDone: Array.from(latest.values())
          .filter((d) => d.reportStatus !== "REPORT_PENDING")
          .map((d) => ({ CHEST_XRAY: "X-Ray", SPIROMETRY_PFT: "PFT", AUDIOMETRY: "Audio", ECG: "ECG", PATHOLOGY_LAB: "Lab" } as Record<string, string>)[d.station] || deskName.get(d.station) || "")
          .filter(Boolean)
          .join(" / "),
      },
      card: {
        empCode: e.empCode,
        name: e.fullName.toUpperCase(),
        ageSex: `${e.age ? `${e.age} Y` : "–"} / ${e.gender ? e.gender[0] : "–"}`,
        bloodGroup: e.bloodGroup || "–",
        doj,
        vitals: {
          ht: e.heightCm || "–",
          wt: e.weightKg || "–",
          bmi: e.bmi || "–",
          pulse: e.doctorPulseBpm || e.nursePulseBpm || "–",
          spo2: e.doctorSpo2 || e.nurseSpo2 || "–",
          bp,
        },
        vision: showVision
          ? `R ${e.nurseVisionDistanceRight || "–"}  |  L ${e.nurseVisionDistanceLeft || "–"}  |  Color : ${e.nurseColorVision || "Not tested"}`
          : null,
        systemic,
        cells: cardCells,
        remarks: signed && review && !camp.hideJudgement ? review.recommendations || "—" : null,
      },
      conclusion:
        signed && review && !camp.hideJudgement
          ? { fitness: fitnessLabel(review.fitnessStatus), advice: review.recommendations || "" }
          : null,
      doctor:
        signed && review
          ? {
              // Signature block (27-11-2026): name, degree, reg no and company as separate text lines.
              name: doc?.name || review.doctorName,
              qualification: doc?.qualification || "",
              regNo: review.doctorRegNo,
              signatureDataUrl: await signatureDataUrl(review.signatureFileId, sigCache),
            }
          : null,
      stampWord:
        signed && review && camp.showFitnessInStamp && !camp.hideJudgement ? fitnessLabel(review.fitnessStatus).split(" – ")[0] : null,
    });
  }
  // owner 26-12-2026: chosen people print in the order they were given (e.g. agency → emp code, the Print Centre
  // order – original summaries on pre-printed letterhead must match the other parts); no list = UHID order.
  if (opts.employeeIds?.length) {
    const pos = new Map(opts.employeeIds.map((id, i) => [id, i]));
    out.sort((a, b) => (pos.get(a.employeeId) ?? 1e9) - (pos.get(b.employeeId) ?? 1e9));
  }
  return out;
}

/** Whether this client hides the judgement (used for the stamp word). */
export async function campHidesJudgementFor(campId: string) {
  const r = (await db.select({ h: clients.hideJudgementOnReports }).from(camps).innerJoin(clients, eq(camps.clientId, clients.id)).where(eq(camps.id, campId)).limit(1))[0];
  return Boolean(r?.h);
}
