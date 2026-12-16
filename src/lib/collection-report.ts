// src/lib/collection-report.ts — REPORTS v1 (owner 16-12-2026): date-wise sample collection per camp.
// Pure counting (testable); the loader lives in src/actions/report-actions.ts.
// Phlebotomist / rider names are only filled in for Vyora staff – never for the client's HR.

export interface CollectionPerson {
  id: string;
  empCode: string;
  name: string;
  agency: string;
  checkedInDay: string | null; // yyyy-mm-dd (IST)
  needsBlood: boolean;
  needsUrine: boolean;
  blood: boolean;
  urine: boolean;
  collectedDay: string | null; // yyyy-mm-dd (IST) of samples collected
  kit: string | null;
  special: { name: string; collected: boolean } | null; // e.g. Zinc container
  extra: Record<string, string>; // sample name → yyyy-mm-dd collected
  handedOver: boolean;
  collectedBy: string | null; // phlebotomist (staff view only)
  collectedAtText: string | null;
}

export interface CollectionBatch { batch: number; day: string; time: string; count: number; phlebo: string | null; rider: string | null }

export interface DayRow {
  day: string;
  checkedIn: number;
  blood: number;
  urine: number;
  special: Record<string, number>;
  extra: Record<string, number>;
  kits: number;
  batches: number;
  handedOverPeople: number;
}

export interface CollectionReport {
  days: DayRow[];
  totals: { checkedIn: number; bloodNeeded: number; bloodCollected: number; bloodPending: number; urineNeeded: number; urineCollected: number; kits: number; special: Record<string, { needed: number; collected: number }>; extra: Record<string, number> };
  byAgency: { agency: string; perDay: Record<string, number>; total: number; needed: number }[];
  byPhlebo: { name: string; perDay: Record<string, number>; total: number }[] | null;
  batches: CollectionBatch[];
  notHandedOver: { empCode: string; name: string; agency: string; kit: string | null; collected: string | null }[];
  notCollected: { empCode: string; name: string; agency: string; checkedIn: string | null }[];
}

const inc = (o: Record<string, number>, k: string, n = 1) => { o[k] = (o[k] ?? 0) + n; };

export function buildCollectionReport(people: CollectionPerson[], batches: CollectionBatch[], staffView: boolean): CollectionReport {
  const days = new Map<string, DayRow>();
  const day = (d: string) => {
    let r = days.get(d);
    if (!r) { r = { day: d, checkedIn: 0, blood: 0, urine: 0, special: {}, extra: {}, kits: 0, batches: 0, handedOverPeople: 0 }; days.set(d, r); }
    return r;
  };
  const totals: CollectionReport["totals"] = { checkedIn: 0, bloodNeeded: 0, bloodCollected: 0, bloodPending: 0, urineNeeded: 0, urineCollected: 0, kits: 0, special: {}, extra: {} };
  const agencies = new Map<string, { agency: string; perDay: Record<string, number>; total: number; needed: number }>();
  const phlebos = new Map<string, { name: string; perDay: Record<string, number>; total: number }>();
  const notHandedOver: CollectionReport["notHandedOver"] = [];
  const notCollected: CollectionReport["notCollected"] = [];

  for (const p of people) {
    if (!p.checkedInDay) continue; // never came – see "Not attended"
    totals.checkedIn++;
    day(p.checkedInDay).checkedIn++;
    const ag = agencies.get(p.agency) ?? { agency: p.agency, perDay: {}, total: 0, needed: 0 };
    agencies.set(p.agency, ag);
    if (p.needsBlood) { totals.bloodNeeded++; ag.needed++; }
    if (p.needsUrine) totals.urineNeeded++;
    if (p.special) {
      const s = (totals.special[p.special.name] ??= { needed: 0, collected: 0 });
      s.needed++;
      if (p.special.collected) s.collected++;
    }
    const cd = p.collectedDay ?? p.checkedInDay;
    if (p.blood) {
      totals.bloodCollected++;
      day(cd).blood++;
      inc(ag.perDay, cd); ag.total++;
      if (staffView && p.collectedBy) {
        const ph = phlebos.get(p.collectedBy) ?? { name: p.collectedBy, perDay: {}, total: 0 };
        inc(ph.perDay, cd); ph.total++;
        phlebos.set(p.collectedBy, ph);
      }
    } else if (p.needsBlood) {
      totals.bloodPending++;
      notCollected.push({ empCode: p.empCode, name: p.name, agency: p.agency, checkedIn: p.checkedInDay });
    }
    if (p.urine) { totals.urineCollected++; day(cd).urine++; }
    if (p.kit) { totals.kits++; day(cd).kits++; }
    if (p.special?.collected) inc(day(cd).special, p.special.name);
    for (const [name, d] of Object.entries(p.extra)) { inc(day(d || cd).extra, name); inc(totals.extra, name); }
    if ((p.blood || p.urine) && !p.handedOver) notHandedOver.push({ empCode: p.empCode, name: p.name, agency: p.agency, kit: p.kit, collected: p.collectedAtText });
  }
  for (const b of batches) { const r = day(b.day); r.batches++; r.handedOverPeople += b.count; }

  return {
    days: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)),
    totals,
    byAgency: [...agencies.values()].sort((a, b) => b.total - a.total || a.agency.localeCompare(b.agency)),
    byPhlebo: staffView ? [...phlebos.values()].sort((a, b) => b.total - a.total) : null,
    batches: batches.map((b) => (staffView ? b : { ...b, phlebo: null, rider: null })),
    notHandedOver: notHandedOver.sort((a, b) => a.agency.localeCompare(b.agency) || a.empCode.localeCompare(b.empCode)),
    notCollected: notCollected.sort((a, b) => a.agency.localeCompare(b.agency) || a.empCode.localeCompare(b.empCode)),
  };
}
