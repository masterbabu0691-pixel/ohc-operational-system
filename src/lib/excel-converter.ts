// src/lib/excel-converter.ts
// EXCEL CONVERTER (owner 02-12-2026): every client sends different files – a main employee list, separate test
// lists (X-ray, PFT, audiometry …), sheets per place. This turns them into ONE Vyora standard sheet per place,
// which staff check in Excel and then import. Pure logic (runs in the browser – client files are never uploaded).

// ---------------------------------------------------------------- types
export type FieldRole =
  | "empCode" | "fullName" | "agency" | "department" | "designation" | "dob" | "age" | "gender" | "bloodGroup"
  | "phone" | "plant" | "shift" | "doj" | "validity"
  | "test"        // one column = one test (value = Y / test name / blank)
  | "testsCombined" // one column listing tests ("X-RAY+PFT", "AUDIOMETRY")
  | "testStatus"  // in a test list: "DONE" = already done -> skip
  | "keep"        // unknown column kept as extra detail
  | "ignore";

export type ColumnMap = { header: string; role: FieldRole; testIds?: string[] };
export type SheetKind = "main" | "testList" | "ignore";
export type SheetPlan = { file: string; sheet: string; kind: SheetKind; place: string; testIds: string[]; columns: ColumnMap[] };
export type TestDef = { id: string; name: string; code: string; words: string[] };
export type ParsedSheet = { file: string; sheet: string; headerRow: number; headers: string[]; rows: unknown[][] };

export const STANDARD_FIELDS: { role: FieldRole; label: string }[] = [
  { role: "empCode", label: "Emp Code" },
  { role: "fullName", label: "Full Name" },
  { role: "agency", label: "Agency" },
  { role: "department", label: "Department" },
  { role: "designation", label: "Designation" },
  { role: "dob", label: "DOB" },
  { role: "age", label: "Age" },
  { role: "gender", label: "Gender" },
  { role: "bloodGroup", label: "Blood Group" },
  { role: "phone", label: "Phone" },
  { role: "plant", label: "Plant / Location" },
  { role: "shift", label: "Shift" },
  { role: "doj", label: "DOJ" },
  { role: "validity", label: "Validity (months)" },
];

// ---------------------------------------------------------------- helpers
export const norm = (s: unknown) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9+/&]/g, "");
const words = (s: unknown) => String(s ?? "").toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);

/** Default words for common tests (Super Admin can add more; matched on letters/digits only). */
export const DEFAULT_TEST_WORDS: Record<string, string[]> = {
  CHEST_XRAY: ["XRAY", "X-RAY", "CHESTXRAY", "CXR", "CHESTX-RAY"],
  SPIROMETRY_PFT: ["PFT", "SPIRO", "SPIROMETRY", "LUNGFUNCTION"],
  AUDIOMETRY: ["AUDIO", "AUDIOMETRY", "PTA", "HEARING"],
  ECG: ["ECG", "EKG"],
  PFR: ["PFR", "PEFR", "PEAKFLOW"],
  ZINC: ["ZINC", "SZINC", "S-ZINC", "SERUMZINC", "SERUMZINCTEST"],
  VISION_SCREENING: ["VISION", "EYE", "EYETEST"],
};

/** Test words for a catalogue test: its name, code, defaults for its desk, and extra words (client / Super Admin). */
export function testWordsFor(t: { name: string; code: string; station?: string }, extra: string[] = []): string[] {
  const base = [t.name, t.code, t.code.replace(/^SRV_/, "")];
  // the test's own code / name decides first (PFR and PFT share a desk but are different tests), then its desk
  const entries = Object.entries(DEFAULT_TEST_WORDS);
  const byKey =
    entries.find(([k]) => norm(t.code).replace(/^SRV/, "") === norm(k) || norm(t.code).includes(norm(k))) ??
    // whole words of the test name only ("PTA" must not match inside "SGPT ALT")
    entries.find(([, w]) => w.some((x) => words(t.name).includes(norm(x)) || norm(t.name) === norm(x))) ??
    entries.find(([k]) => k === t.station);
  return Array.from(new Set([...base, ...(byKey?.[1] ?? []), ...extra].map(norm).filter((w) => w.length >= 2)));
}

