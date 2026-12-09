// src/lib/camp-sync/usb-backup.ts
// Zero-internet camp: automatic copy of the camp laptop's data to a USB pen drive (owner 09-12-2026, "never lose any
// single data"). Every few minutes the whole camp database is written to the chosen folder (same .ndjson.gz format as
// scripts/ops/db-backup.mjs, so scripts/ops/db-restore.mjs can bring it back), plus every report file / photo that is
// not on the drive yet. A copy is written under a temporary name and renamed when complete, so a pulled-out drive never
// leaves a half file that looks good. Older copies beyond "keep" are removed (only our own files).
import fs from "fs";
import path from "path";
import zlib from "zlib";
import crypto from "crypto";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { getStorage } from "@/lib/storage";
import { rows } from "./core";

export const BACKUP_KEY = "camp.backup.v1";
export type BackupConfig = {
  folder: string;
  everyMinutes: number;
  keep: number;
  lastAt?: string | null;
  lastOk?: boolean;
  lastError?: string | null;
  lastFile?: string | null;
  lastSizeMb?: number | null;
  lastFilesCopied?: number | null;
};
const SUB = "Vyora-Camp-Backup";
const PREFIX = "vyora-camp-";

export async function getBackupConfig(): Promise<BackupConfig> {
  const r = await rows<{ value: BackupConfig }>(sql`select value from system_settings where key = ${BACKUP_KEY}`);
  const v: Partial<BackupConfig> = r[0]?.value ?? {};
  return { ...v, folder: v.folder ?? "", everyMinutes: v.everyMinutes ?? 5, keep: v.keep ?? 24 };
}
async function saveBackupConfig(c: BackupConfig) {
  await db.execute(
    sql`insert into system_settings (key, value, updated_at) values (${BACKUP_KEY}, ${JSON.stringify(c)}::jsonb, now())
        on conflict (key) do update set value = excluded.value, updated_at = now()`
  );
}

/** Folder, minutes, copies to keep – checked before saving. */
export async function setBackupSettings(input: { folder: string; everyMinutes: number; keep: number }) {
  const folder = String(input.folder ?? "").trim();
  const everyMinutes = Math.min(Math.max(Math.round(Number(input.everyMinutes) || 5), 2), 60);
  const keep = Math.min(Math.max(Math.round(Number(input.keep) || 24), 3), 200);
  if (folder && !path.isAbsolute(folder)) throw new Error("Give the full folder, e.g. E:\\ (the pen drive).");
  const c = await getBackupConfig();
  await saveBackupConfig({ ...c, folder, everyMinutes, keep });
  return { folder, everyMinutes, keep };
}

let running: Promise<BackupConfig> | null = null;

/** Runs a copy now (never two at once). Returns the updated settings with the result. */
export function runBackup(): Promise<BackupConfig> {
  if (!running) running = doBackup().finally(() => (running = null));
  return running;
}

/** Called every minute by the start-up hook: copies when it is due. */
export async function backupIfDue() {
  const c = await getBackupConfig();
  if (!c.folder) return;
  const last = c.lastAt ? new Date(c.lastAt).getTime() : 0;
  if (c.lastOk !== false && Date.now() - last < c.everyMinutes * 60_000) return;
  // after a failure (drive pulled out) try again every minute
  await runBackup();
}

async function doBackup(): Promise<BackupConfig> {
  const c = await getBackupConfig();
  const at = new Date().toISOString();
  if (!c.folder) return c;
  try {
    if (!fs.existsSync(c.folder)) throw new Error(`Folder ${c.folder} not found – is the pen drive plugged in?`);
    const dir = path.join(c.folder, SUB);
    fs.mkdirSync(path.join(dir, "files"), { recursive: true });

    const camp = (await rows<{ value: { campName?: string } }>(sql`select value from system_settings where key = 'camp.server.v1'`))[0]?.value;
    const name = String(camp?.campName ?? "camp").replace(/[^A-Za-z0-9]+/g, "-").slice(0, 40);
    const stamp = at.replace(/[:.]/g, "-").slice(0, 19);
    const file = path.join(dir, `${PREFIX}${name}-${stamp}.ndjson.gz`);
    const tmp = `${file}.part`;

    // 1. the whole database (same format as scripts/ops/db-backup.mjs)
    const tables = (await rows<{ t: string }>(sql`select tablename as t from pg_tables where schemaname = 'public' order by tablename`)).map((r) => r.t);
    const gz = zlib.createGzip({ level: 6 });
    const out = fs.createWriteStream(tmp);
    gz.pipe(out);
    const manifest = { createdAt: at, database: "camp-server", host: "camp-laptop", camp: camp?.campName ?? null, tables: {} as Record<string, { rows: number; sha256: string }> };
    for (const t of tables) {
      if (!/^[a-z0-9_]+$/.test(t)) continue;
      const list = await rows<{ r: unknown }>(sql.raw(`select to_jsonb(x) as r from public."${t}" x`));
      const hash = crypto.createHash("sha256");
      for (const { r } of list) {
        if (!gz.write(JSON.stringify({ t, r }) + "\n")) await new Promise((res) => gz.once("drain", res));
        hash.update(JSON.stringify(r));
      }
      manifest.tables[t] = { rows: list.length, sha256: hash.digest("hex") };
    }
    gz.write(JSON.stringify({ manifest }) + "\n");
    gz.end();
    await new Promise<void>((res, rej) => {
      out.on("finish", () => res());
      out.on("error", rej);
    });
    fs.renameSync(tmp, file);
    fs.writeFileSync(file.replace(/\.ndjson\.gz$/, ".manifest.json"), JSON.stringify(manifest, null, 2));

    // 2. report files / photos / signatures not on the drive yet
    let copied = 0;
    const keys = await rows<{ k: string }>(sql`select storage_key as k from files where storage_key is not null`).catch(() => [] as { k: string }[]);
    for (const { k } of keys) {
      if (!k || k.includes("..")) continue;
      const target = path.join(dir, "files", k);
      if (fs.existsSync(target)) continue;
      try {
        const bytes = await getStorage().get(k);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(`${target}.part`, bytes);
        fs.renameSync(`${target}.part`, target);
        copied++;
      } catch {
        // a missing file is reported by the next sync; never stop the database copy for it
      }
    }

    // 3. keep the newest copies only (our own files)
    const mine = fs.readdirSync(dir).filter((f) => f.startsWith(PREFIX) && f.endsWith(".ndjson.gz")).sort();
    for (const old of mine.slice(0, Math.max(0, mine.length - c.keep))) {
      fs.rmSync(path.join(dir, old), { force: true });
      fs.rmSync(path.join(dir, old.replace(/\.ndjson\.gz$/, ".manifest.json")), { force: true });
    }
    for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".part"))) fs.rmSync(path.join(dir, f), { force: true });

    const next: BackupConfig = { ...c, lastAt: at, lastOk: true, lastError: null, lastFile: file, lastSizeMb: +(fs.statSync(file).size / 1024 / 1024).toFixed(2), lastFilesCopied: copied };
    await saveBackupConfig(next);
    return next;
  } catch (e) {
    const next: BackupConfig = { ...c, lastAt: at, lastOk: false, lastError: e instanceof Error ? e.message : String(e) };
    await saveBackupConfig(next);
    return next;
  }
}
