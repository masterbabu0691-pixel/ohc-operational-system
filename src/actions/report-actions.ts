"use server";
// REPORTS (owner 16-12-2026: professional reports). Filters on every report: client (staff), camp or ALL camps,
// camp day from–to, search. Every count can be opened to see WHO (done / pending / not applicable).
//  - Tests & desks: every desk / test that exists – built-in and any desk the Super Admin adds later (from data).
//  - Sample collection: day-wise blood / urine / special containers / kits / handover.
// Super Admin / Admin / Coordinator see everything; client HR only their company and never phlebotomist / rider names.
import { and, eq, inArray, desc, sql } from "drizzle-orm";
import { db } from "@/db";
import { agencies, auditLogs, camps, employees, phlebotomyHandovers, users } from "@/db/schema";
import { requireUser } from "@/lib/authz";
import { ValidationError, toActionError } from "@/lib/action-errors";
import { getCampServiceConfig } from "@/lib/camp-config";
import { isClientScoped } from "@/lib/policy";
import { visitTests } from "@/lib/visit-tests";
import { loadSamplesConfig } from "@/lib/sample-store";
import { writeAudit } from "@/lib/audit";
import { buildCollectionReport, type CollectionPerson, type CollectionReport } from "@/lib/collection-report";
import { employeeFilterSql, scopeCamps, stationLabeller, visibleReportCamps, type ReportFilters, type ScopeCamp } from "@/lib/report-scope";

const ROLES = ["SUPER_ADMIN", "ADMIN", "CAMP_COORDINATOR", "CLIENT_HR", "CLIENT_COORDINATOR"] as const;
type R<T> = { ok: true; data: T } | { ok: false; error: string };
const fail = (e: unknown): { ok: false; error: string } => ({ ok: false, error: toActionError(e) });
const rowsOf = <T,>(r: unknown) => ((r as { rows?: T[] }).rows ?? (r as T[])) as T[];
const SKIP_STATIONS = ["REGISTRATION"];

const istDay = (d: Date | string | null | undefined) => {
  if (!d) return null;
  const t = new Date(d);
  return Number.isNaN(t.getTime()) ? null : t.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
};
const istTime = (d: Date | null) => (d ? d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }) : null);

// ------------------------------------------------------------------ filter options

export async function getReportOptions(): Promise<R<{ camps: ScopeCamp[]; clients: { id: string; name: string }[]; clientView: boolean }>> {
  try {
    const user = await requireUser([...ROLES]);
    const list = await visibleReportCamps(user);
    const clients = [...new Map(list.map((c) => [c.clientId, { id: c.clientId, name: c.client }])).values()].sort((a, b) => a.name.localeCompare(b.name));
    return { ok: true, data: { camps: list, clients, clientView: isClientScoped(user.role) } };
  } catch (e) { return fail(e); }
}

// ------------------------------------------------------------------ tests & desks

export type DeskStatus = "done" | "report_pending" | "pending" | "na";
export interface DeskSummary { station: string; label: string; done: number; reportPending: number; pending: number; na: number; total: number }

const STATUS_SQL = sql`case
  when sc.arrival_status in ('NA','SKIPPED') then 'na'
  when sc.arrival_status in ('PENDING','ARRIVED') then 'pending'
  when d.rs = 'REPORT_PENDING' then 'report_pending'
  else 'done' end`;
const LATEST_REPORT = sql`left join lateral (select dr.report_status::text rs from diagnostic_records dr where dr.employee_id = e.id and dr.camp_id = e.camp_id and dr.station = sc.station order by dr.created_at desc limit 1) d on true`;

export async function getDeskSummary(f: ReportFilters): Promise<R<{ people: number; camps: number; desks: DeskSummary[] }>> {
  try {
    const user = await requireUser([...ROLES]);
    const inScope = await scopeCamps(user, f);
    if (!inScope.length) return { ok: true, data: { people: 0, camps: 0, desks: [] } };
    const where = employeeFilterSql(inScope.map((c) => c.id), f);
    const [rows, people, label] = await Promise.all([
      db.execute(sql`select sc.station, ${STATUS_SQL} st, count(*)::int n
        from employees e join station_checklist sc on sc.employee_id = e.id and sc.camp_id = e.camp_id ${LATEST_REPORT}
        where ${where} and sc.station not in (${sql.join(SKIP_STATIONS.map((s) => sql`${s}`), sql`, `)})
        group by 1, 2`),
      db.execute(sql`select count(*)::int n from employees e where ${where}`),
      stationLabeller(),
    ]);
    const by = new Map<string, DeskSummary>();
    for (const r of rowsOf<{ station: string; st: DeskStatus; n: number }>(rows)) {
      const d = by.get(r.station) ?? { station: r.station, label: label(r.station), done: 0, reportPending: 0, pending: 0, na: 0, total: 0 };
      if (r.st === "done") d.done += r.n; else if (r.st === "report_pending") d.reportPending += r.n; else if (r.st === "pending") d.pending += r.n; else d.na += r.n;
      d.total += r.n;
      by.set(r.station, d);
    }
    const last = (s: string) => (s === "PATHOLOGY_LAB" ? 1 : s === "OFFICE_DOCTOR_REVIEW" ? 2 : 0);
    const desks = [...by.values()].sort((a, b) => last(a.station) - last(b.station) || a.label.localeCompare(b.label));
    return { ok: true, data: { people: rowsOf<{ n: number }>(people)[0]?.n ?? 0, camps: inScope.length, desks } };
  } catch (e) { return fail(e); }
}

