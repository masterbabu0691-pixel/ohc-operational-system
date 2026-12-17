// src/lib/lab-handover.ts
// Hard-copy lab report handover (owner 17-12-2026). Pure helpers (no database): how a scanned code is read and
// how reports are grouped into piles (camp location → agency).
import { cleanKit, kitMain } from "@/lib/kit-barcode";

/** The codes a scan may match: the cleaned code, without a scanner check digit, and the kit's main number. */
export function scanCandidates(raw: string | null | undefined): string[] {
  const c = cleanKit(raw).replace(/[^A-Z0-9\-/.]/g, "");
  if (!c) return [];
  const out = new Set<string>([c, kitMain(c)]);
  // some scanners add ONE check digit to a 9-digit kit (10 digits read)
  if (/^\d{10}$/.test(c)) out.add(c.slice(0, 9));
  return Array.from(out).filter((x) => x.length >= 4);
}

/** Does a saved kit barcode match one of the scan candidates? (tube stickers 397518453F / 397518453P share 397518453) */
export function kitMatches(saved: string | null | undefined, candidates: string[]): boolean {
  if (!saved) return false;
  const s = cleanKit(saved);
  return candidates.includes(s) || candidates.includes(kitMain(s));
}

export interface PileRow {
  campId: string;
  campName: string;
  agency: string;
  received: boolean;
}

/** Piles: camp location → agency, with received / expected counts (sorted by camp name, then agency). */
export function piles(rows: PileRow[]) {
  const map = new Map<string, { campId: string; campName: string; agency: string; received: number; expected: number }>();
  for (const r of rows) {
    const key = `${r.campId}|${r.agency}`;
    const p = map.get(key) ?? { campId: r.campId, campName: r.campName, agency: r.agency, received: 0, expected: 0 };
    p.expected++;
    if (r.received) p.received++;
    map.set(key, p);
  }
  return Array.from(map.values()).sort((a, b) => a.campName.localeCompare(b.campName) || a.agency.localeCompare(b.agency));
}

/** A stable colour per camp location (so a pile tag looks the same on every scan). */
export const PILE_COLOURS = ["#0f766e", "#7c3aed", "#b45309", "#1d4ed8", "#be123c", "#15803d", "#a21caf", "#0e7490", "#4d7c0f", "#9a3412"];
export function campColour(campId: string, allCampIds: string[]): string {
  const i = Math.max(0, [...allCampIds].sort().indexOf(campId));
  return PILE_COLOURS[i % PILE_COLOURS.length];
}
