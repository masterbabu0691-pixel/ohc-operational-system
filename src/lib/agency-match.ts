// src/lib/agency-match.ts
// Agency / contractor names typed at reception (owner 07-12-2026): one company must not end up as three agencies
// ("Amar Engg. Co", "AMAR ENGINEERING CO", "Amar Engineering Company"). Pure helpers; no database.

/** Words that do not tell two agencies apart. */
const NOISE = new Set(["MS", "M", "S", "THE", "PVT", "PRIVATE", "LTD", "LIMITED", "LLP", "CO", "COMPANY", "CORP", "CORPORATION", "INC", "AND", "N", "OF"]);
/** Common short forms written both ways. */
const SAME: Record<string, string> = {
  ENGG: "ENGINEERING", ENGINEERS: "ENGINEERING", ENGINEER: "ENGINEERING", ENG: "ENGINEERING",
  ENT: "ENTERPRISE", ENTERPRISES: "ENTERPRISE", SERVICE: "SERVICES", SERV: "SERVICES", SVCS: "SERVICES",
  CONST: "CONSTRUCTION", CONSTRUCTIONS: "CONSTRUCTION", CONTRACTORS: "CONTRACTOR", CONTRACTS: "CONTRACTOR",
  INDS: "INDUSTRIES", IND: "INDUSTRIES", INDUSTRY: "INDUSTRIES", TECH: "TECHNOLOGIES", TECHNOLOGY: "TECHNOLOGIES",
  SOL: "SOLUTIONS", SOLUTION: "SOLUTIONS", MFG: "MANUFACTURING", TRANS: "TRANSPORT", BROS: "BROTHERS",
};

/** Comparison key: capitals, no punctuation, no noise words, short forms written out. */
export function agencyKey(name: string): string {
  return String(name ?? "")
    .toUpperCase()
    .replace(/&/g, " AND ")
    .replace(/[^A-Z0-9]+/g, " ")
    .split(" ")
    .filter((w) => w && !NOISE.has(w))
    .map((w) => SAME[w] ?? w)
    .join(" ");
}

function distance(a: string, b: string): number {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const keep = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = keep;
    }
  }
  return prev[b.length];
}

export interface AgencyLike {
  id: string;
  name: string;
}

/**
 * Existing agencies that look like the typed name: same key (exact), or one contains the other, or a small typo.
 * `exact` = same agency for sure (reception should use it instead of adding a new one).
 */
export function similarAgencies<T extends AgencyLike>(typed: string, list: T[]): { exact: T | null; similar: T[] } {
  const k = agencyKey(typed);
  if (!k) return { exact: null, similar: [] };
  const flat = k.replace(/ /g, "");
  let exact: T | null = null;
  const similar: T[] = [];
  for (const a of list) {
    const ak = agencyKey(a.name);
    if (!ak) continue;
    const af = ak.replace(/ /g, "");
    if (af === flat) {
      exact ??= a;
      continue;
    }
    const contains = Math.min(af.length, flat.length) >= 4 && (af.includes(flat) || flat.includes(af));
    const firstWord = k.split(" ")[0].length >= 4 && k.split(" ")[0] === ak.split(" ")[0];
    const typo = Math.min(af.length, flat.length) >= 6 && distance(af, flat) <= (Math.max(af.length, flat.length) >= 12 ? 2 : 1);
    if (contains || firstWord || typo) similar.push(a);
  }
  return { exact, similar };
}
