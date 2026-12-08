// Zero-internet camps (owner 30-11-2026): what travels between the main system and a camp server.
// Rows travel as JSON made by PostgreSQL itself (to_jsonb), and are written back with
// jsonb_populate_recordset, so both sides store exactly the same values (times as UTC wall clock).
import { sql, type SQL } from "drizzle-orm";
import { db, withTransaction, type Tx } from "@/db";

export type Row = Record<string, unknown>;

/** Camp-day records the camp server sends back, in the order they must be written online. */
export const UPLOAD_TABLES = [
  "agencies", // 07-12-2026: agencies added at reception on the laptop (before the people who use them)
  "persons",
  "client_employees",
  "employees",
  "station_checklist",
  "field_doctor_exams",
  "diagnostic_records",
  "phlebotomy_handovers",
  "correction_requests",
  "staff_attendance",
  "visit_test_changes", // 0026: tests added / removed on the laptop (extras for billing)
] as const;
export type UploadTable = (typeof UPLOAD_TABLES)[number];

/** Rows of a table that belong to one camp (on either side). */
export function campScope(table: UploadTable | "files", campId: string, clientId: string): SQL {
  switch (table) {
    case "persons":
      return sql`id in (select person_id from employees where camp_id = ${campId} and person_id is not null)`;
    case "agencies":
      return sql`client_id = ${clientId}`;
    case "client_employees":
      return sql`client_id = ${clientId} and person_id in (select person_id from employees where camp_id = ${campId} and person_id is not null)`;
    default:
      return sql`camp_id = ${campId}`;
  }
}

/** Raw rows from either database driver (Neon HTTP or node-postgres both return `.rows`). */
export async function rows<T = Row>(query: SQL, tx?: Tx): Promise<T[]> {
  const r = (await (tx ?? db).execute(query)) as unknown as { rows?: T[] } | T[];
  return Array.isArray(r) ? r : (r.rows ?? []);
}

/** `select to_jsonb(t) …` for a table, with a hash of each row (to send only what changed). */
export async function jsonRows(table: string, where: SQL, tx?: Tx): Promise<{ id: string; hash: string; row: Row }[]> {
  assertKnownTable(table);
  return rows<{ id: string; hash: string; row: Row }>(
    sql`select t.id::text as id, md5(to_jsonb(t)::text) as hash, to_jsonb(t) as row from ${sql.raw(`"${table}"`)} t where ${where}`,
    tx
  );
}

const KNOWN = new Set<string>([
  ...UPLOAD_TABLES,
  "files",
  "users",
  "services",
  "lab_parameter_aliases",
  "system_settings",
  "clients",
  "agencies",
  "client_packages",
  "camps",
  "audit_logs",
  "uhid_sequence",
]);
function assertKnownTable(t: string) {
  if (!KNOWN.has(t)) throw new Error(`Unknown sync table: ${t}`);
}

/**
 * Writes rows into a table: new ones are added, existing ones (same key) are updated with exactly the
 * columns that arrived (a column the other side does not have yet is never wiped).
 */
/** Columns this database has for a table (08-12-2026: an older laptop must not refuse rows with newer columns). */
async function columnsOf(tx: Tx, table: string): Promise<Set<string>> {
  const r = await rows<{ column_name: string }>(sql`select column_name from information_schema.columns where table_schema = 'public' and table_name = ${table}`, tx);
  return new Set(r.map((x) => x.column_name));
}

export async function upsertRows(tx: Tx, table: string, list: Row[], key = "id") {
  assertKnownTable(table);
  if (!list.length) return 0;
  // Only the columns both sides know: a column added by a newer version is left out (it is not used here),
  // so a camp laptop one update behind can still download / send a camp.
  const have = await columnsOf(tx, table);
  const cols = Object.keys(list[0]).filter((c) => /^[a-z_][a-z0-9_]*$/.test(c) && (have.size === 0 || have.has(c)));
  if (!cols.includes(key)) throw new Error(`Sync: table ${table} has no "${key}" column here.`);
  const set = cols.filter((c) => c !== key).map((c) => `"${c}" = EXCLUDED."${c}"`).join(", ");
  const target = sql.raw(`"${table}"`);
  for (let i = 0; i < list.length; i += 500) {
    const chunk = JSON.stringify(list.slice(i, i + 500));
    await tx.execute(
      sql`insert into ${target} (${sql.raw(cols.map((c) => `"${c}"`).join(", "))})
          select ${sql.raw(cols.map((c) => `r."${c}"`).join(", "))} from jsonb_populate_recordset(null::${target}, ${chunk}::jsonb) r
          on conflict (${sql.raw(`"${key}"`)}) do ${sql.raw(set ? `update set ${set}` : "nothing")}`
    );
  }
  return list.length;
}

/** UHID number (VYOHC-2026-000123 -> 123) or null. */
export function uhidNumber(uhid: string | null | undefined, year: number): number | null {
  const m = String(uhid ?? "").match(/^VYOHC-(\d{4})-(\d{6})$/);
  return m && Number(m[1]) === year ? Number(m[2]) : null;
}

export { withTransaction };
