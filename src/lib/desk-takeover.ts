// src/lib/desk-takeover.ts
// "This desk takes over a test" (owner 09-12-2026): e.g. the PFR desk takes over Peak Flow (PFR) from the PFT desk.
// From then on, in every camp: the old test is replaced by the desk's own test – PFT no longer asks PFR, reception
// gives the PFR desk, people still waiting move (done results stay), new camps / imports / walk-ins get it directly.
// Server only (database). The pure swap is camp-powers.swapTest.
import { and, eq, inArray, isNull, notInArray } from "drizzle-orm";
import { db } from "@/db";
import { camps, employees, services, type CampConfigSnapshot } from "@/db/schema";
import { loadDesksConfig } from "@/lib/desk-store";
import { swapTest } from "@/lib/camp-powers";
import { applyCampSplit } from "@/lib/camp-powers-apply";
import { sql } from "drizzle-orm";

export type Takeover = { from: string; to: string };

/** Active desks' "takes over" as service-id pairs (old test → the desk's test). */
export async function loadTakeovers(): Promise<Takeover[]> {
  const desks = (await loadDesksConfig()).desks.filter((d) => d.active && (d.takesOver ?? []).length);
  if (!desks.length) return [];
  const codes = Array.from(new Set(desks.flatMap((d) => [d.serviceCode, ...(d.takesOver ?? [])])));
  const ids = new Map((await db.select({ id: services.id, code: services.code }).from(services).where(inArray(services.code, codes))).map((s) => [s.code, s.id]));
  const out: Takeover[] = [];
  for (const d of desks) {
    const to = ids.get(d.serviceCode);
    if (!to) continue;
    for (const c of d.takesOver ?? []) {
      const from = ids.get(c);
      if (from && from !== to) out.push({ from, to });
    }
  }
  return out;
}

/** A test list with taken-over tests replaced by the desk's test. */
export function mapTakeovers(ids: string[], pairs: Takeover[]): string[] {
  return pairs.reduce((list, p) => (list.includes(p.from) ? swapTest(list, p.from, p.to) : list), ids);
}

/** A camp snapshot with taken-over tests replaced (new camps / refreshed packages). */
export async function snapshotWithTakeovers(snap: CampConfigSnapshot): Promise<CampConfigSnapshot> {
  const pairs = (await loadTakeovers()).filter((p) => snap.serviceIds.includes(p.from));
  if (!pairs.length) return snap;
  const defs = await db.select().from(services).where(inArray(services.id, pairs.map((p) => p.to)));
  const extra = defs
    .filter((s) => !snap.services.some((x) => x.id === s.id))
    .map((s) => ({ id: s.id, code: s.code, name: s.name, mainCategory: s.mainCategory, subCategory: s.subCategory, station: String(s.station), schemaDefinition: s.schemaDefinition, isActive: s.isActive }));
  return {
    ...snap,
    serviceIds: mapTakeovers(snap.serviceIds, pairs),
    optionalServiceIds: snap.optionalServiceIds ? mapTakeovers(snap.optionalServiceIds, pairs) : snap.optionalServiceIds,
    services: [...snap.services, ...extra],
  };
}

/** Apply every desk take-over to one camp (camp list + people still waiting). Safe to repeat. */
export async function sweepCampTakeovers(campId: string, actor: { id: string; name: string; role: string }, pairs?: Takeover[]) {
  const list = pairs ?? (await loadTakeovers());
  let moved = 0;
  for (const p of list) {
    const c = (await db.select({ snap: camps.configSnapshot }).from(camps).where(eq(camps.id, campId)).limit(1))[0];
    const snap = c?.snap as CampConfigSnapshot | null;
    if (!snap) continue;
    const inList = snap.serviceIds.includes(p.from);
    const someone = inList
      ? true
      : (await db.select({ id: employees.id }).from(employees).where(and(eq(employees.campId, campId), sql`${employees.assignedServiceIds} @> ${JSON.stringify([p.from])}::jsonb`)).limit(1)).length > 0;
    if (!someone) continue;
    const r = await applyCampSplit(actor, campId, p, { sweep: true });
    moved += r.moved;
  }
  return moved;
}

/** After a desk setting change: every running camp on this server (camps on a camp laptop are done there). */
export async function sweepAllCampsTakeovers(actor: { id: string; name: string; role: string }) {
  const pairs = await loadTakeovers();
  if (!pairs.length) return 0;
  const list = await db
    .select({ id: camps.id })
    .from(camps)
    .where(and(notInArray(camps.status, ["ARCHIVED_DEMO", "DELETED", "COMPLETED"]), isNull(camps.offlineLinkId), isNull(camps.completedAt)));
  let moved = 0;
  for (const c of list) moved += await sweepCampTakeovers(c.id, actor, pairs);
  return moved;
}
