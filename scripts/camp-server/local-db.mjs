// Camp server database (zero-internet camps, owner 30-11-2026): a PORTABLE PostgreSQL 18.7 that lives in
// this project folder (camp-data/pg) — no Windows install. Same version as the online database.
//
//   node scripts/camp-server/local-db.mjs setup   first time: create the database files + .env.camp (password)
//   node scripts/camp-server/local-db.mjs start   run the database (keep running; Ctrl+C stops it cleanly)
//
// Only this computer can reach it (127.0.0.1); phones/tablets talk to the app, never to the database.
// (The library is used only to create the files; PostgreSQL itself is started directly — the library's own
// start step hangs on Windows.)
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { spawn } from "child_process";
import { createRequire } from "module";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(path.join(root, "package.json"));
const dataDir = path.join(root, "camp-data", "pg");
const logFile = path.join(root, "camp-data", "postgres.log");
const envFile = path.join(root, ".env.camp");
const binDir = path.join(root, "node_modules", "@embedded-postgres", "windows-x64", "native", "bin");
const PORT = 5544;
const DB_NAME = "vyora_camp";

function readEnv() {
  if (!fs.existsSync(envFile)) return null;
  return Object.fromEntries(
    fs.readFileSync(envFile, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i), l.slice(i + 1).trim()];
    })
  );
}

/** True when a camp database is already answering on the port (e.g. left running earlier). */
async function alreadyRunning(url) {
  const { Client } = require("pg");
  const c = new Client({ connectionString: url, connectionTimeoutMillis: 3000 });
  try {
    await c.connect();
    await c.end();
    return true;
  } catch {
    return false;
  }
}

/** Starts postgres.exe and resolves once it accepts connections. */
function startPostgres() {
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const out = fs.openSync(logFile, "a");
  const child = spawn(
    path.join(binDir, "postgres.exe"),
    // timezone=UTC: same as the online database (times are stored as UTC wall-clock values).
    ["-D", dataDir, "-p", String(PORT), "-c", "listen_addresses=127.0.0.1", "-c", "max_connections=60", "-c", "timezone=UTC"],
    { stdio: ["ignore", "pipe", "pipe"], windowsHide: true }
  );
  return new Promise((resolve, reject) => {
    const onData = (buf) => {
      fs.writeSync(out, buf);
      if (String(buf).includes("ready to accept connections")) resolve(child);
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("exit", (code) => reject(new Error(`postgres stopped (code ${code}); see camp-data/postgres.log`)));
    setTimeout(() => reject(new Error("postgres did not start within 120 s; see camp-data/postgres.log")), 120_000);
  });
}

/** Clean stop (like Ctrl+C in a normal install): fast shutdown via pg_ctl. */
function stopPostgres() {
  return new Promise((resolve) => {
    const p = spawn(path.join(binDir, "pg_ctl.exe"), ["stop", "-D", dataDir, "-m", "fast"], { stdio: "ignore", windowsHide: true });
    p.on("exit", () => resolve());
    p.on("error", () => resolve());
  });
}

const cmd = process.argv[2];
let env = readEnv();
if (cmd === "setup" && !env) {
  const password = crypto.randomBytes(18).toString("base64url");
  const url = `postgres://vyora:${password}@127.0.0.1:${PORT}/${DB_NAME}`;
  fs.writeFileSync(envFile, `# Camp server (local database). Never commit.\nCAMP_DB_PASSWORD=${password}\nDATABASE_URL=${url}\nDIRECT_URL=${url}\n`);
  env = readEnv();
  console.log("created .env.camp (database password, kept on this computer only)");
}
if (cmd === "setup" && env) {
  // Camp server settings: its own login secret (never the main system's), and where the main system is.
  const add = [];
  if (!env.CAMP_SERVER) add.push("CAMP_SERVER=1");
  if (!env.JWT_SECRET) add.push(`JWT_SECRET=${crypto.randomBytes(48).toString("base64url")}`);
  if (!env.MAIN_SERVER_URL) add.push(`MAIN_SERVER_URL=${process.env.MAIN_SERVER_URL || ""}`);
  if (add.length) {
    fs.appendFileSync(envFile, add.join("\n") + "\n");
    env = readEnv();
    console.log(`added to .env.camp: ${add.map((l) => l.split("=")[0]).join(", ")}`);
  }
}
if (!env) {
  console.error("Run setup first: node scripts/camp-server/local-db.mjs setup");
  process.exit(1);
}

if (cmd === "setup") {
  if (!fs.existsSync(path.join(dataDir, "PG_VERSION"))) {
    const EmbeddedPostgres = (await import("embedded-postgres")).default;
    const init = new EmbeddedPostgres({ databaseDir: dataDir, user: "vyora", password: env.CAMP_DB_PASSWORD, port: PORT, persistent: true, authMethod: "scram-sha-256",
      // UTF-8 like the online database (Windows would default to WIN1252: no "→", "µ" or Indian scripts).
      initdbFlags: ["--encoding=UTF8", "--no-locale"], onLog: () => {} });
    fs.mkdirSync(path.dirname(dataDir), { recursive: true });
    await init.initialise();
    console.log("database files created in camp-data/pg");
  }
  const wasRunning = await alreadyRunning(env.DATABASE_URL.replace(`/${DB_NAME}`, "/postgres"));
  const child = wasRunning ? null : await startPostgres();
  const { Client } = require("pg");
  const admin = new Client({ connectionString: env.DATABASE_URL.replace(`/${DB_NAME}`, "/postgres") });
  await admin.connect();
  const exists = (await admin.query("select 1 from pg_database where datname = $1", [DB_NAME])).rowCount > 0;
  if (!exists) await admin.query(`create database ${DB_NAME}`);
  console.log(exists ? `database "${DB_NAME}" already exists` : `database "${DB_NAME}" created`);
  await admin.end();
  if (child) {
    await stopPostgres();
    child.kill();
  }
  console.log("setup done. Start it with: node scripts/camp-server/local-db.mjs start");
} else if (cmd === "start") {
  if (await alreadyRunning(env.DATABASE_URL)) {
    console.log(`camp database is already running on 127.0.0.1:${PORT}`);
    process.exit(0);
  }
  const child = await startPostgres();
  console.log(`camp database running on 127.0.0.1:${PORT} (Ctrl+C to stop)`);
  const stop = async () => {
    await stopPostgres();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  child.on("exit", () => process.exit(0));
} else {
  console.log("usage: node scripts/camp-server/local-db.mjs setup|start");
}
