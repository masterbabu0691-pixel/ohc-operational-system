// src/actions/auth-actions.ts
"use server";

import { staffAccess } from "@/lib/camp-staff";
import { loadDesk } from "@/lib/desk-store";
import { db } from "@/db";
import { users, loginAttempts } from "@/db/schema";
import { and, eq, gte, sql } from "drizzle-orm";
import { dummyHash, hashPassword, needsUpgrade, verifyPassword } from "@/lib/password";
import { createSession, destroySession } from "@/lib/auth";
import { getCurrentUser, requireUser } from "@/lib/authz";
import { writeAudit, getRequestMeta } from "@/lib/audit";
import { ADMIN_ROLES, canManageUser, landingPathForRole } from "@/lib/policy";
import { toActionError } from "@/lib/action-errors";
import { redirect } from "next/navigation";
import { SignJWT, jwtVerify } from "jose";
import { createHash } from "crypto";
import { getJwtSecretKey } from "@/lib/env";
import { openSecret, verifyTotp } from "@/lib/totp";

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_DURATION_MINUTES = 30;
const IP_WINDOW_MINUTES = 15;
// Network guard (owner 30-11-2026: one person's mistakes must never block the whole camp — all camp
// devices share one internet address). An address is blocked only when it is guessing MANY accounts:
// at least this many failures on at least this many DIFFERENT emails within the window.
const MAX_FAILURES_PER_IP = 50;
const MIN_DISTINCT_EMAILS_PER_IP = 10;

const GENERIC_LOGIN_ERROR = "Wrong email or password.";

/** Owner 30-11-2026: staff must see how many tries are left and when a lock ends. */
function wrongPasswordMessage(attempts: number) {
  const left = Math.max(MAX_FAILED_ATTEMPTS - attempts, 0);
  return `Wrong password. ${left} attempt${left === 1 ? "" : "s"} left – after ${MAX_FAILED_ATTEMPTS} wrong tries this account is locked for ${LOCKOUT_DURATION_MINUTES} minutes.`;
}
function lockedMessage(until: Date) {
  const at = until.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: true });
  return `This account is locked (${MAX_FAILED_ATTEMPTS} wrong passwords). Try again after ${at}, or ask the Super Admin to unlock it on the Staff page.`;
}

// Pre-computed hash so unknown-email logins take the same time as real ones.

async function recordAttempt(email: string, ipAddress: string | null, success: boolean) {
  try {
    await db.insert(loginAttempts).values({ email, ipAddress, success });
  } catch (err) {
    console.error("[login attempt log failed]", err);
  }
}

// Two-step login (0029): after the right password, a 5-minute ticket that only the code step accepts.
// Its own key (derived), so it can never be used as a session cookie.
const ticketKey = () => createHash("sha256").update(Buffer.from(getJwtSecretKey())).update("vyora-mfa-ticket-v1").digest();
async function makeTicket(userId: string, tv: number) {
  return new SignJWT({ p: "mfa", tv }).setProtectedHeader({ alg: "HS256" }).setSubject(userId).setIssuedAt().setExpirationTime("5m").sign(ticketKey());
}

type UserRow = typeof users.$inferSelect;
/** Wrong password or wrong code: same counting and the same 30-minute lock. */
async function countFailure(user: UserRow, now: Date) {
  // Lockout expired → start counting afresh.
  const base = user.lockedUntil && user.lockedUntil <= now ? 0 : user.failedAttempts;
  const attempts = base + 1;
  if (attempts >= MAX_FAILED_ATTEMPTS) {
    const until = new Date(Date.now() + LOCKOUT_DURATION_MINUTES * 60 * 1000);
    await db.update(users).set({ failedAttempts: attempts, lockedUntil: until }).where(eq(users.id, user.id));
    await writeAudit({ id: user.id, role: user.role }, { action: "SECURITY_LOCKOUT_TRIGGERED", entityType: "USER", entityId: user.id, newState: { attempts } });
    return { locked: true as const, until, attempts };
  }
  await db.update(users).set({ failedAttempts: attempts, lockedUntil: null }).where(eq(users.id, user.id));
  return { locked: false as const, attempts };
}

