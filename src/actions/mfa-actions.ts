// src/actions/mfa-actions.ts – two-step login settings (0029, owner 04-12-2026).
// Super Admin / Admin turn it on for their OWN account (scan QR, confirm one code). A Super Admin can switch it
// off for another account when that person lost their phone. Every change is logged.
"use server";

import QRCode from "qrcode";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { requireUser, forgetCachedUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { ValidationError, toActionError } from "@/lib/action-errors";
import { newTotpSecret, openSecret, otpauthUrl, sealSecret, verifyTotp } from "@/lib/totp";

const MFA_ROLES = ["SUPER_ADMIN", "ADMIN"] as const;

export async function getMyTwoStepStatus() {
  try {
    const me = await requireUser(MFA_ROLES);
    const row = (await db.select({ on: users.mfaEnabledAt }).from(users).where(eq(users.id, me.id)).limit(1))[0];
    return { success: true as const, enabled: Boolean(row?.on), enabledAt: row?.on ?? null, email: me.email };
  } catch (err) {
    return { success: false as const, error: toActionError(err, "Could not load two-step login.") };
  }
}

/** Step 1: new secret (kept, not active yet) + QR code to scan. */
export async function startTwoStepSetup() {
  try {
    const me = await requireUser(MFA_ROLES);
    const row = (await db.select({ on: users.mfaEnabledAt }).from(users).where(eq(users.id, me.id)).limit(1))[0];
    if (row?.on) throw new ValidationError("Two-step login is already on. Turn it off first to move it to a new phone.");
    const secret = newTotpSecret();
    await db.update(users).set({ mfaSecret: sealSecret(secret), mfaEnabledAt: null, mfaLastStep: null }).where(eq(users.id, me.id));
    const qr = await QRCode.toDataURL(otpauthUrl(secret, me.email), { margin: 1, width: 220 });
    return { success: true as const, qr, secret: secret.replace(/(.{4})/g, "$1 ").trim() };
  } catch (err) {
    return { success: false as const, error: toActionError(err, "Could not start two-step login.") };
  }
}

/** Step 2: the first code from the app proves the phone has it → turned on. */
export async function confirmTwoStepSetup(code: string) {
  try {
    const me = await requireUser(MFA_ROLES);
    const row = (await db.select({ s: users.mfaSecret, on: users.mfaEnabledAt }).from(users).where(eq(users.id, me.id)).limit(1))[0];
    if (row?.on) return { success: true as const };
    const secret = openSecret(row?.s);
    if (!secret) throw new ValidationError("Please start again (scan a new QR code).");
    const step = verifyTotp(secret, code);
    if (step === null) throw new ValidationError("That code is not right. Check the phone's time is automatic and type the newest code.");
    await db.update(users).set({ mfaEnabledAt: new Date(), mfaLastStep: step }).where(eq(users.id, me.id));
    forgetCachedUser(me.id);
    await writeAudit(me, { action: "TWO_STEP_ON", entityType: "USER", entityId: me.id });
    return { success: true as const };
  } catch (err) {
    return { success: false as const, error: toActionError(err, "Could not turn on two-step login.") };
  }
}

/** Own account: turning it off needs a current code (so a left-open screen cannot switch it off). */
export async function turnOffMyTwoStep(code: string) {
  try {
    const me = await requireUser(MFA_ROLES);
    const row = (await db.select({ s: users.mfaSecret, on: users.mfaEnabledAt }).from(users).where(eq(users.id, me.id)).limit(1))[0];
    if (!row?.on) return { success: true as const };
    const secret = openSecret(row.s);
    if (secret && verifyTotp(secret, code) === null) throw new ValidationError("That code is not right.");
    await db.update(users).set({ mfaSecret: null, mfaEnabledAt: null, mfaLastStep: null }).where(eq(users.id, me.id));
    forgetCachedUser(me.id);
    await writeAudit(me, { action: "TWO_STEP_OFF", entityType: "USER", entityId: me.id });
    return { success: true as const };
  } catch (err) {
    return { success: false as const, error: toActionError(err, "Could not turn off two-step login.") };
  }
}

/** Super Admin: switch off another person's two-step login (lost phone). They set it up again after signing in. */
export async function resetTwoStepFor(userId: string) {
  try {
    const me = await requireUser(["SUPER_ADMIN"]);
    if (userId === me.id) throw new ValidationError("Use 'My security' for your own account.");
    const target = (await db.select({ id: users.id, on: users.mfaEnabledAt }).from(users).where(eq(users.id, String(userId))).limit(1))[0];
    if (!target) throw new ValidationError("Account not found.");
    await db.update(users).set({ mfaSecret: null, mfaEnabledAt: null, mfaLastStep: null }).where(eq(users.id, target.id));
    forgetCachedUser(target.id);
    await writeAudit(me, { action: "TWO_STEP_RESET", entityType: "USER", entityId: target.id, previousState: { enabled: Boolean(target.on) } });
    return { success: true as const };
  } catch (err) {
    return { success: false as const, error: toActionError(err, "Could not reset two-step login.") };
  }
}
