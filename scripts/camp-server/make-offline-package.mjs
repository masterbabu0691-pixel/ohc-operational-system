// OFFLINE CAMP PACKAGE (owner 04-12-2026): one ZIP that installs a camp laptop with ZERO internet.
// Contains: the committed program + every part it needs (node_modules, incl. the PostgreSQL engine) + a portable
// Node.js (checked against nodejs.org's official SHA-256 list). No settings files, no passwords, no patient data:
// the laptop makes its own .env.camp and camp database on first start.
//
// Run on the OFFICE PC (needs internet once):   npm run camp:package:offline [outFolder]
//   outFolder – default D:\Vyora-Camp-Package (must be OUTSIDE the project)
// Result: <outFolder>\Vyora-Camp-Offline-<version>.zip  → copy to a pen drive.
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { spawnSync } from "child_process";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const outDir = path.resolve(process.argv[2] || "D:/Vyora-Camp-Package");
if (outDir.toLowerCase().startsWith(root.toLowerCase())) { console.error("REFUSING: the package folder must be outside the project."); process.exit(2); }
const say = (m) => console.log(`[package] ${m}`);
const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { stdio: "inherit", shell: process.platform === "win32", ...opts });
  if (r.status !== 0) { console.error(`FAILED: ${cmd} ${args.join(" ")}`); process.exit(1); }
};
// Windows' own tar (bsdtar: reads and writes .zip); Git's GNU tar misreads "D:\…" as a remote host.
const TAR = process.platform === "win32" ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "tar";
const tar = (args) => run(TAR, args, { shell: false });
const git = (args) => spawnSync("git", args, { cwd: root, encoding: "utf8" }).stdout.trim();

// 1. Version + clean check (the package holds only committed code)
const version = git(["describe", "--tags", "--always"]) || "dev";
if (git(["status", "--porcelain", "--untracked-files=no"])) say("NOTE: there are uncommitted changes – they are NOT in the package (only committed code is).");
const stage = path.join(outDir, `stage-${version}`);
const zip = path.join(outDir, `Vyora-Camp-Offline-${version}.zip`);
fs.mkdirSync(outDir, { recursive: true });
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });
say(`version ${version} → ${stage}`);

// 2. Committed program
const tarFile = path.join(outDir, `src-${version}.tar`);
run("git", ["archive", "--format=tar", "-o", tarFile, "HEAD"], { cwd: root });
tar(["-x", "-f", tarFile, "-C", stage]);
fs.rmSync(tarFile, { force: true });
for (const p of ["docs", "samples", "files ohc client"]) if (fs.existsSync(path.join(stage, p))) { console.error(`REFUSING: ${p} must never be in a package.`); process.exit(2); }
for (const f of fs.readdirSync(stage)) if (/^\.env/.test(f) && f !== ".env.example") { console.error(`REFUSING: settings file ${f} in the package.`); process.exit(2); }

// 3. Every part the program needs (exact versions from package-lock.json; includes the build tools, so the laptop
//    can build itself offline, and the Windows PostgreSQL engine from embedded-postgres)
say("installing parts (npm ci) – a few minutes…");
run(process.platform === "win32" ? "npm.cmd" : "npm", ["ci", "--no-audit", "--no-fund"], { cwd: stage });
if (!fs.existsSync(path.join(stage, "node_modules", "@embedded-postgres", "windows-x64", "native", "bin", "pg_ctl.exe"))) {
  console.error("FAILED: the Windows PostgreSQL engine is missing (run this on a Windows PC)."); process.exit(1);
}

// 4. Portable Node.js (same version as this PC), verified with the official SHA-256 list
const nodeVer = process.version; // e.g. v24.21.0
const nodeName = `node-${nodeVer}-win-x64`;
const base = `https://nodejs.org/dist/${nodeVer}`;
say(`downloading portable Node.js ${nodeVer}…`);
const sums = await (await fetch(`${base}/SHASUMS256.txt`)).text();
const want = sums.split("\n").find((l) => l.endsWith(`  ${nodeName}.zip`))?.split(/\s+/)[0];
if (!want) { console.error("FAILED: Node.js checksum not found."); process.exit(1); }
const buf = Buffer.from(await (await fetch(`${base}/${nodeName}.zip`)).arrayBuffer());
const got = crypto.createHash("sha256").update(buf).digest("hex");
if (got !== want) { console.error("FAILED: Node.js download does not match the official checksum."); process.exit(1); }
const nodeZip = path.join(outDir, `${nodeName}.zip`);
fs.writeFileSync(nodeZip, buf);
tar(["-x", "-f", nodeZip, "-C", stage]);
fs.renameSync(path.join(stage, nodeName), path.join(stage, "node"));
fs.rmSync(nodeZip, { force: true });
say("Node.js checked (official SHA-256) and added");

// 5. Start file uses the bundled Node.js; short install note
fs.writeFileSync(
  path.join(stage, "Start Camp Server.cmd"),
  [
    "@echo off",
    "REM Vyora zero-internet camp: starts the camp server (database + system + phone link).",
    "REM Keep this window open during the camp. Press Ctrl+C in it to stop everything cleanly.",
    "title Vyora Camp Server",
    'cd /d "%~dp0"',
    'if exist "%~dp0node\\node.exe" set "PATH=%~dp0node;%PATH%"',
    "node scripts\\camp-server\\start-all.mjs",
    "pause",
    "",
  ].join("\r\n")
);
fs.writeFileSync(
  path.join(stage, "INSTALL - READ ME.txt"),
  [
    `Vyora camp server ${version} - OFFLINE package (no internet needed to install)`,
    "",
    "1. Copy this ZIP to the laptop and unzip it to  C:\\Vyora   (right-click > Extract All > C:\\Vyora).",
    "   Not in Downloads, Desktop or OneDrive.",
    "2. Double-click  Start Camp Server.cmd",
    "   The first start prepares the system (5-10 minutes, no internet needed) and shows READY",
    "   with the address for phones.",
    "3. If Windows Firewall asks: tick Private networks > Allow access.",
    "",
    "Before a camp: connect to the internet once and download the camp (see CAMP_SERVER_GUIDE.md, Part 5).",
    "Updating a laptop: only when NO camp is on it - unzip the new package over C:\\Vyora",
    "(keep the camp-data folder and the .env.camp file), delete the .next folder, start again.",
    "",
  ].join("\r\n")
);

// 6. One ZIP
say("making the ZIP…");
fs.rmSync(zip, { force: true });
if (process.platform === "win32") {
  // 08-12-2026: Windows' own ZIP writer – the ZIP opens with right-click → "Extract All" (a ZIP made by tar.exe
  // was valid but Explorer called it "invalid"). Paths are passed through the environment, never inside the command.
  const ps = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", "Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory($env:VY_STAGE, $env:VY_ZIP, [System.IO.Compression.CompressionLevel]::Optimal, $false)"],
    { stdio: "inherit", env: { ...process.env, VY_STAGE: stage, VY_ZIP: zip } }
  );
  if (ps.status !== 0) { console.error("FAILED: making the ZIP"); process.exit(1); }
} else {
  tar(["-a", "-c", "-f", zip, "-C", stage, "."]);
}
const mb = (fs.statSync(zip).size / 1048576).toFixed(0);
const sha = crypto.createHash("sha256").update(fs.readFileSync(zip)).digest("hex");
fs.writeFileSync(zip + ".sha256.txt", `${sha}  ${path.basename(zip)}\r\n`);
fs.rmSync(stage, { recursive: true, force: true });
say(`DONE: ${zip} (${mb} MB)`);
say(`fingerprint (SHA-256): ${sha}`);
