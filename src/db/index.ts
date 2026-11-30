// src/db/index.ts
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });

import { neon, Pool as NeonPool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { drizzle as drizzleWs } from "drizzle-orm/neon-serverless";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { Pool as PgPool } from "pg";
import * as schema from "./schema";

const connectionString = process.env.DATABASE_URL || process.env.DIRECT_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL is not defined in .env.local");
}

/**
 * Two kinds of database (owner 30-11-2026, zero-internet camps):
 *  - ONLINE (Neon): HTTP for single statements, a short WebSocket pool per transaction.
 *  - CAMP SERVER (a PostgreSQL on this computer, no internet): one ordinary connection pool for both.
 * The camp server is chosen automatically when DATABASE_URL points at this computer.
 */
const host = new URL(connectionString).hostname;
export const IS_LOCAL_DB = host === "localhost" || host === "127.0.0.1" || host === "::1";

const makeWsDb = (pool: NeonPool) => drizzleWs(pool, { schema });
type WsDb = ReturnType<typeof makeWsDb>;
export type Tx = Parameters<Parameters<WsDb["transaction"]>[0]>[0];

// Camp server: one pool for the whole server (20+ phones/tablets share it).
// timezone=UTC on every connection: times are stored exactly as the online database stores them.
const localPool = IS_LOCAL_DB ? new PgPool({ connectionString, max: 20, options: "-c timezone=UTC" }) : null;
const localDb = localPool ? drizzlePg(localPool, { schema }) : null;

// Both drivers offer the same query builder; the type is the online one so the code stays unchanged.
export const db = (localDb ?? drizzle(neon(connectionString), { schema })) as unknown as ReturnType<
  typeof drizzle<typeof schema>
>;

/** Runs `fn` in one database transaction: every write commits together, or none do. */
export async function withTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (localDb) return (localDb.transaction as unknown as (f: (tx: Tx) => Promise<T>) => Promise<T>)(fn);
  const pool = new NeonPool({ connectionString });
  try {
    return await makeWsDb(pool).transaction(fn);
  } finally {
    await pool.end();
  }
}
