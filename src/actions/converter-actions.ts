"use server";
// EXCEL CONVERTER settings (owner 02-12-2026). The conversion itself runs in the browser (client files are never
// uploaded); the server only keeps what staff confirmed: column meanings and test words per client, the global
// test-word list and the standard-sheet columns (both editable by the Super Admin).
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { clientPackages, clients, services, systemSettings } from "@/db/schema";
import { requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { ValidationError, toActionError } from "@/lib/action-errors";
import { RECEPTION_ROLES } from "@/lib/policy";
import { STANDARD_FIELDS, testWordsFor, type FieldRole } from "@/lib/excel-converter";

const WORDS_KEY = "converter_test_words";
const COLUMNS_KEY = "converter_standard_columns";
const profileKey = (clientId: string) => `converter_profile:${clientId}`;

export type ConverterProfile = { columns: Record<string, { role: FieldRole; testIds?: string[] }>; places: Record<string, string> };
export type StandardColumn = { role: FieldRole; label: string; on: boolean };

async function setting<T>(key: string, fallback: T): Promise<T> {
  const r = (await db.select({ v: systemSettings.value }).from(systemSettings).where(eq(systemSettings.key, key)).limit(1))[0];
  return (r?.v as T) ?? fallback;
}
async function save(key: string, value: unknown) {
  await db.insert(systemSettings).values({ key, value, updatedAt: new Date() }).onConflictDoUpdate({ target: systemSettings.key, set: { value, updatedAt: new Date() } });
}

export async function getConverterSetup(clientId: string) {
  try {
    const user = await requireUser([...RECEPTION_ROLES]);
    const client = (await db.select({ id: clients.id, name: clients.name }).from(clients).where(and(eq(clients.id, clientId), isNull(clients.deletedAt))).limit(1))[0];
    if (!client) throw new ValidationError("Client not found.");
    const pkg = (await db.select().from(clientPackages).where(eq(clientPackages.clientId, clientId)).limit(1))[0];
    const all = await db.select({ id: services.id, name: services.name, code: services.code, station: services.station }).from(services).where(eq(services.isActive, true));
    const globalWords = await setting<Record<string, string[]>>(WORDS_KEY, {});
    const tests = all.map((s) => ({ id: s.id, name: s.name, code: s.code, words: testWordsFor(s, globalWords[s.id] ?? []), inPackage: Boolean(pkg?.activeServiceIds?.includes(s.id)), selectedOnly: Boolean(pkg?.optionalServiceIds?.includes(s.id)) }));
    const cols = await setting<StandardColumn[] | null>(COLUMNS_KEY, null);
    return {
      client,
      tests,
      globalWords,
      profile: await setting<ConverterProfile>(profileKey(clientId), { columns: {}, places: {} }),
      standardColumns: cols ?? STANDARD_FIELDS.map((f) => ({ ...f, on: true })),
      canEditGlobal: user.role === "SUPER_ADMIN",
    };
  } catch (err) {
    return { error: toActionError(err) } as const;
  }
}

/** Remembers what staff confirmed for this client's files (next time the converter fills it in). */
export async function saveConverterProfile(clientId: string, profile: ConverterProfile) {
  try {
    const user = await requireUser([...RECEPTION_ROLES]);
    const client = (await db.select({ id: clients.id }).from(clients).where(eq(clients.id, clientId)).limit(1))[0];
    if (!client) throw new ValidationError("Client not found.");
    const clean: ConverterProfile = { columns: {}, places: {} };
    for (const [h, v] of Object.entries(profile?.columns ?? {}).slice(0, 300)) clean.columns[String(h).slice(0, 80)] = { role: v.role, testIds: (v.testIds ?? []).slice(0, 10) };
    for (const [f, p] of Object.entries(profile?.places ?? {}).slice(0, 100)) clean.places[String(f).slice(0, 120)] = String(p).slice(0, 80);
    await save(profileKey(clientId), clean);
    await writeAudit(user, { action: "CONVERTER_PROFILE_SAVED", entityType: "CLIENT", entityId: clientId, newState: { columns: Object.keys(clean.columns).length } });
    return { success: true as const };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}

/** Super Admin: extra words that mean a test (e.g. "S-ZINC" for Zinc). */
export async function saveTestWords(words: Record<string, string[]>) {
  try {
    const user = await requireUser(["SUPER_ADMIN"]);
    const clean: Record<string, string[]> = {};
    for (const [id, list] of Object.entries(words ?? {})) clean[id] = Array.from(new Set((list ?? []).map((w) => String(w).trim()).filter(Boolean))).slice(0, 30);
    await save(WORDS_KEY, clean);
    await writeAudit(user, { action: "CONVERTER_TEST_WORDS_SAVED", entityType: "SYSTEM_SETTING", entityId: WORDS_KEY, newState: clean });
    return { success: true as const };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}

/** Super Admin: which standard columns the converted sheet carries, and their names. */
export async function saveStandardColumns(cols: StandardColumn[]) {
  try {
    const user = await requireUser(["SUPER_ADMIN"]);
    const known = new Set(STANDARD_FIELDS.map((f) => f.role));
    const clean = (cols ?? []).filter((c) => known.has(c.role)).map((c) => ({ role: c.role, label: String(c.label || "").trim().slice(0, 40) || c.role, on: Boolean(c.on) || c.role === "empCode" || c.role === "fullName" }));
    await save(COLUMNS_KEY, clean);
    await writeAudit(user, { action: "CONVERTER_COLUMNS_SAVED", entityType: "SYSTEM_SETTING", entityId: COLUMNS_KEY, newState: clean });
    return { success: true as const };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}
