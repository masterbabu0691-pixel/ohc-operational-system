// src/lib/report-match.ts
// Smart Report Automation (owner 08-12-2026): which person of the camp does an uploaded report belong to?
// Deterministic and explainable – never AI, never a guess (spec rules A–E):
//  A/B/C  kit barcode, UHID or employee code found AND the printed name fits  → SURE (may be approved in bulk)
//         an identifier found but the name does not fit                       → CONFLICT (blocked)
//         identifiers of two different people in one file                    → CONFLICT (blocked)
//         identifier found, name not readable                                 → CHECK (staff confirm)
//  D      name only (file name or report text)                                → CHECK (staff confirm), never automatic
//         several people with the same name                                   → SAME_NAME (staff choose)
//  9      a camp kit-like number that is saved for nobody                     → UNREGISTERED_BARCODE (never rebuilt from the name)
// Pure: no database, no browser. Used by the bulk report screens and the tests.

export type MatchStatus = "SURE" | "CHECK" | "SAME_NAME" | "CONFLICT" | "UNREGISTERED_BARCODE" | "NOT_FOUND";

export interface MatchCandidate {
  id: string;
  code: string | null;
  name: string;
  uhid?: string | null;
  kit?: string | null;
}

export interface MatchResult {
  status: MatchStatus;
  employeeId: string | null;
  /** How it was matched, e.g. "kit barcode + employee code + name". */
  rule: string;
  /** Why it is not SURE (shown to staff). */
  reason: string;
  /** People staff may choose from (CHECK / SAME_NAME / UNREGISTERED_BARCODE). */
  suggestions: string[];
  /** Kit-like numbers found that belong to nobody in the camp. */
  unregisteredKits: string[];
}

const NOISE = new Set([
  "XRAY", "X", "RAY", "CHEST", "PA", "VIEW", "PFT", "SPIRO", "SPIROMETRY", "AUDIO", "AUDIOMETRY", "PTA", "REPORT", "LAB", "PDF", "JPG", "JPEG", "PNG",
  "MR", "MRS", "MS", "MISS", "SHRI", "SMT", "KUMAR", "BHAI", "BEN", "TEST", "FINAL", "COPY", "SCAN", "IMG", "DOC", "M", "F", "MALE", "FEMALE", "YRS", "YEARS",
  "Y", "AGE", "SEX", "NAME", "PATIENT", "PT", "DR", "REF", "BY", "SELF", "SAMPLE", "ID", "NO", "DATE",
]);

/** Name words: capitals, letters only, without titles / report words. */
export function nameWords(s: string | null | undefined): Set<string> {
  return new Set(
    String(s ?? "")
      .toUpperCase()
      .split(/[^A-Z0-9]+/)
      // codes / numbers (ADH0096, 397518910) are never name words
      .filter((w) => w.length > 1 && !/\d/.test(w) && !NOISE.has(w))
  );
}

const flat = (s: string | null | undefined) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Does the printed name fit the person (≥ 2 shared name words, or every word of a one-word name)? null = no name to compare. */
export function nameFits(printed: string, person: string): boolean | null {
  const a = nameWords(printed), b = nameWords(person);
  if (!a.size || !b.size) return null;
  const hit = [...b].filter((w) => a.has(w)).length;
  return hit >= Math.min(2, b.size);
}

/** Is `code` a whole token in the text (so "ADH001" does not match inside "ADH0012")? */
function hasToken(text: string, token: string): boolean {
  const t = flat(token);
  if (t.length < 4) return false;
  return ` ${String(text).toUpperCase().replace(/[^A-Z0-9]+/g, " ")} `.includes(` ${t} `);
}

/**
 * Match one report to one person of the camp.
 * @param fileName the uploaded file's name
 * @param text     text read from the report (may be empty for photos / unreadable scans)
 * @param people   ONLY the people of this camp who have this test (scope = client + camp + investigation)
 * @param kitPattern numbers that look like this camp's kit barcodes (default: 9 digits)
 */
