import { sqlClient } from "./dbclient.mjs";
// Empties the TEST database completely (drops and recreates the public schema) so it can be
// rebuilt with a chosen schema. Refuses to run against the live database host.
// Usage: node rebuild-test-schema.mjs <projectRoot>
import { createRequire } from "module";
import fs from "fs";
const [root] = process.argv.slice(2);
const require = createRequire(root + "/package.json");
const { neon } = require("@neondatabase/serverless");
const env = (f) =>
  Object.fromEntries(
    fs.readFileSync(f, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l))
      .map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; })
  );
const live = env(root + "/.env.local");
const test = env(root + "/" + (process.env.TEST_ENV_FILE || ".env.branch"));
const h = (u) => new URL(u).hostname.split(".")[0].replace("-pooler", "");
if (h(test.DATABASE_URL) === h(live.DIRECT_URL || live.DATABASE_URL)) {
  console.error("REFUSING: .env.branch points at the live database host.");
  process.exit(2);
}
const sql = sqlClient(require, test.DATABASE_URL);
await sql.query("DROP SCHEMA public CASCADE");
await sql.query("CREATE SCHEMA public");
await sql.query("GRANT ALL ON SCHEMA public TO public");
console.log("test database emptied");
