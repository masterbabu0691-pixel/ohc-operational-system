// src/lib/uhid.ts
// Issues the next permanent UHID via the DB function generate_next_uhid()
// (versioned in src/db/sql/0000_baseline_generate_next_uhid.sql, 0003, 0023).
// Pass the open transaction so the number is only used if the whole check-in is saved.
import { sql } from "drizzle-orm";
import { db } from "@/db";

type Executor = { execute: (q: ReturnType<typeof sql>) => Promise<unknown> };

export async function generateNextUhid(tx?: Executor): Promise<string> {
  const result = (await (tx ?? db).execute(sql`SELECT generate_next_uhid() as uhid;`)) as unknown as
    | { rows?: { uhid?: string }[] }
    | { uhid?: string }[];
  const uhid = Array.isArray(result) ? result[0]?.uhid : result.rows?.[0]?.uhid;
  if (!uhid) throw new Error("UHID generation failed.");
  return uhid;
}
