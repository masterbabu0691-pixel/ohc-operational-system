// ONE-CLICK CAMP SERVER (zero-internet camps, owner 30-11-2026). Started by "Start Camp Server.cmd".
// Starts, in order: the camp database -> the Vyora system -> the secure link for phones (camera needs https),
// prints the addresses to open on phones / tablets, and stops everything cleanly with Ctrl+C.
import { applyCampSchemaUpdates } from "./schema-updates.mjs";
import fs from "fs";
import os from "os";
import path from "path";
import http from "http";
import https from "https";
import { spawn, spawnSync } from "child_process";
import { createRequire } from "module";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(path.join(root, "package.json"));
// CAMP_INSTANCE=test runs a second, separate camp server beside the real one (automatic tests).
const INSTANCE = (process.env.CAMP_INSTANCE || "").replace(/[^a-z0-9]/gi, "");
const APP_PORT = INSTANCE ? 3201 : 3200;
const PHONE_PORT = INSTANCE ? 3445 : 3444;
const dataRoot = path.join(root, INSTANCE ? `camp-data-${INSTANCE}` : "camp-data");
const envFile = path.join(root, INSTANCE ? `.env.camp-${INSTANCE}` : ".env.camp");
const say = (m) => console.log(`[camp server] ${m}`);

if (!fs.existsSync(envFile)) {
  say("First time on this computer: setting up the camp database …");
  const r = spawnSync(process.execPath, [path.join(root, "scripts/camp-server/local-db.mjs"), "setup"], { stdio: "inherit", cwd: root });
  if (r.status !== 0) process.exit(1);
}
const env = Object.fromEntries(
  fs.readFileSync(envFile, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => {
    const i = l.indexOf("=");
    return [l.slice(0, i), l.slice(i + 1).trim()];
  })
);
if (!fs.existsSync(path.join(root, ".next", "BUILD_ID"))) {
  say("Preparing the system for this computer (first time only, a few minutes) …");
  // The build reads the database settings, so it gets the camp settings (a fresh laptop has no other env file).
  const r = spawnSync(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "build"], {
    stdio: "inherit",
    cwd: root,
    shell: true,
    env: { ...process.env, ...env, CAMP_SERVER: "1" },
  });
  if (r.status !== 0) process.exit(1);
}

const children = [];
let stopping = false;
async function stopAll(code = 0) {
  if (stopping) return;
  stopping = true;
  say("Stopping …");
  for (const c of children.reverse()) c.proc.kill();
  // The database last, cleanly (finishes writing).
  spawnSync(process.execPath, [path.join(root, "scripts/camp-server/local-db.mjs"), "stop"], { stdio: "inherit", cwd: root });
  process.exit(code);
}
process.on("SIGINT", () => stopAll(0));
process.on("SIGTERM", () => stopAll(0));

function waitFor(url, label, ms = 180_000) {
  const until = Date.now() + ms;
  return new Promise((resolve, reject) => {
    const tick = () => {
      http
        .get(url, (res) => {
          res.resume();
          resolve();
        })
        .on("error", () => (Date.now() > until ? reject(new Error(`${label} did not start`)) : setTimeout(tick, 1500)));
    };
    tick();
  });
}

// 1. database (runs on its own in the background; stopped cleanly at the end)
say("Starting the camp database …");
const dbStart = spawnSync(process.execPath, [path.join(root, "scripts/camp-server/local-db.mjs"), "start"], { cwd: root, stdio: "inherit", env: process.env });
if (dbStart.status !== 0) {
  say("The camp database could not start (see the camp-data folder's postgres.log).");
  process.exit(1);
}

