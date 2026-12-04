// Puts an OFFLINE camp package (from `npm run camp:package:offline`) into the cloud bucket, so the Super Admin can
// download it from the live site (Admin → Camp laptop package). Only adds files under camp-package/ – never touches
// stored reports. The bucket is the LIVE one, so this needs --allow-live on purpose.
// Usage: node scripts/ops/upload-camp-package.mjs <envFile with S3_*> <package.zip> --allow-live
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";
import { createRequire } from "module";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(path.join(root, "package.json"));
const { S3Client, PutObjectCommand, HeadObjectCommand } = require("@aws-sdk/client-s3");

const [envFile, zipPath] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
if (!envFile || !zipPath) { console.error("Usage: node scripts/ops/upload-camp-package.mjs <envFile> <package.zip> --allow-live"); process.exit(1); }
if (!process.argv.includes("--allow-live")) { console.error("This writes to the LIVE file bucket – add --allow-live if you mean it."); process.exit(2); }
const env = Object.fromEntries(fs.readFileSync(path.resolve(root, envFile), "utf8").split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }));
for (const k of ["S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"]) if (!env[k]) { console.error(`Missing ${k} in ${envFile}`); process.exit(1); }

const fileName = path.basename(zipPath);
const m = fileName.match(/^Vyora-Camp-Offline-(.+)\.zip$/);
if (!m) { console.error("Expected a file named Vyora-Camp-Offline-<version>.zip"); process.exit(1); }
const version = m[1];
const key = "camp-package/" + fileName.replace(/[^A-Za-z0-9._-]/g, "_");
const bytes = fs.readFileSync(zipPath);
const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
const shaFile = zipPath + ".sha256.txt";
if (fs.existsSync(shaFile) && !fs.readFileSync(shaFile, "utf8").startsWith(sha256)) { console.error("STOP: the ZIP does not match its .sha256.txt (changed or damaged)."); process.exit(1); }

const s3 = new S3Client({ endpoint: env.S3_ENDPOINT, region: env.S3_REGION || "auto", forcePathStyle: true, credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY } });
const exists = await s3.send(new HeadObjectCommand({ Bucket: env.S3_BUCKET, Key: key })).then(() => true).catch(() => false);
if (!exists) {
  console.log(`uploading ${fileName} (${(bytes.length / 1048576).toFixed(0)} MB)…`);
  await s3.send(new PutObjectCommand({ Bucket: env.S3_BUCKET, Key: key, Body: bytes, ContentType: "application/zip", IfNoneMatch: "*" }));
} else console.log("the same package is already in the bucket – only the 'latest' note is updated");
const info = { version, key, fileName, sizeBytes: bytes.length, sha256, uploadedAt: new Date().toISOString() };
await s3.send(new PutObjectCommand({ Bucket: env.S3_BUCKET, Key: "camp-package/latest", Body: JSON.stringify(info), ContentType: "application/json" }));
console.log(`DONE: ${version} is the package offered at Admin → Camp laptop package (SHA-256 ${sha256}).`);
