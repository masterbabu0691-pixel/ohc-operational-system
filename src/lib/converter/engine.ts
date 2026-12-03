// src/lib/converter/engine.ts
// CONVERTER v2 – consolidation engine (owner decisions 03-12-2026). Pure, unit-tested, runs in the browser.
//
// Rules:
//  * 1 Emp ID = 1 employee = 1 UHID within a client. Codes are kept EXACTLY (00125 ≠ 125, A-1 ≠ A1);
//    only spaces are tidied and letters upper-cased.
//  * Never merge two different, non-empty codes – not even with the same name (the same name is only a note).
//  * A row without a code may be the same person as a coded row with the same name: that is only a SUGGESTION
//    until staff approve it (decisions.mergeNoCode).
//  * Same code with names that do not fit together = CRITICAL conflict (blocks the import until resolved).
//  * Master list = everyone (regular check-up). A test list adds its tests. People only on lists get
//    "full check-up + listed" or "only listed" – chosen per list by the Admin.
//  * DONE = already done → not planned. REQUIRED in one file and NOT REQUIRED in another = CONFLICT (blocks).
//  * Files disagree on a detail → the master list's value wins, with a check note.
//  * Every source row ends up in exactly one place: an employee, rejected (with reason), unmatched (with reason)
//    or a repeated header row. The reconciliation proves it.
import { ageFrom, normalizeBloodGroup, normalizeGender, parseFlexibleDate } from "@/lib/import-values";
import { namesCompatible, normalizeName } from "@/lib/persons";
import { cellState, combinedStates, listStatusState, type ServiceState, type ValueWords } from "./values";
import type { ColumnRole, FieldRole, SheetKind } from "./mapping";
import { tableFrom, type RawSheet } from "./read";

export type TestRef = { id: string; name: string };
export type ColumnConfig = { index: number; header: string; role: ColumnRole; testIds?: string[] };
export type SheetConfig = {
  key: string; // fileId|sheetName
  kind: SheetKind;
  campId: string | null;
  headerIndex: number;
  columns: ColumnConfig[];
  /** Tests of a list / done sheet (confirmed by staff). */
  listTestIds: string[];
  /** List sheets: people NOT in any master get the regular check-up + listed tests ("full") or only listed ("only"). */
  notInMaster: "full" | "only";
  /** Same value for the whole sheet, e.g. plant = "Atladara", employeeType = "Contract". Used when the cell is empty. */
  constants: Partial<Record<FieldRole, string>>;
  /**
   * Client rule for this sheet (owner 03-12-2026, varies by client): a test also brings other tests,
   * e.g. { xray: ["pft"] } = "X-ray also means PFT" (the client forgot to mark PFT). Applies only when the
   * first test is REQUIRED for the row; never when it is done or not required. Confirmed by the Admin on screen.
   */
  alsoAdd?: Record<string, string[]>;
};
export type Decisions = {
  /** Row without a code → approved as the same person as this employee key. */
  mergeNoCode?: Record<string, string>;
  /** Same code, different names → staff confirmed it is ONE person; the name to keep. */
  sameCodeName?: Record<string, string>;
  /** "<employeeKey>|<testId>" → staff decided a conflicting instruction. */
  serviceDecision?: Record<string, "REQUIRED" | "NOT_REQUIRED">;
  /** "<employeeKey>|<camp>" – staff chose the camp for someone listed under two camps. */
  campDecision?: Record<string, string>;
};
export type Context = { tests: TestRef[]; words: ValueWords; testsIn: (text: string) => string[]; today?: Date };

export type Severity = "critical" | "high" | "medium" | "low";
export type SourceRef = { recordId: string; sheetKey: string; fileName: string; sheetName: string; rowNo: number };
export type Issue = { id: string; severity: Severity; kind: string; message: string; employeeKey?: string; refs: SourceRef[]; blocking: boolean; data?: Record<string, string | string[]> };

