// src/lib/final-lab.ts
// Owner 26-12-2026: lab reports come as INTERIM first and FINAL later – often after the doctor signed. A lab result
// saved AFTER the sign-off (first report or the final replacing the interim; Super Admin / Admin only) does not
// cancel the sign-off: the person waits in "Final lab added – review" until the doctor confirms with one click.
// Source of truth = the audit log ("FINAL_LAB_CONFIRMED" after the latest lab result), like a reopen. No new table.
import { sql } from "drizzle-orm";
import { db } from "@/db";

export const FINAL_LAB_CONFIRMED = "FINAL_LAB_CONFIRMED";

export type FinalLabPending = {
  employeeId: string;
  campId: string;
  empCode: string | null;
  name: string;
  uhid: string | null;
  agency: string | null;
  signedAt: string;
  labAt: string;
  recordId: string;
  interim: boolean;
  abnormal: boolean;
  abnormalKeys: string[];
  fileId: string | null;
};

/** Signed people whose latest lab result came after the sign-off and is not yet confirmed by the doctor. */
export async function finalLabPending(opts: { campIds?: string[]; employeeIds?: string[] }): Promise<FinalLabPending[]> {
  const camps = (opts.campIds ?? []).filter(Boolean);
  const emps = (opts.employeeIds ?? []).filter(Boolean);
  if (!camps.length && !emps.length) return [];
  const scope = camps.length
    ? sql`e.camp_id in (${sql.join(camps.map((c) => sql`${c}`), sql`, `)})`
    : sql`e.id in (${sql.join(emps.map((c) => sql`${c}`), sql`, `)})`;
  const res = await db.execute(sql`
    select e.id as employee_id, e.camp_id, e.emp_code, e.full_name, e.uhid, a.name as agency,
      to_char(r.signed_at at time zone 'UTC' at time zone 'Asia/Kolkata', 'DD-MM-YYYY HH24:MI') as signed_at,
      to_char(d.created_at at time zone 'UTC' at time zone 'Asia/Kolkata', 'DD-MM-YYYY HH24:MI') as lab_at,
      d.id as record_id, d.is_interim, d.is_abnormal, d.abnormal_keys,
      (select f.id from files f where f.entity_type = 'DIAGNOSTIC_RECORD' and f.entity_id = d.id and f.status = 'ACTIVE' order by f.uploaded_at desc limit 1) as file_id
    from doctor_reviews r
    join employees e on e.id = r.employee_id
    left join agencies a on a.id = e.agency_id
    join lateral (
      select d.* from diagnostic_records d
      where d.employee_id = e.id and d.camp_id = e.camp_id and d.station = 'PATHOLOGY_LAB'
      order by d.created_at desc limit 1
    ) d on true
    where ${scope} and r.is_signed and r.signed_at is not null and d.created_at > r.signed_at
      and not exists (
        select 1 from audit_logs l
        where l.action = ${FINAL_LAB_CONFIRMED} and l.entity_type = 'EMPLOYEE' and l.entity_id = e.id and l.timestamp >= d.created_at
      )
    order by e.camp_id, a.name nulls last, e.emp_code
    limit 2000`);
  type Raw = { employee_id: string; camp_id: string; emp_code: string | null; full_name: string; uhid: string | null; agency: string | null; signed_at: string; lab_at: string; record_id: string; is_interim: boolean; is_abnormal: boolean; abnormal_keys: string[] | null; file_id: string | null };
  const rows = ((res as unknown as { rows?: Raw[] }).rows ?? (res as unknown as Raw[])) as Raw[];
  return rows.map((r) => ({
    employeeId: r.employee_id,
    campId: r.camp_id,
    empCode: r.emp_code,
    name: r.full_name,
    uhid: r.uhid,
    agency: r.agency,
    signedAt: r.signed_at,
    labAt: r.lab_at,
    recordId: r.record_id,
    interim: Boolean(r.is_interim),
    abnormal: Boolean(r.is_abnormal),
    abnormalKeys: r.abnormal_keys ?? [],
    fileId: r.file_id,
  }));
}

/** Employees (of these camps) whose latest lab result is still an interim report. */
export async function interimLabEmployees(campIds: string[]): Promise<Set<string>> {
  const camps = campIds.filter(Boolean);
  if (!camps.length) return new Set();
  const res = await db.execute(sql`
    select distinct on (d.employee_id) d.employee_id, d.is_interim
    from diagnostic_records d
    where d.station = 'PATHOLOGY_LAB' and d.camp_id in (${sql.join(camps.map((c) => sql`${c}`), sql`, `)})
    order by d.employee_id, d.created_at desc`);
  const rows = ((res as unknown as { rows?: { employee_id: string; is_interim: boolean }[] }).rows ?? (res as unknown as { employee_id: string; is_interim: boolean }[]));
  return new Set(rows.filter((r) => r.is_interim).map((r) => r.employee_id));
}
