// src/db/index.ts
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });

import { neon, Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { drizzle as drizzleWs } from "drizzle-orm/neon-serverless";
import * as schema from "./schema";

const connectionString = process.env.DATABASE_URL || process.env.DIRECT_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL is not defined in .env.local");
}

// HTTP driver: fast single statements (reads and simple writes).
const sql = neon(connectionString);
export const db = drizzle(sql, { schema });

// WebSocket driver: real transactions for multi-step writes. A short-lived pool per
// transaction is the pattern Neon recommends for serverless functions.
const makeWsDb = (pool: Pool) => drizzleWs(pool, { schema });
type WsDb = ReturnType<typeof makeWsDb>;
export type Tx = Parameters<Parameters<WsDb["transaction"]>[0]>[0];

/** Runs `fn` in one database transaction: every write commits together, or none do. */
export async function withTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  const pool = new Pool({ connectionString });
  try {
    return await makeWsDb(pool).transaction(fn);
  } finally {
    await pool.end();
  }
}
