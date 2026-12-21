// CAMP SERVER side of zero-internet camps (owner decisions 30-11-2026).
//  download – the coordinator moves a camp from the main system onto this camp server (people, packages,
//             desks, settings, staff logins) together with its UHID block.
//  sync     – whenever the main system can be reached, everything that changed here is sent automatically
//             (people first, then their desk records, then report files). Safe to repeat.
//  finish   – "Camp finished": last send, the main system unlocks the camp and takes back unused UHIDs,
//             then the camp data is wiped from this camp server.
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { getStorage } from "@/lib/storage";
import { UPLOAD_TABLES, campScope, jsonRows, rows, upsertRows, withTransaction, type Row, type UploadTable } from "./core";

export const CONFIG_KEY = "camp.server.v1";
const FILE_PART = 3 * 1024 * 1024;
const BATCH_ROWS = 300;

export type CampServerConfig = {
  mainUrl: string;
  token: string;
  linkId: string;
  campId: string;
  campName: string;
  clientId: string;
  uhidYear: number;
  uhidFrom: number;
  uhidTo: number;
  downloadedAt: string;
  downloadedBy: string;
  lastSyncAt?: string | null;
  lastSyncOk?: boolean;
  lastError?: string | null;
  /** Last time the staff logins were refreshed from the main system (owner 10-12-2026). */
  lastLoginsAt?: string | null;
  /** owner 19-12-2026: splits are sent only when they change (was every minute) */
  lastSplitsSent?: string | null;
  /** Rows the main system refused (data conflict) – held here for a human, everything else is sent (owner 09-12-2026). */
  held?: HeldRow[];
};
export type HeldRow = { table: string; id: string; label: string; error: string; at: string };

export async function getConfig(): Promise<CampServerConfig | null> {
  const r = await rows<{ value: CampServerConfig }>(sql`select value from system_settings where key = ${CONFIG_KEY}`);
  return r[0]?.value ?? null;
}
async function saveConfig(c: CampServerConfig | null) {
  if (!c) {
    await db.execute(sql`delete from system_settings where key = ${CONFIG_KEY}`);
    return;
  }
  await db.execute(
    sql`insert into system_settings (key, value, updated_at) values (${CONFIG_KEY}, ${JSON.stringify(c)}::jsonb, now())
        on conflict (key) do update set value = excluded.value, updated_at = now()`
  );
}

/** Owner 21-12-2026: desks the Coordinator / Admin gave staff ON THE CAMP LAPTOP. The logins refresh from the main system
 *  (every 5 min) copies the staff list over the laptop's, so these are put back after every refresh. Kept until changed. */
export const LOCAL_DESKS_KEY = "camp.local_desks.v1";
type LocalDesks = Record<string, { assignedStation: string | null; extraStations: string[]; at: string }>;

/** Remembers a desk change made on this camp laptop (does nothing on the main system). */
export async function rememberLocalDesks(userId: string, assignedStation: string | null, extraStations: string[]) {
  if (!(await getConfig())) return; // not a camp laptop
  const cur = (await rows<{ value: LocalDesks }>(sql`select value from system_settings where key = ${LOCAL_DESKS_KEY}`))[0]?.value ?? {};
  cur[userId] = { assignedStation, extraStations, at: new Date().toISOString() };
  await db.execute(
    sql`insert into system_settings (key, value, updated_at) values (${LOCAL_DESKS_KEY}, ${JSON.stringify(cur)}::jsonb, now())
        on conflict (key) do update set value = excluded.value, updated_at = now()`
  );
}

/** Puts the laptop's own desk changes back on the staff logins (after a refresh from the main system). */
async function applyLocalDesks() {
  const local = (await rows<{ value: LocalDesks }>(sql`select value from system_settings where key = ${LOCAL_DESKS_KEY}`))[0]?.value ?? {};
  for (const [id, d] of Object.entries(local)) {
    await db.execute(sql`update users set assigned_station = ${d.assignedStation}, extra_stations = ${JSON.stringify(d.extraStations ?? [])}::jsonb where id = ${id}`);
  }
}

