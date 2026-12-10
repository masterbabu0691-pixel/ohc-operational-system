// MAIN SYSTEM side of zero-internet camps (owner decisions 30-11-2026).
//  link     – a coordinator / Super Admin hands a camp to a camp server: secret key (hash stored), UHID block,
//             camp becomes view-only online for camp-day desks.
//  download – the camp server fetches the camp page by page (online replies are limited to ~4.5 MB).
//  upload   – the camp server sends back changed rows (only rows of that camp are accepted).
//  file     – report files, in parts of up to 3 MB.
//  finish   – "Camp finished": last data in, camp unlocked, unused UHIDs returned (issued first afterwards).
import crypto from "crypto";
import { verifyPassword } from "@/lib/password";
import { nanoid } from "nanoid";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { campOfflineLinks, camps, files, users, uhidSpareRanges } from "@/db/schema";
import { writeAudit } from "@/lib/audit";
import { forgetCachedCamp } from "@/lib/authz";
import { canAccessClient } from "@/lib/policy";
import { getStorage, sha256Hex, MAX_UPLOAD_BYTES } from "@/lib/storage";
import { UPLOAD_TABLES, campScope, rows, uhidNumber, upsertRows, withTransaction, type Row, type UploadTable } from "./core";
import type { Tx } from "@/db";
import { SignJWT, jwtVerify } from "jose";
import { getJwtSecretKey } from "@/lib/env";
import { openSecret, verifyTotp } from "@/lib/totp";

// 0029: two-step login also when a camp laptop signs in to the main system. The first call (camp list) needs the
// code; it returns a 10-minute pass so the download call does not need a second code (each code works once).
const linkPassKey = () => crypto.createHash("sha256").update(Buffer.from(getJwtSecretKey())).update("vyora-link-pass-v1").digest();
export async function makeLinkPass(u: { id: string; tokenVersion: number }) {
  return new SignJWT({ p: "link", tv: u.tokenVersion }).setProtectedHeader({ alg: "HS256" }).setSubject(u.id).setIssuedAt().setExpirationTime("10m").sign(linkPassKey());
}

export const SYNC_PAGE = 2000;
const LINK_ROLES = new Set(["SUPER_ADMIN", "CAMP_COORDINATOR"]);
const hash = (t: string) => crypto.createHash("sha256").update(t).digest("hex");

export class SyncError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

type LinkRow = typeof campOfflineLinks.$inferSelect;

/** Coordinator / Super Admin credentials of the MAIN system (same lock-out rule as the login page). */
export async function verifyLinker(email: string, password: string, opts: { code?: string; linkPass?: string } = {}) {
  if (opts.linkPass) {
    let sub = "", tv = -1;
    try {
      const { payload } = await jwtVerify(String(opts.linkPass), linkPassKey());
      if (payload.p !== "link" || !payload.sub) throw new Error("bad");
      sub = payload.sub; tv = Number(payload.tv);
    } catch {
      throw new SyncError(401, "The sign-in on this camp server expired. Press 'Show camps' and sign in again.");
    }
    const p = (await db.select().from(users).where(eq(users.id, sub)).limit(1))[0];
    if (!p || !p.isActive || p.tokenVersion !== tv) throw new SyncError(401, "Please sign in again.");
    if (!LINK_ROLES.has(p.role)) throw new SyncError(403, "Only the Camp Coordinator or Super Admin can move a camp to a camp server.");
    return p;
  }
  const u = (await db.select().from(users).where(eq(users.email, String(email || "").toLowerCase().trim())).limit(1))[0];
  if (!u || !u.isActive) throw new SyncError(401, "Wrong email or password.");
  if (u.lockedUntil && u.lockedUntil > new Date()) throw new SyncError(401, "This account is locked. Try again later or ask the Super Admin.");
  if (!(await verifyPassword(String(password || ""), u.passwordHash))) {
    const attempts = (u.failedAttempts ?? 0) + 1;
    await db
      .update(users)
      .set(attempts >= 5 ? { failedAttempts: attempts, lockedUntil: new Date(Date.now() + 30 * 60_000) } : { failedAttempts: attempts })
      .where(eq(users.id, u.id));
    throw new SyncError(401, "Wrong email or password.");
  }
  if (!LINK_ROLES.has(u.role)) throw new SyncError(403, "Only the Camp Coordinator or Super Admin can move a camp to a camp server.");
  if (u.mfaEnabledAt && u.mfaSecret) {
    const secret = openSecret(u.mfaSecret);
    const step = secret ? verifyTotp(secret, String(opts.code ?? "")) : null;
    if (step === null || (u.mfaLastStep !== null && step <= u.mfaLastStep)) {
      if (opts.code) {
        const attempts = (u.failedAttempts ?? 0) + 1;
        await db.update(users).set(attempts >= 5 ? { failedAttempts: attempts, lockedUntil: new Date(Date.now() + 30 * 60_000) } : { failedAttempts: attempts }).where(eq(users.id, u.id));
      }
      throw new SyncError(401, opts.code ? "Wrong two-step code. Type the newest 6-digit code from your authenticator app." : "Two-step login is on for this account: type the 6-digit code from your authenticator app.");
    }
    await db.update(users).set({ mfaLastStep: step, failedAttempts: 0 }).where(eq(users.id, u.id));
  }
  return u;
}

