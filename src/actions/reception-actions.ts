// src/actions/reception-actions.ts
"use server";

import { db } from "@/db";
import {
  employees,
  camps,
  clientPackages,
  agencies,
  services,
  stationChecklist,
} from "@/db/schema";
import { eq, inArray, and } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { nanoid } from "nanoid";
import { assertCampAccess, requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { generateNextUhid } from "@/lib/uhid";
import { COORDINATOR_ROLES, DOCTOR_ROLES, RECEPTION_ROLES } from "@/lib/policy";
import {
  CLINICAL_RANGES,
  ValidationError,
  calculateBmi,
  cleanText,
  optionalNumber,
  requireText,
  toActionError,
} from "@/lib/action-errors";

const RECEPTION_LIST_ROLES = [...RECEPTION_ROLES, ...DOCTOR_ROLES, "AUDITOR" as const];

// 1. Get employees strictly for the selected camp WITH Agency Name
export async function getCampReceptionList(campId: string) {
  try {
    const user = await requireUser(RECEPTION_LIST_ROLES);
    await assertCampAccess(user, campId);
    return await db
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
        photoUrl: employees.photoUrl,
        heightCm: employees.heightCm,
        weightKg: employees.weightKg,
        bmi: employees.bmi,
        hazardProfile: employees.hazardProfile,
        assignedServiceIds: employees.assignedServiceIds,
        specialContainerRequired: employees.specialContainerRequired,
        specialContainerName: employees.specialContainerName,
        checkInStatus: employees.checkInStatus,
        checkedInAt: employees.checkedInAt,
        agencyId: employees.agencyId,
        agencyName: agencies.name,
      })
      .from(employees)
      .leftJoin(agencies, eq(employees.agencyId, agencies.id))
      .where(eq(employees.campId, campId))
      .orderBy(employees.fullName);
  } catch (err: unknown) {
    console.error("Error fetching camp reception list:", err);
    return [];
  }
}

// 2. Fetch camp's contracted package services & client agencies for Special Assign Desk / Walk-In
export async function getCampPackageAndAgencies(campId: string) {
  try {
    const user = await requireUser([...RECEPTION_ROLES, ...COORDINATOR_ROLES]);
    await assertCampAccess(user, campId);
    const campRows = await db
      .select({
        id: camps.id,
        clientId: camps.clientId,
        packageId: camps.packageId,
      })
      .from(camps)
      .where(eq(camps.id, campId))
      .limit(1);

    if (campRows.length === 0) {
      return { agencies: [], packageServices: [], allServices: [] };
    }

    const { clientId, packageId } = campRows[0];

    const [clientAgencies, pkgRows, allActiveServices] = await Promise.all([
      db.select().from(agencies).where(eq(agencies.clientId, clientId)),
      db.select().from(clientPackages).where(eq(clientPackages.id, packageId)).limit(1),
      db.select().from(services).where(eq(services.isActive, true)),
    ]);

    const packageServiceIds = pkgRows[0]?.activeServiceIds || [];

    return {
      agencies: clientAgencies,
      packageServiceIds,
      allServices: allActiveServices,
    };
  } catch (err: unknown) {
    console.error("Error fetching camp package & agencies:", err);
    return { agencies: [], packageServiceIds: [], allServices: [] };
  }
}

// 3. On-Site Walk-In Registration + Immediate Check-In & Station Assignment
export async function registerWalkInEmployeeAndCheckIn(input: {
  campId: string;
  fullName: string;
  empCode?: string;
  age?: number | string | null;
  gender?: string | null;
  department?: string;
  designation?: string;
  phone?: string;
  agencyId?: string;
  heightCm: string;
  weightKg: string;
  assignedServiceIds: string[];
  specialContainerRequired?: boolean;
  specialContainerName?: string;
}) {
  try {
    const actor = await requireUser(RECEPTION_ROLES);
    const camp = await assertCampAccess(actor, input.campId);
    const clientId = camp.clientId;

    const fullName = requireText(input.fullName, "Full name");
    const ageRaw = optionalNumber(input.age ?? null, "Age", CLINICAL_RANGES.age);
    const age = ageRaw === null ? null : Number(ageRaw);
    const gender = cleanText(input.gender)?.toUpperCase() || null;
    const heightCm = optionalNumber(input.heightCm, "Height (cm)", CLINICAL_RANGES.heightCm);
    const weightKg = optionalNumber(input.weightKg, "Weight (kg)", CLINICAL_RANGES.weightKg);
    const bmi = calculateBmi(heightCm, weightKg);

    const serviceIds = Array.isArray(input.assignedServiceIds) ? input.assignedServiceIds : [];
    const specialName = cleanText(input.specialContainerName);
    if (input.specialContainerRequired && !specialName) {
      throw new ValidationError("Enter the special container / tube name.");
    }

    if (input.agencyId) {
      const agency = await db
        .select({ id: agencies.id })
        .from(agencies)
        .where(and(eq(agencies.id, input.agencyId), eq(agencies.clientId, clientId)))
        .limit(1);
      if (agency.length === 0) throw new ValidationError("Selected agency does not belong to this client.");
    }

    // 1. Generate atomic sequential UHID
    const nextUhid = await generateNextUhid();

    const empId = `emp_${nanoid(10)}`;
    const finalEmpCode = cleanText(input.empCode)?.toUpperCase() || `WALKIN-${nanoid(5).toUpperCase()}`;

    // 2. Insert Walk-In Employee as CHECKED_IN (missing data stays NULL — never invented)
    await db.insert(employees).values({
      id: empId,
      uhid: nextUhid,
      clientId,
      agencyId: input.agencyId || null,
      campId: input.campId,
      empCode: finalEmpCode,
      fullName,
      gender,
      age,
      department: cleanText(input.department),
      designation: cleanText(input.designation),
      phone: cleanText(input.phone),
      barcode: nextUhid,
      heightCm,
      weightKg,
      bmi,
      assignedServiceIds: serviceIds,
      specialContainerRequired: Boolean(input.specialContainerRequired),
      specialContainerName: input.specialContainerRequired ? specialName : null,
      checkInStatus: "CHECKED_IN",
      checkedInAt: new Date(),
    });

    // 3. Build Station Checklist strictly from assignedServiceIds
    if (serviceIds.length > 0) {
      const selectedServices = await db
        .select({ station: services.station })
        .from(services)
        .where(inArray(services.id, serviceIds));

      const uniqueStations = Array.from(new Set(selectedServices.map((s) => s.station)));

      if (uniqueStations.length > 0) {
        await db.insert(stationChecklist).values(
          uniqueStations.map((station) => ({
            id: `chk_${nanoid(10)}`,
            employeeId: empId,
            campId: input.campId,
            station,
            status: "PENDING",
            arrivalStatus: "PENDING" as const,
            isLocked: false,
          }))
        );
      }
    }

    await writeAudit(actor, {
      action: "WALK_IN_REGISTERED",
      entityType: "EMPLOYEE",
      entityId: empId,
      newState: { campId: input.campId, uhid: nextUhid, empCode: finalEmpCode, fullName, age, gender, heightCm, weightKg, bmi, serviceIds },
    });

    revalidatePath("/reception");
    revalidatePath("/admin");
    return { success: true, employeeId: empId, uhid: nextUhid, bmi, empCode: finalEmpCode };
  } catch (error: unknown) {
    return { success: false, error: toActionError(error) };
  }
}

// NOTE (Phase 1): unused `checkInEmployee` (hardcoded service→station map) was removed.
// Reception check-in is `receptionCheckIn` in clinical-actions.ts.
