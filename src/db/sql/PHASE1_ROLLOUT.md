# Phase 1 Security Release — Production Rollout Checklist

For: the person who administers the **live Neon database** and the **Vercel project** for the Vyora OHC system.
Branch: `phase-1-security`. Estimated time: 20–30 minutes plus a short maintenance window.

## What this release changes

- Every server action now checks the signed-in user's role and client in the database.
- Sessions can be revoked. **All users are signed out once** after deployment.
- No fallback JWT secret. The app refuses to start without a strong `JWT_SECRET`.
- Doctors sign with their own account name and registration number. Accounts without a registration number cannot sign.
- Clinical values are no longer invented. Missing data is stored as empty, not as "Normal", BMI 22.0, age 30, and so on.

## Already verified (on a separate Neon test database, 24-11-2026)

- The pre-Phase-1 schema was recreated: 20 tables and 34 indexes, identical to live.
- `0001_phase1_security.sql` applied cleanly, and re-running it is harmless.
- The production build passes, and 106 unit tests pass.
- The end-to-end acceptance suite passed 64 of 64 against the running app: authorization, client isolation, lockout, session revocation, doctor identity and the audit trail.

## Order matters

**1. Database first, 2. then the code.** The new code reads columns that only exist after the migration.
The old code keeps working after the migration because every change is additive, so steps 1 and 2 do not have to happen at the same moment.

## Steps

1. **Back up / restore point.** In Neon, note the current time for point-in-time restore, or create a branch of production named `pre-phase1-backup`.
2. **Pre-check.** In the Neon SQL Editor for the live database, run the following. It must return **0 rows**:
   ```sql
   SELECT lab_kit_barcode, count(*) FROM employees
   WHERE lab_kit_barcode IS NOT NULL GROUP BY 1 HAVING count(*) > 1;
   ```
   If it returns rows, stop and send them to the project team. Do not delete anything.
3. **Apply the migration.** Paste and run the whole of `src/db/sql/0001_phase1_security.sql`.
   - Do **not** run `0000_baseline_generate_next_uhid.sql` on production. That function already exists there.
4. **Verify.** This should return `5`:
   ```sql
   SELECT count(*) FROM information_schema.columns
   WHERE table_name='users' AND column_name IN
   ('token_version','last_login_at','qualification','registration_number','registration_council');
   ```
5. **Vercel environment.** Confirm `JWT_SECRET` is set for Production and is at least 32 random characters, for example from `openssl rand -base64 48`. If it was never set, the old code was signing sessions with a public fallback value. Setting it now is required.
6. **Deploy** the `phase-1-security` branch, or merge it to `main`, after the project owner approves.
7. **Create the first real Super Admin and doctor accounts.** From a trusted machine with the production `DATABASE_URL` in `.env.local`:
   ```
   BOOTSTRAP_ADMIN_EMAIL=… BOOTSTRAP_ADMIN_NAME="…" BOOTSTRAP_ADMIN_PASSWORD='…(12+ chars)…' npm run admin:bootstrap
   ```
   Then sign in. Under **Staff & Security**, add each doctor's qualification, registration number and council.
8. **Retire the default accounts.** `admin@ohc.com`, `doctor@ohc.com` and `reception@ohc.com` exist and are active. Deactivate them, or reset them to unique passwords, under Staff & Security.

## Rollback

Roll back the Vercel deployment first. Then, only if needed, review and run `0001_phase1_security.rollback.sql`.
That file explains which steps discard Phase 1 data. The new role values cannot be removed from the enum, but leaving them in place is harmless.
