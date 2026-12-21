// src/lib/kit-barcode.ts
// Lab kit barcode check at phlebotomy (owner 09-12-2026). In a busy camp the scanner sometimes reads the wrong
// code (the UHID on the slip, the employee ID card, a 12-digit number on the box …). Only a real kit number is
// accepted, so a wrong scan is stopped BEFORE blood is drawn. Pure (no database, no browser).

// Owner 21-12-2026: the Admin picks the exact length; anything else is refused ("Scan again").
export const KIT_FORMATS = ["ANY", "SEVEN_DIGITS", "EIGHT_DIGITS", "NINE_DIGITS", "TEN_DIGITS"] as const;
export type KitFormat = (typeof KIT_FORMATS)[number];
export const KIT_FORMAT_LABELS: Record<KitFormat, string> = {
  SEVEN_DIGITS: "Exactly 7 digits – anything else (tube sticker with P / F, extra digit) → Scan again",
  EIGHT_DIGITS: "Exactly 8 digits – anything else (tube sticker with P / F, extra digit) → Scan again",
  NINE_DIGITS: "Exactly 9 digits – anything else (tube sticker with P / F, extra digit) → Scan again",
  TEN_DIGITS: "Exactly 10 digits – anything else (tube sticker with P / F, extra digit) → Scan again",
  ANY: "Any format – letters and / or digits, 4–30 (default; UHID and employee code are still refused)",
};

export type KitCheck = { ok: true; code: string; main: string; trimmed?: string } | { ok: false; error: string };

/**
 * Owner 10-12-2026: some scanners add ONE extra digit at the end (a check digit). The usual kit length of a camp is
 * learnt from the kits already saved there: when at least 5 are numbers and 90 % have the same number of digits,
 * that is the camp's kit length. Null = not known yet.
 */
export function inferKitLength(kits: (string | null | undefined)[]): number | null {
  const lens = kits.map((k) => cleanKit(k).match(/^(\d+)[A-Z]?$/)?.[1]?.length ?? 0).filter((n) => n > 0);
  if (lens.length < 5) return null;
  const counts = new Map<number, number>();
  lens.forEach((n) => counts.set(n, (counts.get(n) ?? 0) + 1));
  const [best, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  return n / lens.length >= 0.9 ? best : null;
}

const DIGITS: Record<Exclude<KitFormat, "ANY">, number> = { SEVEN_DIGITS: 7, EIGHT_DIGITS: 8, NINE_DIGITS: 9, TEN_DIGITS: 10 };

/** Clean a scanned / typed kit code: capitals, no spaces (dashes are kept – some labs print them). */
export function cleanKit(raw: string | null | undefined): string {
  return String(raw ?? "").toUpperCase().replace(/\s+/g, "");
}
const bare = (v: string | null | undefined) => cleanKit(v).replace(/[^A-Z0-9]/g, "");

/** The kit's main number: the 9 digits of a lab kit (tube stickers 397518453F / 397518453P share it). */
export function kitMain(code: string | null | undefined): string {
  const c = cleanKit(code);
  return c.match(/^(\d{9})[A-Z]?$/)?.[1] ?? c;
}

/** Is this scanned code a usable kit number for this person? */
export function checkKitBarcode(
  raw: string | null | undefined,
  person: { uhid?: string | null; empCode?: string | null } = {},
  format: KitFormat = "ANY",
  campKitLength: number | null = null
): KitCheck {
  let code = cleanKit(raw);
  if (!code) return { ok: false, error: "Scan or enter the kit barcode." };
  const exact = DIGITS[format as Exclude<KitFormat, "ANY">] ?? null;
  // ANY format only: one extra digit at the end from the scanner → removed (the camp's usual kit length).
  // A fixed length (owner 21-12-2026) is strict: a longer scan is refused below ("Scan again").
  const want = exact ? null : campKitLength;
  let trimmed: string | undefined;
  if (want && code.length === want + 1 && /^\d+$/.test(code)) {
    trimmed = code.slice(-1);
    code = code.slice(0, want);
  }
  if (/^VYOHC/.test(code) || (person.uhid && bare(code) === bare(person.uhid)))
    return { ok: false, error: `"${code}" is the person's UHID, not a lab kit. Scan the barcode on the kit / tube.` };
  if (person.empCode && bare(code) === bare(person.empCode))
    return { ok: false, error: `"${code}" is the employee code, not a lab kit. Scan the barcode on the kit / tube.` };
  if (exact) {
    if (!new RegExp(`^\\d{${exact}}$`).test(code)) {
      const digits = code.replace(/\D/g, "").length;
      const why = /[A-Z]$/.test(code) && digits === exact ? `it ends with "${code.slice(-1)}" – that is a tube sticker` : /^\d+$/.test(code) ? `it has ${digits} digits` : "it is not a kit number";
      return { ok: false, error: `"${code}" is not the kit barcode (${why}; the kit has exactly ${exact} digits). SCAN AGAIN.` };
    }
  } else if (!/^[A-Z0-9][A-Z0-9\-/.]{3,29}$/.test(code)) {
    return { ok: false, error: `"${code}" does not look like a kit barcode (4–30 letters / digits).` };
  }
  return { ok: true, code, main: kitMain(code), ...(trimmed ? { trimmed } : {}) };
}
