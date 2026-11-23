// src/lib/uhid.ts
// Issues the next permanent UHID via the DB function generate_next_uhid()
// (versioned in src/db/sql/0000_baseline_generate_next_uhid.sql).
import { sql } from "drizzle-orm";
import { db } from "@/db";

export async function generateNextUhid(): Promise<string> {
  const result = (await db.execute(sql`SELECT generate_next_uhid() as uhid;`)) as unknown as
    | { rows?: { uhid?: string }[] }
    | { uhid?: string }[];
  const uhid = Array.isArray(result) ? result[0]?.uhid : result.rows?.[0]?.uhid;
  if (!uhid) throw new Error("UHID generation failed.");
  return uhid;
}