export function matchReport(fileName: string, text: string, people: MatchCandidate[], kitPattern: RegExp = /\b\d{9}\b/g): MatchResult {
  const base = fileName.replace(/\.[a-z0-9]+$/i, "");
  const all = `${base} ${text}`;
  const hay = flat(all);
  const printed = `${base} ${text.slice(0, 3000)}`;
  const empty = { suggestions: [] as string[], unregisteredKits: [] as string[] };

  // 1. identifiers (exact)
  const found = new Map<string, string[]>();
  const add = (id: string, how: string) => found.set(id, [...(found.get(id) ?? []), how]);
  for (const p of people) {
    const kit9 = String(p.kit ?? "").match(/^\d{9}/)?.[0];
    if (kit9 && hay.includes(kit9)) add(p.id, "kit barcode");
    else if (p.kit && flat(p.kit).length >= 6 && hay.includes(flat(p.kit))) add(p.id, "kit barcode");
    if (p.uhid && /^VYOHC-\d{4}-\d{6}$/.test(p.uhid) && hay.includes(flat(p.uhid))) add(p.id, "UHID");
    if (p.code && hasToken(all, p.code)) add(p.id, "employee code");
  }
  if (found.size > 1) {
    const codes = [...found.keys()].map((id) => people.find((p) => p.id === id)?.code ?? id);
    return { status: "CONFLICT", employeeId: null, rule: "identifiers", reason: `Identifiers of different people in one report (${codes.join(", ")}).`, ...empty, suggestions: [...found.keys()] };
  }
  if (found.size === 1) {
    const [id, how] = [...found][0];
    const p = people.find((x) => x.id === id)!;
    const fit = nameFits(printed, p.name);
    if (fit === false) return { status: "CONFLICT", employeeId: null, rule: how.join(" + "), reason: `The ${how[0]} belongs to ${p.code ?? p.name}, but the name on the report does not match.`, ...empty, suggestions: [id] };
    // Owner 08-12-2026: many machine files carry only the employee ID or kit number (no readable name). An exact,
    // unique identifier of a person who has this test, with no contradicting name, is verified.
    if (fit === null) return { status: "SURE", employeeId: id, rule: `${how.join(" + ")} (no name on the file)`, reason: "", ...empty };
    return { status: "SURE", employeeId: id, rule: `${how.join(" + ")} + name`, reason: "", ...empty };
  }

  // 2. no identifier: name suggestions only (never automatic)
  const words = nameWords(printed);
  const near = people
    .map((p) => {
      const n = nameWords(p.name);
      const hit = [...n].filter((w) => words.has(w)).length;
      return { p, hit, of: n.size };
    })
    .filter((x) => x.of > 0 && (x.hit >= 2 || (x.of === 1 && x.hit === 1)))
    .sort((a, b) => b.hit / b.of - a.hit / a.of || b.hit - a.hit);
  const kits = Array.from(new Set(text.match(kitPattern) ?? [])).filter((k) => !people.some((p) => String(p.kit ?? "").startsWith(k)));
  if (kits.length) {
    return { status: "UNREGISTERED_BARCODE", employeeId: null, rule: `kit ${kits[0]}`, reason: `Kit number ${kits.join(", ")} is not saved for anyone in this camp – needs laboratory reconciliation (never decided by the name).`, suggestions: near.slice(0, 5).map((x) => x.p.id), unregisteredKits: kits };
  }
  if (!near.length) return { status: "NOT_FOUND", employeeId: null, rule: "", reason: "No barcode, UHID, employee code or fitting name found.", ...empty };
  const top = near[0];
  const ties = near.filter((x) => x.hit === top.hit && x.of === top.of);
  if (ties.length > 1) return { status: "SAME_NAME", employeeId: null, rule: "name only", reason: "Several people have this name – choose the right one.", ...empty, suggestions: ties.slice(0, 6).map((x) => x.p.id) };
  // The full name fits exactly one person: pre-selected, but staff still tick (never automatic by name).
  const exact = top.hit === top.of && top.of >= 2;
  return { status: "CHECK", employeeId: top.p.id, rule: "name only", reason: exact ? "Full name fits one person – tick to confirm." : "Matched by part of the name – confirm the person.", ...empty, suggestions: near.slice(0, 5).map((x) => x.p.id) };
}

/** The radiologist / machine conclusion printed on a report (empty when not found). Never invented. */
export function reportImpression(text: string): string {
  const t = String(text ?? "").replace(/\s+/g, " ");
  const m = t.match(/(?:IMPRESSION|CONCLUSION|INTERPRETATION|OPINION|RESULT)\s*[:\-–]\s*(.{3,240}?)(?=\s(?:ADVICE|ADVISED|RECOMMEND|DR\.|DOCTOR|SIGNATURE|REPORTED BY|THANK|END OF|PAGE \d)|$)/i);
  return m ? m[1].trim() : "";
}
