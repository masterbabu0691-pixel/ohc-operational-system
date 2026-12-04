-- 0028 (owner decisions 03-12-2026): camp-based staff access.
--  * Camp-day staff (Reception, Nurse, Phlebotomy, technicians, Field Doctor, desk staff) are ASSIGNED to camps and
--    see only those camps. Lab, Office Doctor, MRD, Coordinator, Admin, Super Admin keep all camps.
--  * Coordinator / Admin "End duty" for a person → signed out, cannot sign in again until allowed.
--  * Camp completed → its staff cannot sign in unless they have another running camp.
--  * "Allow again" = duty re-opened (running camp) or sign-in allowed until a time (access_until).
--  * The whole rule is switched on by the Super Admin (system setting camp_staff_access) – off by default, so nobody
--    is locked out before the camps have their staff assigned.
--  * employees.online_edits: fields changed online (Lab / Office Doctor) while the camp is on a camp laptop.
-- Additive and safe to re-run.
BEGIN;
CREATE TABLE IF NOT EXISTS camp_staff (
  id text PRIMARY KEY,
  camp_id text NOT NULL REFERENCES camps(id),
  user_id text NOT NULL REFERENCES users(id),
  assigned_by_name text,
  assigned_at timestamp NOT NULL DEFAULT now(),
  duty_ended_at timestamp,
  duty_ended_by_name text
);
CREATE UNIQUE INDEX IF NOT EXISTS camp_staff_camp_user_idx ON camp_staff (camp_id, user_id);
CREATE INDEX IF NOT EXISTS camp_staff_user_idx ON camp_staff (user_id);
ALTER TABLE users ADD COLUMN IF NOT EXISTS access_until timestamp;
-- Offline camp safety (04-12-2026): fields the online desks (Lab, Office Doctor) changed while the camp ran on a
-- camp laptop { column: time }. The laptop's later upload never overwrites them.
ALTER TABLE employees ADD COLUMN IF NOT EXISTS online_edits jsonb;
COMMIT;
