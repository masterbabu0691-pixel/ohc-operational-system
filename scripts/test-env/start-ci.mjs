// Starts the automatic-test server (port 3100) with .env.ci read safely (values with "&" broke shell sourcing,
// which silently fell back to .env.local = LIVE). Refuses to start unless the database is the CI test database.
import fs from "fs";
import { spawn } from "child_process";
import { fileURLToPath as __f } from "url";
const root = __f(new URL("../..", import.meta.url)).split(String.fromCharCode(92)).join("/").replace(/[/]$/, "");
const env = Object.fromEntries(fs.readFileSync(root + "/.env.ci", "utf8").split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l))
  .map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }));
const db = new URL(env.DATABASE_URL);
if (db.hostname.includes("ep-lucky-flower") || db.pathname !== "/vyora_ci") {
  console.error("REFUSING: not the CI test database.");
  process.exit(2);
}
const child = spawn(process.execPath, [root + "/node_modules/next/dist/bin/next", "start", "-p", "3100"], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, ...env, DIRECT_URL: env.DIRECT_URL || env.DATABASE_URL, LOCAL_STORAGE_DIR: process.argv[2], INTERNAL_BASE_URL: "http://localhost:3100" },
});
child.on("exit", (c) => process.exit(c ?? 0));