export type ServiceResult = { final: ServiceState | "CONFLICT"; sources: { ref: SourceRef; state: ServiceState; raw?: string }[] };
export type Employee = {
  key: string;
  code: string | null;
  name: string;
  fields: Partial<Record<FieldRole, string>>;
  age: number | null;
  gender: "MALE" | "FEMALE" | "OTHER" | null;
  bloodGroup: string | null;
  dob: string | null;
  doj: string | null;
  campId: string | null;
  inMaster: boolean;
  regimen: "full" | "only";
  services: Record<string, ServiceResult>;
  /** Final tests for this person on top of / instead of the regular check-up (see regimen). */
  assigned: string[];
  sources: SourceRef[];
  extra: Record<string, string>;
  notes: string[];
  excluded: string | null;
};
export type SheetRecon = {
  sheetKey: string; fileName: string; sheetName: string; kind: SheetKind;
  dataRows: number; titleRows: number; blankRows: number; hiddenRows: number; repeatedHeaderRows: number[];
  used: number; rejected: { rowNo: number; reason: string }[]; unmatched: { rowNo: number; reason: string }[];
};
export type ServiceRecon = {
  testId: string; name: string;
  sourceRequired: number; duplicateRequired: number; completed: number; notRequired: number;
  unknown: number; conflicts: number; finalAssigned: number;
};
export type Result = {
  employees: Employee[];
  issues: Issue[];
  sheets: SheetRecon[];
  services: ServiceRecon[];
  totals: {
    sheets: number; processedSheets: number; sourceRows: number; employees: number; excluded: number;
    noCode: number; inMasterOnly: number; listOnly: number; blockingIssues: number;
    /** sourceRows === used + rejected + unmatched (repeated headers are not data rows). */
    allRowsAccounted: boolean;
  };
};

type Rec = {
  id: string;
  ref: SourceRef;
  kind: SheetKind;
  order: number;
  hidden: boolean;
  code: string | null;
  name: string;
  fields: Partial<Record<FieldRole, string>>;
  services: Record<string, { state: ServiceState; raw?: string }>;
  extra: Record<string, string>;
  campId: string | null;
  notInMaster: "full" | "only";
};

const FIELD_ROLES = new Set<string>([
  "empCode", "fullName", "firstName", "middleName", "lastName", "fatherName", "dob", "age", "gender", "bloodGroup", "phone",
  "department", "designation", "doj", "agency", "employeeType", "plant", "shift", "validity", "remarks",
]);
const KIND_ORDER: Record<SheetKind, number> = { master: 0, list: 1, done: 2, exclude: 3, info: 4, ignore: 9 };

/** Employee code exactly as given: text kept (zeros, hyphens, letters), spaces tidied, upper-case. Numbers → digits. */
export function cleanCode(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : null;
  const s = String(v).replace(/\s+/g, " ").trim().toUpperCase();
  return s || null;
}
const tidy = (v: unknown) => (v === null || v === undefined ? "" : typeof v === "number" ? String(v) : String(v).replace(/\s+/g, " ").trim());
const same = (a: string, b: string) => a.replace(/[^A-Z0-9]/gi, "").toUpperCase() === b.replace(/[^A-Z0-9]/gi, "").toUpperCase();

