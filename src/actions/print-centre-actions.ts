// src/actions/print-centre-actions.ts
// Print centre (owner 16-12-2026): signed reports to print as sets, and who is still "print pending".
// Filters as every report (client, camp or all camps, camp-day from–to, search). Vyora staff only.
"use server";

import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { doctorReviews, employees, reportPrintAttempts, reportPrints } from "@/db/schema";
import { clinicianDisplayName } from "@/lib/authz";
import { PRINT_PARTS, type PrintPart } from "@/lib/combined-pdf";
import { writeAudit } from "@/lib/audit";
import { db, withTransaction } from "@/db";
import { requireUser } from "@/lib/authz";
import { ValidationError, toActionError } from "@/lib/action-errors";
import { PRINT_CENTRE_ROLES, PRINT_CENTRE_STAFF_ROLES } from "@/lib/policy";
import { employeeFilterSql, scopeCamps, visibleReportCamps, type ReportFilters } from "@/lib/report-scope";
import { finalLabPending, interimLabEmployees } from "@/lib/final-lab";
import { cleanCopy, type CopyType } from "@/lib/print-copy";

export async function getPrintCentreOptions() {
  try {
    const user = await requireUser(PRINT_CENTRE_ROLES);
    const camps = await visibleReportCamps(user);
    return { success: true as const, camps, isVendor: user.role === "PRINT_VENDOR", userName: clinicianDisplayName(user) };
  } catch (err) {
    return { success: false as const, error: toActionError(err), camps: [], isVendor: false, userName: "" };
  }
}

export type PrintStatus = "not_signed" | "pending" | "downloaded" | "failed" | "printed";

