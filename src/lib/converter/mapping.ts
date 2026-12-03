// src/lib/converter/mapping.ts
// CONVERTER v2: SUGGESTIONS for what each sheet and column means. Staff confirm every suggestion on screen;
// nothing here is final. No row-count rules (owner spec 03-12-2026).

export type FieldRole =
  | "empCode" | "fullName" | "firstName" | "middleName" | "lastName" | "fatherName"
  | "dob" | "age" | "gender" | "bloodGroup" | "phone" | "department" | "designation" | "doj"
  | "agency" | "employeeType" | "plant" | "shift" | "validity" | "remarks";
export type ColumnRole = FieldRole | "test" | "testsCombined" | "testStatus" | "keep" | "ignore";

export type SheetKind =
  | "master"   // employee list (everyone on it gets the regular check-up; may also carry test columns)
  | "list"     // people who ALSO get the list's tests (X-ray list, PFT list …)
  | "done"     // people whose listed tests are already done -> skip those tests
  | "exclude"  // people NOT to be examined in this camp
  | "info"     // extra details only (phone, shift …) for people already on a master / list
  | "ignore";

export const normHeader = (s: unknown) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Header patterns (on letters/digits only). Order matters: first match wins. */
export const HEADER_PATTERNS: [FieldRole, RegExp][] = [
  ["fatherName", /FATHER|HUSBAND|GUARDIAN/],
  ["employeeType", /^(EMP|EMPLOYEE|EMPLOYMENT|STAFF)?(TYPE|CATEGORY|CAT)$|TYPEOFEMP/],
  ["agency", /CONTRACTOR|^CONTRACT(NAME|FIRM|AGENCY)?$|AGENCY|VENDOR|SUPPLIER|FIRM/],
  ["empCode", /^(EMP|EMPLOYEE|STAFF|WORKER|PERSONNEL|PERS)?(CODE|NO|NUMBER|NUM|ID)$|^TICKET|^TOKEN|^ECODE|^EMPCODE|^EMPID|^PAYROLL|^PERNR/],
  ["firstName", /^FIRSTNAME$|^FNAME$|^GIVENNAME$/],
  ["middleName", /^MIDDLENAME$|^MNAME$/],
  ["lastName", /^LASTNAME$|^SURNAME$|^LNAME$/],
  ["fullName", /^(EMP|EMPLOYEE|FULL|WORKER|STAFF|CANDIDATE|PATIENT)?NAME$|^NAMEOF/],
  ["department", /^DEP|^DEPT|DEPARTMENT|SECTION/],
  ["designation", /DESIG|POSITION|TRADE|GRADE/],
  ["dob", /^DOB$|BIRTH|DATEOFB/],
  ["doj", /^DOJ$|JOIN|DATEOFJ/],
  ["age", /^AGE(INYEARS|YRS|YEARS)?$/],
  ["gender", /^GENDER$|^SEX$|^MF$/],
  ["bloodGroup", /BLOOD|^BG$|^BGNAME$/],
  ["phone", /MOBILE|PHONE|CONTACTNO|CELL/],
  ["plant", /PLANT|LOCATION|^UNIT|SITE|WORKPLACE/],
  ["shift", /^SHIFT/],
  ["validity", /VALID/],
  ["remarks", /REMARK|COMMENT|^NOTES?$/],
];

const SERIAL = /^(SR|SRNO|SNO|SLNO|SERIAL|SERIALNO|NO|SRNUMBER|SN)$/;

export type ColumnSuggestion = { role: ColumnRole; testIds?: string[]; sure: boolean };

/**
 * Suggest a column's meaning. `testsIn` names the catalogue tests in a text (whole words only).
 * `statusLike` = the cell only says DONE / Y / blank (a status column of a test list).
 */
export function suggestColumn(
  header: string,
  samples: unknown[],
  testsIn: (text: string) => string[],
  statusLike: (v: unknown) => boolean
): ColumnSuggestion {
  const h = normHeader(header);
  if (!h) return { role: "ignore", sure: false };
  if (SERIAL.test(h)) return { role: "ignore", sure: true };
  for (const [role, re] of HEADER_PATTERNS) if (re.test(h)) return { role, sure: true };
  const named = testsIn(header);
  if (named.length) {
    const values = samples.map((v) => String(v ?? "").trim()).filter(Boolean);
    if (values.length && values.every(statusLike) && values.some((v) => /DONE|COMPLET/i.test(v))) return { role: "testStatus", testIds: named, sure: false };
    const multi = values.some((v) => testsIn(v).length > 1 || /[+/,&]/.test(v));
    if (named.length > 1 || multi) return { role: "testsCombined", sure: false };
    return { role: "test", testIds: named, sure: true };
  }
  return { role: "keep", sure: false };
}

/**
 * Suggest a sheet's kind and the tests of a list. Sheet name, title rows and file name may name tests
 * ("EMPLOYEES X-RAY+PFT LIST") – only a suggestion: staff must confirm the list and its tests.
 */
export function suggestSheet(input: {
  fileName: string;
  sheetName: string;
  titleText: string;
  columns: ColumnSuggestion[];
  testsIn: (text: string) => string[];
}): { kind: SheetKind; listTestIds: string[]; sure: false } {
  const hasTestColumns = input.columns.some((c) => c.role === "test" || c.role === "testsCombined");
  const hasStatus = input.columns.some((c) => c.role === "testStatus");
  const fromNames = [input.sheetName, input.titleText, input.fileName.replace(/\.(xlsx?|xlsm|csv)$/i, "")].map((t) => input.testsIn(t)).find((x) => x.length) ?? [];
  const statusTests = input.columns.filter((c) => c.role === "testStatus").flatMap((c) => c.testIds ?? []);
  const listTestIds = Array.from(new Set(statusTests.length ? statusTests : fromNames));
  const kind: SheetKind = (hasStatus || (!hasTestColumns && listTestIds.length > 0)) ? "list" : "master";
  return { kind, listTestIds: kind === "list" ? listTestIds : [], sure: false };
}
