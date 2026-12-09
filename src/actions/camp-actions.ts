// src/actions/camp-actions.ts
"use server";

import { staffAccess } from "@/lib/camp-staff";
import { loadCms } from "@/lib/cms-store";
import { matchShift } from "@/lib/cms";
import { db, withTransaction } from "@/db";
import { camps, clients, clientPackages, agencies, employees, services, clientEmployees, persons } from "@/db/schema";
import { nanoid } from "nanoid";
import { revalidatePath } from "next/cache";
import { eq, desc, and, inArray, ne, isNull, ilike } from "drizzle-orm";
import { assertCampAccess, assertClientAccess, clientScopeOf, requireUser, requireUserOrPermission, assertCampWritable } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { COORDINATOR_ROLES, RECEPTION_ROLES, SIGNED_REOPEN_ROLES } from "@/lib/policy";
import { CLINICAL_RANGES, ValidationError, cleanText, requireText, toActionError } from "@/lib/action-errors";
import { parseValidityMonths } from "@/lib/validity";
import { ARCHIVED_CAMP_STATUS, DELETED_CAMP_STATUS, buildCampSnapshot, getCampServiceConfig } from "@/lib/camp-config";
import { namesCompatible } from "@/lib/persons";
import { ATTENDED_OTHER_SITE, newPersonRow, overlappingSiteCampIds } from "@/lib/visits";

import { everyoneTests } from "@/lib/visit-tests";
import { ageFrom, normalizeBloodGroup, normalizeGender, parseFlexibleDate } from "@/lib/import-values";
const MAX_IMPORT_ROWS = 5000;
const ALLOWED_GENDERS = new Set(["MALE", "FEMALE", "OTHER"]);
const INSERT_CHUNK = 300;

export async function getClientsForCamp() {
  try {
    const user = await requireUser(RECEPTION_ROLES);
    const scope = clientScopeOf(user);

    const allClients = await db
      .select()
      .from(clients)
      .where(scope ? and(eq(clients.isActive, true), isNull(clients.deletedAt), eq(clients.id, scope)) : and(eq(clients.isActive, true), isNull(clients.deletedAt)));
    if (allClients.length === 0) return [];

    const ids = allClients.map((c) => c.id);
    const [pkgs, agns] = await Promise.all([
      db.select().from(clientPackages).where(inArray(clientPackages.clientId, ids)),
      db.select().from(agencies).where(inArray(agencies.clientId, ids)),
    ]);

    return allClients.map((client) => ({
      ...client,
      packages: pkgs.filter((p) => p.clientId === client.id),
      agencies: agns.filter((a) => a.clientId === client.id),
    }));
  } catch (err: unknown) {
    console.error("Error fetching clients for camp:", err);
    return [];
  }
}

export async function createCamp(formData: {
  clientId: string;
  packageId: string;
  name: string;
  location: string;
  startDate: string;
  endDate: string;
}) {
  try {
    const actor = await requireUser(COORDINATOR_ROLES);
    assertClientAccess(actor, formData.clientId);

    const name = cleanText(formData.name);
    const location = cleanText(formData.location);
    if (!name || !location) throw new ValidationError("Camp name and location are required.");
    if (!formData.startDate || !formData.endDate) throw new ValidationError("Start and end dates are required.");
    if (formData.endDate < formData.startDate) throw new ValidationError("End date cannot be before start date.");

    const pkg = await db
      .select({ id: clientPackages.id })
      .from(clientPackages)
      .where(and(eq(clientPackages.id, formData.packageId), eq(clientPackages.clientId, formData.clientId)))
      .limit(1);
    if (pkg.length === 0) throw new ValidationError("The selected package does not belong to this client.");

    // Freeze the package for this camp: later package edits never change this camp.
    const snapshot = await buildCampSnapshot(formData.packageId, "camp-created");

    const campId = `cmp_${nanoid(10)}`;
    const values = {
      id: campId,
      clientId: formData.clientId,
      packageId: formData.packageId,
      name,
      location,
      startDate: formData.startDate,
      endDate: formData.endDate,
      status: "ACTIVE",
      configSnapshot: snapshot,
      snapshotAt: new Date(),
    };
    await db.insert(camps).values(values);
    await writeAudit(actor, {
      action: "CAMP_CREATED",
      entityType: "CAMP",
      entityId: campId,
      newState: { ...values, configSnapshot: { packageId: snapshot.packageId, serviceIds: snapshot.serviceIds } },
    });

    revalidatePath("/camps");
    revalidatePath("/admin");
    return { success: true, campId };
  } catch (error: unknown) {
    return { success: false, error: toActionError(error) };
  }
}

