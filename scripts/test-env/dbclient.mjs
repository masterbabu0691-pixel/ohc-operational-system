// One `query(text, params)` client for the scripts, for both kinds of database:
//  - Neon (online, test copies): the Neon HTTP driver, as before.
//  - A local PostgreSQL (camp server on this PC / the camp laptop): the standard `pg` driver, one connection
//    (so BEGIN … COMMIT in a migration stay on the same connection); the process may exit when idle.
export function isLocalDbUrl(url) {
  const host = new URL(url).hostname;
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

export function sqlClient(require, url) {
  if (!isLocalDbUrl(url)) {
    const { neon } = require("@neondatabase/serverless");
    return neon(url);
  }
  const { Pool } = require("pg");
  const pool = new Pool({ connectionString: url, max: 1, allowExitOnIdle: true, options: "-c timezone=UTC" });
  return {
    query: async (text, params = []) => (await pool.query(text, params)).rows,
    end: () => pool.end(),
  };
}
