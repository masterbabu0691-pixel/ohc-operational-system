// src/lib/s3-presign.ts – a short-lived private download link for one object in the cloud bucket (Cloudflare R2 /
// any S3-compatible). AWS Signature V4 "query string" signing with Node's crypto – no extra library.
// Used for the camp laptop package (hundreds of MB – too big to pass through a Vercel function).
import { createHash, createHmac } from "crypto";

const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const hmac = (k: Buffer | string, d: string) => createHmac("sha256", k).update(d).digest();

export function presignGetUrl(o: {
  endpoint: string; bucket: string; key: string; accessKeyId: string; secretAccessKey: string;
  region?: string; expiresSeconds?: number; downloadName?: string; now?: Date;
}): string {
  const region = o.region || "auto";
  const now = o.now ?? new Date();
  const amzDate = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, ""); // YYYYMMDDTHHMMSSZ
  const day = amzDate.slice(0, 8);
  const ep = new URL(o.endpoint);
  const path = "/" + [o.bucket, ...o.key.split("/")].map(enc).join("/");
  const scope = `${day}/${region}/s3/aws4_request`;
  const params: [string, string][] = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", `${o.accessKeyId}/${scope}`],
    ["X-Amz-Date", amzDate],
    ["X-Amz-Expires", String(Math.min(Math.max(o.expiresSeconds ?? 600, 60), 3600))],
    ["X-Amz-SignedHeaders", "host"],
    ...(o.downloadName ? ([["response-content-disposition", `attachment; filename="${o.downloadName.replace(/[^A-Za-z0-9._-]/g, "_")}"`]] as [string, string][]) : []),
  ];
  const query = params.map(([k, v]) => [enc(k), enc(v)]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join("&");
  const canonical = ["GET", path, query, `host:${ep.host}\n`, "host", "UNSIGNED-PAYLOAD"].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, createHash("sha256").update(canonical).digest("hex")].join("\n");
  const kSigning = hmac(hmac(hmac(hmac("AWS4" + o.secretAccessKey, day), region), "s3"), "aws4_request");
  const signature = createHmac("sha256", kSigning).update(toSign).digest("hex");
  return `${ep.protocol}//${ep.host}${path}?${query}&X-Amz-Signature=${signature}`;
}