/** Camps this person may move to a camp server (active, not completed, not already on a camp server). */
export async function linkableCamps(u: { role: string; assignedClientId: string | null }) {
  const list = await rows<{ id: string; name: string; client_id: string; client_name: string; offline_link_id: string | null; completed_at: string | null; status: string }>(
    sql`select c.id, c.name, c.client_id, k.name as client_name, c.offline_link_id, c.completed_at, c.status
        from camps c join clients k on k.id = c.client_id where c.status not in ('ARCHIVED_DEMO', 'DELETED') and k.deleted_at is null order by c.created_at desc`
  );
  return list
    .filter((c) => canAccessClient(u as never, c.client_id))
    .map((c) => ({ id: c.id, name: c.name, clientName: c.client_name, available: !c.offline_link_id && !c.completed_at, onCampServer: Boolean(c.offline_link_id) }));
}

/** Hands a camp to a camp server: secret key + UHID block; camp-day desks online become view-only. */
export async function createLink(u: typeof users.$inferSelect, campId: string) {
  const camp = (await db.select().from(camps).where(eq(camps.id, campId)).limit(1))[0];
  if (!camp) throw new SyncError(404, "Camp not found.");
  if (!canAccessClient(u as never, camp.clientId)) throw new SyncError(403, "You cannot access this camp.");
  if (camp.offlineLinkId) throw new SyncError(409, "This camp is already on a camp server. Finish it there first (or the Super Admin can unlock it).");
  if (camp.completedAt) throw new SyncError(409, "This camp is already marked completed.");

  // UHID block: people still without a permanent UHID + 30 % (walk-ins) + 20, at least 50 (owner 30-11-2026).
  const need = (await rows<{ n: number }>(sql`select count(*)::int as n from employees where camp_id = ${campId} and (uhid is null or uhid like 'PRE-%')`))[0]?.n ?? 0;
  const size = Math.max(50, Math.ceil(need * 1.3) + 20);
  const token = crypto.randomBytes(32).toString("base64url");
  const linkId = `col_${nanoid(12)}`;
  const year = new Date().getFullYear();

  const block = await withTransaction(async (tx) => {
    const r = await rows<{ current_val: number }>(
      sql`insert into uhid_sequence (year, current_val) values (${year}, ${size})
          on conflict (year) do update set current_val = uhid_sequence.current_val + ${size}
          returning current_val`,
      tx
    );
    const to = Number(r[0].current_val);
    const from = to - size + 1;
    await tx.insert(campOfflineLinks).values({
      id: linkId,
      campId,
      tokenHash: hash(token),
      uhidYear: year,
      uhidFrom: from,
      uhidTo: to,
      createdById: u.id,
      createdByName: u.name,
    });
    const locked = await tx
      .update(camps)
      .set({ offlineLinkId: linkId, offlineSince: new Date() })
      .where(sql`${camps.id} = ${campId} and ${camps.offlineLinkId} is null`)
      .returning({ id: camps.id });
    if (!locked.length) throw new SyncError(409, "This camp was just moved to another camp server.");
    // a fresh start for the "changed online" notes of this camp (offline camp safety, 04-12-2026)
    await tx.execute(sql`update employees set online_edits = null where camp_id = ${campId} and online_edits is not null`);
    return { from, to };
  });
  forgetCachedCamp(campId);
  await writeAudit(u, {
    action: "CAMP_MOVED_TO_CAMP_SERVER",
    entityType: "CAMP",
    entityId: campId,
    newState: { linkId, uhidYear: year, uhidFrom: block.from, uhidTo: block.to },
  });
  return { token, linkId, campId, campName: camp.name, uhidYear: year, uhidFrom: block.from, uhidTo: block.to };
}