/** Tests named in a text: "X-RAY+PFT", "S-ZINC", "X-RAY & PFT", "AUDIOMETRY". */
export function testsInText(text: unknown, tests: TestDef[]): string[] {
  const raw = String(text ?? "").toUpperCase().split(/[+/&,;]| AND /).filter((x) => norm(x));
  const out = new Set<string>();
  for (const r of raw) {
    const p = norm(r);
    // whole words and runs of up to 4 words ("X RAY" -> XRAY, "SITE EMPLOYEES X-RAY PFT LIST" -> XRAY, PFT);
    // a long word (5+ letters) may also sit inside ("SERUMZINCTEST" contains "SERUMZINC"). Short words never match
    // inside other words ("PTA" is not in "SGPT ALT").
    const tok = words(r);
    const grams = new Set<string>([p]);
    for (let i = 0; i < tok.length; i++) for (let n = 1; n <= 4 && i + n <= tok.length; n++) grams.add(tok.slice(i, i + n).join(""));
    for (const t of tests) if (t.words.some((w) => grams.has(w) || (w.length >= 5 && p.includes(w)))) out.add(t.id);
  }
  return Array.from(out);
}

const HEADER_WORDS: [FieldRole, RegExp][] = [
  ["empCode", /^(EMP|EMPLOYEE|STAFF|WORKER)?(CODE|NO|NUMBER|ID)$|^TOKEN|^EMPCODE|^ECODE|^PAYROLL/],
  ["fullName", /^(EMP|EMPLOYEE|FULL|WORKER|STAFF)?NAME$|^NAMEOF/],
  ["agency", /CONTRACT|AGENCY|VENDOR|SUPPLIER|COMPANYNAME|FIRM/],
  ["department", /^DEP|^DEPT|DEPARTMENT|SECTION/],
  ["designation", /DESIG|POSITION|ROLE|TRADE|GRADE/],
  ["dob", /^DOB$|BIRTH|DATEOFB/],
  ["doj", /^DOJ$|JOIN|DATEOFJ/],
  ["age", /^AGE/],
  ["gender", /^GENDER|^SEX$/],
  ["bloodGroup", /BLOOD|^BG|BGNAME/],
  ["phone", /MOBILE|PHONE|CONTACT|CELL/],
  ["plant", /PLANT|LOCATION|UNIT|SITE|WORKPLACE/],
  ["shift", /^SHIFT/],
  ["validity", /VALID/],
];

/** Guess what a column is: a standard field, a test column, a combined tests column, or keep it. */
export function guessColumn(header: string, sample: unknown[], tests: TestDef[], kind: SheetKind): ColumnMap {
  const h = norm(header);
  if (!h || /^SR|^SNO$|^SLNO|^SERIAL|^NO$/.test(h)) return { header, role: "ignore" };
  for (const [role, re] of HEADER_WORDS) if (re.test(h)) return { header, role };
  const named = testsInText(header, tests);
  const values = sample.map((v) => String(v ?? "").trim()).filter(Boolean);
  if (named.length) {
    if (kind === "testList" && values.length && values.every((v) => /^(DONE|COMPLETED|YES|Y|OK)$/i.test(v))) return { header, role: "testStatus", testIds: named };
    // header names several tests ("X-RAY+PFT/AUDIOMETRY/S-ZINC") and cells name tests -> combined column
    const valueTests = new Set(values.flatMap((v) => testsInText(v, tests)));
    if (named.length > 1 && valueTests.size > 0 && !header.includes("+")) return { header, role: "testsCombined" };
    if (named.length > 1 && header.includes("/")) return { header, role: "testsCombined" };
    return { header, role: "test", testIds: named };
  }
  return { header, role: "keep" };
}

