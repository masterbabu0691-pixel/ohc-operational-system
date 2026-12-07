// Camp laptop database: brought up to date on EVERY start (owner 04-12-2026).
// A laptop set up before an update would otherwise miss new columns, and the first sync would fail
// (rows travel whole between the main system and the camp server). These files only ADD tables / columns
// (IF NOT EXISTS) and are safe to run again and again. Add each new migration that changes tables here.
import fs from "fs";
import path from "path";

export const CAMP_SCHEMA_UPDATES = [
  "0026_tests_per_employee.sql",
  "0027_converter_shifts_permissions.sql",
  "0028_camp_staff_access.sql",
  "0029_two_step_login.sql",
  "0031_slip_hr_edit.sql",
];

/** Runs the additive updates with an open pg client. Returns the files applied. */
export async function applyCampSchemaUpdates(client, root, say = () => {}) {
  const done = [];
  for (const f of CAMP_SCHEMA_UPDATES) {
    const file = path.join(root, "src", "db", "sql", f);
    if (!fs.existsSync(file)) continue;
    try {
      await client.query(fs.readFileSync(file, "utf8"));
      done.push(f);
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw new Error(`Camp database update ${f} failed: ${e instanceof Error ? e.message : e}`);
    }
  }
  if (done.length) say(`Camp database up to date (${done.length} update file(s) checked).`);
  return done;
}
