// src/lib/import-values.ts
// Reading values as clients write them (owner 02-12-2026: every client's Excel looks different). Pure, unit-tested.

/** Date from an Excel serial number, "DD-MM-YYYY" / "DD/MM/YY" / "DD.MM.YYYY", or ISO "YYYY-MM-DD". Returns "YYYY-MM-DD" or null. */
export function parseFlexibleDate(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10);
  if (typeof v === "number" || /^\d{4,5}(\.\d+)?$/.test(String(v).trim())) {
    const n = Number(v);
    if (n < 1 || n > 80000) return null;
    // Excel day 1 = 1900-01-01 (with the historic 1900 leap-year bug: serials ≥ 60 are one day late)
    const ms = Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000;
    return new Date(ms).toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (m) {
    let y = +m[3];
    if (y < 100) y += y > (new Date().getFullYear() % 100) + 1 ? 1900 : 2000;
    return valid(y, +m[2], +m[1]);
  }
  m = s.match(/^(\d{1,2})[- ]([A-Za-z]{3})[a-z]*[- ](\d{2,4})$/);
  if (m) {
    const mon = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(m[2].toLowerCase()) + 1;
    let y = +m[3];
    if (y < 100) y += 1900 + (y <= (new Date().getFullYear() % 100) ? 100 : 0);
    return mon ? valid(y, mon, +m[1]) : null;
  }
  return null;
}

function valid(y: number, mo: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d || y < 1900 || y > 2100) return null;
  return dt.toISOString().slice(0, 10);
}

/** Age in completed years on a given day. */
export function ageFrom(dobIso: string | null, on: Date = new Date()): number | null {
  if (!dobIso) return null;
  const [y, m, d] = dobIso.split("-").map(Number);
  let a = on.getFullYear() - y;
  if (on.getMonth() + 1 < m || (on.getMonth() + 1 === m && on.getDate() < d)) a--;
  return a >= 0 && a < 120 ? a : null;
}

/** Blood group as "A+", "AB-" …; "NA", blanks and unknown text → null. Accepts "O +VE", "B-ve", "AB POS". */
export function normalizeBloodGroup(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  // 05-12-2026: words first ("B POSITIVE" lost its "VE" before and was not read), then "+ve" / "-ve"; "Rh" ignored
  const s = String(v).toUpperCase().replace(/\s+/g, "").replace(/RH/g, "").replace(/(POSITIVE|POS)$/, "+").replace(/(NEGATIVE|NEG)$/, "-").replace(/([+-])VE$/, "$1");
  const m = s.match(/^(AB|A|B|O)([+-])$/);
  return m ? `${m[1]}${m[2]}` : null;
}

/** Gender: M / F / MALE / FEMALE (any case); "N", "NA", "-", blanks and other text → null (asked at import / reception). */
export function normalizeGender(v: unknown): "MALE" | "FEMALE" | "OTHER" | null {
  const s = String(v ?? "").trim().toUpperCase();
  if (s === "M" || s === "MALE") return "MALE";
  if (s === "F" || s === "FEMALE") return "FEMALE";
  if (s === "O" || s === "OTHER" || s === "TRANSGENDER") return "OTHER";
  return null;
}

/** True for a "yes / selected" mark in a test column (Y, YES, ✓, the test's own name, 1, TRUE …). */
export function isYesMark(v: unknown): boolean {
  const s = String(v ?? "").trim().toUpperCase();
  if (!s) return false;
  return !["N", "NO", "0", "FALSE", "-", "NA", "N/A", "NIL", "NONE"].includes(s);
}
