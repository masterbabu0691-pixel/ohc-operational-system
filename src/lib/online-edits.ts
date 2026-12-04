// src/lib/online-edits.ts
// Offline camp safety (owner 04-12-2026): while a camp runs on a camp laptop, the Lab and the Office Doctor keep
// working ONLINE. Fields they change on the visit are noted here, and the laptop's later upload never overwrites
// them (src/lib/camp-sync/main.ts applyUpload). Cleared when a camp goes to a laptop.
import { getTableColumns, sql } from "drizzle-orm";
import { db } from "@/db";
import { employees } from "@/db/schema";

/** Note fields (schema names, e.g. "bloodGroup") changed online for a visit whose camp is on a camp laptop. */
export async function markOnlineEdits(employeeId: string, fields: string[]) {
  if (process.env.CAMP_SERVER === "1" || !fields.length) return;
  const cols = getTableColumns(employees) as Record<string, { name: string }>;
  const now = new Date().toISOString();
  const obj = Object.fromEntries(fields.map((f) => cols[f]?.name).filter(Boolean).map((n) => [n, now]));
  if (!Object.keys(obj).length) return;
  await db.execute(sql`update employees e set online_edits = coalesce(e.online_edits, '{}'::jsonb) || ${JSON.stringify(obj)}::jsonb
    from camps c where e.id = ${employeeId} and c.id = e.camp_id and c.offline_link_id is not null`);
}
