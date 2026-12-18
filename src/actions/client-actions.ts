// src/actions/client-actions.ts
"use server";

import { db } from "@/db";
import { clients, agencies, clientPackages, services } from "@/db/schema";
import { eq, desc, isNull } from "drizzle-orm";
import { nanoid } from "nanoid";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/authz";
import { normalizeSlipSettings } from "@/lib/checkin-slip";
import { writeAudit } from "@/lib/audit";
import { ADMIN_ROLES, COORDINATOR_ROLES } from "@/lib/policy";
import { ValidationError, toActionError } from "@/lib/action-errors";
import { parseValidityMonths } from "@/lib/validity";
import { cleanAssignments } from "@/lib/specialist-signoff";

export interface AdditionalContact {
  name: string;
  designation?: string;
  department?: string;
  email?: string;
  phone?: string;
}

// 1. Fetch all available clinical services
/** Client default validity: blank -> null (keep / use 12), invalid -> readable error. */
function clientValidity(raw: unknown): number | null {
  try {
    return parseValidityMonths(raw);
  } catch (e) {
    throw new ValidationError(e instanceof Error ? e.message : "Invalid validity.");
  }
}

/** 0030 (owner 05-12-2026): every package includes the Office doctor review & sign-off (reports are signed there). */
async function withOfficeDoctor<T extends { selectedServiceIds: string[]; optionalServiceIds?: string[] }>(f: T): Promise<T> {
  const office = (await db.select({ id: services.id }).from(services).where(eq(services.code, "SRV_OFFICE_REVIEW")).limit(1))[0]?.id;
  if (!office) return f;
  return {
    ...f,
    selectedServiceIds: Array.from(new Set([...(f.selectedServiceIds ?? []), office])),
    optionalServiceIds: (f.optionalServiceIds ?? []).filter((id) => id !== office),
  };
}

export async function getMasterServices() {
  await requireUser();
  return await db.select().from(services).where(eq(services.isActive, true));
}

// 2. Fetch all clients with their agencies, contacts, and active package
export async function getAllClientsWithDetails() {
  try {
    await requireUser(COORDINATOR_ROLES);
    const [clientRows, agencyRows, packageRows] = await Promise.all([
      db.select().from(clients).where(isNull(clients.deletedAt)).orderBy(desc(clients.createdAt)), // recycle bin: deleted ones are listed there
      db.select().from(agencies),
      db.select().from(clientPackages),
    ]);

    return clientRows.map((c) => {
      const clientAgencies = agencyRows.filter((a) => a.clientId === c.id);
      const pkg = packageRows.find((p) => p.clientId === c.id) || null;
      return {
        ...c,
        additionalContacts: Array.isArray(c.additionalContacts) ? c.additionalContacts : [],
        agencies: clientAgencies,
        packageId: pkg?.id || null,
        packageName: pkg?.name || "Standard Health Checkup Package",
        selectedServiceIds: Array.isArray(pkg?.activeServiceIds) ? pkg.activeServiceIds : [],
        optionalServiceIds: Array.isArray(pkg?.optionalServiceIds) ? pkg.optionalServiceIds : [],
      };
    });
  } catch (error) {
    console.error("getAllClientsWithDetails error:", error);
    return [];
  }
}

