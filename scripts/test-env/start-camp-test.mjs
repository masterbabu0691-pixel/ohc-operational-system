// Camp server for the rehearsal: .env.camp-test (127.0.0.1:5545 only), CAMP_SERVER=1, port 3200.
import fs from "fs"; import { spawn } from "child_process";
import { fileURLToPath as __f } from "url";
const root = __f(new URL("../..", import.meta.url)).split(String.fromCharCode(92)).join("/").replace(/[/]$/, "");
const env = Object.fromEntries(fs.readFileSync(root + "/.env.camp-test", "utf8").split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }));
const u = new URL(env.DATABASE_URL); if (u.hostname !== "127.0.0.1" || u.port !== "5545") { console.error("REFUSING"); process.exit(2); }
const storage = process.argv[2];
const c = spawn(process.execPath, [root + "/node_modules/next/dist/bin/next", "start", "-p", "3200"], { cwd: root, stdio: "inherit",
  env: { ...process.env, ...env, CAMP_SERVER: "1", DIRECT_URL: env.DATABASE_URL, LOCAL_STORAGE_DIR: storage, STORAGE_DRIVER: "local", INTERNAL_BASE_URL: "http://localhost:3200", MAIN_SERVER_URL: "http://localhost:3100" } });
c.on("exit", (code) => process.exit(code ?? 0));
