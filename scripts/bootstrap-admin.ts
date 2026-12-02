// scripts/bootstrap-admin.ts
// One-time / break-glass CLI to create or recover a SUPER_ADMIN account.
// Replaces the former `seedInitialAdmin()` server action (which was web-reachable code
// and reset default accounts to a hardcoded password).
//
// Usage (credentials come ONLY from environment variables, never from source code):
//   BOOTSTRAP_ADMIN_EMAIL=you@vyorahealthcare.com \
//   BOOTSTRAP_ADMIN_NAME="Full Name" \
//   BOOTSTRAP_ADMIN_PASSWORD='<strong unique password>' \
//   npm run admin:bootstrap            # create if missing (refuses to touch an existing account)
//   npm run admin:bootstrap -- --reset # reset password, unlock, and revoke sessions of that account
//
// Run it from a trusted machine. Remove the variables from your shell afterwards.
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });


import { eq, sql } from "drizzle-orm";
import { nanoid } from "nanoid";

const MIN_PASSWORD_LENGTH = 12;

async function main() {
  const { db } = await import("../src/db");
  const { users, auditLogs } = await import("../src/db/schema");

  const email = (process.env.BOOTSTRAP_ADMIN_EMAIL || "").toLowerCase().trim();
  const name = (process.env.BOOTSTRAP_ADMIN_NAME || "").trim();
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD || "";
  const reset = process.argv.includes("--reset");

  if (!email || !email.includes("@")) throw new Error("BOOTSTRAP_ADMIN_EMAIL is required.");
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`BOOTSTRAP_ADMIN_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters.`);
  }

  const { hashPassword } = await import("../src/lib/password");
  const passwordHash = await hashPassword(password);
  const existing = (await db.select().from(users).where(eq(users.email, email)).limit(1))[0];

  if (existing) {
    if (!reset) {
      throw new Error(`Account ${email} already exists. Re-run with --reset to reset its password.`);
    }
    if (existing.role !== "SUPER_ADMIN") {
      throw new Error(`Account ${email} is ${existing.role}, not SUPER_ADMIN. Refusing to modify it here.`);
    }
    await db
      .update(users)
      .set({
        passwordHash,
        failedAttempts: 0,
        lockedUntil: null,
        isActive: true,
        tokenVersion: sql`${users.tokenVersion} + 1`,
      })
      .where(eq(users.id, existing.id));
    await db.insert(auditLogs).values({
      userId: "cli_bootstrap",
      userRole: "SYSTEM",
      action: "BOOTSTRAP_SUPER_ADMIN_RESET",
      entityType: "USER",
      entityId: existing.id,
    });
    console.log(`Reset password, unlocked and revoked sessions for SUPER_ADMIN ${email}.`);
    return;
  }

  if (!name) throw new Error("BOOTSTRAP_ADMIN_NAME is required when creating an account.");
  const id = `usr_${nanoid(10)}`;
  await db.insert(users).values({ id, name, email, passwordHash, role: "SUPER_ADMIN", isActive: true });
  await db.insert(auditLogs).values({
    userId: "cli_bootstrap",
    userRole: "SYSTEM",
    action: "BOOTSTRAP_SUPER_ADMIN_CREATED",
    entityType: "USER",
    entityId: id,
  });
  console.log(`Created SUPER_ADMIN ${email} (${id}).`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Bootstrap failed:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
