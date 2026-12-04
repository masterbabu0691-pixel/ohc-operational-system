// drizzle-kit push to a LOCAL test database only (camp rehearsal). Reads the env file safely (never `source`):
// drizzle.config.ts falls back to .env.local (= LIVE) when DATABASE_URL is missing, so this script always sets
// both DATABASE_URL and DIRECT_URL and refuses anything that is not 127.0.0.1 / localhost.
// Usage: node scripts/test-env/drizzle-push-local.mjs <envFile>
import fs from "fs"; import path from "path"; import { spawnSync } from "child_process"; import { fileURLToPath } from "url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const file = process.argv[2];
if (!file) { console.error("Usage: node scripts/test-env/drizzle-push-local.mjs <envFile>"); process.exit(1); }
const env = Object.fromEntries(fs.readFileSync(path.resolve(root, file), "utf8").split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }));
const url = env.DATABASE_URL;
const host = url ? new URL(url).hostname : "";
if (!url || !["127.0.0.1", "localhost"].includes(host)) { console.error("REFUSING: " + file + " is not a local test database."); process.exit(2); }
const r = spawnSync(process.platform === "win32" ? "npx.cmd" : "npx", ["drizzle-kit", "push", "--force"], { cwd: root, shell: process.platform === "win32", encoding: "utf8", env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url } });
process.stdout.write((r.stdout || "").split("\n").slice(-2).join("\n") + "\n");
if (r.status !== 0) { process.stderr.write((r.stderr || "").slice(-500)); process.exit(r.status ?? 1); }
