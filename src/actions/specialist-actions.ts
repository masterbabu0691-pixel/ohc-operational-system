// src/actions/specialist-actions.ts
"use server";
// Specialist sign-off (owner decisions 27-11-2026). Specialists see only the tests of camps they are
// assigned to, open the uploaded report, and sign it: their approved signature block is stamped on
// a copy of the report (original kept). Office Doctor sign-off waits until they have signed.
import { and, desc, eq, inArray, notInArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { camps, clients, diagnosticRecords, employees, files, specialistSignoffs, systemSettings, users } from "@/db/schema";
import { assertCampAccess, requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { COORDINATOR_ROLES } from "@/lib/policy";
import { ValidationError, cleanText, toActionError } from "@/lib/action-errors";
import { HIDDEN_CAMP_STATUSES } from "@/lib/camp-config";
import { SIGN_POSITIONS, SPECIALIST_CONFIG_KEY, loadSpecialistConfig, mergeSpecialistConfig, signableStations, type SpecialistConfig } from "@/lib/specialist-config";
import {
  cleanAssignments,
  campSpecialistAssignments,
  isAssignedSpecialist,
  readStoredFile,
  deskReportRows,
  type SignBlock,
} from "@/lib/specialist-signoff";
import { loadSiteSettings } from "@/lib/site-settings";
import { loadDesk } from "@/lib/desk-store";
import { buildSpecialistReport, deskReportTitle, hasNurseVision, nurseVisionRows } from "@/lib/specialist-report";

/** "Vision Screening_ Computerized" → "VISION SCREENING REPORT (OPHTHALMIC)"; other desks: "<NAME> REPORT". */
import { getStorage, sha256Hex, storageKeyFor } from "@/lib/storage";
import { indiaDate, printDate } from "@/lib/validity";

// ---------------------------------------------------------------- configuration (Super Admin)

export async function getSpecialistConfig(): Promise<{ config: SpecialistConfig; canEdit: boolean; stations: { station: string; label: string }[] }> {
  const user = await requireUser([...COORDINATOR_ROLES]);
  return { config: await loadSpecialistConfig(), canEdit: user.role === "SUPER_ADMIN", stations: await signableStations() };
}

export async function saveSpecialistConfig(input: SpecialistConfig) {
  try {
    const user = await requireUser(["SUPER_ADMIN"]);
    const before = await loadSpecialistConfig();
    const next = mergeSpecialistConfig(input, await signableStations());
    for (const r of next.rules) {
      if (!next.specialties.includes(r.specialty)) throw new ValidationError(`"${r.specialty}" is not in the specialty list.`);
      if (!(SIGN_POSITIONS as readonly string[]).includes(r.position)) throw new ValidationError("Invalid signature position.");
    }
    await db
      .insert(systemSettings)
      .values({ key: SPECIALIST_CONFIG_KEY, value: next, updatedAt: new Date() })
      .onConflictDoUpdate({ target: systemSettings.key, set: { value: next, updatedAt: new Date() } });
    await writeAudit(user, { action: "SPECIALIST_CONFIG_UPDATED", entityType: "SYSTEM_SETTING", entityId: SPECIALIST_CONFIG_KEY, previousState: before, newState: next });
    return { success: true, config: next };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

/** Active specialist doctors (for choosing per client / camp). */
export async function listSpecialists() {
  try {
    await requireUser([...COORDINATOR_ROLES]);
    return await db
      .select({ id: users.id, name: users.name, specialty: users.specialty, qualification: users.qualification, signatureApproved: users.signatureFileId })
      .from(users)
      .where(and(eq(users.role, "SPECIALIST_DOCTOR"), eq(users.isActive, true)));
  } catch {
    return [];
  }
}

/** Camp-level specialist per test (overrides the client default; "" = not needed for this camp). */
export async function setCampSpecialists(params: { campId: string; assignments: Record<string, string> }) {
  try {
    const user = await requireUser([...COORDINATOR_ROLES]);
    await assertCampAccess(user, params.campId);
    const clean = await cleanAssignments(params.assignments, true);
    const before = (await db.select({ a: camps.specialistAssignments }).from(camps).where(eq(camps.id, params.campId)).limit(1))[0]?.a ?? {};
    await db.update(camps).set({ specialistAssignments: clean }).where(eq(camps.id, params.campId));
    await writeAudit(user, { action: "CAMP_SPECIALISTS_SET", entityType: "CAMP", entityId: params.campId, previousState: before, newState: clean });
    return { success: true, effective: await campSpecialistAssignments(params.campId) };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

export async function getCampSpecialists(campId: string) {
  try {
    const user = await requireUser([...COORDINATOR_ROLES]);
    await assertCampAccess(user, campId);
    const own = (await db.select({ a: camps.specialistAssignments }).from(camps).where(eq(camps.id, campId)).limit(1))[0]?.a ?? {};
    return { camp: own, effective: await campSpecialistAssignments(campId) };
  } catch {
    return { camp: {}, effective: {} };
  }
}

// ---------------------------------------------------------------- specialist queue + signing

export async function getSpecialistQueue() {
  try {
    const user = await requireUser(["SPECIALIST_DOCTOR"]);
    const all = await db
      .select({ id: camps.id, name: camps.name, status: camps.status, clientName: clients.name, client: clients.specialistDefaults, camp: camps.specialistAssignments })
      .from(camps)
      .innerJoin(clients, eq(camps.clientId, clients.id))
      .where(notInArray(camps.status, HIDDEN_CAMP_STATUSES));
    const mine: { campId: string; campName: string; clientName: string; station: string }[] = [];
    for (const c of all) {
      const merged: Record<string, string> = { ...(c.client ?? {}) };
      for (const [k, v] of Object.entries(c.camp ?? {})) {
        if (v === "") delete merged[k];
        else if (v) merged[k] = v;
      }
      for (const [station, uid] of Object.entries(merged)) if (uid === user.id) mine.push({ campId: c.id, campName: c.name, clientName: c.clientName, station });
    }
    // owner 16-12-2026: a few queries per camp + test (was 1–2 per person → minutes for a big camp)
    const rows = [];
    const deskCache = new Map<string, Awaited<ReturnType<typeof loadDesk>>>();
    for (const m of mine) {
      const emps = await db
        .select({
          id: employees.id, name: employees.fullName, uhid: employees.uhid, empCode: employees.empCode,
          nurseVisionDistanceRight: employees.nurseVisionDistanceRight, nurseVisionDistanceLeft: employees.nurseVisionDistanceLeft,
          nurseVisionNearRight: employees.nurseVisionNearRight, nurseVisionNearLeft: employees.nurseVisionNearLeft, nurseColorVision: employees.nurseColorVision,
        })
        .from(employees)
        .where(and(eq(employees.campId, m.campId), eq(employees.checkInStatus, "CHECKED_IN")));
      const signed = await db
        .select({ employeeId: specialistSignoffs.employeeId, signedFileId: specialistSignoffs.signedFileId, signedAt: specialistSignoffs.signedAt })
        .from(specialistSignoffs)
        .where(and(eq(specialistSignoffs.campId, m.campId), eq(specialistSignoffs.station, m.station)));
      const signedBy = new Map(signed.map((x) => [x.employeeId, x]));
      // latest result per person for this test + its active report files – two queries for the whole camp
      const latest = new Map<string, typeof diagnosticRecords.$inferSelect>();
      const filesOf = new Map<string, { id: string; name: string; mimeType: string | null }[]>();
      let desk: Awaited<ReturnType<typeof loadDesk>> | undefined;
      if (m.station !== "VISION_SCREENING") {
        const recs = await db.select().from(diagnosticRecords)
          .where(and(eq(diagnosticRecords.campId, m.campId), eq(diagnosticRecords.station, m.station as never)))
          .orderBy(desc(diagnosticRecords.createdAt));
        for (const r of recs) if (!latest.has(r.employeeId)) latest.set(r.employeeId, r);
        const recIds = [...latest.values()].map((r) => r.id);
        for (let i = 0; i < recIds.length; i += 1000) {
          const fl = await db.select({ id: files.id, name: files.originalName, mimeType: files.mimeType, entityId: files.entityId, status: files.status }).from(files)
            .where(and(eq(files.entityType, "DIAGNOSTIC_RECORD"), inArray(files.entityId, recIds.slice(i, i + 1000))));
          for (const x of fl) if (x.status === "ACTIVE" && x.entityId) filesOf.set(x.entityId, [...(filesOf.get(x.entityId) ?? []), { id: x.id, name: x.name, mimeType: x.mimeType }]);
        }
        if (m.station.startsWith("DESK_")) {
          if (!deskCache.has(m.station)) deskCache.set(m.station, await loadDesk(m.station));
          desk = deskCache.get(m.station);
        }
      }
      const deskFields = desk?.fields.filter((f) => f.type !== "upload") ?? [];
      for (const e of emps) {
        const s = signedBy.get(e.id);
        let result: {
          findings: string | null; isAbnormal: boolean; reportStatus: string; files: { id: string; name: string; mimeType: string | null }[];
          /** owner 14-12-2026: added desks – a report page is generated from these values when signing */
          generated?: { title: string; rows: { label: string; value: string; abnormal: boolean }[] };
        } | null = null;
        if (m.station === "VISION_SCREENING") {
          // owner 16-12-2026: the doctor sees the nurse's values before signing; people without any value are not listed
          const vrows = nurseVisionRows(e);
          if (!hasNurseVision(vrows)) continue;
          result = { findings: null, isAbnormal: vrows.some((r) => r.abnormal), reportStatus: "COMPLETE", files: [], generated: { title: "VISION SCREENING REPORT", rows: vrows } };
        } else {
          const rec = latest.get(e.id);
          if (!rec) continue; // test not done for this employee
          result = {
            findings: rec.findingsSummary, isAbnormal: rec.isAbnormal, reportStatus: rec.reportStatus, files: filesOf.get(rec.id) ?? [],
            ...(desk && deskFields.length ? { generated: { title: deskReportTitle(desk.name), rows: deskReportRows(desk.fields, (rec.structuredData ?? {}) as Record<string, unknown>) } } : {}),
          };
        }
        rows.push({ ...m, label: desk?.name ?? null, employeeId: e.id, name: e.name, uhid: e.uhid, empCode: e.empCode, result, signedFileId: s?.signedFileId ?? null, signedAt: s?.signedAt ?? null });
      }
    }
    return rows;
  } catch (err) {
    console.error("getSpecialistQueue", err);
    return [];
  }
}

export async function signSpecialistReport(params: { employeeId: string; campId: string; station: string; fileId?: string; remark?: string }) {
  try {
    const user = await requireUser(["SPECIALIST_DOCTOR"]);
    if (!(await isAssignedSpecialist(user.id, params.campId, params.station))) {
      throw new ValidationError("You are not the assigned specialist for this test in this camp.");
    }
    const me = (await db.select().from(users).where(eq(users.id, user.id)).limit(1))[0];
    if (!me?.signatureFileId) throw new ValidationError("Your signature needs Super Admin approval before you can sign reports.");
    const already = (
      await db
        .select({ id: specialistSignoffs.id })
        .from(specialistSignoffs)
        .where(and(eq(specialistSignoffs.employeeId, params.employeeId), eq(specialistSignoffs.campId, params.campId), eq(specialistSignoffs.station, params.station)))
        .limit(1)
    )[0];
    if (already) throw new ValidationError("This report is already signed.");
    const emp = (await db.select().from(employees).where(and(eq(employees.id, params.employeeId), eq(employees.campId, params.campId))).limit(1))[0];
    if (!emp) throw new ValidationError("Employee not found in this camp.");

    const [config, site, sigFile] = await Promise.all([
      loadSpecialistConfig(),
      loadSiteSettings(),
      db.select().from(files).where(eq(files.id, me.signatureFileId)).limit(1),
    ]);
    const rule = config.rules.find((r) => r.station === params.station);
    if (!rule) throw new ValidationError("This test does not take a specialist sign-off.");
    const stampImg =
      site.stampMode === "image" && site.stampImageFileId
        ? (await db.select().from(files).where(eq(files.id, site.stampImageFileId)).limit(1))[0]
        : undefined;
    const block: SignBlock = {
      signature: sigFile[0] ? { bytes: await readStoredFile(sigFile[0].storageKey), mime: sigFile[0].mimeType } : null,
      name: me.name,
      qualification: me.qualification || "",
      regNo: me.registrationNumber || "—",
      specialty: me.specialty || rule.specialty,
      company: site.companyName,
      signedOn: printDate(indiaDate(new Date())),
      stamp: { mode: site.stampMode, text: site.stampText, image: stampImg ? { bytes: await readStoredFile(stampImg.storageKey), mime: stampImg.mimeType } : null },
    };

    // owner 16-12-2026: the same builder makes the unsigned preview, so the doctor signs what they saw
    const built = await buildSpecialistReport(params, block, rule.position);
    const signed = built.pdf;
    const sourceFileId = built.sourceFileId;

    const id = `fil_${nanoid(14)}`;
    const storageKey = storageKeyFor(id);
    await getStorage().put(storageKey, signed);
    await db.insert(files).values({
      id,
      kind: "SIGNED_REPORT",
      storageKey,
      originalName: `${params.station.toLowerCase()}-signed-${emp.uhid}.pdf`,
      mimeType: "application/pdf",
      sizeBytes: signed.length,
      sha256: sha256Hex(signed),
      clientId: emp.clientId,
      campId: params.campId,
      employeeId: params.employeeId,
      station: params.station,
      entityType: "SPECIALIST_SIGNOFF",
      uploadedBy: user.id,
      uploadedByName: user.name,
    });
    const signoffId = `sso_${nanoid(12)}`;
    await db.insert(specialistSignoffs).values({
      id: signoffId,
      employeeId: params.employeeId,
      campId: params.campId,
      station: params.station,
      specialistId: user.id,
      specialistName: me.name,
      specialty: me.specialty || rule.specialty,
      sourceFileId,
      signedFileId: id,
      remark: cleanText(params.remark),
    });
    await db.update(files).set({ entityId: signoffId }).where(eq(files.id, id));
    await writeAudit(user, {
      action: "SPECIALIST_REPORT_SIGNED",
      entityType: "EMPLOYEE",
      entityId: params.employeeId,
      newState: { campId: params.campId, station: params.station, sourceFileId, signedFileId: id, remark: cleanText(params.remark) },
    });
    revalidatePath("/specialist");
    revalidatePath("/doctor/office");
    return { success: true, signedFileId: id };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}
