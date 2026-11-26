// src/lib/validity.ts
// Fitness certificate validity (client demand 26-11-2026):
//  - client default months (set at onboarding), optional per-employee months (pre-registration
//    Excel "Validity (months)" or reception);
//  - counted from the MEDICAL EXAMINATION DATE (the day the employee was examined at the camp);
//  - valid till = examination date + months - 1 day (e.g. 26-11-2026 + 6 months -> 25-05-2027).
// Dates are India dates (Asia/Kolkata) as YYYY-MM-DD.

export const VALIDITY_MIN_MONTHS = 1;
export const VALIDITY_MAX_MONTHS = 60;

/** Parses a months value; blank -> null (use the client default); invalid -> throws a readable message. */
export function parseValidityMonths(raw: unknown): number | null {
  const s = raw === null || raw === undefined ? "" : String(raw).trim();
  if (!s) return null;
  const n = Number(s);
  if (!Number.isInteger(n) || n < VALIDITY_MIN_MONTHS || n > VALIDITY_MAX_MONTHS) {
    throw new Error(`Validity must be a whole number of months between ${VALIDITY_MIN_MONTHS} and ${VALIDITY_MAX_MONTHS} (got "${s}").`);
  }
  return n;
}

/** The India calendar date of a moment, as YYYY-MM-DD. */
export function indiaDate(d: Date | string | number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(d));
}

/** Examination date + months - 1 day. Month ends are clamped (31-01 + 1 month -> 28/29-02, minus 1 day). */
export function validTill(examinationDate: string, months: number): string {
  const [y, m, d] = examinationDate.split("-").map(Number);
  const targetMonth = m - 1 + months;
  const ty = y + Math.floor(targetMonth / 12);
  const tm = ((targetMonth % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  const end = new Date(Date.UTC(ty, tm, Math.min(d, lastDay)));
  end.setUTCDate(end.getUTCDate() - 1);
  return end.toISOString().slice(0, 10);
}

/** DD-MM-YYYY for printing. */
export const printDate = (iso: string | null | undefined) => (iso ? iso.split("-").reverse().join("-") : "");