/** The active link for a camp server's secret key, or an error. */
export async function linkFromRequest(req: Request): Promise<LinkRow> {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) throw new SyncError(401, "Missing camp server key.");
  const link = (await db.select().from(campOfflineLinks).where(eq(campOfflineLinks.tokenHash, hash(token))).limit(1))[0];
  if (!link) throw new SyncError(401, "Unknown camp server key.");
  if (link.status !== "ACTIVE") throw new SyncError(410, link.status === "FINISHED" ? "This camp is already finished." : "This camp server was unlinked by the Super Admin.");
  return link;
}

// ---------------------------------------------------------------- download (page by page)
/** Accounts never copied to a camp laptop (they do not work camp-day desks). */
// Owner 10-12-2026: Admin logins go to the camp laptop too (Super Admin stays online only).
export const LAPTOP_EXCLUDED_ROLES = ["SUPER_ADMIN", "CLIENT_HR", "CLIENT_COORDINATOR", "AUDITOR", "MRD_OFFICER", "SPECIALIST_DOCTOR"] as const;
type PageSpec = { table: string; where: (campId: string, clientId: string) => ReturnType<typeof sql> };
export const DOWNLOAD_TABLES: PageSpec[] = [
  // Only people who work at a camp (04-12-2026): Super Admin, Admin, client logins, auditors, MRD and specialists –
  // and their password data – never go to a camp laptop.
  { table: "users", where: () => sql`is_active and role::text not in (${sql.raw(LAPTOP_EXCLUDED_ROLES.map((r) => `'${r}'`).join(", "))})` },
  { table: "services", where: () => sql`true` },
  { table: "lab_parameter_aliases", where: () => sql`true` },
  { table: "system_settings", where: () => sql`key <> 'camp.server.v1'` },
  { table: "clients", where: (_c, k) => sql`id = ${k}` },
  { table: "agencies", where: (_c, k) => sql`client_id = ${k}` },
  { table: "client_packages", where: (_c, k) => sql`client_id = ${k}` },
  { table: "camps", where: (c) => sql`id = ${c}` },
  // Everyone of this company (walk-ins are matched to the same person / UHID, as online).
  { table: "persons", where: (c, k) => sql`id in (select person_id from client_employees where client_id = ${k}) or ${campScope("persons", c, k)}` },
  { table: "client_employees", where: (_c, k) => sql`client_id = ${k}` },
  { table: "employees", where: (c) => sql`camp_id = ${c}` },
  { table: "station_checklist", where: (c) => sql`camp_id = ${c}` },
  { table: "visit_test_changes", where: (c) => sql`camp_id = ${c}` },
  { table: "field_doctor_exams", where: (c) => sql`camp_id = ${c}` },
  { table: "diagnostic_records", where: (c) => sql`camp_id = ${c}` },
  { table: "phlebotomy_handovers", where: (c) => sql`camp_id = ${c}` },
  { table: "correction_requests", where: (c) => sql`camp_id = ${c}` },
  { table: "staff_attendance", where: (c) => sql`camp_id = ${c} and user_id in (select id from users where is_active and role::text not in (${sql.raw(LAPTOP_EXCLUDED_ROLES.map((r) => `'${r}'`).join(", "))}))` },
  { table: "files", where: (c) => sql`camp_id = ${c}` },
];

