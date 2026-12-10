"use server";
// EXCEL CONVERTER v2 – server side (owner decisions 03-12-2026). The conversion itself runs in the browser.
// Here: who may use it (Super Admin, or users the Super Admin gave "converter"), the client's setup (camps,
// tests, words from Lists & Content), saved conversion projects (deleted 30 days after import, or by hand)
// and remembered choices per client (column meanings and file settings – never employee data).
import { and, desc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "@/db";
import { camps, clientPackages, clients, converterProjects, employees, services, systemSettings } from "@/db/schema";
import { requireUserOrPermission } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { loadCms } from "@/lib/cms-store";
import { ValidationError, toActionError } from "@/lib/action-errors";
import { testWordsFor } from "@/lib/excel-converter";

const PERM = "converter";
const DAYS_AFTER_IMPORT = 30;
const MAX_STATE_BYTES = 6 * 1024 * 1024;
const profileKey = (clientId: string) => `converter_v2_profile:${clientId}`;

export type ConverterV2Profile = {
  /** normalised header → meaning (+ tests). */
  columns: Record<string, { role: string; testIds?: string[] }>;
  /** file-name key → sheet settings staff confirmed last time. */
  sheets: Record<string, { kind: string; employeeType?: string; notInMaster?: "full" | "only"; listTestIds?: string[]; alsoAdd?: Record<string, string[]> }>;
};

export async function getConverterV2Clients() {
  try {
    await requireUserOrPermission([], PERM);
    return { clients: await db.select({ id: clients.id, name: clients.name }).from(clients).where(and(eq(clients.isActive, true), isNull(clients.deletedAt))).orderBy(clients.name) };
  } catch (err) {
    return { error: toActionError(err) } as const;
  }
}

export async function getConverterV2Setup(clientId: string) {
  try {
    await requireUserOrPermission([], PERM);
    const client = (await db.select({ id: clients.id, name: clients.name }).from(clients).where(and(eq(clients.id, clientId), isNull(clients.deletedAt))).limit(1))[0];
    if (!client) throw new ValidationError("Client not found.");
    const [pkg, all, campRows, cms, prof, wordsRow] = await Promise.all([
      db.select().from(clientPackages).where(eq(clientPackages.clientId, clientId)).limit(1),
      db.select({ id: services.id, name: services.name, code: services.code, station: services.station, subCategory: services.subCategory }).from(services).where(eq(services.isActive, true)),
      db.select({ id: camps.id, name: camps.name, location: camps.location, status: camps.status, startDate: camps.startDate, createdAt: camps.createdAt, snapshot: camps.configSnapshot }).from(camps).where(eq(camps.clientId, clientId)).orderBy(camps.createdAt, camps.id),
      loadCms(),
      db.select({ v: systemSettings.value }).from(systemSettings).where(eq(systemSettings.key, profileKey(clientId))).limit(1),
      db.select({ v: systemSettings.value }).from(systemSettings).where(eq(systemSettings.key, "converter_test_words")).limit(1),
    ]);
    const extraWords = (wordsRow[0]?.v ?? {}) as Record<string, string[]>;
    const p = pkg[0];
    // owner 10-12-2026: people already in each camp (a second camp / site of the same company must not land in the first)
    const counts = campRows.length
      ? await db.select({ c: employees.campId, n: sql<number>`count(*)::int` }).from(employees).where(inArray(employees.campId, campRows.map((c) => c.id))).groupBy(employees.campId)
      : [];
    const peopleIn = new Map(counts.map((x) => [x.c, Number(x.n)]));
    return {
      client,
      tests: all.map((s) => ({
        id: s.id, name: s.name, code: s.code, station: s.station, special: s.subCategory === "Special Test",
        words: testWordsFor(s, extraWords[s.id] ?? []),
        inPackage: Boolean(p?.activeServiceIds?.includes(s.id)),
        selectedOnly: Boolean(p?.optionalServiceIds?.includes(s.id)),
      })),
      // camp number within this client (for temporary codes NOCODE-C07-…); deleted camps keep their number
      packageId: p?.id ?? null,
      camps: campRows.map((c, i) => ({ id: c.id, name: c.name, location: c.location, status: c.status, startDate: c.startDate, no: i + 1, people: peopleIn.get(c.id) ?? 0, serviceIds: c.snapshot?.serviceIds ?? [], optionalServiceIds: c.snapshot?.optionalServiceIds ?? [] })).filter((c) => c.status !== "DELETED"),
      words: cms.converterWords,
      employeeTypes: cms.employeeTypes,
      profile: ((prof[0]?.v as ConverterV2Profile | undefined) ?? { columns: {}, sheets: {} }) as ConverterV2Profile,
    };
  } catch (err) {
    return { error: toActionError(err) } as const;
  }
}

/** Remembers confirmed choices for this client (no employee data). */
export async function saveConverterV2Profile(clientId: string, profile: ConverterV2Profile) {
  try {
    const user = await requireUserOrPermission([], PERM);
    const clean: ConverterV2Profile = { columns: {}, sheets: {} };
    for (const [h, v] of Object.entries(profile?.columns ?? {}).slice(0, 400)) clean.columns[String(h).slice(0, 80)] = { role: String(v.role).slice(0, 30), testIds: (v.testIds ?? []).slice(0, 12).map(String) };
    for (const [k, v] of Object.entries(profile?.sheets ?? {}).slice(0, 100))
      clean.sheets[String(k).slice(0, 120)] = {
        kind: String(v.kind).slice(0, 20),
        employeeType: v.employeeType ? String(v.employeeType).slice(0, 40) : undefined,
        notInMaster: v.notInMaster === "only" ? "only" : "full",
        listTestIds: (v.listTestIds ?? []).slice(0, 12).map(String),
        alsoAdd: Object.fromEntries(Object.entries(v.alsoAdd ?? {}).slice(0, 12).map(([a, b]) => [String(a), (b ?? []).slice(0, 6).map(String)])),
      };
    const value = clean as unknown as Record<string, unknown>;
    await db.insert(systemSettings).values({ key: profileKey(clientId), value, updatedAt: new Date() }).onConflictDoUpdate({ target: systemSettings.key, set: { value, updatedAt: new Date() } });
    await writeAudit(user, { action: "CONVERTER_PROFILE_SAVED", entityType: "CLIENT", entityId: clientId, newState: { columns: Object.keys(clean.columns).length, sheets: Object.keys(clean.sheets).length } });
    return { success: true as const };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}

/** Saved conversions of a client (old imported ones past their 30 days are deleted here). */
export async function listConverterProjects(clientId: string) {
  try {
    await requireUserOrPermission([], PERM);
    await db.delete(converterProjects).where(lt(converterProjects.deleteAfter, new Date()));
    return {
      projects: await db
        .select({ id: converterProjects.id, name: converterProjects.name, status: converterProjects.status, campId: converterProjects.campId, createdByName: converterProjects.createdByName, updatedAt: converterProjects.updatedAt, importedAt: converterProjects.importedAt, deleteAfter: converterProjects.deleteAfter })
        .from(converterProjects)
        .where(eq(converterProjects.clientId, clientId))
        .orderBy(desc(converterProjects.updatedAt))
        .limit(50),
    };
  } catch (err) {
    return { error: toActionError(err) } as const;
  }
}

export async function loadConverterProject(id: string) {
  try {
    await requireUserOrPermission([], PERM);
    const p = (await db.select().from(converterProjects).where(eq(converterProjects.id, id)).limit(1))[0];
    if (!p) throw new ValidationError("This conversion was deleted.");
    return { project: p };
  } catch (err) {
    return { error: toActionError(err) } as const;
  }
}

export async function saveConverterProject(input: { id?: string | null; clientId: string; name: string; state: Record<string, unknown> }) {
  try {
    const user = await requireUserOrPermission([], PERM);
    const name = String(input.name || "").trim().slice(0, 120) || "Conversion";
    const size = JSON.stringify(input.state ?? {}).length;
    if (size > MAX_STATE_BYTES) throw new ValidationError("This conversion is too large to save (more than 6 MB). Remove unused sheets and try again.");
    if (input.id) {
      const done = await db.update(converterProjects).set({ name, state: input.state, updatedAt: new Date() }).where(and(eq(converterProjects.id, input.id), eq(converterProjects.clientId, input.clientId))).returning({ id: converterProjects.id });
      if (done.length) return { success: true as const, id: input.id };
    }
    const id = `cvp_${nanoid(12)}`;
    await db.insert(converterProjects).values({ id, clientId: input.clientId, name, state: input.state, createdBy: user.id, createdByName: user.name });
    await writeAudit(user, { action: "CONVERTER_PROJECT_CREATED", entityType: "CLIENT", entityId: input.clientId, newState: { projectId: id, name } });
    return { success: true as const, id };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}

/** After a successful import: marked imported; deleted automatically 30 days later. */
export async function markConverterProjectImported(input: { id: string; campIds: string[]; summary: Record<string, unknown> }) {
  try {
    const user = await requireUserOrPermission([], PERM);
    const deleteAfter = new Date(Date.now() + DAYS_AFTER_IMPORT * 86400000);
    await db.update(converterProjects).set({ status: "IMPORTED", importedAt: new Date(), deleteAfter, campId: input.campIds[0] ?? null, updatedAt: new Date() }).where(eq(converterProjects.id, input.id));
    await writeAudit(user, { action: "CONVERTER_IMPORTED", entityType: "CAMP", entityId: input.campIds.join(","), newState: { projectId: input.id, ...input.summary } });
    return { success: true as const, deleteAfter: deleteAfter.toISOString() };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}

export async function deleteConverterProject(id: string) {
  try {
    const user = await requireUserOrPermission([], PERM);
    const done = await db.delete(converterProjects).where(eq(converterProjects.id, id)).returning({ id: converterProjects.id, clientId: converterProjects.clientId, name: converterProjects.name });
    if (done[0]) await writeAudit(user, { action: "CONVERTER_PROJECT_DELETED", entityType: "CLIENT", entityId: done[0].clientId, newState: { projectId: id, name: done[0].name } });
    return { success: true as const };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}

/**
 * 07-12-2026 (Silox camp: zinc went to 597 of 613 although the file marked 35): the file gives a test per person,
 * but in this camp the test is "for everyone". Make it "selected only" for the camp (and the client contract), so the
 * file decides who gets it. Only before anybody is checked in at that camp.
 */
export async function makeCampTestSelectedOnly(input: { campId: string; serviceId: string }) {
  try {
    const user = await requireUserOrPermission([], PERM);
    const camp = (await db.select({ id: camps.id, clientId: camps.clientId, packageId: camps.packageId, snapshot: camps.configSnapshot, offline: camps.offlineLinkId }).from(camps).where(eq(camps.id, input.campId)).limit(1))[0];
    if (!camp?.snapshot) throw new ValidationError("Camp not found.");
    if (camp.offline) throw new ValidationError("This camp is on a camp laptop – change it after the camp is finished there.");
    if (!camp.snapshot.serviceIds.includes(input.serviceId)) throw new ValidationError("This test is not in the camp.");
    const checked = await db.select({ id: employees.id }).from(employees).where(and(eq(employees.campId, camp.id), eq(employees.checkInStatus, "CHECKED_IN"))).limit(1);
    if (checked.length) throw new ValidationError("People are already checked in at this camp – change the test in Client Management (contract) and update the camp from there.");
    const optional = Array.from(new Set([...(camp.snapshot.optionalServiceIds ?? []), input.serviceId]));
    await db.update(camps).set({ configSnapshot: { ...camp.snapshot, optionalServiceIds: optional } }).where(eq(camps.id, camp.id));
    const pkg = (await db.select({ id: clientPackages.id, optional: clientPackages.optionalServiceIds }).from(clientPackages).where(eq(clientPackages.id, camp.packageId)).limit(1))[0];
    if (pkg) await db.update(clientPackages).set({ optionalServiceIds: Array.from(new Set([...(pkg.optional ?? []), input.serviceId])) }).where(eq(clientPackages.id, pkg.id));
    const srv = (await db.select({ name: services.name }).from(services).where(eq(services.id, input.serviceId)).limit(1))[0];
    await writeAudit(user, { action: "CAMP_TEST_MADE_SELECTED_ONLY", entityType: "CAMP", entityId: camp.id, newState: { test: srv?.name ?? input.serviceId, via: "converter" } });
    return { success: true as const, optionalServiceIds: optional };
  } catch (err) {
    return { success: false as const, error: toActionError(err, "Could not change the test.") };
  }
}