export interface DeskListRow { empCode: string; name: string; agency: string; camp: string; day: string | null; status: DeskStatus; doneAt: string | null }

/** Who is done / pending / not applicable at one desk (max 5000 rows; use filters for more). */
export async function getDeskList(f: ReportFilters, station: string, status: DeskStatus | "all"): Promise<R<{ rows: DeskListRow[]; label: string; truncated: boolean }>> {
  try {
    const user = await requireUser([...ROLES]);
    if (!/^[A-Z0-9_]{2,80}$/.test(station)) throw new ValidationError("Unknown desk.");
    const inScope = await scopeCamps(user, f);
    const label = (await stationLabeller())(station);
    if (!inScope.length) return { ok: true, data: { rows: [], label, truncated: false } };
    const where = employeeFilterSql(inScope.map((c) => c.id), f);
    const LIMIT = 5000;
    const rows = rowsOf<{ emp_code: string; name: string; agency: string | null; camp: string; day: string | null; st: DeskStatus; done_at: Date | null }>(await db.execute(sql`
      select * from (
        select e.emp_code, e.full_name name, a.name agency, c.name camp,
          to_char((coalesce(e.checked_in_at, e.samples_collected_at) at time zone 'UTC' at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD') "day",
          ${STATUS_SQL} st, sc.completed_at done_at
        from employees e join station_checklist sc on sc.employee_id = e.id and sc.camp_id = e.camp_id and sc.station = ${station}
        join camps c on c.id = e.camp_id left join agencies a on a.id = e.agency_id ${LATEST_REPORT}
        where ${where}) x
      ${status === "all" ? sql`` : sql`where x.st = ${status}`}
      order by x.camp, x.agency nulls first, x.emp_code limit ${LIMIT + 1}`));
    return {
      ok: true,
      data: {
        label,
        truncated: rows.length > LIMIT,
        rows: rows.slice(0, LIMIT).map((r) => ({ empCode: r.emp_code, name: r.name, agency: r.agency ?? "Direct Payroll", camp: r.camp, day: r.day, status: r.st, doneAt: istTime(r.done_at ? new Date(r.done_at) : null) })),
      },
    };
  } catch (e) { return fail(e); }
}

// ------------------------------------------------------------------ sample collection

export interface CollectionView extends CollectionReport {
  scope: { camps: number; label: string };
  staffView: boolean;
}

