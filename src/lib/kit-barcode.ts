// src/lib/kit-barcode.ts
// Lab kit barcode check at phlebotomy (owner 09-12-2026). In a busy camp the scanner sometimes reads the wrong
// code (the UHID on the slip, the employee ID card, a 12-digit number on the box …). Only a real kit number is
// accepted, so a wrong scan is stopped BEFORE blood is drawn. Pure (no database, no browser).

export const KIT_FORMATS = ["ANY", "NINE_DIGITS"] as const;
export type KitFormat = (typeof KIT_FORMATS)[number];
export const KIT_FORMAT_LABELS: Record<KitFormat, string> = {
  NINE_DIGITS: "9 digits (tube stickers may end with one letter, e.g. 397518453F)",
  ANY: "Any format – letters and / or digits, 4–30 (default; UHID and employee code are still refused)",
};

export type KitCheck = { ok: true; code: string; main: string } | { ok: false; error: string };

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
export function checkKitBarcode(raw: string | null | undefined, person: { uhid?: string | null; empCode?: string | null } = {}, format: KitFormat = "ANY"): KitCheck {
  const code = cleanKit(raw);
  if (!code) return { ok: false, error: "Scan or enter the kit barcode." };
  if (/^VYOHC/.test(code) || (person.uhid && bare(code) === bare(person.uhid)))
    return { ok: false, error: `"${code}" is the person's UHID, not a lab kit. Scan the barcode on the kit / tube.` };
  if (person.empCode && bare(code) === bare(person.empCode))
    return { ok: false, error: `"${code}" is the employee code, not a lab kit. Scan the barcode on the kit / tube.` };
  if (format === "NINE_DIGITS") {
    if (!/^\d{9}[A-Z]?$/.test(code)) {
      const digits = code.replace(/\D/g, "").length;
      const why = /^\d+$/.test(code) ? `it has ${digits} digits` : "it is not a kit number";
      return { ok: false, error: `"${code}" is not a lab kit barcode (${why}; a kit has 9 digits). Scan the kit again.` };
    }
  } else if (!/^[A-Z0-9][A-Z0-9\-/.]{3,29}$/.test(code)) {
    return { ok: false, error: `"${code}" does not look like a kit barcode (4–30 letters / digits).` };
  }
  return { ok: true, code, main: kitMain(code) };
}