export async function downloadPage(link: LinkRow, table: string, offset: number) {
  const spec = DOWNLOAD_TABLES.find((t) => t.table === table);
  if (!spec) throw new SyncError(400, "Unknown table.");
  const camp = (await db.select({ clientId: camps.clientId }).from(camps).where(eq(camps.id, link.campId)).limit(1))[0];
  const list = await rows<{ row: Row }>(
    sql`select to_jsonb(t) as row from ${sql.raw(`"${table}"`)} t where ${spec.where(link.campId, camp.clientId)}
        order by ${sql.raw(table === "system_settings" ? "key" : "id")} limit ${SYNC_PAGE} offset ${Math.max(0, offset)}`
  );
  // Owner 10-12-2026: the two-step-login secret is locked with the main system's key, which a camp laptop does not
  // have – on the laptop (camp Wi-Fi only) staff sign in with their password; two-step stays on online.
  const out = list.map((r) => (table === "users" ? { ...r.row, mfa_secret: null, mfa_enabled_at: null, mfa_last_step: null } : r.row));
  return { table, rows: out, done: list.length < SYNC_PAGE };
}

// ---------------------------------------------------------------- upload
/** Writes a camp server's changed rows. Only rows of the linked camp (and its people) are accepted. */
/** Desks that keep working online while a camp is on a camp laptop (their status online always wins). */
const ONLINE_DESKS = new Set(["PATHOLOGY_LAB", "OFFICE_DOCTOR_REVIEW"]);

/** Laptop visit rows: fields changed online meanwhile (employees.online_edits) keep the online value. */
async function keepOnlineEdits(tx: Tx, list: Row[]): Promise<Row[]> {
  const ids = list.map((r) => String(r.id));
  const online = await rows<{ id: string; row: Row }>(
    sql`select e.id, to_jsonb(e) as row from employees e where e.id in (select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)) and e.online_edits is not null`,
    tx
  );
  const byId = new Map(online.map((o) => [o.id, o.row]));
  return list.map((r) => {
    const copy: Row = { ...r };
    delete copy.online_edits; // the laptop never clears the notes
    const main = byId.get(String(r.id));
    if (!main) return copy;
    for (const col of Object.keys((main.online_edits as Record<string, string>) ?? {})) if (col in main) copy[col] = main[col];
    return copy;
  });
}

/** Laptop desk rows of the online desks (Lab, Office Doctor): only added when missing, never overwrite online. */
async function keepOnlineDesks(tx: Tx, campId: string, list: Row[]): Promise<Row[]> {
  const ids = list.filter((r) => ONLINE_DESKS.has(String(r.station))).map((r) => String(r.id));
  if (!ids.length) return list;
  const existing = new Set(
    (await rows<{ id: string }>(sql`select id from station_checklist where camp_id = ${campId} and id in (select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))`, tx)).map((x) => x.id)
  );
  return list.filter((r) => !(ONLINE_DESKS.has(String(r.station)) && existing.has(String(r.id))));
}

