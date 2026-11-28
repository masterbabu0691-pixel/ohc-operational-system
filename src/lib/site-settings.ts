// src/lib/site-settings.ts
// Settings Super Admin can change without a code change (26-11-2026): the QR link printed on
// the health card and the letterhead details printed on the A4 summary.
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { systemSettings } from "@/db/schema";
import { COMPANY } from "@/lib/company";

export const SITE_SETTINGS_KEY = "site.settings.v1";

export interface SiteSettings {
  qrUrl: string;
  companyName: string;
  regOffice: string;
  cin: string;
  phone: string;
  email: string;
  website: string;
  /** Round stamp on summary + card: "none" | "image" (uploaded by Super Admin). The system never draws one (owner 28-11-2026). */
  stampMode: string;
  stampText: string;
  stampImageFileId: string;
}

export const STAMP_MODES = ["none", "image"] as const;

export const DEFAULT_SITE_SETTINGS: SiteSettings = {
  qrUrl: "https://www.vyorahealthcare.com",
  companyName: COMPANY.name,
  regOffice: COMPANY.regOffice,
  cin: COMPANY.cin,
  phone: COMPANY.phone,
  email: COMPANY.email,
  website: COMPANY.website,
  stampMode: "none",
  stampText: COMPANY.stampName,
  stampImageFileId: "",
};

export function mergeSiteSettings(stored: unknown): SiteSettings {
  const out = { ...DEFAULT_SITE_SETTINGS };
  if (stored && typeof stored === "object") {
    for (const k of Object.keys(out) as (keyof SiteSettings)[]) {
      const v = (stored as Record<string, unknown>)[k];
      if (typeof v === "string" && (v.trim() || k === "stampImageFileId")) out[k] = v.trim();
    }
  }
  // Older "drawn" setting (or anything unknown): the uploaded image if there is one, else no stamp.
  if (!(STAMP_MODES as readonly string[]).includes(out.stampMode)) out.stampMode = out.stampImageFileId ? "image" : "none";
  if (out.stampMode === "image" && !out.stampImageFileId) out.stampMode = "none";
  return out;
}

export async function loadSiteSettings(): Promise<SiteSettings> {
  const row = (await db.select({ value: systemSettings.value }).from(systemSettings).where(eq(systemSettings.key, SITE_SETTINGS_KEY)).limit(1))[0];
  return mergeSiteSettings(row?.value);
}

/** Only web links are allowed in the QR code. */
export function cleanQrUrl(raw: string): string {
  let s = raw.trim();
  if (!/^https?:\/\//i.test(s)) s = "https://" + s;
  const u = new URL(s); // throws on nonsense
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("The QR link must be a web address.");
  return u.toString();
}

/** The uploaded stamp image as a data URL for printing (server-side), or null. */
export async function stampImageDataUrl(s: SiteSettings): Promise<string | null> {
  if (s.stampMode !== "image" || !s.stampImageFileId) return null;
  const { files } = await import("@/db/schema");
  const { getStorage } = await import("@/lib/storage");
  const f = (await db.select({ key: files.storageKey, mime: files.mimeType }).from(files).where(eq(files.id, s.stampImageFileId)).limit(1))[0];
  if (!f) return null;
  try {
    return `data:${f.mime};base64,${(await getStorage().get(f.key)).toString("base64")}`;
  } catch {
    return null;
  }
}
