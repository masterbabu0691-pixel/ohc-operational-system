// src/actions/person-actions.ts
// "Possible same person" suggestions, confirmed linking, and cross-client visit history.
// Owner decision 24-11-2026: the system only SUGGESTS; Vyora staff confirm. Vyora doctors may
// see a person's visits at other clients; client users never can.
"use server";

import { and, desc, eq, inArray, isNull, ne, or, sql, notInArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, withTransaction } from "@/db";
import {
  camps,
  clientEmployees,
  clients,
  diagnosticRecords,
  doctorReviews,
  employees,
  persons,
} from "@/db/schema";
import { assertEmployeeAccess, requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { PERSON_HISTORY_ROLES, PERSON_LINK_ROLES, UNLOCK_APPROVER_ROLES, hasRole } from "@/lib/policy";
import { MATCH_SUGGEST_THRESHOLD, maskPhone, normalizeName, phoneKey, scoreMatch } from "@/lib/persons";
import { ValidationError, cleanText, toActionError } from "@/lib/action-errors";
import { HIDDEN_CAMP_STATUSES } from "@/lib/camp-config";

async function loadVisit(employeeId: string) {
  return (
    await db
      .select({
        id: employees.id,
        personId: employees.personId,
        campId: employees.campId,
        clientId: employees.clientId,
        fullName: employees.fullName,
        dob: employees.dob,
        gender: employees.gender,
        phone: employees.phone,
      })
      .from(employees)
      .where(eq(employees.id, employeeId))
      .limit(1)
  )[0];
}

/** Up to 5 people who may be the same human being as this visit's person. */
export async function getPossibleMatches(employeeId: string) {
  try {
    const user = await requireUser(PERSON_LINK_ROLES);
    await assertEmployeeAccess(user, employeeId);
    const visit = await loadVisit(employeeId);
    if (!visit?.personId) return [];

    const me = (await db.select().from(persons).where(eq(persons.id, visit.personId)).limit(1))[0];
    const probe = {
      fullName: me?.fullName ?? visit.fullName,
      dob: me?.dob ?? visit.dob,
      gender: me?.gender ?? visit.gender,
      phone: me?.phone ?? visit.phone,
    };
    const pk = phoneKey(probe.phone);
    const nk = normalizeName(probe.fullName);

    const filters = [eq(persons.nameKey, nk)];
    if (pk) filters.push(eq(persons.phoneKey, pk));
    if (probe.dob) filters.push(eq(persons.dob, probe.dob));

    const candidates = await db
      .select()
      .from(persons)
      .where(and(ne(persons.id, visit.personId), isNull(persons.mergedIntoPersonId), or(...filters)))
      .limit(50);

    const scored = candidates
      .map((c) => ({ c, s: scoreMatch(probe, { fullName: c.fullName, dob: c.dob, gender: c.gender, phone: c.phone }) }))
      .filter((x) => x.s.score >= MATCH_SUGGEST_THRESHOLD)
      .sort((a, b) => b.s.score - a.s.score)
      .slice(0, 5);
    if (scored.length === 0) return [];

    const ids = scored.map((x) => x.c.id);
    const visits = await db
      .select({
        personId: employees.personId,
        campId: employees.campId,
        campName: camps.name,
        campDate: camps.startDate,
        clientName: clients.name,
      })
      .from(employees)
      .innerJoin(camps, eq(employees.campId, camps.id))
      .innerJoin(clients, eq(employees.clientId, clients.id))
      .where(and(inArray(employees.personId, ids), notInArray(camps.status, HIDDEN_CAMP_STATUSES)))
      .orderBy(desc(camps.startDate));

    return scored
      .map(({ c, s }) => {
        const own = visits.filter((v) => v.personId === c.id);
        return {
          personId: c.id,
          uhid: c.uhid,
          fullName: c.fullName,
          dob: c.dob,
          gender: c.gender,
          phoneMasked: maskPhone(c.phone),
          score: s.score,
          reasons: s.reasons,
          visitCount: own.length,
          lastVisit: own[0] ? { clientName: own[0].clientName, campName: own[0].campName, date: own[0].campDate } : null,
          // Cannot be linked if that person is already registered in this camp.
          alreadyInThisCamp: own.some((v) => v.campId === visit.campId),
        };
      })
      .filter((m) => !m.alreadyInThisCamp);
  } catch (err: unknown) {
    console.error("getPossibleMatches error:", err);
    return [];
  }
}

/**
 * Confirms that this visit's person is the same human being as `targetPersonId`.
 * The visit's person is merged into the target (never deleted; marked merged_into).
 * If BOTH already have issued UHIDs, a Camp Coordinator / Super Admin must confirm with a
 * reason, because one UHID is retired (kept in the audit trail).
 */
export async function confirmSamePerson(params: { employeeId: string; targetPersonId: string; reason?: string }) {
  try {
    const user = await requireUser(PERSON_LINK_ROLES);
    await assertEmployeeAccess(user, params.employeeId);
    const visit = await loadVisit(params.employeeId);
    if (!visit?.personId) throw new ValidationError("This visit has no person record.");
    if (visit.personId === params.targetPersonId) return { success: true, alreadyLinked: true };

    const [p0, p1] = await Promise.all([
      db.select().from(persons).where(eq(persons.id, visit.personId)).limit(1),
      db.select().from(persons).where(eq(persons.id, params.targetPersonId)).limit(1),
    ]).then(([a, b]) => [a[0], b[0]]);
    if (!p1 || p1.mergedIntoPersonId) throw new ValidationError("The selected person record no longer exists.");

    // A person can only have one visit per camp.
    const [v0, v1] = await Promise.all([
      db.select({ campId: employees.campId }).from(employees).where(eq(employees.personId, p0.id)),
      db.select({ campId: employees.campId }).from(employees).where(eq(employees.personId, p1.id)),
    ]);
    const camps1 = new Set(v1.map((v) => v.campId));
    if (v0.some((v) => camps1.has(v.campId))) {
      throw new ValidationError("Both records already have a visit in the same camp; they cannot be linked.");
    }

    const reason = cleanText(params.reason);
    const bothHaveUhid = Boolean(p0.uhid && p1.uhid && p0.uhid !== p1.uhid);
    if (bothHaveUhid) {
      if (!hasRole(user.role, UNLOCK_APPROVER_ROLES)) {
        throw new ValidationError(
          "Both records already have a UHID. Only the Camp Coordinator or Super Admin can confirm this link."
        );
      }
      if (!reason) throw new ValidationError("A reason is required when both records already have a UHID.");
    }
    const survivorUhid = p1.uhid ?? p0.uhid ?? null;

    await withTransaction(async (tx) => {
      if (p0.uhid && !p1.uhid) {
        await tx.update(persons).set({ uhid: null }).where(eq(persons.id, p0.id));
        await tx.update(persons).set({ uhid: p0.uhid }).where(eq(persons.id, p1.id));
      }
      await tx.update(employees).set({ personId: p1.id }).where(eq(employees.personId, p0.id));
      await tx.update(clientEmployees).set({ personId: p1.id, updatedAt: new Date() }).where(eq(clientEmployees.personId, p0.id));
      if (survivorUhid) {
        // Checked-in visits carry the surviving UHID ("PRE-…" placeholders stay until check-in).
        await tx
          .update(employees)
          .set({ uhid: survivorUhid, barcode: survivorUhid })
          .where(and(eq(employees.personId, p1.id), sql`${employees.uhid} NOT LIKE 'PRE-%'`, ne(employees.uhid, survivorUhid)));
      }
      // Fill gaps on the surviving person from the merged one (never overwrite existing values).
      await tx
        .update(persons)
        .set({
          dob: p1.dob ?? p0.dob,
          gender: p1.gender ?? p0.gender,
          phone: p1.phone ?? p0.phone,
          phoneKey: p1.phoneKey ?? p0.phoneKey,
          email: p1.email ?? p0.email,
          bloodGroup: p1.bloodGroup ?? p0.bloodGroup,
          maritalStatus: p1.maritalStatus ?? p0.maritalStatus,
          updatedAt: new Date(),
        })
        .where(eq(persons.id, p1.id));
      await tx
        .update(persons)
        .set({ mergedIntoPersonId: p1.id, uhid: null, updatedAt: new Date() })
        .where(eq(persons.id, p0.id));
    });

    await writeAudit(user, {
      action: "PERSON_LINK_CONFIRMED",
      entityType: "PERSON",
      entityId: p1.id,
      previousState: { mergedPerson: p0, survivingPerson: p1 },
      newState: {
        survivingPersonId: p1.id,
        survivingUhid: survivorUhid,
        retiredUhid: bothHaveUhid ? p0.uhid : null,
        visitId: params.employeeId,
        reason,
      },
    });

    revalidatePath("/reception");
    return { success: true, survivingUhid: survivorUhid };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

/**
 * The person's OTHER visits (any client) for Vyora doctors / oversight staff.
 * Client users can never call this (role check), so they never see other clients' data.
 */
export async function getPersonHistory(employeeId: string) {
  try {
    const user = await requireUser(PERSON_HISTORY_ROLES);
    await assertEmployeeAccess(user, employeeId);
    const visit = await loadVisit(employeeId);
    if (!visit?.personId) return [];

    const others = await db
      .select({
        visitId: employees.id,
        campName: camps.name,
        campDate: camps.startDate,
        clientName: clients.name,
        empCode: employees.empCode,
        department: employees.department,
        checkInStatus: employees.checkInStatus,
        bmi: employees.bmi,
        bpSystolic: employees.nurseBpSystolic,
        bpDiastolic: employees.nurseBpDiastolic,
        doctorBpSystolic: employees.doctorBpSystolic,
        doctorBpDiastolic: employees.doctorBpDiastolic,
        exitStatus: employees.exitStatus,
      })
      .from(employees)
      .innerJoin(camps, eq(employees.campId, camps.id))
      .innerJoin(clients, eq(employees.clientId, clients.id))
      // Only visits that actually happened (checked in), never archived demo camps.
      .where(
        and(
          eq(employees.personId, visit.personId),
          ne(employees.id, employeeId),
          eq(employees.checkInStatus, "CHECKED_IN"),
          notInArray(camps.status, HIDDEN_CAMP_STATUSES)
        )
      )
      .orderBy(desc(camps.startDate))
      .limit(20);
    if (others.length === 0) return [];

    const ids = others.map((o) => o.visitId);
    const [reviews, abnormal] = await Promise.all([
      db
        .select({
          employeeId: doctorReviews.employeeId,
          fitnessStatus: doctorReviews.fitnessStatus,
          recommendations: doctorReviews.recommendations,
          doctorName: doctorReviews.doctorName,
          signedAt: doctorReviews.signedAt,
        })
        .from(doctorReviews)
        .where(inArray(doctorReviews.employeeId, ids)),
      db
        .select({
          employeeId: diagnosticRecords.employeeId,
          station: diagnosticRecords.station,
          findingsSummary: diagnosticRecords.findingsSummary,
        })
        .from(diagnosticRecords)
        .where(and(inArray(diagnosticRecords.employeeId, ids), eq(diagnosticRecords.isAbnormal, true))),
    ]);

    await writeAudit(user, {
      action: "PERSON_HISTORY_VIEWED",
      entityType: "EMPLOYEE",
      entityId: employeeId,
      newState: { visitsShown: ids.length },
    });

    return others.map((o) => {
      const r = reviews.find((x) => x.employeeId === o.visitId);
      return {
        ...o,
        fitnessStatus: r?.fitnessStatus ?? null,
        conclusion: r?.recommendations ?? null,
        signedBy: r?.doctorName ?? null,
        signedAt: r?.signedAt ?? null,
        abnormalFindings: abnormal
          .filter((a) => a.employeeId === o.visitId)
          .map((a) => ({ station: a.station, summary: a.findingsSummary })),
      };
    });
  } catch (err: unknown) {
    console.error("getPersonHistory error:", err);
    return [];
  }
}