/** Guess a sheet: a test list (sheet / file name names tests and there is no test column) or the main list. */
export function guessSheet(p: ParsedSheet, tests: TestDef[]): SheetPlan {
  const nameTests = testsInText(`${p.sheet}`, tests);
  const fileTests = testsInText(p.file.replace(/\.(xlsx?|csv)$/i, "").replace(/EMPLOYEES?|LIST|DEC|MEDICAL|CONTRACT/gi, " "), tests);
  const looksList = (nameTests.length > 0 || fileTests.length > 0) && p.rows.length < 400;
  const kind: SheetKind = looksList ? "testList" : "main";
  const sample = (i: number) => p.rows.slice(0, 200).map((r) => r[i]);
  const columns = p.headers.map((h, i) => guessColumn(h, sample(i), tests, kind));
  const listTests = nameTests.length ? nameTests : fileTests;
  return { file: p.file, sheet: p.sheet, kind, place: guessPlace(p.file), testIds: kind === "testList" ? listTests : [], columns };
}

/** Place / camp name from the file name (first word, e.g. "ATL CONTRACT MEDICAL…" -> "ATL"). */
export function guessPlace(file: string): string {
  const w = words(file.replace(/\.(xlsx?|csv)$/i, "")).filter((x) => !/^(EMPLOYEES?|CONTRACT|CONT|MEDICAL|LIST|DEC|DECEMBER|X|RAY|XRAY|PFT|AUDIO|AUDIOMETRY|\d+)$/.test(x));
  return w[0] ?? "Camp";
}

/** Heading row: first of the first 10 rows with ≥ 3 text cells that are not just numbers. */
export function findHeaderRow(rows: unknown[][]): number {
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const textCells = (rows[i] ?? []).filter((c) => typeof c === "string" && c.trim() && !/^\d+([.,]\d+)?$/.test(c.trim()));
    if (textCells.length >= 3) return i;
  }
  return 0;
}

// ---------------------------------------------------------------- building the standard sheet
export type StdRow = {
  fields: Partial<Record<FieldRole, string>>;
  tests: Set<string>;
  skipped: Set<string>;
  extra: Record<string, string>;
  notes: string[];
  sources: string[];
};

const key = (code: string) => norm(code).replace(/^0+/, "");
const nameKey = (n: string) => words(n).sort().join(" ");