async function finishLogin(user: UserRow, cleanEmail: string, ipAddress: string | null, mfaStep?: number) {
  const now = new Date();
  await db
    .update(users)
    .set({ failedAttempts: 0, lockedUntil: null, lastLoginAt: now, ...(mfaStep !== undefined ? { mfaLastStep: mfaStep } : {}) })
    .where(eq(users.id, user.id));
  await recordAttempt(cleanEmail, ipAddress, true);
  await createSession({ userId: user.id, name: user.name, email: user.email, role: user.role, assignedClientId: user.assignedClientId, tv: user.tokenVersion });
  await writeAudit({ id: user.id, role: user.role }, { action: "LOGIN_SUCCESS", entityType: "AUTH", entityId: user.id, ...(mfaStep !== undefined ? { newState: { twoStep: true } } : {}) });
  return { success: true as const, role: user.role, landingPath: landingPathForRole(user.role) };
}

// 1. Login: IP throttling + per-account lockout (applies to ALL roles, incl. Super Admin)
export async function loginUser(email: string, passwordPlain: string) {
  try {
    const cleanEmail = String(email || "").toLowerCase().trim();
    const password = String(passwordPlain || "");
    if (!cleanEmail || !password) return { success: false, error: GENERIC_LOGIN_ERROR };

    const { ipAddress } = await getRequestMeta();

    if (ipAddress) {
      const since = new Date(Date.now() - IP_WINDOW_MINUTES * 60 * 1000);
      const ipFailures = await db
        .select({ count: sql<number>`count(*)::int`, emails: sql<number>`count(distinct ${loginAttempts.email})::int` })
        .from(loginAttempts)
        .where(
          and(
            eq(loginAttempts.ipAddress, ipAddress),
            eq(loginAttempts.success, false),
            gte(loginAttempts.createdAt, since)
          )
        );
      const f = ipFailures[0];
      if ((f?.count ?? 0) >= MAX_FAILURES_PER_IP && (f?.emails ?? 0) >= MIN_DISTINCT_EMAILS_PER_IP) {
        return {
          success: false,
          error: "Too many wrong sign-ins for many different accounts from this network. Please wait 15 minutes and try again.",
        };
      }
    }

    const userRecords = await db.select().from(users).where(eq(users.email, cleanEmail)).limit(1);
    const user = userRecords[0];

    if (!user) {
      await verifyPassword(password, await dummyHash());
      await recordAttempt(cleanEmail, ipAddress, false);
      return { success: false, error: GENERIC_LOGIN_ERROR };
    }

    const now = new Date();
    if (user.lockedUntil && user.lockedUntil > now) {
      await recordAttempt(cleanEmail, ipAddress, false);
      return { success: false, locked: true, error: lockedMessage(user.lockedUntil) };
    }

    const isPasswordValid = await verifyPassword(password, user.passwordHash);

    if (!isPasswordValid || !user.isActive) {
      await recordAttempt(cleanEmail, ipAddress, false);
      const f = await countFailure(user, now);
      if (f.locked) return { success: false, locked: true, error: lockedMessage(f.until) };
      return { success: false, attemptsLeft: MAX_FAILED_ATTEMPTS - f.attempts, error: wrongPasswordMessage(f.attempts) };
    }

    // 0028: camp-day staff whose duty ended / camps completed: right password, but no sign-in until allowed again.
    const access = await staffAccess({ id: user.id, role: user.role });
    if (access.limited && !access.allowed) {
      await db.update(users).set({ failedAttempts: 0, lockedUntil: null }).where(eq(users.id, user.id));
      await writeAudit({ id: user.id, role: user.role }, { action: "LOGIN_BLOCKED_DUTY", entityType: "AUTH", entityId: user.id });
      return { success: false, dutyEnded: true, error: access.message ?? "Your duty has ended." };
    }

    // Old-format password (bcrypt) -> stored again in the new format on this successful sign-in.
    const upgraded = needsUpgrade(user.passwordHash) ? await hashPassword(password) : null;
    if (upgraded) await db.update(users).set({ passwordHash: upgraded }).where(eq(users.id, user.id));

    // 0029: two-step login on → no session yet; the login page asks for the code from the phone.
    if (user.mfaEnabledAt && user.mfaSecret) {
      return { success: false, needCode: true, ticket: await makeTicket(user.id, user.tokenVersion) };
    }
    return await finishLogin(user, cleanEmail, ipAddress);
  } catch (err: unknown) {
    console.error("Login action error:", err);
    return { success: false, error: "The sign-in service is unavailable. Please try again shortly." };
  }
}

