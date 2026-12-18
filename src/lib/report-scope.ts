// src/lib/report-scope.ts — REPORTS filters (owner 16-12-2026: professional reports – client, camp (or all camps),
// camp-day from–to, search). Resolves which camps a person may see and builds the SQL filters for employees.
import "server-only";
import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { camps, clients } from "@/db/schema";
import { assertCampAccess, type AuthUser } from "@/lib/authz";
import { HIDDEN_CAMP_STATUSES } from "@/lib/camp-config";
import { isClientScoped } from "@/lib/policy";
import { loadCms } from "@/lib/cms-store";
import { stationName } from "@/lib/cms";
import { loadDesksConfig } from "@/lib/desk-store";
import { findDesk } from "@/lib/desks";

export interface ReportFilters {
  clientId?: string | null;
  campId?: string | null;
  /** camp day (check-in date, India) – yyyy-mm-dd, inclusive */
  from?: string | null;
  to?: string | null;
  search?: string | null;
}

export interface ScopeCamp { id: string; name: string; location?: string; clientId: string; client: string; startDate: string; endDate: string }

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Camps the person may report on (all clients for admins; own company for HR; assigned camps for coordinators). */
export async function visibleReportCamps(user: AuthUser): Promise<ScopeCamp[]> {
  const hidden = sql`${camps.status} not in (${sql.join(HIDDEN_CAMP_STATUSES.map((s) => sql`${s}`), sql`, `)})`;
  const q = db.select({ id: camps.id, name: camps.name, location: camps.location, clientId: camps.clientId, client: clients.name, startDate: camps.startDate, endDate: camps.endDate })
    .from(camps).innerJoin(clients, eq(clients.id, camps.clientId));
  const list = isClientScoped(user.role)
    ? await q.where(and(eq(camps.clientId, user.assignedClientId!), hidden)).orderBy(desc(camps.startDate))
    : await q.where(hidden).orderBy(desc(camps.startDate));
  if (isClientScoped(user.role) || user.role === "SUPER_ADMIN" || user.role === "ADMIN") return list;
  const ok: ScopeCamp[] = [];
  for (const c of list) { try { await assertCampAccess(user, c.id); ok.push(c); } catch { /* not theirs */ } }
  return ok;
}

/** Camps in scope after the client / camp filter. */
export async function scopeCamps(user: AuthUser, f: ReportFilters): Promise<ScopeCamp[]> {
  const all = await visibleReportCamps(user);
  return all.filter((c) => (!f.campId || c.id === f.campId) && (!f.clientId || isClientScoped(user.role) || c.clientId === f.clientId));
}

/** SQL conditions on employees (alias e): checked in, camp-day range, search. */
export function employeeFilterSql(campIds: string[], f: ReportFilters): SQL {
  const parts: SQL[] = [
    sql`e.camp_id in (${sql.join(campIds.map((id) => sql`${id}`), sql`, `)})`,
    sql`(e.checked_in_at is not null or e.check_in_status = 'CHECKED_IN')`,
  ];
  const day = sql`(coalesce(e.checked_in_at, e.samples_collected_at) at time zone 'UTC' at time zone 'Asia/Kolkata')::date`;
  if (f.from && DAY.test(f.from)) parts.push(sql`${day} >= ${f.from}::date`);
  if (f.to && DAY.test(f.to)) parts.push(sql`${day} <= ${f.to}::date`);
  const s = (f.search ?? "").trim();
  if (s) {
    const like = `%${s.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
    parts.push(sql`(e.full_name ilike ${like} or e.emp_code ilike ${like} or e.uhid ilike ${like} or exists (select 1 from agencies a2 where a2.id = e.agency_id and a2.name ilike ${like}))`);
  }
  return sql.join(parts, sql` and `);
}

/** Desk / test names: desks added by the Super Admin by their own name, built-in desks by the content settings. */
export async function stationLabeller(): Promise<(station: string) => string> {
  const [cms, desks] = await Promise.all([loadCms(), loadDesksConfig()]);
  return (st: string) => (st === "PATHOLOGY_LAB" ? "Lab (blood / urine reports)" : st === "OFFICE_DOCTOR_REVIEW" ? "Doctor sign-off (final report)" : findDesk(desks, st)?.name ?? stationName(cms, st, "label"));
}
