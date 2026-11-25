// src/lib/persons.ts
// Pure helpers for person identity: normalisation and "possible same person" scoring.
// Matching only ever SUGGESTS; Vyora staff confirm. Nothing is merged automatically.

/** Uppercase letters only, single spaces. Must match the SQL used in migration 0002. */
export function normalizeName(name: string | null | undefined): string {
  return String(name ?? "")
    .toUpperCase()
    .replace(/[^A-Z]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Last 10 digits of a phone number, or null if fewer than 10 digits. */
export function phoneKey(phone: string | null | undefined): string | null {
  const digits = String(phone ?? "").replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : null;
}

function tokens(name: string | null | undefined): string[] {
  return normalizeName(name).split(" ").filter((t) => t.length >= 2);
}

/** Share of the shorter name's tokens found in the other name (order-independent). */
export function nameOverlap(a: string | null | undefined, b: string | null | undefined): number {
  const ta = tokens(a);
  const tb = new Set(tokens(b));
  if (ta.length === 0 || tb.size === 0) return 0;
  const [short, long] = ta.length <= tb.size ? [ta, tb] : [Array.from(tb), new Set(ta)];
  const hits = short.filter((t) => long.has(t)).length;
  return hits / short.length;
}

/**
 * Whether two names can plausibly belong to the same employee record (used for the
 * per-client Emp Code rule). Tolerates order changes, initials and extra middle names.
 */
export function namesCompatible(a: string | null | undefined, b: string | null | undefined): boolean {
  if (normalizeName(a) === normalizeName(b)) return true;
  return nameOverlap(a, b) >= 0.5;
}

export interface MatchInput {
  fullName: string;
  dob?: string | null;
  gender?: string | null;
  phone?: string | null;
}

export interface MatchScore {
  score: number;
  reasons: string[];
}

export const MATCH_SUGGEST_THRESHOLD = 60;

export function scoreMatch(a: MatchInput, b: MatchInput): MatchScore {
  let score = 0;
  const reasons: string[] = [];
  const pa = phoneKey(a.phone);
  const pb = phoneKey(b.phone);
  if (pa && pb && pa === pb) {
    score += 60;
    reasons.push("Same mobile number");
  }
  if (a.dob && b.dob && a.dob === b.dob) {
    score += 30;
    reasons.push("Same date of birth");
  }
  if (normalizeName(a.fullName) === normalizeName(b.fullName)) {
    score += 40;
    reasons.push("Same name");
  } else {
    const overlap = nameOverlap(a.fullName, b.fullName);
    if (overlap >= 0.6) {
      score += 25;
      reasons.push("Similar name");
    }
  }
  const ga = String(a.gender ?? "").toUpperCase();
  const gb = String(b.gender ?? "").toUpperCase();
  if (ga && gb && ga !== gb) {
    score -= 50;
    reasons.push("Different gender");
  }
  return { score, reasons };
}

/** Shows only the last 4 digits of a phone number. */
export function maskPhone(phone: string | null | undefined): string | null {
  const key = phoneKey(phone);
  return key ? `******${key.slice(-4)}` : null;
}
