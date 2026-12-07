// src/lib/recycle-bin.ts
// Erasing for good what has been in the Recycle bin for 30 days (owner decision 02-12-2026).
// Not a server action (cannot be called from a browser); used by the Recycle bin and the admin dashboard.
import { and, eq, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { db, withTransaction } from "@/db";
import { camps, clients, files } from "@/db/schema";
import { writeAudit } from "@/lib/audit";
import { DELETED_CAMP_STATUS, RECYCLE_BIN_DAYS } from "@/lib/camp-config";
import { getStorage } from "@/lib/storage";

const DAY = 24 * 60 * 60 * 1000;

/** Deletes everything of these camps (children first). Returns the file-storage keys to remove afterwards. */
async function eraseCamps(campIds: string[]): Promise<string[]> {
  if (!campIds.length) return [];
  const ids = sql.join(campIds.map((id) => sql`${id}`), sql`, `);
  const emp = sql`(select id from employees where camp_id in (${ids}))`;
  const keys = (await db.select({ k: files.storageKey }).from(files).where(sql`${files.campId} in (${ids}) or ${files.employeeId} in ${emp}`)).map((r) => r.k);
  await withTransaction(async (tx) => {
    const del = (table: string, where: ReturnType<typeof sql>) => tx.execute(sql`delete from ${sql.raw(`"${table}"`)} where ${where}`);
    await del("visit_test_changes", sql`camp_id in (${ids}) or employee_id in ${emp}`);
    await del("test_change_requests", sql`camp_id in (${ids}) or employee_id in ${emp}`);
    await del("employee_detail_requests", sql`camp_id in (${ids}) or employee_id in ${emp}`);
    await del("specialist_signoffs", sql`camp_id in (${ids}) or employee_id in ${emp}`);
    await del("files", sql`camp_id in (${ids}) or employee_id in ${emp}`);
    await del("station_checklist", sql`camp_id in (${ids}) or employee_id in ${emp}`);
    await del("station_checklist_archive", sql`camp_id in (${ids})`);
    await del("diagnostic_records", sql`camp_id in (${ids}) or employee_id in ${emp}`);
    await del("field_doctor_exams", sql`camp_id in (${ids}) or employee_id in ${emp}`);
    await del("doctor_reviews", sql`camp_id in (${ids}) or employee_id in ${emp}`);
    await del("mrd_dossiers", sql`camp_id in (${ids}) or employee_id in ${emp}`);
    await del("correction_requests", sql`camp_id in (${ids}) or employee_id in ${emp}`);
    await del("report_links", sql`camp_id in (${ids})`);
    await del("email_outbox", sql`camp_id in (${ids})`);
    await del("phlebotomy_handovers", sql`camp_id in (${ids})`);
    await del("staff_attendance", sql`camp_id in (${ids})`);
    await del("camp_offline_links", sql`camp_id in (${ids})`);
    // 05-12-2026: newer tables that point at camps (0027 converter projects, 0028 camp staff) – the erase failed without them
    await del("camp_staff", sql`camp_id in (${ids})`);
    await del("converter_projects", sql`camp_id in (${ids})`);
    await del("hr_messages", sql`camp_id in (${ids})`);
    await del("employees", sql`camp_id in (${ids})`);
    await del("camps", sql`id in (${ids})`);
  });
  return keys;
}

async function eraseClient(clientId: string): Promise<string[]> {
  const own = (await db.select({ id: camps.id }).from(camps).where(eq(camps.clientId, clientId))).map((c) => c.id);
  const keys = await eraseCamps(own);
  const moreKeys = (await db.select({ k: files.storageKey }).from(files).where(eq(files.clientId, clientId))).map((r) => r.k);
  await withTransaction(async (tx) => {
    await tx.execute(sql`delete from files where client_id = ${clientId}`);
    // 05-12-2026: client-level rows of newer tables (0026 test change requests, 0027 converter projects)
    await tx.execute(sql`delete from converter_projects where client_id = ${clientId}`);
    await tx.execute(sql`delete from test_change_requests where client_id = ${clientId}`);
    await tx.execute(sql`delete from employee_detail_requests where client_id = ${clientId}`);
    await tx.execute(sql`delete from mrd_dossiers where client_id = ${clientId}`);
    await tx.execute(sql`create temporary table if not exists _vy_erase_persons (id text) on commit drop`);
    await tx.execute(sql`insert into _vy_erase_persons select person_id from client_employees where client_id = ${clientId}`);
    await tx.execute(sql`delete from client_employees where client_id = ${clientId}`);
    // A person record goes only when no other company / visit still uses it (same person across companies).
    await tx.execute(sql`delete from persons p where p.id in (select id from _vy_erase_persons)
      and not exists (select 1 from client_employees ce where ce.person_id = p.id)
      and not exists (select 1 from employees e where e.person_id = p.id)`);
    await tx.execute(sql`delete from hr_messages where client_id = ${clientId}`);
    await tx.execute(sql`delete from agencies where client_id = ${clientId}`);
    await tx.execute(sql`delete from client_packages where client_id = ${clientId}`);
    // HR logins stay switched off (their history stays in the audit log), no longer tied to the client.
    await tx.execute(sql`update users set assigned_client_id = null, is_active = false where assigned_client_id = ${clientId}`);
    await tx.execute(sql`delete from clients where id = ${clientId}`);
  });
  return [...keys, ...moreKeys];
}

/** Erases what has been in the bin for 30 days. Runs whenever the Recycle bin or the admin dashboard is opened (two quick look-ups when there is nothing to erase). */
export async function purgeExpired() {
  const cutoff = new Date(Date.now() - RECYCLE_BIN_DAYS * DAY);
  const oldClients = await db.select({ id: clients.id, name: clients.name }).from(clients).where(and(isNotNull(clients.deletedAt), lt(clients.deletedAt, cutoff)));
  const oldCamps = await db
    .select({ id: camps.id, name: camps.name })
    .from(camps)
    .innerJoin(clients, eq(camps.clientId, clients.id))
    .where(and(eq(camps.status, DELETED_CAMP_STATUS), lt(camps.deletedAt, cutoff), isNull(clients.deletedAt)));
  const keys: string[] = [];
  keys.push(...(await eraseCamps(oldCamps.map((c) => c.id))));
  for (const c of oldClients) keys.push(...(await eraseClient(c.id)));
  const storage = getStorage();
  for (const k of keys) await storage.remove(k).catch(() => undefined); // best effort; the database rows are gone
  const actor = { id: "system", role: "SYSTEM" };
  for (const c of oldCamps) await writeAudit(actor, { action: "CAMP_ERASED", entityType: "CAMP", entityId: c.id, newState: { name: c.name, afterDays: RECYCLE_BIN_DAYS } });
  for (const c of oldClients) await writeAudit(actor, { action: "CLIENT_ERASED", entityType: "CLIENT", entityId: c.id, newState: { name: c.name, afterDays: RECYCLE_BIN_DAYS } });
  return { camps: oldCamps.length, clients: oldClients.length };
}