export async function getCollectionReport(f: ReportFilters | string): Promise<R<CollectionView>> {
  try {
    const filters: ReportFilters = typeof f === "string" ? { campId: f } : f;
    const user = await requireUser([...ROLES]);
    const inScope = await scopeCamps(user, filters);
    if (filters.campId && !inScope.length) throw new ValidationError("Camp not found.");
    const staffView = !isClientScoped(user.role);
    const samples = await loadSamplesConfig();
    const sampleName = (k: string) => samples.samples.find((s) => s.key === k)?.name ?? k;
    const people: CollectionPerson[] = [];
    const s = (filters.search ?? "").trim().toLowerCase();
    const inRange = (d: string | null) => Boolean(d) && (!filters.from || d! >= filters.from) && (!filters.to || d! <= filters.to);
    const by = new Map<string, string>();
    const batchesAll: Parameters<typeof buildCollectionReport>[1] = [];
    for (const camp of inScope) {
      const cfg = await getCampServiceConfig(camp.id);
      const svc = new Map(cfg.services.map((x) => [x.id, x]));
      const rows = await db
        .select({
          id: employees.id, empCode: employees.empCode, name: employees.fullName, uhid: employees.uhid, agency: agencies.name, checkedInAt: employees.checkedInAt, status: employees.checkInStatus,
          assigned: employees.assignedServiceIds, blood: employees.bloodCollected, urine: employees.urineCollected, collectedAt: employees.samplesCollectedAt,
          kit: employees.labKitBarcode, specialReq: employees.specialContainerRequired, specialName: employees.specialContainerName, specialDone: employees.specialContainerCollected,
          extra: employees.extraSamples, handedOver: employees.handoverVerified,
        })
        .from(employees).leftJoin(agencies, eq(agencies.id, employees.agencyId))
        .where(eq(employees.campId, camp.id));
      const chosen = rows.filter((r) => {
        const day = r.checkedInAt || r.status === "CHECKED_IN" ? istDay(r.checkedInAt ?? r.collectedAt ?? new Date()) : null;
        if (!day || ((filters.from || filters.to) && !inRange(day))) return false;
        if (s && ![r.name, r.empCode, r.uhid, r.agency ?? "Direct Payroll"].some((x) => String(x ?? "").toLowerCase().includes(s))) return false;
        return true;
      });
      if (staffView && chosen.length) {
        const ids = chosen.map((r) => r.id);
        for (let i = 0; i < ids.length; i += 1000) {
          const logs = await db.select({ e: auditLogs.entityId, name: users.name }).from(auditLogs).leftJoin(users, eq(users.id, auditLogs.userId))
            .where(and(eq(auditLogs.action, "PHLEBOTOMY_COLLECTION_SAVED"), inArray(auditLogs.entityId, ids.slice(i, i + 1000)))).orderBy(desc(auditLogs.timestamp));
          for (const l of logs) if (l.e && !by.has(l.e) && l.name) by.set(l.e, l.name);
        }
      }
      for (const r of chosen) {
        const tests = visitTests(r.assigned, cfg.serviceIds, cfg.optionalServiceIds).map((id) => svc.get(id)).filter((x): x is NonNullable<typeof x> => Boolean(x) && x!.station === "PATHOLOGY_LAB");
        const isUrine = (x: (typeof tests)[number]) => /urine/i.test(`${x.code} ${x.name} ${x.subCategory ?? ""}`);
        people.push({
          id: r.id, empCode: r.empCode, name: r.name, agency: r.agency ?? "Direct Payroll", checkedInDay: istDay(r.checkedInAt ?? r.collectedAt ?? new Date()),
          needsBlood: tests.some((x) => !isUrine(x)), needsUrine: tests.some(isUrine),
          blood: r.blood, urine: r.urine, collectedDay: istDay(r.collectedAt), kit: r.kit,
          special: r.specialReq ? { name: r.specialName || "Special container", collected: r.specialDone } : null,
          extra: Object.fromEntries(Object.entries(r.extra ?? {}).map(([k, v]) => [sampleName(k), istDay(v) ?? ""])),
          handedOver: r.handedOver, collectedBy: by.get(r.id) ?? null, collectedAtText: istTime(r.collectedAt),
        });
      }
      const batchRows = await db.select().from(phlebotomyHandovers).where(eq(phlebotomyHandovers.campId, camp.id)).orderBy(phlebotomyHandovers.batchNumber);
      for (const b of batchRows) {
        const day = istDay(b.handedOverAt) ?? "";
        if ((filters.from || filters.to) && !inRange(day)) continue;
        batchesAll.push({ batch: b.batchNumber, day, time: `${inScope.length > 1 ? camp.name + " · " : ""}${istTime(b.handedOverAt) ?? ""}`, count: b.totalVerifiedCount || (b.verifiedEmployeeIds?.length ?? 0), phlebo: b.phleboName, rider: b.riderName });
      }
    }
    const report = buildCollectionReport(people, batchesAll, staffView);
    await writeAudit(user, { action: "REPORT_COLLECTION_VIEWED", entityType: "CAMP", entityId: filters.campId ?? "ALL", newState: { camps: inScope.length, from: filters.from ?? null, to: filters.to ?? null, search: filters.search ?? null } });
    const label = inScope.length === 1 ? `${inScope[0].client} · ${inScope[0].name}` : `${inScope.length} camps`;
    return { ok: true, data: { ...report, staffView, scope: { camps: inScope.length, label } } };
  } catch (e) { return fail(e); }
}

/** Header details for the printed report (single camp). */
export async function getCampHeader(campId: string): Promise<R<{ name: string; client: string; location: string; startDate: string; endDate: string }>> {
  try {
    const user = await requireUser([...ROLES]);
    const c = (await scopeCamps(user, { campId }))[0];
    if (!c) throw new ValidationError("Camp not found.");
    const loc = (await db.select({ location: camps.location }).from(camps).where(eq(camps.id, campId)).limit(1))[0]?.location ?? "";
    return { ok: true, data: { name: c.name, client: c.client, location: loc, startDate: c.startDate, endDate: c.endDate } };
  } catch (e) { return fail(e); }
}