export async function getPrintCentreList(f: ReportFilters) {
  try {
    const user = await requireUser(PRINT_CENTRE_ROLES);
    const camps = await scopeCamps(user, f);
    if (!camps.length) return { success: true as const, rows: [] };
    const campName = new Map(camps.map((c) => [c.id, `${c.client} · ${c.name}`]));
    // owner 18-12-2026: ZIP folder = camp name – location
    const campFolder = new Map(camps.map((c) => [c.id, [c.name, c.location].filter((x, i, a) => x && a.indexOf(x) === i).join(" - ")]));
    const res = await db.execute(sql`
      select e.id, e.camp_id, e.uhid, e.emp_code, e.full_name, a.name as agency,
        to_char((coalesce(e.checked_in_at, e.samples_collected_at) at time zone 'UTC' at time zone 'Asia/Kolkata')::date, 'DD-MM-YYYY') as day,
        coalesce(r.is_signed, false) as signed, r.fitness_status, to_char(r.signed_at at time zone 'UTC' at time zone 'Asia/Kolkata', 'DD-MM-YYYY HH24:MI') as signed_at,
        p.cnt, p.last_at, p.last_by, p.last_parts, c.os_at, c.os_by, c.op_at, c.op_by, c.dup_at, c.dup_by, c.dup_cnt,
        d.status as dl_status, to_char(d.created_at at time zone 'UTC' at time zone 'Asia/Kolkata', 'DD-MM-YYYY HH24:MI') as dl_at, d.by_name as dl_by, d.reason as dl_reason
      from employees e
      left join agencies a on a.id = e.agency_id
      left join doctor_reviews r on r.employee_id = e.id
      left join lateral (
        select count(*)::int as cnt,
          to_char(max(rp.printed_at) at time zone 'UTC' at time zone 'Asia/Kolkata', 'DD-MM-YYYY HH24:MI') as last_at,
          (select rp2.printed_by_name from report_prints rp2 where rp2.employee_id = e.id and rp2.camp_id = e.camp_id order by rp2.printed_at desc limit 1) as last_by,
          (select rp3.parts from report_prints rp3 where rp3.employee_id = e.id and rp3.camp_id = e.camp_id order by rp3.printed_at desc limit 1) as last_parts
        from report_prints rp where rp.employee_id = e.id and rp.camp_id = e.camp_id
      ) p on true
      left join lateral (
        -- owner 26-12-2026: ORIGINAL (summary pass + other-pages pass) and DUPLICATE tracked separately; NULL = before 0040 = duplicate
        select
          to_char((max(rp.printed_at) filter (where rp.copy_type = 'ORIGINAL_SUMMARY')) at time zone 'UTC' at time zone 'Asia/Kolkata', 'DD-MM-YYYY HH24:MI') as os_at,
          (array_agg(rp.printed_by_name order by rp.printed_at desc) filter (where rp.copy_type = 'ORIGINAL_SUMMARY'))[1] as os_by,
          to_char((max(rp.printed_at) filter (where rp.copy_type = 'ORIGINAL_PAGES')) at time zone 'UTC' at time zone 'Asia/Kolkata', 'DD-MM-YYYY HH24:MI') as op_at,
          (array_agg(rp.printed_by_name order by rp.printed_at desc) filter (where rp.copy_type = 'ORIGINAL_PAGES'))[1] as op_by,
          to_char((max(rp.printed_at) filter (where coalesce(rp.copy_type, 'DUPLICATE') = 'DUPLICATE')) at time zone 'UTC' at time zone 'Asia/Kolkata', 'DD-MM-YYYY HH24:MI') as dup_at,
          (array_agg(rp.printed_by_name order by rp.printed_at desc) filter (where coalesce(rp.copy_type, 'DUPLICATE') = 'DUPLICATE'))[1] as dup_by,
          (count(*) filter (where coalesce(rp.copy_type, 'DUPLICATE') = 'DUPLICATE'))::int as dup_cnt
        from report_prints rp where rp.employee_id = e.id and rp.camp_id = e.camp_id
      ) c on true
      left join lateral (
        select a.status, a.created_at, a.by_name, a.reason from report_print_attempts a
        where a.employee_id = e.id and a.camp_id = e.camp_id order by a.created_at desc limit 1
      ) d on true
      where ${employeeFilterSql(camps.map((c) => c.id), f)}
      order by e.camp_id, e.uhid
      limit 5000`);
    // owner 26-12-2026: lab added after sign-off waits for the doctor's confirm (not printable); interim lab = warning
    const [labReview, interim] = await Promise.all([finalLabPending({ campIds: camps.map((c) => c.id) }), interimLabEmployees(camps.map((c) => c.id))]);
    const reviewSet = new Set(labReview.map((r) => r.employeeId));
    type Raw = { os_at: string | null; os_by: string | null; op_at: string | null; op_by: string | null; dup_at: string | null; dup_by: string | null; dup_cnt: number | null; id: string; camp_id: string; uhid: string; emp_code: string; full_name: string; agency: string | null; day: string | null; signed: boolean; fitness_status: string | null; signed_at: string | null; cnt: number | null; last_at: string | null; last_by: string | null; last_parts: string[] | null; dl_status: string | null; dl_at: string | null; dl_by: string | null; dl_reason: string | null };
    const rows = (((res as unknown as { rows?: Raw[] }).rows ?? (res as unknown as Raw[])) as Raw[]).map((r) => ({
      employeeId: r.id,
      campId: r.camp_id,
      camp: campName.get(r.camp_id) ?? "",
      campFolder: campFolder.get(r.camp_id) ?? "",
      uhid: r.uhid,
      empCode: r.emp_code,
      name: r.full_name,
      agency: r.agency ?? "",
      day: r.day ?? "",
      signedAt: r.signed_at ?? "",
      fitness: r.fitness_status ?? "",
      printCount: Number(r.cnt ?? 0),
      lastPrintedAt: r.last_at ?? "",
      lastPrintedBy: r.last_by ?? "",
      lastParts: r.last_parts ?? [],
      downloadedAt: r.dl_at ?? "",
      downloadedBy: r.dl_by ?? "",
      failReason: r.dl_status === "FAILED" ? r.dl_reason ?? "" : "",
      labReview: reviewSet.has(r.id),
      labInterim: interim.has(r.id),
      origSummaryAt: r.os_at ?? "",
      origSummaryBy: r.os_by ?? "",
      origPagesAt: r.op_at ?? "",
      origPagesBy: r.op_by ?? "",
      dupAt: r.dup_at ?? "",
      dupBy: r.dup_by ?? "",
      dupCount: Number(r.dup_cnt ?? 0),
      status: (!r.signed || reviewSet.has(r.id) ? "not_signed" : Number(r.cnt ?? 0) > 0 ? "printed" : r.dl_status === "DOWNLOADED" ? "downloaded" : r.dl_status === "FAILED" ? "failed" : "pending") as PrintStatus,
    }));
    return { success: true as const, rows };
  } catch (err) {
    return { success: false as const, error: toActionError(err), rows: [] };
  }
}

/**
 * Owner 17-12-2026: take one or many people out of "Printed" (back to print pending) – a reason is required and
 * logged with what was removed. Their print history rows are deleted; the audit log keeps them.
 */
