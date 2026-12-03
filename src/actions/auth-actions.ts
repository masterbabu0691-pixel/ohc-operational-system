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
      // Lockout expired → start counting afresh.
      const base = user.lockedUntil && user.lockedUntil <= now ? 0 : user.failedAttempts;
      const attempts = base + 1;

      if (attempts >= MAX_FAILED_ATTEMPTS) {
        const until = new Date(Date.now() + LOCKOUT_DURATION_MINUTES * 60 * 1000);
        await db.update(users).set({ failedAttempts: attempts, lockedUntil: until }).where(eq(users.id, user.id));
        await writeAudit(
          { id: user.id, role: user.role },
          { action: "SECURITY_LOCKOUT_TRIGGERED", entityType: "USER", entityId: user.id, newState: { attempts } }
        );
        return { success: false, locked: true, error: lockedMessage(until) };
      }
      await db.update(users).set({ failedAttempts: attempts, lockedUntil: null }).where(eq(users.id, user.id));
      return { success: false, attemptsLeft: MAX_FAILED_ATTEMPTS - attempts, error: wrongPasswordMessage(attempts) };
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
    await db
      .update(users)
      .set({ failedAttempts: 0, lockedUntil: null, lastLoginAt: now, ...(upgraded ? { passwordHash: upgraded } : {}) })
      .where(eq(users.id, user.id));
    await recordAttempt(cleanEmail, ipAddress, true);

    await createSession({
      userId: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      assignedClientId: user.assignedClientId,
      tv: user.tokenVersion,
    });

    await writeAudit({ id: user.id, role: user.role }, { action: "LOGIN_SUCCESS", entityType: "AUTH", entityId: user.id });

    return { success: true, role: user.role, landingPath: landingPathForRole(user.role) };
  } catch (err: unknown) {
    console.error("Login action error:", err);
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
