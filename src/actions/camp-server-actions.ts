"use server";
// Camp server screens (zero-internet camps, owner 30-11-2026).
//  - Setup (only while the camp server is EMPTY – there are no staff logins on it yet): the coordinator types
//    the main system's address + their own main-system email / password and picks the camp to download.
//  - Status, "Send now" and "Camp finished": Camp Coordinator / Super Admin logged in on the camp server.
import { IS_CAMP_SERVER, requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { toActionError } from "@/lib/action-errors";
import { defaultMainUrl, downloadCamp, finishCamp, getConfig, listMainCamps, pendingCounts, syncNow } from "@/lib/camp-sync/server";

const COORD = ["SUPER_ADMIN", "ADMIN", "CAMP_COORDINATOR"] as const;

/** Camp server messages are written for the coordinator (e.g. "No internet"), so show them as they are. */
function say(err: unknown, fallback: string) {
  const m = err instanceof Error ? err.message : "";
  return /authori|session|sign in/i.test(m) || !m ? toActionError(err, fallback) : m;
}

function onlyCampServer() {
  if (!IS_CAMP_SERVER) throw new Error("This screen is only for a camp server.");
}
function cleanUrl(u: string) {
  const url = String(u || "").trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^\s/]+/i.test(url)) throw new Error("Type the main system address, e.g. https://ohc.vyorahealthcare.com");
  return url;
}

/** What the setup page needs (no login): is a camp loaded, and the usual main system address. */
export async function getCampServerBasics() {
  try {
    if (!IS_CAMP_SERVER) return { isCampServer: false as const };
    const c = await getConfig();
    return { isCampServer: true as const, loaded: Boolean(c), campName: c?.campName ?? null, mainUrl: c?.mainUrl || defaultMainUrl() };
  } catch {
    return { isCampServer: true as const, loaded: false, campName: null, mainUrl: defaultMainUrl() };
  }
}

export async function listCampsOnMain(input: { mainUrl: string; email: string; password: string; code?: string }) {
  try {
    onlyCampServer();
    if (await getConfig()) throw new Error("A camp is already on this camp server.");
    const r = await listMainCamps(cleanUrl(input.mainUrl), input.email, input.password, input.code?.replace(/\s+/g, "") || undefined);
    return { success: true as const, camps: r.camps, name: r.name, linkPass: r.linkPass ?? null };
  } catch (err) {
    return { success: false as const, error: say(err, "Could not reach the main system.") };
  }
}

export async function downloadCampToServer(input: { mainUrl: string; email: string; password: string; campId: string; linkPass?: string | null }) {
  try {
    onlyCampServer();
    const r = await downloadCamp(cleanUrl(input.mainUrl), input.email, input.password, input.campId, input.linkPass || undefined);
    return { success: true as const, ...r };
  } catch (err) {
    return { success: false as const, error: say(err, "Could not download the camp.") };
  }
}

export async function getCampServerStatus() {
  try {
    onlyCampServer();
    await requireUser(COORD);
    const c = await getConfig();
    if (!c) return { success: true as const, loaded: false as const };
    const pending = (await pendingCounts()) ?? {};
    return {
      success: true as const,
      loaded: true as const,
      campName: c.campName,
      mainUrl: c.mainUrl,
      downloadedAt: c.downloadedAt,
      downloadedBy: c.downloadedBy,
      uhidFrom: c.uhidFrom,
      uhidTo: c.uhidTo,
      uhidYear: c.uhidYear,
      lastSyncAt: c.lastSyncAt ?? null,
      lastSyncOk: c.lastSyncOk ?? true,
      lastError: c.lastError ?? null,
      held: c.held ?? [],
      pending,
      waiting: Object.values(pending).reduce((a, b) => a + b, 0),
    };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}

export async function sendCampDataNow() {
  try {
    onlyCampServer();
    await requireUser(COORD);
    const r = await syncNow({ forceLogins: true }); // owner 19-12-2026: "Send now" also refreshes staff logins at once
    return r.ok ? { success: true as const, sent: r.sent } : { success: false as const, error: r.error || "Not sent.", sent: r.sent };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}

export async function finishCampOnServer(confirmText: string) {
  try {
    onlyCampServer();
    const user = await requireUser(COORD);
    if (String(confirmText).trim().toUpperCase() !== "FINISHED") throw new Error('Type FINISHED to confirm.');
    await writeAudit(user, { action: "CAMP_SERVER_FINISH_REQUESTED", entityType: "CAMP", entityId: (await getConfig())?.campId ?? "-" });
    const r = await finishCamp(user.name);
    return { success: true as const, ...r };
  } catch (err) {
    return { success: false as const, error: say(err, "Could not finish the camp.") };
  }
}

// ---------------------------------------------------------------- USB auto-copy (owner 09-12-2026)
/** Pen-drive copy settings and the last result. */
export async function getUsbBackup() {
  try {
    onlyCampServer();
    await requireUser(COORD);
    const { getBackupConfig } = await import("@/lib/camp-sync/usb-backup");
    return { success: true as const, config: await getBackupConfig() };
  } catch (err) {
    return { success: false as const, error: say(err, "Could not read the pen-drive copy settings.") };
  }
}

/** Save folder / minutes / copies to keep, then copy at once (so staff see at once whether the drive works). */
export async function saveUsbBackup(input: { folder: string; everyMinutes: number; keep: number }) {
  try {
    onlyCampServer();
    const user = await requireUser(COORD);
    const { setBackupSettings, runBackup } = await import("@/lib/camp-sync/usb-backup");
    const saved = await setBackupSettings(input);
    await writeAudit(user, { action: "CAMP_USB_BACKUP_SET", entityType: "SYSTEM_SETTING", entityId: "camp.backup.v1", newState: saved });
    return { success: true as const, config: saved.folder ? await runBackup() : saved };
  } catch (err) {
    return { success: false as const, error: say(err, "Could not save the pen-drive copy settings.") };
  }
}

export async function runUsbBackupNow() {
  try {
    onlyCampServer();
    await requireUser(COORD);
    const { runBackup } = await import("@/lib/camp-sync/usb-backup");
    return { success: true as const, config: await runBackup() };
  } catch (err) {
    return { success: false as const, error: say(err, "Could not copy to the pen drive.") };
  }
}