/** Owner 17-12-2026: marked printed only AFTER staff confirm the print / download went through (a cancelled print
 *  dialog is not counted). Signed reports of the user's own camps only. */
export async function markReportSetsPrinted(sets: { campId: string; employeeIds: string[] }[], parts: string[], format: "print" | "pdf" | "zip", copy?: CopyType | null) {
  try {
    const user = await requireUser(PRINT_CENTRE_ROLES);
    const okParts = (parts ?? []).filter((p): p is PrintPart => (PRINT_PARTS as readonly string[]).includes(p));
    if (!okParts.length) throw new ValidationError("No parts.");
    const list = (sets ?? []).map((s) => ({ campId: String(s?.campId ?? ""), ids: Array.from(new Set((s?.employeeIds ?? []).map(String))).slice(0, 5000) })).filter((s) => s.campId && s.ids.length);
    if (!list.length) throw new ValidationError("Nobody to mark.");
    const camps = new Set((await visibleReportCamps(user)).map((c) => c.id));
    if (list.some((s) => !camps.has(s.campId))) throw new ValidationError("One of these camps is not yours.");
    const vendor = user.role === "PRINT_VENDOR";
    const name = vendor ? `${clinicianDisplayName(user)} (print vendor)` : clinicianDisplayName(user);
    let n = 0;
    for (const s of list) {
      let ok = await db
        .select({ id: employees.id })
        .from(employees)
        .innerJoin(doctorReviews, eq(doctorReviews.employeeId, employees.id))
        .where(and(eq(employees.campId, s.campId), inArray(employees.id, s.ids), eq(doctorReviews.isSigned, true)));
      if (!ok.length) continue;
      // not printable while a lab report added after the sign-off waits for the doctor's confirm
      const waiting = new Set((await finalLabPending({ employeeIds: ok.map((e) => e.id) })).map((r) => r.employeeId));
      ok = ok.filter((e) => !waiting.has(e.id));
      if (!ok.length) continue;
      await db.insert(reportPrints).values(ok.map((e) => ({ id: `rpr_${nanoid(12)}`, employeeId: e.id, campId: s.campId, parts: okParts, printedById: user.id, printedByName: name, copyType: cleanCopy(copy) })));
      await writeAudit(user, { action: vendor ? "REPORT_SETS_PRINTED_BY_VENDOR" : "REPORT_SETS_PRINTED", entityType: "CAMP", entityId: s.campId, newState: { employees: ok.map((e) => e.id), parts: okParts, format, confirmed: true, copy: cleanCopy(copy) } });
      n += ok.length;
    }
    return { success: true as const, marked: n };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}

/** Owner 18-12-2026: remembers who went into a download (ZIP for the vendor) and who could not be built, so the
 *  "Downloaded" (waiting for the vendor) and "Failed" (retry) tabs work. Nothing is marked printed here. */
export async function recordReportDownloads(results: { campId: string; employeeId: string; ok: boolean; reason?: string }[], parts: string[], format: "zip" | "print" | "pdf", copy?: CopyType | null) {
  try {
    const user = await requireUser(PRINT_CENTRE_ROLES);
    const okParts = (parts ?? []).filter((p): p is PrintPart => (PRINT_PARTS as readonly string[]).includes(p));
    const list = (results ?? []).filter((r) => r?.campId && r?.employeeId).slice(0, 5000);
    if (!list.length) return { success: true as const, saved: 0 };
    const camps = new Set((await visibleReportCamps(user)).map((c) => c.id));
    if (list.some((r) => !camps.has(r.campId))) throw new ValidationError("One of these camps is not yours.");
    const name = user.role === "PRINT_VENDOR" ? `${clinicianDisplayName(user)} (print vendor)` : clinicianDisplayName(user);
    for (let i = 0; i < list.length; i += 500) {
      await db.insert(reportPrintAttempts).values(list.slice(i, i + 500).map((r) => ({ id: `rpa_${nanoid(12)}`, employeeId: String(r.employeeId), campId: String(r.campId), status: r.ok ? "DOWNLOADED" : "FAILED", parts: okParts, format, reason: r.ok ? null : String(r.reason ?? "").slice(0, 300) || "Could not be built", byId: user.id, byName: name, copyType: cleanCopy(copy) })));
    }
    const failed = list.filter((r) => !r.ok).length;
    await writeAudit(user, { action: "REPORT_SETS_DOWNLOADED", entityType: "REPORT_PRINTS", entityId: Array.from(new Set(list.map((r) => r.campId))).join(","), newState: { downloaded: list.length - failed, failed, parts: okParts, format } });
    return { success: true as const, saved: list.length };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}

/** Owner 18-12-2026: Undo in the Downloaded / Failed tabs – back to "Print pending" (reason asked, history kept in
 *  the audit log). Printed records are never touched here. */
export async function undoDownloadStatus(people: { employeeId: string; campId: string }[], reason: string) {
  try {
    const user = await requireUser(PRINT_CENTRE_STAFF_ROLES); // not the printing vendor
    const why = String(reason ?? "").trim();
    if (why.length < 3) throw new ValidationError("Please write the reason.");
    const list = people.filter((p) => p?.employeeId && p?.campId).slice(0, 5000);
    if (!list.length) throw new ValidationError("Nobody selected.");
    const camps = new Set((await visibleReportCamps(user)).map((c) => c.id));
    if (list.some((p) => !camps.has(p.campId))) throw new ValidationError("One of these camps is not yours.");
    const removed = await withTransaction(async (tx) => {
      const before: unknown[] = [];
      for (const p of list) {
        const rows = await tx.delete(reportPrintAttempts).where(and(eq(reportPrintAttempts.employeeId, p.employeeId), eq(reportPrintAttempts.campId, p.campId))).returning();
        before.push(...rows.map((r) => ({ employeeId: r.employeeId, campId: r.campId, status: r.status, by: r.byName, at: r.createdAt, reason: r.reason })));
      }
      return before;
    });
    await writeAudit(user, { action: "PRINT_DOWNLOAD_UNDONE", entityType: "REPORT_PRINTS", entityId: list.map((p) => p.employeeId).slice(0, 20).join(","), previousState: { attempts: removed }, newState: { reason: why, people: list.length } });
    return { success: true as const, people: list.length };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}

/** copies: only these copies go back to pending (ORIGINAL_* / DUPLICATE – DUPLICATE also takes the prints from before 0040); none = everything. */
export async function resetPrintStatus(people: { employeeId: string; campId: string }[], reason: string, copies?: CopyType[]) {
  try {
    const user = await requireUser(PRINT_CENTRE_STAFF_ROLES); // not the printing vendor
    const why = String(reason ?? "").trim();
    if (why.length < 3) throw new ValidationError("Please write the reason (why they must be printed again).");
    const list = people.filter((p) => p?.employeeId && p?.campId).slice(0, 2000);
    if (!list.length) throw new ValidationError("Nobody selected.");
    const camps = new Set((await visibleReportCamps(user)).map((c) => c.id));
    if (list.some((p) => !camps.has(p.campId))) throw new ValidationError("One of these camps is not yours.");
    const wanted = (copies ?? []).map(cleanCopy).filter((c): c is CopyType => Boolean(c));
    const copyFilter = (col: typeof reportPrints.copyType | typeof reportPrintAttempts.copyType) =>
      !wanted.length ? undefined : wanted.includes("DUPLICATE") ? or(isNull(col), inArray(col, wanted)) : inArray(col, wanted);
    const removed = await withTransaction(async (tx) => {
      let n = 0;
      const before: unknown[] = [];
      for (const p of list) {
        const rows = await tx.delete(reportPrints).where(and(eq(reportPrints.employeeId, p.employeeId), eq(reportPrints.campId, p.campId), copyFilter(reportPrints.copyType))).returning();
        // back to "Print pending" (not "Downloaded"): the download history goes too (kept in the audit log)
        await tx.delete(reportPrintAttempts).where(and(eq(reportPrintAttempts.employeeId, p.employeeId), eq(reportPrintAttempts.campId, p.campId), copyFilter(reportPrintAttempts.copyType)));
        n += rows.length;
        before.push(...rows.map((r) => ({ employeeId: r.employeeId, campId: r.campId, parts: r.parts, by: r.printedByName, at: r.printedAt })));
      }
      return { n, before };
    });
    await writeAudit(user, { action: "PRINT_STATUS_RESET", entityType: "REPORT_PRINTS", entityId: list.map((p) => p.employeeId).slice(0, 20).join(","), previousState: { prints: removed.before }, newState: { reason: why, people: list.length, copies: wanted.length ? wanted : "all" } });
    return { success: true as const, people: list.length, rows: removed.n };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}