// 3. Create client, agencies, and dynamic service package
export async function createClientWithPackage(formData: {
  name: string;
  code?: string;
  contactPerson?: string;
  contactDesignation?: string;
  contactDepartment?: string;
  email?: string;
  phone?: string;
  address?: string;
  totalStrength?: string;
  campMonth?: string;
  /** Phase 3C: hide fitness judgement + doctor remarks on what the client receives. */
  hideJudgementOnReports?: boolean;
  signWithTestsNotDone?: boolean;
  /** Client demands 26-11-2026: leave these names off the summary + health card. */
  hideClientNameOnReports?: boolean;
  hideAgencyNameOnReports?: boolean;
  /** Print the fitness word inside the round stamp. */
  showFitnessInStamp?: boolean;
  /** 0026: print the date of joining on summary / card. */
  printDoj?: boolean;
  /** 0027: shift-wise monitoring (reception picks the duty shift). */
  shiftMonitoring?: boolean;
  /** 0031: reception check-in slip settings (src/lib/checkin-slip.ts). */
  slipSettings?: unknown;
  /** 0031: client HR may edit employee details directly. */
  hrCanEditEmployees?: boolean;
  /** 0026: package tests only for SELECTED employees (subset of selectedServiceIds). */
  optionalServiceIds?: string[];
  /** Tests needing specialist sign-off and the default specialist: { [station]: userId }. */
  specialistDefaults?: Record<string, string>;
  /** Default certificate validity in months (employees may have their own). */
  defaultValidityMonths?: number | string;
  additionalContacts?: AdditionalContact[];
  agenciesList: string[];
  packageName: string;
  selectedServiceIds: string[];
}) {
  try {
    const actor = await requireUser(ADMIN_ROLES);
    formData = await withOfficeDoctor(formData);
    if (!formData.name?.trim()) throw new ValidationError("Client name is required.");
    const clientId = `cli_${nanoid(10)}`;

    const baseCode =
      (
        formData.code?.trim() ||
        formData.name
          .trim()
          .replace(/[^a-zA-Z0-9\s]/g, "")
          .split(/\s+/)
          .slice(0, 2)
          .join("-")
      )
        .toUpperCase()
        .slice(0, 12) || "CLIENT";

    let finalCode = baseCode;
    const existingCode = await db
      .select({ id: clients.id })
      .from(clients)
      .where(eq(clients.code, finalCode))
      .limit(1);

    if (existingCode.length > 0 || !formData.code?.trim()) {
      finalCode = `${baseCode}-${nanoid(4).toUpperCase()}`;
    }

    const cleanContacts = (formData.additionalContacts || [])
      .filter((c) => c.name?.trim())
      .map((c) => ({
        name: c.name.trim(),
        designation: c.designation?.trim() || "",
        department: c.department?.trim() || "",
        email: c.email?.trim() || "",
        phone: c.phone?.trim() || "",
      }));

    await db.insert(clients).values({
      id: clientId,
      name: formData.name.trim(),
      code: finalCode,
      contactPerson: formData.contactPerson?.trim() || null,
      contactDesignation: formData.contactDesignation?.trim() || null,
      contactDepartment: formData.contactDepartment?.trim() || null,
      email: formData.email?.trim() || null,
      phone: formData.phone?.trim() || null,
      address: formData.address?.trim() || null,
      totalStrength: formData.totalStrength?.trim() || null,
      campMonth: formData.campMonth?.trim() || null,
      hideJudgementOnReports: Boolean(formData.hideJudgementOnReports),
      // owner 18-12-2026: ON unless the Super Admin switches it off for this client
      signWithTestsNotDone: formData.signWithTestsNotDone === undefined ? true : Boolean(formData.signWithTestsNotDone),
      hideClientNameOnReports: Boolean(formData.hideClientNameOnReports),
      hideAgencyNameOnReports: Boolean(formData.hideAgencyNameOnReports),
      showFitnessInStamp: Boolean(formData.showFitnessInStamp),
      printDoj: Boolean(formData.printDoj),
      shiftMonitoring: Boolean(formData.shiftMonitoring),
      slipSettings: normalizeSlipSettings(formData.slipSettings) as unknown as Record<string, unknown>,
      hrCanEditEmployees: Boolean(formData.hrCanEditEmployees),
      specialistDefaults: await cleanAssignments(formData.specialistDefaults, false),
      defaultValidityMonths: clientValidity(formData.defaultValidityMonths) ?? 12,
      additionalContacts: cleanContacts,
      isActive: true,
    });

    const agenciesToInsert =
      formData.agenciesList.length > 0 ? formData.agenciesList : ["Direct Payroll"];

    for (const agencyName of agenciesToInsert) {
      if (agencyName.trim()) {
        await db.insert(agencies).values({
          id: `agn_${nanoid(10)}`,
          clientId: clientId,
          name: agencyName.trim(),
          code: agencyName.trim().toUpperCase().replace(/[^A-Z0-9]/g, "-"),
        });
      }
    }

    await db.insert(clientPackages).values({
      id: `pkg_${nanoid(10)}`,
      clientId: clientId,
      name: formData.packageName || "Standard Camp Package",
      activeServiceIds: formData.selectedServiceIds,
      optionalServiceIds: (formData.optionalServiceIds ?? []).filter((id) => formData.selectedServiceIds.includes(id)),
    });

    await writeAudit(actor, {
      action: "CLIENT_CREATED",
      entityType: "CLIENT",
      entityId: clientId,
      newState: {
        name: formData.name.trim(),
        code: finalCode,
        agencies: agenciesToInsert,
        packageName: formData.packageName,
        selectedServiceIds: formData.selectedServiceIds,
      },
    });

    revalidatePath("/clients");
    revalidatePath("/camps");
    revalidatePath("/admin");
    return { success: true, clientId, clientCode: finalCode };
  } catch (error: unknown) {
    return { success: false, error: toActionError(error) };
  }
}