// 1b. Two-step login: the 6-digit code from the authenticator app (after the right password).
export async function verifyLoginCode(ticket: string, code: string) {
  try {
    let userId = "", tv = -1;
    try {
      const { payload } = await jwtVerify(String(ticket || ""), ticketKey());
      if (payload.p !== "mfa" || !payload.sub) throw new Error("bad");
      userId = payload.sub; tv = Number(payload.tv);
    } catch {
      return { success: false, restart: true, error: "This sign-in took too long. Please enter your email and password again." };
    }
    const { ipAddress } = await getRequestMeta();
    const user = (await db.select().from(users).where(eq(users.id, userId)).limit(1))[0];
    if (!user || !user.isActive || user.tokenVersion !== tv || !user.mfaEnabledAt) {
      return { success: false, restart: true, error: "Please enter your email and password again." };
    }
    const now = new Date();
    if (user.lockedUntil && user.lockedUntil > now) return { success: false, locked: true, restart: true, error: lockedMessage(user.lockedUntil) };
    const secret = openSecret(user.mfaSecret);
    if (!secret) {
      return { success: false, error: "Two-step login for this account cannot be read (server key changed). Ask another Super Admin to reset it." };
    }
    const step = verifyTotp(secret, code);
    // A code may be used once (stops someone re-using a code they saw).
    if (step === null || (user.mfaLastStep !== null && step <= user.mfaLastStep)) {
      await recordAttempt(user.email, ipAddress, false);
      const f = await countFailure(user, now);
      if (f.locked) return { success: false, locked: true, restart: true, error: lockedMessage(f.until) };
      const left = MAX_FAILED_ATTEMPTS - f.attempts;
      return { success: false, error: `Wrong code. Use the newest 6-digit code in your authenticator app. ${left} attempt${left === 1 ? "" : "s"} left.` };
    }
    return await finishLogin(user, user.email, ipAddress, step);
  } catch (err: unknown) {
    console.error("Login code error:", err);
    return { success: false, error: "The sign-in service is unavailable. Please try again shortly." };
  }
}

// 2. Unlock an account (Admin only; only a Super Admin may unlock Super Admin/Admin accounts)
export async function secureUnlockAccount(targetEmail: string) {
  try {
    const actor = await requireUser(ADMIN_ROLES);
    const cleanEmail = String(targetEmail || "").toLowerCase().trim();

    const target = (
      await db.select({ id: users.id, role: users.role }).from(users).where(eq(users.email, cleanEmail)).limit(1)
    )[0];
    if (!target) return { success: false, error: "Account not found." };
    if (!canManageUser(actor.role, target.role)) {
      return { success: false, error: "Only a Super Admin can unlock administrator accounts." };
    }

    await db.update(users).set({ failedAttempts: 0, lockedUntil: null }).where(eq(users.id, target.id));
    await writeAudit(actor, { action: "ADMIN_MANUAL_ACCOUNT_UNLOCK", entityType: "USER", entityId: target.id });

    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: toActionError(err, "Failed to unlock account.") };
  }
}

// 3. Logout
export async function logoutUser() {
  const user = await getCurrentUser().catch(() => null);
  if (user) await writeAudit(user, { action: "LOGOUT", entityType: "AUTH", entityId: user.id });
  await destroySession();
  redirect("/login");
}

// 4. Current user (for role-aware navigation). Returns only non-sensitive fields.
export async function getCurrentUserSummary() {
  try {
    const user = await getCurrentUser();
    if (!user) return null;
    // Desk staff of a desk added in settings: show that desk's role name (e.g. "TMT Technician").
    const roleLabel = user.role === "DESK_STAFF" ? (await loadDesk(user.assignedStation ?? ""))?.roleLabel || "Desk staff" : null;
    return { name: user.name, email: user.email, role: user.role, roleLabel, landingPath: landingPathForRole(user.role), extraPermissions: user.extraPermissions, extraDesks: user.extraStations };
  } catch {
    return null;
  }
}

// NOTE: The former `seedInitialAdmin()` server action (which reset default accounts to a
// hardcoded password) has been removed. Use the one-time CLI: `npm run admin:bootstrap`.