/**
 * Super Admin only: re-copy the client's CURRENT package into an existing camp
 * (e.g. the package was corrected before the camp started). Audited with the old snapshot.
 */
export async function refreshCampSnapshot(params: { campId: string; reason: string }) {
  try {
    const actor = await requireUser(SIGNED_REOPEN_ROLES);
    // Zero-internet camp: camp-day work happens on the camp server while the camp is linked.
    await assertCampWritable(await assertCampAccess(actor, params.campId));
    const reason = requireText(params.reason, "Reason");
    const camp = (await db.select().from(camps).where(eq(camps.id, params.campId)).limit(1))[0];
    const snapshot = await buildCampSnapshot(camp.packageId, "super-admin-refresh");
    await db.update(camps).set({ configSnapshot: snapshot, snapshotAt: new Date() }).where(eq(camps.id, params.campId));
    await writeAudit(actor, {
      action: "CAMP_SNAPSHOT_REFRESHED",
      entityType: "CAMP",
      entityId: params.campId,
      previousState: camp.configSnapshot,
      newState: { serviceIds: snapshot.serviceIds, reason },
    });
    revalidatePath("/camps");
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err) };
  }
}

export async function getCampsList(opts?: { includeArchived?: boolean }) {
  try {
    const user = await requireUser();
    const scope = clientScopeOf(user);
    // Archived demo camps and deactivated clients are hidden, except for admins who ask for them.
    const showAll = Boolean(opts?.includeArchived) && (user.role === "SUPER_ADMIN" || user.role === "ADMIN");
    const filters = [
      ...(scope ? [eq(camps.clientId, scope)] : []),
      // Recycle bin: deleted camps / clients never show, not even with "show all".
      ne(camps.status, DELETED_CAMP_STATUS),
      isNull(clients.deletedAt),
      ...(showAll ? [] : [ne(camps.status, ARCHIVED_CAMP_STATUS), eq(clients.isActive, true)]),
    ];
    // 0028: camp-day staff see only the camps they are assigned to.
    const access = await staffAccess(user);
    if (access.limited) filters.push(access.campIds.length ? inArray(camps.id, access.campIds) : eq(camps.id, "__none__"));
    const q = db
      .select({
        id: camps.id,
        name: camps.name,
        location: camps.location,
        startDate: camps.startDate,
        endDate: camps.endDate,
        status: camps.status,
        clientId: camps.clientId,
        clientName: clients.name,
        clientCode: clients.code,
        packageId: camps.packageId,
      })
      .from(camps)
      .innerJoin(clients, eq(camps.clientId, clients.id));
    return await (filters.length ? q.where(and(...filters)) : q).orderBy(desc(camps.createdAt));
  } catch {
    return [];
  }
}