export async function applyUpload(link: LinkRow, tables: Partial<Record<UploadTable, Row[]>>, auditRows: Row[] = []) {
  const camp = (await db.select({ clientId: camps.clientId }).from(camps).where(eq(camps.id, link.campId)).limit(1))[0];
  const counts: Record<string, number> = {};
  for (const t of Object.keys(tables)) if (!(UPLOAD_TABLES as readonly string[]).includes(t)) throw new SyncError(400, `Table not allowed: ${t}`);

  // People in this batch must be people of this camp (in the batch, or already online).
  const batchPersonIds = new Set((tables.employees ?? []).map((e) => String(e.person_id ?? "")).filter(Boolean));
  for (const [t, list] of Object.entries(tables) as [UploadTable, Row[]][]) {
    for (const r of list ?? []) {
      if (t === "persons") continue;
      if (t === "agencies") {
        if (r.client_id !== camp.clientId) throw new SyncError(403, "An agency belongs to another company.");
      } else if (t === "client_employees") {
        if (r.client_id !== camp.clientId) throw new SyncError(403, "A person link belongs to another company.");
      } else if (r.camp_id !== link.campId) {
        throw new SyncError(403, `A ${t} row belongs to another camp.`);
      }
    }
  }
  const personIds = (tables.persons ?? []).map((p) => String(p.id));
  if (personIds.length) {
    const known = new Set(
      (await rows<{ person_id: string }>(sql`select person_id from employees where camp_id = ${link.campId}
            and person_id in (select jsonb_array_elements_text(${JSON.stringify(personIds)}::jsonb))`)).map((r) => r.person_id)
    );
    // A person already in the main system may only be changed when they are in this camp; a brand-new person
    // (a walk-in registered at the camp) is added – their visit arrives in the next batch.
    const existing = new Set(
      (await rows<{ id: string }>(sql`select id from persons where id in (select jsonb_array_elements_text(${JSON.stringify(personIds)}::jsonb))`)).map((r) => r.id)
    );
    for (const id of personIds) {
      if (existing.has(id) && !batchPersonIds.has(id) && !known.has(id)) throw new SyncError(403, "A person in the upload is not in this camp.");
    }
  }

  let current = "";
  try {
  await withTransaction(async (tx) => {
    // Offline camp safety (04-12-2026): what the Lab / Office Doctor changed ONLINE meanwhile is never overwritten.
    if (tables.employees?.length) tables.employees = await keepOnlineEdits(tx, tables.employees);
    if (tables.station_checklist?.length) tables.station_checklist = await keepOnlineDesks(tx, link.campId, tables.station_checklist);
    // Agencies from the laptop are only ADDED (a name changed online is never overwritten by the laptop).
    if (tables.agencies?.length) {
      const ids = tables.agencies.map((r) => String(r.id));
      const online = new Set((await rows<{ id: string }>(sql`select id from agencies where id in (select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))`, tx)).map((r) => r.id));
      tables.agencies = tables.agencies.filter((r) => !online.has(String(r.id)));
    }
    for (const t of UPLOAD_TABLES) {
      const list = tables[t];
      current = t;
      if (list?.length) counts[t] = await upsertRows(tx, t, list);
    }
    if (auditRows.length) {
      // Activity log of the camp server: added (never changes existing entries); its own numbering is dropped.
      const clean = auditRows.map((r) => {
        const rest: Row = { ...r };
        delete rest.id;
        return { ...rest, new_state: { ...((rest.new_state as object) ?? {}), via: "camp server" } };
      });
      const cols = ["user_id", "user_role", "action", "entity_type", "entity_id", "previous_state", "new_state", "ip_address", "user_agent", "timestamp"];
      await tx.execute(
        sql`insert into audit_logs (${sql.raw(cols.join(", "))})
            select ${sql.raw(cols.map((c) => `r.${c}`).join(", "))} from jsonb_populate_recordset(null::audit_logs, ${JSON.stringify(clean)}::jsonb) r`
      );
      counts.audit_logs = clean.length;
    }
    await tx
      .update(campOfflineLinks)
      .set({ lastSyncAt: new Date(), lastSyncSummary: counts })
      .where(eq(campOfflineLinks.id, link.id));
  });
  } catch (err) {
    // Owner 09-12-2026: a DATA conflict (e.g. a kit barcode already used by someone else online) is a clear refusal
    // of THIS batch (409), so the camp server can hold that one row for a human and send everything else.
    const conflict = dataConflict(err, current);
    if (conflict) throw new SyncError(409, conflict);
    throw err;
  }
  return counts;
}

/** A database "data conflict" (code 23xxx) as a plain sentence, else null. */
export function dataConflict(err: unknown, table: string): string | null {
  const e = err as { code?: unknown; constraint?: unknown; cause?: { code?: unknown; constraint?: unknown } } | null;
  const code = String(e?.code ?? e?.cause?.code ?? "");
  if (!code.startsWith("23")) return null;
  const constraint = String(e?.constraint ?? e?.cause?.constraint ?? "");
  if (code === "23505" && /kit|barcode/i.test(constraint)) return "Kit barcode already used by another person in the main system.";
  if (code === "23505" && /uhid/i.test(constraint)) return "UHID already used by another person in the main system.";
  if (code === "23505") return `Already exists in the main system (${table || "record"}).`;
  if (code === "23503") return `Linked record missing in the main system (${table || "record"}).`;
  return `Data not accepted by the main system (${table || "record"}).`;
}

// ---------------------------------------------------------------- files (parts of up to 3 MB)
export const FILE_PART_BYTES = 3 * 1024 * 1024;

/**
 * Stores one piece of a report file in file storage (works with several online servers and survives a
 * restart); on the last piece the file is joined, checked (size, SHA-256), stored and its row written.
 */