export function consolidate(sheets: RawSheet[], configs: SheetConfig[], ctx: Context, decisions: Decisions = {}): Result {
  const issues: Issue[] = [];
  let issueNo = 0;
  const issue = (severity: Severity, kind: string, message: string, refs: SourceRef[], employeeKey?: string, blocking = severity === "critical", data?: Issue["data"]) =>
    issues.push({ id: `i${++issueNo}`, severity, kind, message, refs, employeeKey, blocking, data });
  const testName = (id: string) => ctx.tests.find((t) => t.id === id)?.name ?? id;

  // ---------------------------------------------------------------- 1. rows -> records
  const recs: Rec[] = [];
  const recon: SheetRecon[] = [];
  const active = configs.filter((c) => c.kind !== "ignore");
  active.forEach((cfg, order) => {
    const sheet = sheets.find((s) => `${s.fileId}|${s.sheetName}` === cfg.key);
    if (!sheet) return;
    const table = tableFrom(sheet, cfg.headerIndex);
    const r: SheetRecon = {
      sheetKey: cfg.key, fileName: sheet.fileName, sheetName: sheet.sheetName, kind: cfg.kind,
      dataRows: table.records.length, titleRows: table.titleRows.length, blankRows: sheet.blankRows,
      hiddenRows: table.records.filter((x) => x.hidden).length, repeatedHeaderRows: table.repeatedHeaderRows,
      used: 0, rejected: [], unmatched: [],
    };
    recon.push(r);
    for (const row of table.records) {
      const ref: SourceRef = { recordId: `${cfg.key}#${row.rowNo}`, sheetKey: cfg.key, fileName: sheet.fileName, sheetName: sheet.sheetName, rowNo: row.rowNo };
      const fields: Partial<Record<FieldRole, string>> = {};
      const services: Rec["services"] = {};
      const extra: Record<string, string> = {};
      let codeRaw: unknown = null;
      const nameParts: Partial<Record<"firstName" | "middleName" | "lastName", string>> = {};
      const setState = (id: string, state: ServiceState, raw?: string) => {
        const prev = services[id];
        // inside one row: COMPLETED > NOT_REQUIRED > REQUIRED > UNKNOWN
        const rank = { COMPLETED: 3, NOT_REQUIRED: 2, REQUIRED: 1, UNKNOWN: 0 } as const;
        if (!prev || rank[state] > rank[prev.state]) services[id] = { state, raw };
      };
      if (cfg.kind === "list") for (const id of cfg.listTestIds) setState(id, "REQUIRED");
      if (cfg.kind === "done") for (const id of cfg.listTestIds) setState(id, "COMPLETED");

      for (const col of cfg.columns) {
        const v = row.cells[col.index];
        const s = tidy(v);
        if (col.role === "ignore") continue;
        if (col.role === "empCode") { codeRaw = v; continue; }
        if (col.role === "firstName" || col.role === "middleName" || col.role === "lastName") { if (s) nameParts[col.role] = s; continue; }
        if (col.role === "test") {
          const ids = col.testIds ?? [];
          const st = cellState(v, ctx.words, (t) => ids.some((id) => ctx.testsIn(t).includes(id)));
          if (st) for (const id of ids) setState(id, st, s);
          continue;
        }
        if (col.role === "testsCombined") {
          const { states, unknownParts } = combinedStates(v, ctx.words, ctx.testsIn);
          for (const [id, st] of Object.entries(states)) setState(id, st, s);
          if (unknownParts.length) extra[`${col.header} (not understood)`] = unknownParts.join(", ");
          continue;
        }
        if (col.role === "testStatus") {
          const ids = col.testIds?.length ? col.testIds : cfg.listTestIds;
          if (!s) continue;
          const st = listStatusState(v, ctx.words);
          for (const id of ids) setState(id, st, s);
          continue;
        }
        if (col.role === "keep") { if (s) extra[col.header] = s; continue; }
        if (FIELD_ROLES.has(col.role) && s) {
          // dates and numbers as given; the first filled column for a field wins inside a row
          if (!fields[col.role as FieldRole]) fields[col.role as FieldRole] = col.role === "dob" || col.role === "doj" ? (typeof v === "number" ? String(v) : s) : s;
        }
      }
      for (const [from, tos] of Object.entries(cfg.alsoAdd ?? {}))
        if (services[from]?.state === "REQUIRED") for (const to of tos) if (!services[to]) services[to] = { state: "REQUIRED", raw: `rule:${from}` };
      if (!fields.fullName) {
        const joined = [nameParts.firstName, nameParts.middleName, nameParts.lastName].filter(Boolean).join(" ");
        if (joined) fields.fullName = joined;
      }
      for (const [k, val] of Object.entries(cfg.constants)) if (val && !fields[k as FieldRole]) fields[k as FieldRole] = val;
      const code = cleanCode(codeRaw);
      const name = tidy(fields.fullName);
      if (!code && !name) {
        r.rejected.push({ rowNo: row.rowNo, reason: "No employee code and no name in this row" });
        issue("medium", "rejected-row", `${sheet.fileName} / ${sheet.sheetName} row ${row.rowNo}: no employee code and no name – not imported.`, [ref], undefined, false);
        continue;
      }
      recs.push({ id: ref.recordId, ref, kind: cfg.kind, order, hidden: row.hidden, code, name, fields, services, extra, campId: cfg.campId, notInMaster: cfg.notInMaster });
    }
  });

  // ---------------------------------------------------------------- 2. records -> employees
  type Draft = { key: string; code: string | null; recs: Rec[] };
  const drafts: Draft[] = [];
  const byCode = new Map<string, Draft>();
  const sorted = [...recs].sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.order - b.order || a.ref.rowNo - b.ref.rowNo);
  const reconOf = (rec: Rec) => recon.find((x) => x.sheetKey === rec.ref.sheetKey)!;
  const creates = (k: SheetKind) => k === "master" || k === "list";
  const pendingNoCode: Rec[] = [];

  for (const rec of sorted) {
    if (rec.code) {
      let d = byCode.get(rec.code);
      if (!d) {
        if (!creates(rec.kind)) {
          reconOf(rec).unmatched.push({ rowNo: rec.ref.rowNo, reason: `Employee code ${rec.code} is not on any master or test list` });
          issue("high", "unmatched", `${rec.ref.fileName} row ${rec.ref.rowNo}: code ${rec.code} (${kindWord(rec.kind)}) is not on any master or test list – nothing applied.`, [rec.ref], undefined, false);
          continue;
        }
        d = { key: `C:${rec.code}`, code: rec.code, recs: [] };
        byCode.set(rec.code, d);
        drafts.push(d);
      }
      d.recs.push(rec);
      reconOf(rec).used++;
    } else pendingNoCode.push(rec);
  }
  // rows without a code: approved merges first, otherwise their own employee (temporary code at import)
  const noCodeByName = new Map<string, Draft>();
  for (const rec of pendingNoCode) {
    const target = decisions.mergeNoCode?.[rec.id];
    const d = target ? drafts.find((x) => x.key === target) : undefined;
    if (d) { d.recs.push(rec); reconOf(rec).used++; continue; }
    if (!creates(rec.kind)) {
      reconOf(rec).unmatched.push({ rowNo: rec.ref.rowNo, reason: "No employee code – cannot be matched safely" });
      issue("high", "unmatched", `${rec.ref.fileName} row ${rec.ref.rowNo}: no employee code on a ${kindWord(rec.kind)} – choose the person on the review screen.`, [rec.ref], undefined, false);
      continue;
    }
    // the same name twice in no-code rows of the SAME sheet = one person listed twice? only a suggestion → separate
    const nk = `${rec.ref.sheetKey}|${normalizeName(rec.name)}`;
    let nd = noCodeByName.get(nk);
    if (nd) issue("medium", "possible-duplicate", `"${rec.name}" appears twice without an employee code in ${rec.ref.fileName} (rows ${nd.recs[0].ref.rowNo} and ${rec.ref.rowNo}) – kept as two people; merge on the review screen if it is one person.`, [nd.recs[0].ref, rec.ref], nd.key, false);
    nd = { key: `N:${rec.id}`, code: null, recs: [rec] };
    noCodeByName.set(nk, nd);
    drafts.push(nd);
    reconOf(rec).used++;
    // suggestion: a coded employee with a compatible name
    const cands = drafts.filter((x) => x.code && x.recs.some((r) => namesCompatible(r.name, rec.name) && normalizeName(r.name) === normalizeName(rec.name)));
    if (cands.length)
      issue("medium", "name-suggestion", `${rec.ref.fileName} row ${rec.ref.rowNo}: "${rec.name}" has no employee code; ${cands.length === 1 ? `same name as code ${cands[0].code}` : `${cands.length} people with this name have codes`} – approve a match or keep separate.`, [rec.ref, ...cands.map((c) => c.recs[0].ref)], nd.key, false, { recordId: rec.id, candidates: cands.map((c) => c.key), candidateCodes: cands.map((c) => c.code ?? "") });
  }

  // ---------------------------------------------------------------- 3. build each employee
  const employees: Employee[] = [];
  for (const d of drafts) {
    const recsOf = d.recs;
    const refs = recsOf.map((r) => r.ref);
    const notes: string[] = [];
    // names
    const names = Array.from(new Set(recsOf.map((r) => r.name).filter(Boolean)));
    let name = recsOf.find((r) => r.kind === "master" && r.name)?.name ?? names[0] ?? "";
    const clash = names.some((a) => names.some((b) => !namesCompatible(a, b)));
    if (clash) {
      const chosen = d.code ? decisions.sameCodeName?.[d.code] : undefined;
      if (chosen) { name = chosen; notes.push(`Names differed (${names.join(" / ")}) – staff confirmed one person`); }
      else issue("critical", "same-code-different-names", `Employee code ${d.code} has different names: ${names.map((n) => `"${n}"`).join(", ")}. Confirm it is one person (choose the name) or correct the code in the file.`, refs, d.key, true, { code: d.code ?? "", names });
    }
    // duplicates inside one sheet
    const perSheet = new Map<string, number[]>();
    for (const r of recsOf) perSheet.set(r.ref.sheetKey, [...(perSheet.get(r.ref.sheetKey) ?? []), r.ref.rowNo]);
    for (const [sk, rowsIn] of perSheet) if (rowsIn.length > 1) notes.push(`Appears ${rowsIn.length} times in ${recsOf.find((r) => r.ref.sheetKey === sk)!.ref.fileName} (rows ${rowsIn.join(", ")}) – details and tests combined`);
    // fields: master first, then lists, then others; conflicts noted
    const fields: Partial<Record<FieldRole, string>> = {};
    const fieldFrom: Partial<Record<FieldRole, SourceRef>> = {};
    for (const r of recsOf) {
      for (const [k, v] of Object.entries(r.fields) as [FieldRole, string][]) {
        if (!v || k === "fullName") continue;
        if (!fields[k]) { fields[k] = v; fieldFrom[k] = r.ref; continue; }
        if (!same(fields[k]!, v) && !(k === "dob" || k === "doj" ? parseFlexibleDate(fields[k]) === parseFlexibleDate(v) : false)) {
          const label = FIELD_LABEL[k] ?? k;
          const msg = `${label} differs: "${fields[k]}" (${fieldFrom[k]!.fileName}) kept; "${v}" in ${r.ref.fileName} row ${r.ref.rowNo}`;
          notes.push(msg);
          if (k === "agency") issue("medium", "different-contractor", `Code ${d.code ?? name}: listed under two contractors – ${msg}.`, [fieldFrom[k]!, r.ref], d.key, false);
          if (k === "plant") issue("medium", "different-plant", `Code ${d.code ?? name}: listed at two plants – ${msg}.`, [fieldFrom[k]!, r.ref], d.key, false);
        }
      }
    }
    // camp
    const camps = Array.from(new Set(recsOf.map((r) => r.campId).filter(Boolean))) as string[];
    let campId = camps[0] ?? null;
    if (camps.length > 1) {
      const chosen = decisions.campDecision?.[`${d.key}|camp`];
      if (chosen) campId = chosen;
      else issue("critical", "two-camps", `Code ${d.code ?? name} is listed for two different camps – choose one camp.`, refs, d.key, true, { camps });
    }
    // services
    const services: Record<string, ServiceResult> = {};
    for (const r of recsOf) for (const [id, s] of Object.entries(r.services)) {
      (services[id] ??= { final: "UNKNOWN", sources: [] }).sources.push({ ref: r.ref, state: s.state, raw: s.raw });
    }
    for (const [id, sr] of Object.entries(services)) {
      const states = new Set(sr.sources.map((x) => x.state));
      const decided = decisions.serviceDecision?.[`${d.key}|${id}`];
      if (states.has("COMPLETED")) {
        sr.final = "COMPLETED";
        notes.push(`${testName(id)} already done (DONE) – not planned`);
      } else if (states.has("REQUIRED") && states.has("NOT_REQUIRED")) {
        if (decided) { sr.final = decided; notes.push(`${testName(id)}: files disagreed – staff chose ${decided === "REQUIRED" ? "to do it" : "not to do it"}`); }
        else { sr.final = "CONFLICT"; issue("critical", "service-conflict", `${name || d.code}: ${testName(id)} is required in one file and not required in another – decide.`, sr.sources.map((x) => x.ref), d.key, true, { testId: id }); }
      } else if (states.has("REQUIRED")) {
        sr.final = "REQUIRED";
        const rule = sr.sources.find((x) => x.raw?.startsWith("rule:") && x.state === "REQUIRED");
        if (rule && sr.sources.every((x) => x.raw?.startsWith("rule:"))) notes.push(`${testName(id)} added by the rule "${testName(rule.raw!.slice(5))} also means ${testName(id)}"`);
      }
      else if (states.has("NOT_REQUIRED")) sr.final = "NOT_REQUIRED";
      else if (decided) {
        sr.final = decided;
        notes.push(`${testName(id)}: value not understood – staff chose ${decided === "REQUIRED" ? "to do it" : "not to do it"}`);
      } else {
        sr.final = "UNKNOWN";
        const raws = Array.from(new Set(sr.sources.map((x) => x.raw).filter(Boolean)));
        issue("high", "unknown-value", `${name || d.code}: ${testName(id)} value ${raws.map((x) => `"${x}"`).join(", ")} not understood – not assigned. Add the word in Lists & Content or decide here.`, sr.sources.map((x) => x.ref), d.key, false, { testId: id });
      }
    }
    const assigned = Object.entries(services).filter(([, s]) => s.final === "REQUIRED").map(([id]) => id);
    // master / list
    const inMaster = recsOf.some((r) => r.kind === "master");
    const listRecs = recsOf.filter((r) => r.kind === "list");
    const regimen: "full" | "only" = inMaster || listRecs.some((r) => r.notInMaster === "full") ? "full" : "only";
    if (!inMaster && listRecs.length) notes.push(`Not in the master list – ${regimen === "full" ? "regular check-up + listed tests" : "only the listed tests"} (${Array.from(new Set(listRecs.map((r) => r.ref.fileName))).join(", ")})`);
    // exclusion
    const ex = recsOf.find((r) => r.kind === "exclude");
    const excluded = ex ? `On the exclusion list (${ex.ref.fileName} row ${ex.ref.rowNo})` : null;
    // demographics
    const dob = parseFlexibleDate(fields.dob);
    const doj = parseFlexibleDate(fields.doj);
    if (fields.dob && !dob) issue("medium", "invalid-date", `${name || d.code}: date of birth "${fields.dob}" not understood.`, [fieldFrom.dob!], d.key, false);
    if (fields.doj && !doj) issue("low", "invalid-date", `${name || d.code}: date of joining "${fields.doj}" not understood.`, [fieldFrom.doj!], d.key, false);
    const ageCol = fields.age && /^\d{1,3}$/.test(fields.age.trim()) ? Number(fields.age) : null;
    const ageDob = ageFrom(dob, ctx.today ?? new Date());
    const age = ageCol ?? ageDob;
    if (ageCol !== null && ageDob !== null && Math.abs(ageCol - ageDob) > 1) notes.push(`Age ${ageCol} and date of birth (age ${ageDob}) differ – please check`);
    if (fields.age && ageCol === null) notes.push(`Age "${fields.age}" not understood`);
    const gender = normalizeGender(fields.gender);
    if (!gender) notes.push(fields.gender && !/^(N|NA|-)$/i.test(fields.gender) ? `Gender "${fields.gender}" not understood – fill at reception` : "Gender missing – fill at reception");
    const bloodGroup = normalizeBloodGroup(fields.bloodGroup);
    if (!d.code) notes.push("No employee code – a temporary code (NOCODE-…) is given at import");
    const extra: Record<string, string> = {};
    for (const r of recsOf) for (const [k, v] of Object.entries(r.extra)) if (!extra[k]) extra[k] = v;
    if (recsOf.some((r) => r.hidden)) notes.push("Row was hidden in the client's file");
    employees.push({
      key: d.key, code: d.code, name, fields, age, gender, bloodGroup, dob, doj, campId, inMaster, regimen,
      services, assigned, sources: refs, extra, notes: Array.from(new Set(notes)), excluded,
    });
  }
  // same name, different codes → two people, note on both
  const byName = new Map<string, Employee[]>();
  for (const e of employees) if (e.code && e.name) byName.set(normalizeName(e.name), [...(byName.get(normalizeName(e.name)) ?? []), e]);
  for (const group of byName.values()) if (group.length > 1) {
    const list = (skip?: Employee) => {
      const codes = group.filter((x) => x !== skip).map((x) => x.code);
      return codes.length > 5 ? `${codes.slice(0, 5).join(", ")} and ${codes.length - 5} more` : codes.join(", ");
    };
    if (group.length <= 20) for (const e of group) e.notes.push(`Same name as code${group.length > 2 ? "s" : ""} ${list(e)} – kept as separate people`);
    else for (const e of group) e.notes.push(`Same name as ${group.length - 1} other codes – kept as separate people`);
    issue("low", "same-name-different-codes", `"${group[0].name}" appears with ${group.length} different codes (${list()}) – kept as separate people.`, group.slice(0, 20).map((x) => x.sources[0]), group[0].key, false);
  }

  // ---------------------------------------------------------------- 4. reconciliation
  const live = employees.filter((e) => !e.excluded);
  const services: ServiceRecon[] = ctx.tests
    .map((t) => {
      let sourceRequired = 0, completed = 0, notRequired = 0, unknown = 0, duplicateRequired = 0;
      for (const e of employees) {
        const s = e.services[t.id];
        if (!s) continue;
        const req = s.sources.filter((x) => x.state === "REQUIRED").length;
        sourceRequired += req;
        if (req > 1) duplicateRequired += req - 1;
        if (s.final === "COMPLETED") completed++;
        if (s.final === "NOT_REQUIRED") notRequired++;
        if (s.final === "UNKNOWN") unknown++;
      }
      return {
        testId: t.id, name: t.name, sourceRequired, duplicateRequired, completed, notRequired, unknown,
        conflicts: employees.filter((e) => e.services[t.id]?.final === "CONFLICT").length,
        finalAssigned: live.filter((e) => e.assigned.includes(t.id)).length,
      };
    })
    .filter((s) => s.sourceRequired + s.completed + s.notRequired + s.unknown + s.conflicts > 0);
  const sourceRows = recon.reduce((n, r) => n + r.dataRows, 0);
  const accounted = recon.reduce((n, r) => n + r.used + r.rejected.length + r.unmatched.length, 0);
  return {
    employees,
    issues,
    sheets: recon,
    services,
    totals: {
      sheets: configs.length,
      processedSheets: active.length,
      sourceRows,
      employees: live.length,
      excluded: employees.length - live.length,
      noCode: live.filter((e) => !e.code).length,
      inMasterOnly: live.filter((e) => e.inMaster).length,
      listOnly: live.filter((e) => !e.inMaster).length,
      blockingIssues: issues.filter((i) => i.blocking).length,
      allRowsAccounted: sourceRows === accounted,
    },
  };
}

const kindWord = (k: SheetKind) => ({ master: "master list", list: "test list", done: "done list", exclude: "exclusion list", info: "extra-details sheet", ignore: "ignored sheet" })[k];
const FIELD_LABEL: Partial<Record<FieldRole, string>> = {
  agency: "Contractor", department: "Department", designation: "Designation", dob: "Date of birth", doj: "Date of joining",
  gender: "Gender", bloodGroup: "Blood group", phone: "Phone", plant: "Plant", shift: "Shift", age: "Age", employeeType: "Employee type",
};