export async function bulkUploadEmployees(
  campId: string,
  _clientIdFromClient: string,
  rows: Array<{
    empCode: string;
    fullName: string;
    age?: number | string | null;
    gender?: string | null;
    department?: string;
    designation?: string;
    agencyName?: string;
    phone?: string;
    bloodGroup?: string;
    tests?: string;
    /** Certificate validity for this employee in months (blank = client default). */
    validityMonths?: number | string | null;
    /** 0026 (standard sheet): date of birth, date of joining, plant / location, shift, other client columns. */
    dob?: string | number | null;
    dateOfJoining?: string | number | null;
    plant?: string;
    shift?: string;
    extraDetails?: Record<string, string>;
    /**
     * 0027 – Excel converter rows: the person's exact tests (service ids). With `onlyListed` the person gets
     * ONLY these tests (no regular check-up – e.g. permanent staff on an X-ray/PFT list); otherwise the
     * package's "for everyone" tests + these.
     */
    serviceIds?: string[];
    onlyListed?: boolean;
    /** No employee code in the client's files → a temporary code NOCODE-C<camp no>-<n> is given (per camp). */
    noCode?: boolean;
    employeeType?: string;
    dutyShift?: string;
  }>,
  /** 0027: converter import – unknown contractors are created under the client (listed in the result). */
  opts?: { fromConverter?: boolean }
) {
  try {
    // Converter imports: whoever the Super Admin allowed ("converter"); normal imports: reception roles.
    const actor = opts?.fromConverter ? await requireUserOrPermission([], "converter") : await requireUser(RECEPTION_ROLES);
    // The client is always derived from the camp; the client-supplied id is ignored.
    const camp = await assertCampAccess(actor, campId);
    // Zero-internet camp: camp-day work happens on the camp server while the camp is linked.
    await assertCampWritable(camp);
    const clientId = camp.clientId;

    if (!Array.isArray(rows) || rows.length === 0) throw new ValidationError("No rows to import.");
    if (rows.length > MAX_IMPORT_ROWS) throw new ValidationError(`Import is limited to ${MAX_IMPORT_ROWS} rows per file.`);

    const [clientAgencies, campConfig, allServices, existingEmployments, existingVisits] = await Promise.all([
      db.select().from(agencies).where(eq(agencies.clientId, clientId)),
      getCampServiceConfig(campId),
      db.select().from(services).where(eq(services.isActive, true)),
      db
        .select({
          id: clientEmployees.id,
          empCode: clientEmployees.empCode,
          personId: persons.id,
          personName: persons.fullName,
          personUhid: persons.uhid,
        })
        .from(clientEmployees)
        .innerJoin(persons, eq(clientEmployees.personId, persons.id))
        .where(eq(clientEmployees.clientId, clientId)),
      db.select({ empCode: employees.empCode, personId: employees.personId }).from(employees).where(eq(employees.campId, campId)),
    ]);

    // 0026: everyone gets the package's "for everyone" tests; "selected only" tests only when the row lists them.
    const basePackageServiceIds = everyoneTests(campConfig.serviceIds, campConfig.optionalServiceIds);
    // 0027: the client's shift words ("C", "3", "NIGHT") → the Super Admin's shift names.
    const cmsContent = await loadCms();
    const employmentByCode = new Map(existingEmployments.map((e) => [e.empCode, e]));
    const codesInCamp = new Set(existingVisits.map((v) => v.empCode));
    const personsInCamp = new Set(existingVisits.map((v) => v.personId).filter(Boolean));
    const seenInFile = new Set<string>();

    const defaultAgency = clientAgencies[0]?.id || null;
    // 0027: contractors not set up yet → created under the client (converter imports only).
    const newAgencies: { id: string; clientId: string; name: string; code: string }[] = [];
    const agencyFor = (name: string | undefined): string | null => {
      const n = cleanText(name);
      if (!n) return defaultAgency;
      const known = clientAgencies.find((a) => a.name.trim().toLowerCase() === n.toLowerCase()) ?? newAgencies.find((a) => a.name.toLowerCase() === n.toLowerCase());
      if (known) return known.id;
      if (!opts?.fromConverter) return defaultAgency;
      const created = { id: `agn_${nanoid(10)}`, clientId, name: n.slice(0, 120), code: n.toUpperCase().replace(/[^A-Z0-9]/g, "-").slice(0, 40) };
      newAgencies.push(created);
      return created.id;
    };
    // 0027: temporary codes for people without an employee code: NOCODE-C<camp number of this client>-0001 …
    let noCodePrefix = "";
    let noCodeNext = 0;
    if (rows.some((r) => r.noCode && !cleanText(r.empCode))) {
      const clientCamps = await db.select({ id: camps.id }).from(camps).where(eq(camps.clientId, clientId)).orderBy(camps.createdAt, camps.id);
      const campNo = clientCamps.findIndex((c) => c.id === campId) + 1;
      noCodePrefix = `NOCODE-C${String(campNo).padStart(2, "0")}-`;
      const used = await db.select({ code: clientEmployees.empCode }).from(clientEmployees).where(and(eq(clientEmployees.clientId, clientId), ilike(clientEmployees.empCode, `${noCodePrefix}%`)));
      noCodeNext = used.reduce((m, u) => Math.max(m, Number(u.code.slice(noCodePrefix.length)) || 0), 0);
    }
    const activeIds = new Set(allServices.map((s) => s.id));
    const cmsShift = (v: unknown) => matchShift(cmsContent, v);
    const rowErrors: string[] = [];
    let missingAge = 0;
    let missingGender = 0;
    let skippedExisting = 0;
    let returning = 0;

    const newPersons: ReturnType<typeof newPersonRow>[] = [];
    const newEmployments: (typeof clientEmployees.$inferInsert)[] = [];
    const newVisits: (typeof employees.$inferInsert)[] = [];

    rows.forEach((row, idx) => {
      const lineNo = idx + 2; // header is row 1 in the spreadsheet
      let empCode = cleanText(row.empCode)?.toUpperCase();
      if (!empCode && row.noCode && noCodePrefix) empCode = `${noCodePrefix}${String(++noCodeNext).padStart(4, "0")}`;
      const fullName = cleanText(row.fullName);
      if (!empCode || !fullName) {
        rowErrors.push(`Row ${lineNo}: Employee code and full name are required.`);
        return;
      }
      if (seenInFile.has(empCode)) {
        rowErrors.push(`Row ${lineNo} (${empCode}): Emp Code appears more than once in this file.`);
        return;
      }
      seenInFile.add(empCode);
      if (codesInCamp.has(empCode)) {
        skippedExisting++;
        return;
      }

      // Never invent demographics: blank → NULL, invalid → row rejected.
      let age: number | null = null;
      const rawAge = row.age === null || row.age === undefined ? "" : String(row.age).trim();
      if (rawAge) {
        const n = Number(rawAge);
        if (!Number.isInteger(n) || n < CLINICAL_RANGES.age.min || n > CLINICAL_RANGES.age.max) {
          rowErrors.push(`Row ${lineNo} (${empCode}): invalid age "${rawAge}".`);
          return;
        }
        age = n;
      }

      // Date of birth (Excel date numbers, DD-MM-YYYY …); age from DOB when the age column is empty.
      const dob = parseFlexibleDate(row.dob);
      if (age === null && dob) age = ageFrom(dob);
      if (age === null) missingAge++;
      const dateOfJoining = parseFlexibleDate(row.dateOfJoining);

      // Gender: M/F/Male/Female/Other; "N", "NA", blank → not given (asked at reception), never a rejected row.
      const gender: string | null = normalizeGender(row.gender);
      if (gender && !ALLOWED_GENDERS.has(gender)) return;
      if (!gender) missingGender++;

      let validityMonths: number | null = null;
      try {
        validityMonths = parseValidityMonths(row.validityMonths);
      } catch (e) {
        rowErrors.push(`Row ${lineNo} (${empCode}): ${e instanceof Error ? e.message : "invalid validity"}`);
        return;
      }

      // Owner rule: one Emp Code = one person within this client.
      const existing = employmentByCode.get(empCode);
      if (existing && !namesCompatible(existing.personName, fullName)) {
        rowErrors.push(
          `Row ${lineNo} (${empCode}): this Emp Code already belongs to "${existing.personName}". ` +
            "One Emp Code can only belong to one person."
        );
        return;
      }
      if (existing && personsInCamp.has(existing.personId)) {
        skippedExisting++;
        return;
      }

      const matchedAgency = agencyFor(row.agencyName);

      let assignedServiceIds: string[] | null = null;
      let specialContainerRequired = false;
      let specialContainerName: string | null = null;

      if (Array.isArray(row.serviceIds)) {
        // Converter row: exact tests (only active catalogue tests).
        const ids = Array.from(new Set(row.serviceIds.filter((id) => activeIds.has(id))));
        const unknown = row.serviceIds.filter((id) => !activeIds.has(id));
        if (unknown.length) rowErrors.push(`Row ${lineNo} (${empCode}): test(s) ${unknown.join(", ")} not in the active catalogue (ignored).`);
        if (row.onlyListed && ids.length === 0) {
          rowErrors.push(`Row ${lineNo} (${empCode}): only listed tests, but no test is left to do – not imported.`);
          return;
        }
        assignedServiceIds = row.onlyListed ? ids : Array.from(new Set([...basePackageServiceIds, ...ids]));
        const special = allServices.find((s) => ids.includes(s.id) && s.subCategory === "Special Test");
        if (special) {
          specialContainerRequired = true;
          specialContainerName = allServices.filter((s) => ids.includes(s.id) && s.subCategory === "Special Test").map((s) => s.name).join(", ");
        }
      } else if (row.tests && row.tests.trim()) {
        const tokens = row.tests
          .split(/[,;|]+/)
          .map((t) => t.trim().toLowerCase())
          .filter(Boolean);

        const extraIds: string[] = [];
        for (const tok of tokens) {
          const matchedSrv = allServices.find(
            (s) => s.code.toLowerCase() === tok || s.id.toLowerCase() === tok || s.name.toLowerCase().includes(tok)
          );
          if (matchedSrv) {
            extraIds.push(matchedSrv.id);
            if (matchedSrv.subCategory === "Special Test") {
              specialContainerRequired = true;
              specialContainerName = matchedSrv.name;
            }
          } else {
            rowErrors.push(`Row ${lineNo} (${empCode}): test "${tok}" not found in the service catalogue (ignored).`);
          }
        }
        // 0027: own Excel with a "Check-up" column = "Only listed tests" → only these tests (no regular check-up)
        if (row.onlyListed && extraIds.length === 0) {
          rowErrors.push(`Row ${lineNo} (${empCode}): only listed tests, but no known test is listed – not imported.`);
          return;
        }
        if (extraIds.length > 0) assignedServiceIds = row.onlyListed ? Array.from(new Set(extraIds)) : Array.from(new Set([...basePackageServiceIds, ...extraIds]));
      }

      let personId: string;
      let employmentId: string;
      let uhid: string;
      if (existing) {
        returning++;
        personId = existing.personId;
        employmentId = existing.id;
        uhid = existing.personUhid || `PRE-${clientId.slice(-4)}-${empCode}-${nanoid(4)}`;
      } else {
        const person = newPersonRow({
          clientId,
          campId,
          empCode,
          fullName,
          gender,
          phone: cleanText(row.phone),
          // the client's blood group is only "declared" (kept on the visit); the person's blood group = our lab result
          bloodGroup: null,
          dob,
        });
        newPersons.push(person);
        employmentId = `cem_${nanoid(12)}`;
        newEmployments.push({
          id: employmentId,
          personId: person.id,
          clientId,
          empCode,
          agencyId: matchedAgency,
          department: cleanText(row.department),
          designation: cleanText(row.designation),
        });
        personId = person.id;
        uhid = `PRE-${clientId.slice(-4)}-${empCode}-${nanoid(4)}`;
      }

      newVisits.push({
        id: `emp_${nanoid(10)}`,
        uhid,
        personId,
        clientEmployeeId: employmentId,
        clientId,
        agencyId: matchedAgency,
        campId,
        empCode,
        fullName,
        age,
        gender,
        department: cleanText(row.department),
        designation: cleanText(row.designation),
        phone: cleanText(row.phone),
        dob,
        dateOfJoining,
        declaredBloodGroup: normalizeBloodGroup(row.bloodGroup),
        extraDetails: extraDetailsOf(row),
        dutyShift: cmsShift(row.dutyShift) ?? cmsShift(row.shift),
        employeeType: cleanText(row.employeeType)?.slice(0, 40) ?? null,
        validityMonths,
        assignedServiceIds,
        // the client's plan for this person (null = the "for everyone" tests)
        plannedServiceIds: assignedServiceIds,
        specialContainerRequired,
        specialContainerName,
        checkInStatus: "PRE_REGISTERED",
      });
    });

    if (newVisits.length === 0) {
      return {
        success: skippedExisting > 0,
        error: skippedExisting > 0 ? undefined : "No valid employee rows to insert.",
        count: 0,
        skippedExisting,
        returning: 0,
        rejected: rows.length - skippedExisting,
        missingAge,
        missingGender,
        rowErrors: rowErrors.slice(0, 200),
      };
    }

    // All-or-nothing: persons, employments and visits are written in one transaction.
    await withTransaction(async (tx) => {
      if (newAgencies.length) await tx.insert(agencies).values(newAgencies);
      for (let i = 0; i < newPersons.length; i += INSERT_CHUNK) {
        await tx.insert(persons).values(newPersons.slice(i, i + INSERT_CHUNK));
      }
      for (let i = 0; i < newEmployments.length; i += INSERT_CHUNK) {
        await tx.insert(clientEmployees).values(newEmployments.slice(i, i + INSERT_CHUNK));
      }
      for (let i = 0; i < newVisits.length; i += INSERT_CHUNK) {
        await tx.insert(employees).values(newVisits.slice(i, i + INSERT_CHUNK));
      }
    });

    // Multi-site camps: people already checked in at another site of this company today
    // are marked "Attended at other site" here instead of pending.
    const otherSites = await overlappingSiteCampIds(campId);
    if (otherSites.length) {
      const attendedElsewhere = db
        .select({ personId: employees.personId })
        .from(employees)
        .where(and(inArray(employees.campId, otherSites), eq(employees.checkInStatus, "CHECKED_IN")));
      await db
        .update(employees)
        .set({ checkInStatus: ATTENDED_OTHER_SITE })
        .where(
          and(
            eq(employees.campId, campId),
            eq(employees.checkInStatus, "PRE_REGISTERED"),
            inArray(employees.personId, attendedElsewhere)
          )
        );
    }

    const rejected = rows.length - newVisits.length - skippedExisting;
    await writeAudit(actor, {
      action: "EMPLOYEE_BULK_IMPORT",
      entityType: "CAMP",
      entityId: campId,
      newState: {
        submittedRows: rows.length,
        inserted: newVisits.length,
        returningEmployees: returning,
        newPersons: newPersons.length,
        skippedExisting,
        rejectedRows: rejected,
        missingAge,
        missingGender,
        ...(newAgencies.length ? { contractorsCreated: newAgencies.map((a) => a.name) } : {}),
        ...(opts?.fromConverter ? { source: "EXCEL_CONVERTER" } : {}),
      },
    });
    // owner 09-12-2026: imported tests a desk "takes over" (e.g. Peak Flow → PFR desk) go to that desk
    if (newVisits.length) {
      const { sweepCampTakeovers } = await import("@/lib/desk-takeover");
      await sweepCampTakeovers(campId, { id: actor.id, name: actor.name, role: actor.role });
    }

    revalidatePath("/camps");
    revalidatePath("/reception");
    return {
      success: true,
      count: newVisits.length,
      returning,
      skippedExisting,
      rejected,
      missingAge,
      missingGender,
      contractorsCreated: newAgencies.map((a) => a.name),
      rowErrors: rowErrors.slice(0, 200),
    };
  } catch (error: unknown) {
    return { success: false, error: toActionError(error) };
  }
}

/** Plant / location, shift and other client columns kept with the visit (shown, not used in rules). */
function extraDetailsOf(row: { plant?: string; shift?: string; extraDetails?: Record<string, string> }): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(row.extraDetails ?? {})) {
    const key = String(k).trim().slice(0, 60), val = String(v ?? "").trim().slice(0, 200);
    if (key && val) out[key] = val;
  }
  if (cleanText(row.plant)) out["Plant / Location"] = cleanText(row.plant)!.slice(0, 200);
  if (cleanText(row.shift)) out["Shift"] = cleanText(row.shift)!.slice(0, 200);
  return Object.keys(out).length ? out : null;
}
