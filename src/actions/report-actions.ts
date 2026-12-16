"use server";
// REPORTS v1 (owner 16-12-2026): date-wise sample collection for one camp.
// Super Admin / Admin / Coordinator: everything. Client HR / client coordinator: their own company only and
// WITHOUT phlebotomist or rider names.
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { agencies, auditLogs, camps, clients, employees, phlebotomyHandovers, users } from "@/db/schema";
import { assertCampAccess, requireUser } from "@/lib/authz";
import { ValidationError, toActionError } from "@/lib/action-errors";
import { HIDDEN_CAMP_STATUSES, getCampServiceConfig } from "@/lib/camp-config";
import { isClientScoped } from "@/lib/policy";
import { visitTests } from "@/lib/visit-tests";
import { loadSamplesConfig } from "@/lib/sample-store";
import { writeAudit } from "@/lib/audit";
import { buildCollectionReport, type CollectionPerson, type CollectionReport } from "@/lib/collection-report";

const ROLES = ["SUPER_ADMIN", "ADMIN", "CAMP_COORDINATOR", "CLIENT_HR", "CLIENT_COORDINATOR"] as const;

const istDay = (d: Date | string | null | undefined) => {
  if (!d) return null;
  const t = new Date(d);
  return Number.isNaN(t.getTime()) ? null : t.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
};
const istTime = (d: Date | null) => (d ? d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }) : null);

export interface CollectionView extends CollectionReport {
  camp: { id: string; name: string; client: string; location: string; startDate: string; endDate: string };
  staffView: boolean;
}

export async function getCollectionReport(campId: string): Promise<{ ok: true; data: CollectionView } | { ok: false; error: string }> {
  try {
    const user = await requireUser([...ROLES]);
    const camp = (await db.select({ id: camps.id, name: camps.name, clientId: camps.clientId, client: clients.name, location: camps.location, startDate: camps.startDate, endDate: camps.endDate, status: camps.status })
      .from(camps).innerJoin(clients, eq(clients.id, camps.clientId)).where(eq(camps.id, campId)).limit(1))[0];
    if (!camp || (HIDDEN_CAMP_STATUSES as readonly string[]).includes(camp.status)) throw new ValidationError("Camp not found.");
    const staffView = !isClientScoped(user.role);
    if (staffView) await assertCampAccess(user, campId);
    else if (camp.clientId !== user.assignedClientId) throw new ValidationError("Camp not found.");

    const [cfg, samples] = await Promise.all([getCampServiceConfig(campId), loadSamplesConfig()]);
    const svc = new Map(cfg.services.map((s) => [s.id, s]));
    const rows = await db
      .select({
        id: employees.id, empCode: employees.empCode, name: employees.fullName, agency: agencies.name, checkedInAt: employees.checkedInAt, status: employees.checkInStatus,
        assigned: employees.assignedServiceIds, blood: employees.bloodCollected, urine: employees.urineCollected, collectedAt: employees.samplesCollectedAt,
        kit: employees.labKitBarcode, specialReq: employees.specialContainerRequired, specialName: employees.specialContainerName, specialDone: employees.specialContainerCollected,
        extra: employees.extraSamples, handedOver: employees.handoverVerified,
      })
      .from(employees).leftJoin(agencies, eq(agencies.id, employees.agencyId))
      .where(eq(employees.campId, campId));

    // who collected (staff only): last "collection saved" entry per person
    const by = new Map<string, string>();
    if (staffView && rows.length) {
      const ids = rows.map((r) => r.id);
      for (let i = 0; i < ids.length; i += 1000) {
        const part = ids.slice(i, i + 1000);
        const logs = await db.select({ e: auditLogs.entityId, name: users.name, at: auditLogs.timestamp }).from(auditLogs)
          .leftJoin(users, eq(users.id, auditLogs.userId))
          .where(and(eq(auditLogs.action, "PHLEBOTOMY_COLLECTION_SAVED"), inArray(auditLogs.entityId, part)))
          .orderBy(desc(auditLogs.timestamp));
        for (const l of logs) if (l.e && !by.has(l.e) && l.name) by.set(l.e, l.name);
      }
    }
    const sampleName = (k: string) => samples.samples.find((s) => s.key === k)?.name ?? k;
    const people: CollectionPerson[] = rows.map((r) => {
      const tests = visitTests(r.assigned, cfg.serviceIds, cfg.optionalServiceIds).map((id) => svc.get(id)).filter((s): s is NonNullable<typeof s> => Boolean(s) && s!.station === "PATHOLOGY_LAB");
      const isUrine = (s: (typeof tests)[number]) => /urine/i.test(`${s.code} ${s.name} ${s.subCategory ?? ""}`);
      const checkedIn = r.checkedInAt || r.status === "CHECKED_IN" ? istDay(r.checkedInAt ?? r.collectedAt ?? new Date()) : null;
      return {
        id: r.id, empCode: r.empCode, name: r.name, agency: r.agency ?? "Direct Payroll", checkedInDay: checkedIn,
        needsBlood: tests.some((s) => !isUrine(s)), needsUrine: tests.some(isUrine),
        blood: r.blood, urine: r.urine, collectedDay: istDay(r.collectedAt), kit: r.kit,
        special: r.specialReq ? { name: r.specialName || "Special container", collected: r.specialDone } : null,
        extra: Object.fromEntries(Object.entries(r.extra ?? {}).map(([k, v]) => [sampleName(k), istDay(v) ?? ""])),
        handedOver: r.handedOver, collectedBy: by.get(r.id) ?? null, collectedAtText: istTime(r.collectedAt),
      };
    });
    const batchRows = await db.select().from(phlebotomyHandovers).where(eq(phlebotomyHandovers.campId, campId)).orderBy(phlebotomyHandovers.batchNumber);
    const report = buildCollectionReport(
      people,
      batchRows.map((b) => ({ batch: b.batchNumber, day: istDay(b.handedOverAt) ?? "", time: istTime(b.handedOverAt) ?? "", count: b.totalVerifiedCount || (b.verifiedEmployeeIds?.length ?? 0), phlebo: b.phleboName, rider: b.riderName })),
      staffView,
    );
    await writeAudit(user, { action: "REPORT_COLLECTION_VIEWED", entityType: "CAMP", entityId: campId });
    return { ok: true, data: { ...report, staffView, camp: { id: camp.id, name: camp.name, client: camp.client, location: camp.location, startDate: camp.startDate, endDate: camp.endDate } } };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

/** Camps this person may open in Reports (newest first). */
export async function getReportCamps(): Promise<{ id: string; name: string; client: string; startDate: string }[]> {
  try {
    const user = await requireUser([...ROLES]);
    const q = db.select({ id: camps.id, name: camps.name, client: clients.name, startDate: camps.startDate }).from(camps).innerJoin(clients, eq(clients.id, camps.clientId));
    const hidden = sql`${camps.status} not in (${sql.join(HIDDEN_CAMP_STATUSES.map((s) => sql`${s}`), sql`, `)})`;
    const list = isClientScoped(user.role)
      ? await q.where(and(eq(camps.clientId, user.assignedClientId!), hidden)).orderBy(desc(camps.startDate))
      : await q.where(hidden).orderBy(desc(camps.startDate));
    if (isClientScoped(user.role) || user.role === "SUPER_ADMIN" || user.role === "ADMIN") return list;
    // camp coordinator: only camps they may access
    const ok: typeof list = [];
    for (const c of list) { try { await assertCampAccess(user, c.id); ok.push(c); } catch { /* not theirs */ } }
    return ok;
  } catch {
    return [];
  }
}
