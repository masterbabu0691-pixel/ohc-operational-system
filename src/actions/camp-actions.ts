// src/actions/camp-actions.ts
"use server";

import { db } from "@/db";
import { camps, clients, clientPackages, agencies, employees, services } from "@/db/schema";
import { nanoid } from "nanoid";
import { revalidatePath } from "next/cache";
import { eq, desc, and, inArray } from "drizzle-orm";
import { assertCampAccess, assertClientAccess, clientScopeOf, requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { COORDINATOR_ROLES, RECEPTION_ROLES } from "@/lib/policy";
import { CLINICAL_RANGES, ValidationError, cleanText, toActionError } from "@/lib/action-errors";

const MAX_IMPORT_ROWS = 5000;
const ALLOWED_GENDERS = new Set(["MALE", "FEMALE", "OTHER"]);

export async function getClientsForCamp() {
  try {
    const user = await requireUser(RECEPTION_ROLES);
    const scope = clientScopeOf(user);

    const allClients = await db
      .select()
      .from(clients)
      .where(scope ? and(eq(clients.isActive, true), eq(clients.id, scope)) : eq(clients.isActive, true));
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
    };
    await db.insert(camps).values(values);
    await writeAudit(actor, { action: "CAMP_CREATED", entityType: "CAMP", entityId: campId, newState: values });

    revalidatePath("/camps");
    revalidatePath("/admin");
    return { success: true, campId };
  } catch (error: unknown) {
    return { success: false, error: toActionError(error) };
  }
}

export async function getCampsList() {
  try {
    const user = await requireUser();
    const scope = clientScopeOf(user);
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
    return await (scope ? q.where(eq(camps.clientId, scope)) : q).orderBy(desc(camps.createdAt));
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
  }>
) {
  try {
    const actor = await requireUser(RECEPTION_ROLES);
    // The client is always derived from the camp; the client-supplied id is ignored.
    const camp = await assertCampAccess(actor, campId);
    const clientId = camp.clientId;

    if (!Array.isArray(rows) || rows.length === 0) throw new ValidationError("No rows to import.");
    if (rows.length > MAX_IMPORT_ROWS) throw new ValidationError(`Import is limited to ${MAX_IMPORT_ROWS} rows per file.`);

    const [clientAgencies, campRows, allServices] = await Promise.all([
      db.select().from(agencies).where(eq(agencies.clientId, clientId)),
      db.select({ packageId: camps.packageId }).from(camps).where(eq(camps.id, campId)).limit(1),
      db.select().from(services).where(eq(services.isActive, true)),
    ]);

    let basePackageServiceIds: string[] = [];
    if (campRows[0]?.packageId) {
      const pkg = await db
        .select({ activeServiceIds: clientPackages.activeServiceIds })
        .from(clientPackages)
        .where(eq(clientPackages.id, campRows[0].packageId))
        .limit(1);
      basePackageServiceIds = pkg[0]?.activeServiceIds || [];
    }

    const defaultAgency = clientAgencies[0]?.id || null;
    const rowErrors: string[] = [];
    let missingAge = 0;
    let missingGender = 0;

    const recordsToInsert = rows.flatMap((row, idx) => {
      const lineNo = idx + 2; // header is row 1 in the spreadsheet
      const empCode = cleanText(row.empCode)?.toUpperCase();
      const fullName = cleanText(row.fullName);
      if (!empCode || !fullName) {
        rowErrors.push(`Row ${lineNo}: Employee code and full name are required.`);
        return [];
      }

      // Never invent demographics: blank → NULL, invalid → row rejected.
      let age: number | null = null;
      const rawAge = row.age === null || row.age === undefined ? "" : String(row.age).trim();
      if (rawAge) {
        const n = Number(rawAge);
        if (!Number.isInteger(n) || n < CLINICAL_RANGES.age.min || n > CLINICAL_RANGES.age.max) {
          rowErrors.push(`Row ${lineNo} (${empCode}): invalid age "${rawAge}".`);
          return [];
        }
        age = n;
      } else missingAge++;

      let gender: string | null = null;
      const rawGender = cleanText(row.gender)?.toUpperCase() || null;
      if (rawGender) {
        const normalized = rawGender === "M" ? "MALE" : rawGender === "F" ? "FEMALE" : rawGender;
        if (!ALLOWED_GENDERS.has(normalized)) {
          rowErrors.push(`Row ${lineNo} (${empCode}): unrecognised gender "${rawGender}".`);
          return [];
        }
        gender = normalized;
      } else missingGender++;

      const matchedAgency =
        clientAgencies.find((a) => a.name.toLowerCase() === (row.agencyName || "").trim().toLowerCase())?.id ||
        defaultAgency;

      const uniquePreUhid = `PRE-${clientId.slice(-4)}-${empCode}-${nanoid(4)}`;

      let assignedServiceIds: string[] | null = null;
      let specialContainerRequired = false;
      let specialContainerName: string | null = null;

      if (row.tests && row.tests.trim()) {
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

        if (extraIds.length > 0) {
          assignedServiceIds = Array.from(new Set([...basePackageServiceIds, ...extraIds]));
        }
      }

      return [
        {
          id: `emp_${nanoid(10)}`,
          uhid: uniquePreUhid,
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
          bloodGroup: cleanText(row.bloodGroup),
          assignedServiceIds,
          specialContainerRequired,
          specialContainerName,
          checkInStatus: "PRE_REGISTERED" as const,
        },
      ];
    });

    if (recordsToInsert.length === 0) {
      return { success: false, error: "No valid employee rows to insert.", rowErrors };
    }

    // (client_id, emp_code) is unique: existing employees are skipped, not overwritten.
    // TODO(Phase 2): Person/CampVisit split so returning employees can join a new camp.
    const inserted = await db
      .insert(employees)
      .values(recordsToInsert)
      .onConflictDoNothing()
      .returning({ id: employees.id });

    const skippedExisting = recordsToInsert.length - inserted.length;

    await writeAudit(actor, {
      action: "EMPLOYEE_BULK_IMPORT",
      entityType: "CAMP",
      entityId: campId,
      newState: {
        submittedRows: rows.length,
        inserted: inserted.length,
        skippedExisting,
        rejectedRows: rows.length - recordsToInsert.length,
        missingAge,
        missingGender,
      },
    });

    revalidatePath("/camps");
    revalidatePath("/reception");
    return {
      success: true,
      count: inserted.length,
      skippedExisting,
      rejected: rows.length - recordsToInsert.length,
      missingAge,
      missingGender,
      rowErrors: rowErrors.slice(0, 200),
    };
  } catch (error: unknown) {
    return { success: false, error: toActionError(error) };
  }
}