export function defaultMainUrl() {
  return (process.env.MAIN_SERVER_URL || "").replace(/\/+$/, "");
}

async function callMain<T>(mainUrl: string, action: string, body: unknown, token?: string, timeoutMs = 20_000): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${mainUrl.replace(/\/+$/, "")}/api/camp-sync/${action}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
  } catch {
    throw new Error(`Cannot reach the main system at ${mainUrl}. Check the address and that this computer has internet.`);
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  // An older main system (before zero-internet camps) answers its generic "Not signed in" / 404.
  if ((res.status === 401 && /not signed in|session/i.test(data.error || "")) || res.status === 404) {
    throw new Error(`The main system at ${mainUrl} does not support camp servers yet – it needs the latest update.`);
  }
  if (!res.ok) throw Object.assign(new Error(data.error || `The main system answered ${res.status}.`), { status: res.status });
  return data;
}

function friendly(e: unknown) {
  const m = e instanceof Error ? e.message : String(e);
  if (/Cannot reach the main system|fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|timeout|aborted|network/i.test(m)) return "No internet / main system not reachable.";
  return m;
}

// ---------------------------------------------------------------- download
export async function listMainCamps(mainUrl: string, email: string, password: string, code?: string) {
  return callMain<{ camps: { id: string; name: string; clientName: string; available: boolean; onCampServer: boolean }[]; name: string; linkPass?: string }>(
    mainUrl,
    "camps",
    { email, password, ...(code ? { code } : {}) }
  );
}

/** Every table of this camp server, emptied before a camp is downloaded and after it is finished. */
async function allTables() {
  return (
    await rows<{ t: string }>(sql`select table_name as t from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`)
  ).map((r) => r.t);
}

export async function downloadCamp(mainUrl: string, email: string, password: string, campId: string, linkPass?: string) {
  const existing = await getConfig();
  if (existing) throw new Error(`This camp server already holds "${existing.campName}". Finish that camp first.`);
  const link = await callMain<{
    token: string;
    linkId: string;
    campId: string;
    campName: string;
    uhidYear: number;
    uhidFrom: number;
    uhidTo: number;
    tables: string[];
    linkedBy: string;
  }>(mainUrl, "link", { email, password, campId, ...(linkPass ? { linkPass } : {}) });

  // Fetch every page first; only then replace what is on this camp server (all or nothing).
  const data: Record<string, Row[]> = {};
  try {
    for (const table of link.tables) {
      data[table] = [];
      for (let offset = 0; ; ) {
        const page = await callMain<{ rows: Row[]; done: boolean }>(mainUrl, "download", { table, offset }, link.token, 60_000);
        data[table].push(...page.rows);
        offset += page.rows.length;
        if (page.done) break;
      }
    }
    const tables = await allTables();
    await withTransaction(async (tx) => {
      await tx.execute(sql.raw("SET LOCAL session_replication_role = replica")); // load in any order
      await tx.execute(sql.raw(`TRUNCATE ${tables.map((t) => `"${t}"`).join(", ")} RESTART IDENTITY CASCADE`));
      for (const table of link.tables) await upsertRows(tx, table, data[table], table === "system_settings" ? "key" : "id");
      // This camp server issues UHIDs only from its block.
      await tx.execute(sql`insert into uhid_sequence (year, current_val, max_val) values (${link.uhidYear}, ${link.uhidFrom - 1}, ${link.uhidTo})`);
    });
  } catch (err) {
    // 08-12-2026: the download did not complete → release the camp on the main system at once (nothing was
    // issued here), so it is not left "on a camp server" that does not hold it.
    await callMain(mainUrl, "finish", { by: "Camp server (download did not complete)" }, link.token, 30_000).catch(() => {});
    throw err;
  }
  const clientId = String(data.camps?.[0]?.client_id ?? "");
  const config: CampServerConfig = {
    mainUrl: mainUrl.replace(/\/+$/, ""),
    token: link.token,
    linkId: link.linkId,
    campId: link.campId,
    campName: link.campName,
    clientId,
    uhidYear: link.uhidYear,
    uhidFrom: link.uhidFrom,
    uhidTo: link.uhidTo,
    downloadedAt: new Date().toISOString(),
    downloadedBy: link.linkedBy,
    lastSyncAt: null,
    lastSyncOk: true,
    lastError: null,
  };
  await saveConfig(config);
  // What arrived counts as "already sent": only work done here is sent back.
  await markAllAsSent(config);
  return { campName: link.campName, uhidFrom: link.uhidFrom, uhidTo: link.uhidTo, counts: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length])) };
}