/** Merges all sheets of one place into standard rows. */
export function buildPlace(plans: SheetPlan[], sheets: ParsedSheet[], tests: TestDef[], place: string): StdRow[] {
  const out: StdRow[] = [];
  const byCode = new Map<string, StdRow>();
  const byName = new Map<string, StdRow[]>();
  const index = (r: StdRow) => {
    if (r.fields.empCode) byCode.set(key(r.fields.empCode), r);
    if (r.fields.fullName) byName.set(nameKey(r.fields.fullName), [...(byName.get(nameKey(r.fields.fullName)) ?? []), r]);
  };
  const testName = (id: string) => tests.find((t) => t.id === id)?.name ?? id;
  const ordered = plans.filter((p) => p.place === place && p.kind !== "ignore").sort((a, b) => (a.kind === "main" ? -1 : 1) - (b.kind === "main" ? -1 : 1));

  for (const plan of ordered) {
    const sheet = sheets.find((s) => s.file === plan.file && s.sheet === plan.sheet);
    if (!sheet) continue;
    const seen = new Set<string>();
    for (const raw of sheet.rows) {
      const f: Partial<Record<FieldRole, string>> = {};
      const extra: Record<string, string> = {};
      const rowTests = new Set<string>(plan.kind === "testList" ? plan.testIds : []);
      const done = new Set<string>();
      plan.columns.forEach((col, i) => {
        const v = raw[i];
        const s = v === null || v === undefined ? "" : String(v).trim();
        if (!s) return;
        if (col.role === "test") {
          if (!/^(N|NO|0|-|NA|NIL)$/i.test(s)) (col.testIds ?? []).forEach((t) => rowTests.add(t));
        } else if (col.role === "testsCombined") testsInText(s, tests).forEach((t) => rowTests.add(t));
        else if (col.role === "testStatus") {
          if (/^(DONE|COMPLETED|YES|Y|OK)$/i.test(s)) (col.testIds?.length ? col.testIds : plan.testIds).forEach((t) => done.add(t));
        } else if (col.role === "keep") extra[col.header] = s;
        else if (col.role !== "ignore") f[col.role] = typeof v === "number" ? String(v) : s;
      });
      if (!f.empCode && !f.fullName) continue;
      const k = f.empCode ? key(f.empCode) : `N:${nameKey(f.fullName ?? "")}`;
      if (seen.has(k)) {
        const prev = f.empCode ? byCode.get(key(f.empCode)) : undefined;
        if (prev && !prev.notes.includes(`Appears twice in ${plan.file}`)) prev.notes.push(`Appears twice in ${plan.file}`);
        continue;
      }
      seen.add(k);

      // find the same person from an earlier sheet: code first, then name
      let row = f.empCode ? byCode.get(key(f.empCode)) : undefined;
      let byNameOnly = false;
      if (!row && f.fullName) {
        // by name only between DIFFERENT files/sheets (two people in one list may share a name)
        const here = `${plan.file}|${plan.sheet}`;
        const cands = (byName.get(nameKey(f.fullName)) ?? []).filter((c) => !c.sources.some((x) => x === here));
        if (cands.length === 1) { row = cands[0]; byNameOnly = true; }
        else if (cands.length > 1) {
          // several people with this name: never guess
        }
      }
      if (row) {
        for (const [r, v] of Object.entries(f) as [FieldRole, string][]) if (!row.fields[r]) row.fields[r] = v;
        Object.assign(row.extra, extra);
        if (byNameOnly) row.notes.push(`Matched by name only with ${plan.file} – please check`);
      } else {
        row = { fields: { ...f }, tests: new Set(), skipped: new Set(), extra, notes: [], sources: [] };
        if (plan.kind === "testList") row.notes.push(`Only in test list (${plan.file}) – full medical + listed tests`);
        out.push(row);
        index(row);
      }
      row.sources.push(`${plan.file}|${plan.sheet}`);
      for (const t of rowTests) {
        if (done.has(t)) {
          row.skipped.add(t);
          row.notes.push(`${testName(t)} already done (DONE) – not planned`);
        } else row.tests.add(t);
      }
    }
  }
  for (const r of out) {
    for (const t of r.skipped) r.tests.delete(t);
    if (!r.fields.gender || /^(N|NA|-)$/i.test(r.fields.gender)) {
      r.fields.gender = "";
      r.notes.push("Gender missing – fill here or at reception");
    }
    if (!r.fields.empCode) r.notes.push("No employee code");
    r.notes = Array.from(new Set(r.notes));
  }
  return out;
}

/** The standard sheet rows (array of arrays) for Excel: fixed fields, one Y column per test, extras, Check note. */
export function standardSheet(rows: StdRow[], tests: TestDef[], fields: { role: FieldRole; label: string }[] = STANDARD_FIELDS) {
  const usedTests = tests.filter((t) => rows.some((r) => r.tests.has(t.id)));
  const extraCols = Array.from(new Set(rows.flatMap((r) => Object.keys(r.extra))));
  const head = [...fields.map((f) => f.label), ...usedTests.map((t) => t.name), ...extraCols, "Check note"];
  const body = rows.map((r) => [
    ...fields.map((f) => r.fields[f.role] ?? ""),
    ...usedTests.map((t) => (r.tests.has(t.id) ? "Y" : "")),
    ...extraCols.map((c) => r.extra[c] ?? ""),
    r.notes.join("; "),
  ]);
  return { head, body, usedTests };
}