// 1b. a brand-new camp database has no tables yet: create them once (same tables as the main system) + the
//     UHID-block function. Needs no internet. Later starts skip this (tables already there).
{
  const { Client } = require("pg");
  const db = new Client({ connectionString: env.DATABASE_URL });
  await db.connect();
  const { rows } = await db.query("select count(*)::int as n from information_schema.tables where table_schema = 'public'");
  if (rows[0].n === 0) {
    say("First time: creating the camp database tables …");
    const push = spawnSync(process.platform === "win32" ? "npx.cmd" : "npx", ["drizzle-kit", "push", "--force"], {
      stdio: "inherit",
      cwd: root,
      shell: true,
      env: { ...process.env, ...env },
    });
    if (push.status !== 0) {
      await db.end();
      say("Could not create the camp database tables (see above).");
      process.exit(1);
    }
    await db.query(fs.readFileSync(path.join(root, "src/db/sql/0023_uhid_blocks.sql"), "utf8"));
    say("Camp database tables ready.");
  }
  // Every start: new tables / columns of later updates (a laptop set up before an update gets them too).
  try {
    await applyCampSchemaUpdates(db, root, say);
  } catch (e) {
    await db.end();
    say(String(e instanceof Error ? e.message : e));
    process.exit(1);
  }
  await db.end();
}

// 2. the Vyora system
say("Starting the Vyora system …");
const nextBin = path.join(root, "node_modules", "next", "dist", "bin", "next");
const app = spawn(process.execPath, [nextBin, "start", "-H", "0.0.0.0", "-p", String(APP_PORT)], {
  cwd: root,
  stdio: ["ignore", "ignore", "inherit"],
  env: {
    ...process.env,
    ...env,
    NODE_ENV: "production",
    CAMP_SERVER: "1",
    INTERNAL_BASE_URL: `http://localhost:${APP_PORT}`,
    LOCAL_STORAGE_DIR: path.join(dataRoot, "files"),
  },
});
children.push({ kind: "app", proc: app });
app.on("exit", (code) => !stopping && (say(`The system stopped (code ${code}).`), stopAll(1)));
await waitFor(`http://127.0.0.1:${APP_PORT}/login`, "The system");

// 3. secure link for phones / tablets (self-made certificate, kept on this computer)
const ips = Object.values(os.networkInterfaces())
  .flat()
  .filter((i) => i && i.family === "IPv4" && !i.internal && !i.address.startsWith("169.254"))
  .map((i) => i.address);
const certDir = path.join(dataRoot, "https");
const keyFile = path.join(certDir, "key.pem");
const certFile = path.join(certDir, "cert.pem");
const ipsFile = path.join(certDir, "ips.txt");
if (!fs.existsSync(certFile) || (fs.existsSync(ipsFile) && fs.readFileSync(ipsFile, "utf8") !== ips.join(","))) {
  const selfsigned = require("selfsigned");
  const pems = await selfsigned.generate([{ name: "commonName", value: "Vyora camp server" }], {
    days: 3650,
    keySize: 2048,
    extensions: [{ name: "subjectAltName", altNames: [{ type: 2, value: "localhost" }, { type: 7, ip: "127.0.0.1" }, ...ips.map((ip) => ({ type: 7, ip }))] }],
  });
  fs.mkdirSync(certDir, { recursive: true });
  fs.writeFileSync(keyFile, pems.private);
  fs.writeFileSync(certFile, pems.cert);
  fs.writeFileSync(ipsFile, ips.join(","));
}
const gateway = https
  .createServer({ key: fs.readFileSync(keyFile), cert: fs.readFileSync(certFile) }, (req, res) => {
    const headers = { ...req.headers, "x-forwarded-proto": "https", "x-forwarded-for": req.socket.remoteAddress || "" };
    const up = http.request({ host: "127.0.0.1", port: APP_PORT, method: req.method, path: req.url, headers }, (r) => {
      res.writeHead(r.statusCode || 502, r.headers);
      r.pipe(res);
    });
    up.on("error", () => {
      res.writeHead(502);
      res.end("The camp server is starting – try again in a moment.");
    });
    req.pipe(up);
  })
  .listen(PHONE_PORT, "0.0.0.0");
children.push({ kind: "gateway", proc: { kill: () => gateway.close() } });

console.log("");
say("READY. Keep this window open during the camp (Ctrl+C here to stop everything).");
for (const ip of ips) say(`Phones / tablets on the camp Wi-Fi:  https://${ip}:${PHONE_PORT}`);
say(`On this computer:                    http://localhost:${APP_PORT}`);
say("The first time, phones show a 'not secure' warning: tap Advanced -> Continue.");