async function markAllAsSent(c: CampServerConfig) {
  for (const t of [...UPLOAD_TABLES, "files" as const]) {
    const list = await jsonRows(t, campScope(t, c.campId, c.clientId));
    await rememberSent(t, list.map((r) => ({ id: r.id, hash: r.hash })));
  }
}

async function rememberSent(table: string, list: { id: string; hash: string }[]) {
  for (let i = 0; i < list.length; i += 1000) {
    const chunk = JSON.stringify(list.slice(i, i + 1000).map((r) => ({ table_name: table, row_id: r.id, hash: r.hash })));
    await db.execute(
      sql`insert into camp_sync_state (table_name, row_id, hash, sent_at)
          select r.table_name, r.row_id, r.hash, now() from jsonb_to_recordset(${chunk}::jsonb) as r(table_name text, row_id text, hash text)
          on conflict (table_name, row_id) do update set hash = excluded.hash, sent_at = now()`
    );
  }
}

// ---------------------------------------------------------------- what changed
async function sentHashes(table: string) {
  const r = await rows<{ row_id: string; hash: string }>(sql`select row_id, hash from camp_sync_state where table_name = ${table}`);
  return new Map(r.map((x) => [x.row_id, x.hash]));
}

type Change = { id: string; hash: string; row: Row };
async function changesFor(table: UploadTable | "files", c: CampServerConfig): Promise<Change[]> {
  const [list, sent] = await Promise.all([jsonRows(table, campScope(table, c.campId, c.clientId)), sentHashes(table)]);
  return list.filter((r) => sent.get(r.id) !== r.hash);
}
async function newAuditRows(): Promise<Change[]> {
  return rows<Change>(
    sql`select a.id::text as id, a.id::text as hash, to_jsonb(a) as row from audit_logs a
        where not exists (select 1 from camp_sync_state s where s.table_name = 'audit_logs' and s.row_id = a.id::text)
        order by a.id`
  );
}

export async function pendingCounts() {
  const c = await getConfig();
  if (!c) return null;
  const out: Record<string, number> = {};
  for (const t of [...UPLOAD_TABLES, "files" as const]) out[t] = (await changesFor(t, c)).length;
  out.audit_logs = (await newAuditRows()).length;
  return out;
}

// ---------------------------------------------------------------- sending
export type SyncResult = { ok: boolean; sent: Record<string, number>; error?: string; at: string; held?: HeldRow[] };
// Shared by the automatic sender (start-up hook) and the "Send now" button, which are bundled separately.
const g = globalThis as typeof globalThis & {
  __ohcCampSync?: Promise<SyncResult> | null;
  __ohcCampSyncNext?: Promise<SyncResult> | null;
};

/**
 * Sends everything that changed. Never runs twice at the same time; safe to repeat after a drop.
 * If a send is already running, one more round follows it, so work saved meanwhile is included.
 */
export function syncNow(opts?: { forceLogins?: boolean }): Promise<SyncResult> {
  const start = (): Promise<SyncResult> => {
    g.__ohcCampSync = doSync(opts).finally(() => (g.__ohcCampSync = null));
    return g.__ohcCampSync;
  };
  if (!g.__ohcCampSync) return start();
  if (!g.__ohcCampSyncNext) {
    g.__ohcCampSyncNext = g.__ohcCampSync.catch(() => undefined).then(() => {
      g.__ohcCampSyncNext = null;
      return start();
    });
  }
  return g.__ohcCampSyncNext;
}

