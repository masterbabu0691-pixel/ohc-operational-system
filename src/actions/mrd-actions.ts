// src/actions/mrd-actions.ts
"use server";

import { db } from "@/db";
import { employees, camps, clients, agencies, diagnosticRecords, doctorReviews, mrdDossiers } from "@/db/schema";
import { and, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { revalidatePath } from "next/cache";
import { assertCampAccess, assertEmployeeInCamp, requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { MRD_READ_ROLES, MRD_WRITE_ROLES, isClientScoped } from "@/lib/policy";
import { requireText, toActionError } from "@/lib/action-errors";
import { diagnosticListColumns } from "@/lib/diagnostic-files";
import { campHidesJudgement, redactJudgement } from "@/lib/judgement";

// 1. Fetch Complete Camp Dossier Records for MRD Archival (client-isolated)
export async function getCampMrdRecords(campId: string) {
  try {
    const user = await requireUser(MRD_READ_ROLES);
    await assertCampAccess(user, campId);

    const campInfo = await db
      .select({
        campId: camps.id,
        campName: camps.name,
        location: camps.location,
        clientId: clients.id,
        clientName: clients.name,
        clientCode: clients.code,
      })
      .from(camps)
      .innerJoin(clients, eq(camps.clientId, clients.id))
      .where(eq(camps.id, campId))
      .limit(1);

    if (campInfo.length === 0) return null;

    const [empList, diagnostics, reviews, dossiers] = await Promise.all([
      db
        .select({
          id: employees.id,
          uhid: employees.uhid,
          empCode: employees.empCode,
          fullName: employees.fullName,
          age: employees.age,
          gender: employees.gender,
          department: employees.department,
          designation: employees.designation,
          phone: employees.phone,
          bloodGroup: employees.bloodGroup,
          agencyId: employees.agencyId,
          agencyName: agencies.name,
          checkInStatus: employees.checkInStatus,
        })
        .from(employees)
        .leftJoin(agencies, eq(employees.agencyId, agencies.id))
        .where(eq(employees.campId, campId)),
      db.select(diagnosticListColumns).from(diagnosticRecords).where(eq(diagnosticRecords.campId, campId)),
      db.select().from(doctorReviews).where(eq(doctorReviews.campId, campId)),
      db.select().from(mrdDossiers).where(eq(mrdDossiers.campId, campId)),
    ]);

    const dossierMap = new Map(dossiers.map((d) => [d.employeeId, d]));
    // Phase 3C: client logins do not receive judgement / remarks when the client has it hidden.
    const hide = await campHidesJudgement(campId);
    const reviewMap = new Map(reviews.map((r) => [r.employeeId, redactJudgement(r, user.role, hide)]));

    const diagMap = new Map<string, (typeof diagnostics)[number][]>();
    diagnostics.forEach((d) => {
      const arr = diagMap.get(d.employeeId) || [];
      arr.push(d);
      diagMap.set(d.employeeId, arr);
    });

    const enrichedEmployees = empList.map((emp) => ({
      ...emp,
      agencyName: emp.agencyName || "Direct Payroll",
      diagnostics: diagMap.get(emp.id) || [],
      doctorReview: reviewMap.get(emp.id) || null,
      mrdRecord: dossierMap.get(emp.id) || null,
    }));

    return { camp: campInfo[0], employees: enrichedEmployees };
  } catch (err: unknown) {
    console.error("MRD records error:", err);
    return null;
  }
}

/**
 * MRD screen list (04-12-2026): search and a page of people done by the database, only their results, and the
 * fitness counts counted by the database – fast on big camps (the full list above is only for exports).
 */
export async function getCampMrdList(campId: string, opts?: { search?: string; limit?: number; offset?: number }) {
  try {
    const user = await requireUser(MRD_READ_ROLES);
    await assertCampAccess(user, campId);
    const campInfo = (
      await db
        .select({ campId: camps.id, campName: camps.name, location: camps.location, clientId: clients.id, clientName: clients.name, clientCode: clients.code })
        .from(camps)
        .innerJoin(clients, eq(camps.clientId, clients.id))
        .where(eq(camps.id, campId))
        .limit(1)
    )[0];
    if (!campInfo) return null;
    const term = String(opts?.search ?? "").trim();
    const like = term ? `%${term.replace(/[%_\\]/g, (m) => "\\" + m)}%` : "";
    const where = and(
      eq(employees.campId, campId),
      ...(like ? [or(ilike(employees.fullName, like), ilike(employees.uhid, like), ilike(employees.empCode, like), ilike(agencies.name, like))!] : [])
    );
    const limit = Math.min(Math.max(Number(opts?.limit) || 100, 1), 500);
    const offset = Math.max(Number(opts?.offset) || 0, 0);
    const hide = await campHidesJudgement(campId);
    const [empList, totals, fitness] = await Promise.all([
      db
        .select({
          id: employees.id, uhid: employees.uhid, empCode: employees.empCode, fullName: employees.fullName, age: employees.age, gender: employees.gender,
          department: employees.department, designation: employees.designation, phone: employees.phone, bloodGroup: employees.bloodGroup,
          agencyId: employees.agencyId, agencyName: agencies.name, checkInStatus: employees.checkInStatus,
        })
        .from(employees)
        .leftJoin(agencies, eq(employees.agencyId, agencies.id))
        .where(where)
        .orderBy(employees.uhid)
        .limit(limit)
        .offset(offset),
      db.select({ n: sql<number>`count(*)::int` }).from(employees).leftJoin(agencies, eq(employees.agencyId, agencies.id)).where(where),
      db
        .select({ status: doctorReviews.fitnessStatus, n: sql<number>`count(distinct ${doctorReviews.employeeId})::int` })
        .from(doctorReviews)
        .where(eq(doctorReviews.campId, campId))
        .groupBy(doctorReviews.fitnessStatus),
    ]);
    const ids = empList.map((e) => e.id);
    const [diagnostics, reviews, dossiers] = ids.length
      ? await Promise.all([
          db.select(diagnosticListColumns).from(diagnosticRecords).where(and(eq(diagnosticRecords.campId, campId), inArray(diagnosticRecords.employeeId, ids))),
          db.select().from(doctorReviews).where(and(eq(doctorReviews.campId, campId), inArray(doctorReviews.employeeId, ids))),
          db.select().from(mrdDossiers).where(and(eq(mrdDossiers.campId, campId), inArray(mrdDossiers.employeeId, ids))),
        ])
      : [[], [], []];
    const dossierMap = new Map(dossiers.map((d) => [d.employeeId, d]));
    const reviewMap = new Map(reviews.map((r) => [r.employeeId, redactJudgement(r, user.role, hide)]));
    const diagMap = new Map<string, (typeof diagnostics)[number][]>();
    for (const d of diagnostics) diagMap.set(d.employeeId, [...(diagMap.get(d.employeeId) ?? []), d]);
    // client logins of a client that hides judgement never see fitness counts either
    const hideCounts = hide && isClientScoped(user.role);
    const count = (st: string) => (hideCounts ? 0 : fitness.find((f) => f.status === st)?.n ?? 0);
    return {
      camp: campInfo,
      total: totals[0]?.n ?? 0,
      counts: { fit: count("FIT"), followUp: count("TEMPORARILY_UNFIT_FOLLOW_UP"), unfit: count("UNFIT") },
      employees: empList.map((emp) => ({
        ...emp,
        agencyName: emp.agencyName || "Direct Payroll",
        diagnostics: diagMap.get(emp.id) || [],
        doctorReview: reviewMap.get(emp.id) || null,
        mrdRecord: dossierMap.get(emp.id) || null,
      })),
    };
  } catch (err: unknown) {
    console.error("MRD list error:", err);
    return null;
  }
}

// 2. Update Physical MRD Box/Shelf Indexing
export async function updateMrdPhysicalLocation(params: {
  employeeId: string;
  campId: string;
  /** Ignored: derived from the camp. */
  clientId?: string;
  location: string;
}) {
  try {
    const user = await requireUser(MRD_WRITE_ROLES);
    const { camp } = await assertEmployeeInCamp(user, params.employeeId, params.campId);
    const location = requireText(params.location, "Physical file location");

    const previous = (
      await db.select().from(mrdDossiers).where(eq(mrdDossiers.employeeId, params.employeeId)).limit(1)
    )[0];

    await db
      .insert(mrdDossiers)
      .values({
        id: `mrd_${nanoid(10)}`,
        employeeId: params.employeeId,
        campId: params.campId,
        clientId: camp.clientId,
        physicalFileLocation: location,
        archivedStatus: "ARCHIVED",
        lastAuditedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: mrdDossiers.employeeId,
        set: { physicalFileLocation: location, lastAuditedAt: new Date() },
      });

    await writeAudit(user, {
      action: "MRD_PHYSICAL_LOCATION_UPDATED",
      entityType: "EMPLOYEE",
      entityId: params.employeeId,
      previousState: previous ? { physicalFileLocation: previous.physicalFileLocation } : null,
      newState: { physicalFileLocation: location },
    });

    revalidatePath("/mrd");
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}