export async function receiveFilePart(link: LinkRow, meta: Row, part: number, parts: number, bytes: Buffer) {
  if (meta.camp_id !== link.campId) throw new SyncError(403, "This file belongs to another camp.");
  const fileId = String(meta.id || "");
  if (!/^[A-Za-z0-9_-]{5,64}$/.test(fileId)) throw new SyncError(400, "Bad file id.");
  if (!Number.isInteger(part) || !Number.isInteger(parts) || parts < 1 || parts > 10 || part < 0 || part >= parts) {
    throw new SyncError(400, "Bad file piece number.");
  }
  const already = (await db.select({ id: files.id }).from(files).where(eq(files.id, fileId)).limit(1))[0];
  if (already) {
    await withTransaction((tx) => upsertRows(tx, "files", [meta]));
    return { stored: false, done: true };
  }
  const storage = getStorage();
  const pieceKey = (n: number) => `sync-parts/${link.id}/${fileId}/${n}`;
  if (parts > 1) {
    try {
      await storage.put(pieceKey(part), bytes);
    } catch (e) {
      if (!/EEXIST/.test(String(e))) throw e; // the same piece arrived again
    }
    if (part < parts - 1) return { stored: false, done: false };
  }
  let all = bytes;
  if (parts > 1) {
    const pieces: Buffer[] = [];
    for (let n = 0; n < parts; n++) {
      try {
        pieces.push(await storage.get(pieceKey(n)));
      } catch {
        throw new SyncError(409, "A piece of this file is missing; it will be sent again.");
      }
    }
    all = Buffer.concat(pieces);
  }
  if (all.length > MAX_UPLOAD_BYTES) throw new SyncError(413, "File too large.");
  if (meta.sha256 && sha256Hex(all) !== meta.sha256) {
    for (let n = 0; n < parts; n++) await storage.remove(pieceKey(n)).catch(() => {});
    throw new SyncError(422, "File arrived damaged; it will be sent again.");
  }
  try {
    await storage.put(String(meta.storage_key), all);
  } catch (e) {
    if (!/EEXIST/.test(String(e))) throw e; // stored by an earlier attempt
  }
  await withTransaction((tx) => upsertRows(tx, "files", [meta]));
  for (let n = 0; n < parts && parts > 1; n++) await storage.remove(pieceKey(n)).catch(() => {});
  return { stored: true, done: true };
}

// ---------------------------------------------------------------- finish
/** "Camp finished": unlock the camp online and return the unused UHIDs (issued first from now on). */
export async function finishLink(link: LinkRow, byName: string) {
  const issued = await rows<{ uhid: string }>(
    sql`select uhid from persons where uhid like ${`VYOHC-${link.uhidYear}-%`}
        union select uhid from employees where uhid like ${`VYOHC-${link.uhidYear}-%`}`
  );
  let usedMax = link.uhidFrom - 1;
  for (const r of issued) {
    const n = uhidNumber(r.uhid, link.uhidYear);
    if (n !== null && n >= link.uhidFrom && n <= link.uhidTo && n > usedMax) usedMax = n;
  }
  const returned = usedMax < link.uhidTo ? { from: usedMax + 1, to: link.uhidTo } : null;
  await withTransaction(async (tx) => {
    if (returned) {
      await tx.insert(uhidSpareRanges).values({ year: link.uhidYear, fromVal: returned.from, toVal: returned.to, sourceLinkId: link.id });
    }
    await tx
      .update(campOfflineLinks)
      .set({ status: "FINISHED", finishedAt: new Date(), finishedByName: byName, returnedFrom: returned?.from ?? null, returnedTo: returned?.to ?? null })
      .where(eq(campOfflineLinks.id, link.id));
    await tx.update(camps).set({ offlineLinkId: null, offlineSince: null }).where(eq(camps.id, link.campId));
  });
  forgetCachedCamp(link.campId);
  await writeAudit(
    { id: link.createdById, role: "CAMP_COORDINATOR" },
    { action: "CAMP_BACK_FROM_CAMP_SERVER", entityType: "CAMP", entityId: link.campId, newState: { linkId: link.id, finishedBy: byName, returned } }
  );
  return { returned, usedMax };
}