/** Staff logins as they are on the main system now (active camp staff only – the same list as at download). */
async function refreshLogins(c: CampServerConfig) {
  const list: Row[] = [];
  for (let offset = 0; ; ) {
    const page = await callMain<{ rows: Row[]; done: boolean }>(c.mainUrl, "download", { table: "users", offset }, c.token, 60_000);
    list.push(...page.rows);
    offset += page.rows.length;
    if (page.done) break;
  }
  if (!list.length) return; // never wipe the logins because of an empty answer
  await withTransaction(async (tx) => {
    await upsertRows(tx, "users", list, "id");
    // switched off / removed online → cannot sign in on the laptop either
    await tx.execute(sql`update users set is_active = false where id not in (select jsonb_array_elements_text(${JSON.stringify(list.map((u) => String(u.id)))}::jsonb))`);
  });
  await applyLocalDesks(); // owner 21-12-2026: desks given on the laptop stay
}

/** The main system refused the DATA (not a network / server problem): hold the row, keep sending the rest. */
const isRefusal = (e: unknown) => [400, 403, 409, 422].includes(Number((e as { status?: number })?.status));
const rowLabel = (t: string, r: Row) => {
  const who = r.emp_code ?? r.full_name ?? r.employee_id ?? r.name ?? r.id;
  const what = r.station ? ` · ${r.station}` : r.lab_kit_barcode ? ` · kit ${r.lab_kit_barcode}` : "";
  return `${t}: ${String(who)}${what}`;
};

/** Sends one batch; if the main system refuses it, splits it to find the refused row(s), holds them, sends the rest. */
async function sendBatch(c: CampServerConfig, t: string, batch: Change[], held: HeldRow[]): Promise<number> {
  try {
    await callMain(c.mainUrl, "upload", { tables: { [t]: batch.map((b) => b.row) } }, c.token, 60_000);
    await rememberSent(t, batch);
    return batch.length;
  } catch (e) {
    if (!isRefusal(e) || batch.length === 1) {
      if (isRefusal(e)) held.push({ table: t, id: batch[0].id, label: rowLabel(t, batch[0].row), error: (e as Error).message, at: new Date().toISOString() });
      else throw e;
      return 0;
    }
  }
  // split in halves until the refused row(s) are found (a few calls, not one per row)
  const mid = Math.ceil(batch.length / 2);
  return (await sendBatch(c, t, batch.slice(0, mid), held)) + (await sendBatch(c, t, batch.slice(mid), held));
}