// 4. Update existing client, contacts, agencies (non-destructive), and package
export async function updateClientWithPackage(formData: {
  id: string;
  name: string;
  code: string;
  contactPerson?: string;
  contactDesignation?: string;
  contactDepartment?: string;
  email?: string;
  phone?: string;
  address?: string;
  totalStrength?: string;
  campMonth?: string;
  /** Phase 3C: hide fitness judgement + doctor remarks on what the client receives. */
  hideJudgementOnReports?: boolean;
  signWithTestsNotDone?: boolean;
  /** Client demands 26-11-2026: leave these names off the summary + health card. */
  hideClientNameOnReports?: boolean;
  hideAgencyNameOnReports?: boolean;
  /** Print the fitness word inside the round stamp. */
  showFitnessInStamp?: boolean;
  /** 0026: print the date of joining on summary / card. */
  printDoj?: boolean;
  /** 0027: shift-wise monitoring (reception picks the duty shift). */
  shiftMonitoring?: boolean;
  /** 0031: reception check-in slip settings (src/lib/checkin-slip.ts). */
  slipSettings?: unknown;
  /** 0031: client HR may edit employee details directly. */
  hrCanEditEmployees?: boolean;
  /** 0026: package tests only for SELECTED employees (subset of selectedServiceIds). */
  optionalServiceIds?: string[];
  /** Tests needing specialist sign-off and the default specialist: { [station]: userId }. */
  specialistDefaults?: Record<string, string>;
  /** Default certificate validity in months (employees may have their own). */
  defaultValidityMonths?: number | string;
  additionalContacts?: AdditionalContact[];
  agenciesList: string[];
  packageId?: string | null;
  packageName: string;
  selectedServiceIds: string[];
  isActive?: boolean;
}) {
  try {
    const actor = await requireUser(ADMIN_ROLES);
    formData = await withOfficeDoctor(formData);
    if (!formData.name?.trim() || !formData.code?.trim()) throw new ValidationError("Client name and code are required.");

    const previousClient = (await db.select().from(clients).where(eq(clients.id, formData.id)).limit(1))[0];
    if (!previousClient) throw new ValidationError("Client not found.");
    const previousPackage = formData.packageId
      ? (await db.select().from(clientPackages).where(eq(clientPackages.id, formData.packageId)).limit(1))[0]
      : null;
    if (formData.packageId && (!previousPackage || previousPackage.clientId !== formData.id)) {
      throw new ValidationError("The package does not belong to this client.");
    }

    const cleanContacts = (formData.additionalContacts || [])
      .filter((c) => c.name?.trim())
      .map((c) => ({
        name: c.name.trim(),
        designation: c.designation?.trim() || "",
        department: c.department?.trim() || "",
        email: c.email?.trim() || "",
        phone: c.phone?.trim() || "",
      }));

    await db
      .update(clients)
      .set({
        name: formData.name.trim(),
        code: formData.code.trim().toUpperCase(),
        contactPerson: formData.contactPerson?.trim() || null,
        contactDesignation: formData.contactDesignation?.trim() || null,
        contactDepartment: formData.contactDepartment?.trim() || null,
        email: formData.email?.trim() || null,
        phone: formData.phone?.trim() || null,
        address: formData.address?.trim() || null,
        totalStrength: formData.totalStrength?.trim() || null,
        campMonth: formData.campMonth?.trim() || null,
        ...(formData.hideJudgementOnReports !== undefined ? { hideJudgementOnReports: Boolean(formData.hideJudgementOnReports) } : {}),
        ...(formData.signWithTestsNotDone !== undefined ? { signWithTestsNotDone: Boolean(formData.signWithTestsNotDone) } : {}),
        ...(formData.hideClientNameOnReports !== undefined ? { hideClientNameOnReports: Boolean(formData.hideClientNameOnReports) } : {}),
        ...(formData.hideAgencyNameOnReports !== undefined ? { hideAgencyNameOnReports: Boolean(formData.hideAgencyNameOnReports) } : {}),
        ...(formData.showFitnessInStamp !== undefined ? { showFitnessInStamp: Boolean(formData.showFitnessInStamp) } : {}),
        ...(formData.printDoj !== undefined ? { printDoj: Boolean(formData.printDoj) } : {}),
        ...(formData.shiftMonitoring !== undefined ? { shiftMonitoring: Boolean(formData.shiftMonitoring) } : {}),
        ...(formData.slipSettings !== undefined ? { slipSettings: normalizeSlipSettings(formData.slipSettings) as unknown as Record<string, unknown> } : {}),
        ...(formData.hrCanEditEmployees !== undefined ? { hrCanEditEmployees: Boolean(formData.hrCanEditEmployees) } : {}),
        ...(formData.specialistDefaults !== undefined ? { specialistDefaults: await cleanAssignments(formData.specialistDefaults, false) } : {}),
        ...(clientValidity(formData.defaultValidityMonths) !== null ? { defaultValidityMonths: clientValidity(formData.defaultValidityMonths)! } : {}),
        additionalContacts: cleanContacts,
        ...(formData.isActive !== undefined ? { isActive: formData.isActive } : {}),
      })
      .where(eq(clients.id, formData.id));

    // Add any new agencies without deleting existing ones (preserves employee FK links)
    const existingAgencies = await db
      .select({ name: agencies.name })
      .from(agencies)
      .where(eq(agencies.clientId, formData.id));

    const existingNames = new Set(existingAgencies.map((a) => a.name.trim().toLowerCase()));
    const requestedAgencies =
      formData.agenciesList.length > 0 ? formData.agenciesList : ["Direct Payroll"];

    for (const agencyName of requestedAgencies) {
      const clean = agencyName.trim();
      if (clean && !existingNames.has(clean.toLowerCase())) {
        await db.insert(agencies).values({
          id: `agn_${nanoid(10)}`,
          clientId: formData.id,
          name: clean,
          code: clean.toUpperCase().replace(/[^A-Z0-9]/g, "-"),
        });
        existingNames.add(clean.toLowerCase());
      }
    }

    if (formData.packageId) {
      await db
        .update(clientPackages)
        .set({
          name: formData.packageName.trim() || "Standard Camp Package",
          activeServiceIds: formData.selectedServiceIds,
      optionalServiceIds: (formData.optionalServiceIds ?? []).filter((id) => formData.selectedServiceIds.includes(id)),
        })
        .where(eq(clientPackages.id, formData.packageId));
    } else {
      await db.insert(clientPackages).values({
        id: `pkg_${nanoid(10)}`,
        clientId: formData.id,
        name: formData.packageName.trim() || "Standard Camp Package",
        activeServiceIds: formData.selectedServiceIds,
      optionalServiceIds: (formData.optionalServiceIds ?? []).filter((id) => formData.selectedServiceIds.includes(id)),
      });
    }

    // NOTE: camps reference the package live, so a package edit currently affects existing
    // camps too. TODO(Phase 2): per-camp configuration snapshot. The full previous package
    // is preserved in the audit log below.
    await writeAudit(actor, {
      action: "CLIENT_UPDATED",
      entityType: "CLIENT",
      entityId: formData.id,
      previousState: { client: previousClient, package: previousPackage },
      newState: {
        name: formData.name.trim(),
        code: formData.code.trim().toUpperCase(),
        isActive: formData.isActive,
        agenciesRequested: formData.agenciesList,
        packageId: formData.packageId,
        packageName: formData.packageName,
        selectedServiceIds: formData.selectedServiceIds,
      },
    });

    revalidatePath("/clients");
    revalidatePath("/camps");
    revalidatePath("/reception");
    revalidatePath("/admin");
    return { success: true };
  } catch (error: unknown) {
    return { success: false, error: toActionError(error) };
  }
}