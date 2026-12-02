// src/lib/contact-settings.ts
// Vyora's contact details shown on the client HR dashboard ("Contact us"). Set by the Super Admin in
// Card & Report Settings (owner 02-12-2026). Empty until filled.
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { systemSettings } from "@/db/schema";

export const CONTACT_SETTINGS_KEY = "vyora_contact";

export type VyoraContact = { whatsapp: string; phone: string; email: string; hours: string };

export const EMPTY_CONTACT: VyoraContact = { whatsapp: "", phone: "", email: "", hours: "Mon–Sat, 9:30 am – 6:30 pm" };

export async function loadVyoraContact(): Promise<VyoraContact> {
  const row = (await db.select({ v: systemSettings.value }).from(systemSettings).where(eq(systemSettings.key, CONTACT_SETTINGS_KEY)).limit(1))[0];
  return { ...EMPTY_CONTACT, ...((row?.v as Partial<VyoraContact>) ?? {}) };
}

/** For wa.me / tel: links. */
export function cleanPhone(v: string): string {
  // Digits only, without a leading 0 (079 1234567 → 791234567); a 10-digit Indian number gets 91 in front.
  const d = (v || "").replace(/\D/g, "").replace(/^0+/, "");
  if (!d) return "";
  if (d.length === 10) return `91${d}`;
  return d;
}