async function doSync(opts?: { forceLogins?: boolean }): Promise<SyncResult> {
  const at = new Date().toISOString();
  const c = await getConfig();
  if (!c) return { ok: false, sent: {}, error: "No camp on this camp server.", at };
  const sent: Record<string, number> = {};
  const held: HeldRow[] = [];
  try {
    // 1. Records, in order (people before their visits, visits before desk records), in small batches.
    //    A row the main system refuses is held (listed for a human); all other rows are still sent.
    for (const t of UPLOAD_TABLES) {
      const changes = await changesFor(t, c);
      for (let i = 0; i < changes.length; i += BATCH_ROWS) {
        const n = await sendBatch(c, t, changes.slice(i, i + BATCH_ROWS), held);
        if (n) sent[t] = (sent[t] ?? 0) + n;
      }
    }
    // 1b. Tests moved to their own desk on this laptop (owner 09-12-2026): the main system's camp list follows.
    const snapRow = (await rows<{ s: { campPowers?: { active?: { from: string; to: string }[] } } }>(sql`select config_snapshot as s from camps where id = ${c.campId}`))[0];
    const active = (snapRow?.s?.campPowers?.active ?? []).map((a) => ({ from: a.from, to: a.to }));
    // owner 19-12-2026: when the splits changed, and again with every logins refresh (every 5 min) – not every minute
    const splitsKey = JSON.stringify(active);
    const loginsDue = Boolean(opts?.forceLogins || !c.lastLoginsAt || Date.now() - new Date(c.lastLoginsAt).getTime() > 5 * 60_000);
    if (active.length && (splitsKey !== c.lastSplitsSent || loginsDue)) {
      await callMain(c.mainUrl, "upload", { tables: {}, campSplits: active }, c.token, 60_000);
      c.lastSplitsSent = splitsKey;
    }

    // 1c. Staff logins from the main system (owner 10-12-2026): passwords changed / staff added online after the
    //     download reach the laptop – every 5 minutes whenever there is internet (owner 19-12-2026: keep 5 min, camp-day
    //     logins must stay exactly as before); "Send now" on the camp server screen refreshes them at once.
    if (loginsDue) {
      await refreshLogins(c);
      c.lastLoginsAt = new Date().toISOString();
    }

    // 2. Activity log of this camp server (who did what).
    const audit = await newAuditRows();
    for (let i = 0; i < audit.length; i += BATCH_ROWS) {
      const batch = audit.slice(i, i + BATCH_ROWS);
      await callMain(c.mainUrl, "upload", { tables: {}, audit: batch.map((b) => b.row) }, c.token, 60_000);
      await rememberSent("audit_logs", batch);
      sent.audit_logs = (sent.audit_logs ?? 0) + batch.length;
    }
    // 3. Report files (photos, PDFs, signatures) in parts of up to 3 MB.
    const fileChanges = await changesFor("files", c);
    const already = await sentHashes("files");
    for (const f of fileChanges) {
      const meta = f.row;
      const isNew = !already.has(f.id);
      const bytes = isNew ? await getStorage().get(String(meta.storage_key)) : Buffer.alloc(0);
      const parts = Math.max(1, Math.ceil(bytes.length / FILE_PART));
      for (let p = 0; p < parts; p++) {
        const res = await fetch(`${c.mainUrl}/api/camp-sync/file`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${c.token}`,
            "Content-Type": "application/octet-stream",
            "x-file-row": Buffer.from(JSON.stringify(meta)).toString("base64"),
            "x-file-part": String(p),
            "x-file-parts": String(parts),
          },
          body: new Uint8Array(bytes.subarray(p * FILE_PART, (p + 1) * FILE_PART)),
          signal: AbortSignal.timeout(120_000),
        });
        if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error || `File upload failed (${res.status}).`);
      }
      await rememberSent("files", [f]);
      sent.files = (sent.files ?? 0) + 1;
    }
    const heldMsg = held.length ? `${held.length} item(s) held – the main system refused them. Fix them on this camp server (see the list); everything else was sent.` : null;
    await saveConfig({ ...c, lastSyncAt: at, lastSyncOk: !held.length, lastError: heldMsg, held });
    return { ok: true, sent, at, held, ...(heldMsg ? { error: heldMsg } : {}) };
  } catch (e) {
    const error = friendly(e);
    await saveConfig({ ...c, lastSyncOk: false, lastError: error, held: held.length ? held : c.held ?? [] });
    return { ok: false, sent, error, at, held };
  }
}

// ---------------------------------------------------------------- finish
/** "Camp finished": send everything, unlock the camp online, take back unused UHIDs, wipe this camp server. */
export async function finishCamp(byName: string) {
  const c = await getConfig();
  if (!c) throw new Error("No camp on this camp server.");
  const r = await syncNow();
  if (!r.ok) throw new Error(`Could not send the last camp data: ${r.error}`);
  const left = await pendingCounts();
  const waiting = Object.values(left ?? {}).reduce((a, b) => a + b, 0);
  if (r.held?.length) throw new Error(`${r.held.length} item(s) are held because the main system refused them (${r.held.slice(0, 3).map((h) => `${h.label}: ${h.error}`).join("; ")}). Fix them first – nothing is deleted until everything is sent.`);
  if (waiting > 0) throw new Error(`${waiting} item(s) are still waiting to be sent. Try again.`);
  const done = await callMain<{ returned: { from: number; to: number } | null; usedMax: number }>(c.mainUrl, "finish", { by: byName }, c.token, 60_000);
  const tables = await allTables();
  await withTransaction(async (tx) => {
    await tx.execute(sql.raw(`TRUNCATE ${tables.map((t) => `"${t}"`).join(", ")} RESTART IDENTITY CASCADE`));
  });
  return { campName: c.campName, returned: done.returned, usedMax: done.usedMax };
}
