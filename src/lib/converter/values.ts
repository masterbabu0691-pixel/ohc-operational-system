// src/lib/converter/values.ts
// CONVERTER v2 (owner 03-12-2026): what a cell in a test column means. Pure, unit-tested.
// The word lists are defaults; Super Admin edits them in Lists & Content (converter rules).

export type ServiceState = "REQUIRED" | "NOT_REQUIRED" | "COMPLETED" | "UNKNOWN";

export type ValueWords = {
  /** Means "this person gets the test". */
  positive: string[];
  /** Means "not for this person". A cell starting with "NO " / "NOT " (e.g. "NO X-RAY") is also negative. */
  negative: string[];
  /** Means "already done – skip". */
  done: string[];
  /** Means "still to do" (treated as REQUIRED). */
  pending: string[];
};

export const DEFAULT_VALUE_WORDS: ValueWords = {
  positive: ["Y", "YES", "TRUE", "1", "REQUIRED", "REQ", "✓", "✔", "TICK", "OK"],
  negative: ["N", "NO", "FALSE", "0", "NOT REQUIRED", "NOT REQ", "NONE", "NIL", "NA", "N/A", "-", "--", "NO NEED", "NOT APPLICABLE"],
  done: ["DONE", "COMPLETED", "COMPLETE", "ALREADY DONE", "DONE ALREADY"],
  pending: ["PENDING", "TO DO", "TODO", "DUE"],
};

const clean = (s: unknown) =>
  String(s ?? "")
    .toUpperCase()
    .replace(/[.]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Meaning of one cell for one test column.
 * blank -> null (the cell says nothing); the test's own name ("X-RAY" in the X-RAY column) -> REQUIRED;
 * any other text -> UNKNOWN (shown for review, never assigned silently).
 */
export function cellState(value: unknown, words: ValueWords, namesTest: (text: string) => boolean): ServiceState | null {
  const s = clean(value);
  if (!s) return null;
  const has = (list: string[]) => list.some((w) => clean(w) === s);
  if (has(words.done)) return "COMPLETED";
  if (has(words.negative) || /^(NO|NOT)\b/.test(s)) return "NOT_REQUIRED";
  if (has(words.positive) || has(words.pending)) return "REQUIRED";
  if (namesTest(s)) return "REQUIRED";
  return "UNKNOWN";
}

/** Status column of a test list ("DONE" = already done). Blank = the list's own instruction (REQUIRED). */
export function listStatusState(value: unknown, words: ValueWords): ServiceState {
  const s = clean(value);
  if (!s) return "REQUIRED";
  if (words.done.some((w) => clean(w) === s)) return "COMPLETED";
  if (words.negative.some((w) => clean(w) === s) || /^(NO|NOT)\b/.test(s)) return "NOT_REQUIRED";
  if (words.positive.some((w) => clean(w) === s) || words.pending.some((w) => clean(w) === s)) return "REQUIRED";
  return "UNKNOWN";
}

/** Combined cell ("X-RAY+PFT", "AUDIOMETRY / NO X-RAY") -> state per test. Parts naming no known test are returned. */
export function combinedStates(
  value: unknown,
  words: ValueWords,
  testsIn: (text: string) => string[]
): { states: Record<string, ServiceState>; unknownParts: string[] } {
  const states: Record<string, ServiceState> = {};
  const unknownParts: string[] = [];
  const s = clean(value);
  if (!s) return { states, unknownParts };
  for (const raw of s.split(/[+/&,;]| AND /)) {
    const part = raw.trim();
    if (!part) continue;
    const negative = /^(NO|NOT)\b/.test(part);
    const done = /\b(DONE|COMPLETED?)\b/.test(part);
    const ids = testsIn(part.replace(/^(NO|NOT)\b/, "").replace(/\b(DONE|COMPLETED?)\b/, ""));
    if (!ids.length) {
      if (!words.negative.some((w) => clean(w) === part)) unknownParts.push(part);
      continue;
    }
    for (const id of ids) states[id] = done ? "COMPLETED" : negative ? "NOT_REQUIRED" : "REQUIRED";
  }
  return { states, unknownParts };
}
