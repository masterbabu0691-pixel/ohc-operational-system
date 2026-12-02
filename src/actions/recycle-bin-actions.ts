"use server";
// RECYCLE BIN (owner decision 02-12-2026): Super Admin deletes a client or a camp.
//  - At once: hidden on every desk, list, history, dashboard and report link; HR logins of a deleted client
//    are switched off. A reason and the typed name are required; everything is logged.
//  - For 30 days: Restore brings it back exactly as it was (camps get their earlier status back).
//  - After 30 days: erased for good – every visit, result, report file (also in file storage) of that camp /
//    client. The audit log keeps the record of who deleted what.
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { db, withTransaction } from "@/db";
import { camps, clients, users } from "@/db/schema";
import { IS_CAMP_SERVER, forgetCachedCamp, forgetCachedUser, requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { ValidationError, requireText, toActionError } from "@/lib/action-errors";
import { DELETED_CAMP_STATUS, RECYCLE_BIN_DAYS } from "@/lib/camp-config";
import { purgeExpired } from "@/lib/recycle-bin";

const DAY = 24 * 60 * 60 * 1000;
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function notOnCampServer() {
  if (IS_CAMP_SERVER) throw new ValidationError("Delete clients and camps on the main system.");
}

// ---------------------------------------------------------------- delete
export async function deleteCamp(input: { campId: string; reason: string; typedName: string }) {
  try {
    notOnCampServer();
    const user = await requireUser(["SUPER_ADMIN"]);
    const reason = requireText(input.reason, "Reason");
    const camp = (await db.select().from(camps).where(eq(camps.id, input.campId)).limit(1))[0];
    if (!camp || camp.status === DELETED_CAMP_STATUS) throw new ValidationError("Camp not found.");
    if (!sameName(input.typedName || "", camp.name)) throw new ValidationError(`Type the camp name "${camp.name}" to confirm.`);
    if (camp.offlineLinkId) throw new ValidationError("This camp is running on a camp server. Finish it there (or Force unlock) first.");
    await db
      .update(camps)
      .set({ status: DELETED_CAMP_STATUS, deletedPrevStatus: camp.status, deletedAt: new Date(), deletedByName: user.name, deleteReason: reason })
      .where(eq(camps.id, camp.id));
    forgetCachedCamp(camp.id);
    await writeAudit(user, { action: "CAMP_DELETED", entityType: "CAMP", entityId: camp.id, previousState: { name: camp.name, status: camp.status }, newState: { reason, restorableDays: RECYCLE_BIN_DAYS } });
    return { success: true as const };
  } catch (err) {
    return { success: false as const, error: toActionError(err, "Could not delete the camp.") };
  }
}

export async function deleteClient(input: { clientId: string; reason: string; typedName: string }) {
  try {
    notOnCampServer();
    const user = await requireUser(["SUPER_ADMIN"]);
    const reason = requireText(input.reason, "Reason");
    const client = (await db.select().from(clients).where(eq(clients.id, input.clientId)).limit(1))[0];
    if (!client || client.deletedAt) throw new ValidationError("Client not found.");
    if (!sameName(input.typedName || "", client.name)) throw new ValidationError(`Type the client name "${client.name}" to confirm.`);
    const own = await db.select({ id: camps.id, status: camps.status, offline: camps.offlineLinkId }).from(camps).where(eq(camps.clientId, client.id));
    if (own.some((c) => c.offline)) throw new ValidationError("A camp of this client is running on a camp server. Finish it there first.");
    const liveCamps = own.filter((c) => c.status !== DELETED_CAMP_STATUS);
    const hr = await db.select({ id: users.id }).from(users).where(and(eq(users.assignedClientId, client.id), eq(users.isActive, true)));
    const now = new Date();
    await withTransaction(async (tx) => {
      await tx
        .update(clients)
        .set({ deletedAt: now, deletedByName: user.name, deleteReason: reason, isActive: false, deleteMeta: { campIds: liveCamps.map((c) => c.id), userIds: hr.map((u) => u.id), wasActive: client.isActive } })
        .where(eq(clients.id, client.id));
      for (const c of liveCamps) {
        await tx.update(camps).set({ status: DELETED_CAMP_STATUS, deletedPrevStatus: c.status, deletedAt: now, deletedByName: user.name, deleteReason: `Client deleted: ${reason}` }).where(eq(camps.id, c.id));
      }
      // HR logins of this client: switched off and signed out (switched on again on restore).
      if (hr.length) await tx.update(users).set({ isActive: false, tokenVersion: sql`${users.tokenVersion} + 1` }).where(inArray(users.id, hr.map((u) => u.id)));
    });
    liveCamps.forEach((c) => forgetCachedCamp(c.id));
    hr.forEach((u) => forgetCachedUser(u.id));
    await writeAudit(user, { action: "CLIENT_DELETED", entityType: "CLIENT", entityId: client.id, previousState: { name: client.name, camps: liveCamps.length, hrLogins: hr.length }, newState: { reason, restorableDays: RECYCLE_BIN_DAYS } });
    return { success: true as const };
  } catch (err) {
    return { success: false as const, error: toActionError(err, "Could not delete the client.") };
  }
}

// ---------------------------------------------------------------- restore
export async function restoreCamp(campId: string) {
  try {
    notOnCampServer();
    const user = await requireUser(["SUPER_ADMIN"]);
    const camp = (await db.select().from(camps).where(eq(camps.id, campId)).limit(1))[0];
    if (!camp || camp.status !== DELETED_CAMP_STATUS) throw new ValidationError("This camp is not in the recycle bin.");
    const client = (await db.select({ deletedAt: clients.deletedAt, name: clients.name }).from(clients).where(eq(clients.id, camp.clientId)).limit(1))[0];
    if (client?.deletedAt) throw new ValidationError(`Its client "${client.name}" is deleted. Restore the client – its camps come back with it.`);
    await db
      .update(camps)
      .set({ status: camp.deletedPrevStatus || "ACTIVE", deletedPrevStatus: null, deletedAt: null, deletedByName: null, deleteReason: null })
      .where(eq(camps.id, camp.id));
    forgetCachedCamp(camp.id);
    await writeAudit(user, { action: "CAMP_RESTORED", entityType: "CAMP", entityId: camp.id, newState: { name: camp.name } });
    return { success: true as const };
  } catch (err) {
    return { success: false as const, error: toActionError(err, "Could not restore the camp.") };
  }
}

export async function restoreClient(clientId: string) {
  try {
    notOnCampServer();
    const user = await requireUser(["SUPER_ADMIN"]);
    const client = (await db.select().from(clients).where(eq(clients.id, clientId)).limit(1))[0];
    if (!client?.deletedAt) throw new ValidationError("This client is not in the recycle bin.");
    const meta = client.deleteMeta ?? { campIds: [], userIds: [], wasActive: true };
    await withTransaction(async (tx) => {
      await tx.update(clients).set({ deletedAt: null, deletedByName: null, deleteReason: null, deleteMeta: null, isActive: meta.wasActive }).where(eq(clients.id, client.id));
      if (meta.campIds.length) {
        await tx
          .update(camps)
          .set({ status: sql`coalesce(${camps.deletedPrevStatus}, 'ACTIVE')`, deletedPrevStatus: null, deletedAt: null, deletedByName: null, deleteReason: null })
          .where(and(inArray(camps.id, meta.campIds), eq(camps.status, DELETED_CAMP_STATUS)));
      }
      if (meta.userIds.length) await tx.update(users).set({ isActive: true }).where(inArray(users.id, meta.userIds));
    });
    meta.campIds.forEach((id) => forgetCachedCamp(id));
    meta.userIds.forEach((id) => forgetCachedUser(id));
    await writeAudit(user, { action: "CLIENT_RESTORED", entityType: "CLIENT", entityId: client.id, newState: { name: client.name, camps: meta.campIds.length } });
    return { success: true as const };
  } catch (err) {
    return { success: false as const, error: toActionError(err, "Could not restore the client.") };
  }
}

// ---------------------------------------------------------------- list
export async function getRecycleBin() {
  try {
    notOnCampServer();
    await requireUser(["SUPER_ADMIN"]);
    await purgeExpired().catch(() => undefined);
    const daysLeft = (d: Date | null) => (d ? Math.max(0, Math.ceil((d.getTime() + RECYCLE_BIN_DAYS * DAY - Date.now()) / DAY)) : RECYCLE_BIN_DAYS);
    const delClients = await db.select().from(clients).where(isNotNull(clients.deletedAt));
    const delCamps = await db
      .select({ id: camps.id, name: camps.name, clientId: camps.clientId, clientName: clients.name, clientDeleted: clients.deletedAt, deletedAt: camps.deletedAt, by: camps.deletedByName, reason: camps.deleteReason })
      .from(camps)
      .innerJoin(clients, eq(camps.clientId, clients.id))
      .where(eq(camps.status, DELETED_CAMP_STATUS));
    const people = async (campIds: string[]) =>
      campIds.length ? Number((await db.execute<{ n: number }>(sql`select count(*)::int n from employees where camp_id in (${sql.join(campIds.map((i) => sql`${i}`), sql`, `)})`)).rows?.[0]?.n ?? 0) : 0;
    return {
      clients: await Promise.all(
        delClients.map(async (c) => {
          const campIds = delCamps.filter((k) => k.clientId === c.id).map((k) => k.id);
          return { id: c.id, name: c.name, deletedAt: c.deletedAt!.toISOString(), by: c.deletedByName ?? "-", reason: c.deleteReason ?? "", daysLeft: daysLeft(c.deletedAt), camps: campIds.length, people: await people(campIds) };
        })
      ),
      camps: await Promise.all(
        delCamps
          .filter((k) => !k.clientDeleted)
          .map(async (k) => ({ id: k.id, name: k.name, clientName: k.clientName, deletedAt: k.deletedAt?.toISOString() ?? "", by: k.by ?? "-", reason: k.reason ?? "", daysLeft: daysLeft(k.deletedAt), people: await people([k.id]) }))
      ),
      days: RECYCLE_BIN_DAYS,
    };
  } catch {
    return null;
  }
}

/** For the delete dialogs: what will disappear. */
export async function getDeletePreview(kind: "client" | "camp", id: string) {
  try {
    notOnCampServer();
    await requireUser(["SUPER_ADMIN"]);
    if (kind === "camp") {
      const c = (await db.select({ name: camps.name }).from(camps).where(eq(camps.id, id)).limit(1))[0];
      const n = (await db.execute<{ n: number }>(sql`select count(*)::int n from employees where camp_id = ${id}`)).rows?.[0]?.n ?? 0;
      return c ? { name: c.name, camps: 1, people: Number(n) } : null;
    }
    const c = (await db.select({ name: clients.name }).from(clients).where(eq(clients.id, id)).limit(1))[0];
    const r = (await db.execute<{ camps: number; people: number }>(sql`select (select count(*)::int from camps where client_id = ${id} and status <> 'DELETED') camps,
      (select count(*)::int from employees e join camps k on k.id = e.camp_id where k.client_id = ${id} and k.status <> 'DELETED') people`)).rows?.[0];
    return c ? { name: c.name, camps: Number(r?.camps ?? 0), people: Number(r?.people ?? 0) } : null;
  } catch {
    return null;
  }
}
