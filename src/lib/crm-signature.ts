import crypto from "node:crypto";

/**
 * Request signing between the OHC system and the CRM (same code lives in the CRM repo:
 * src/lib/integration/signature.ts – keep both identical).
 *   x-vyora-timestamp: unix seconds
 *   x-vyora-signature: hex HMAC-SHA256(secret, `${timestamp}.${METHOD}.${pathWithQuery}.${sha256hex(body)}`)
 * A request older / newer than 5 minutes is refused (no replay).
 */
export const SIG_HEADER = "x-vyora-signature";
export const TS_HEADER = "x-vyora-timestamp";
export const MAX_SKEW_SECONDS = 300;

const sha256 = (s: string) => crypto.createHash("sha256").update(s, "utf8").digest("hex");

export function signRequest(secret: string, method: string, pathWithQuery: string, body: string, ts = Math.floor(Date.now() / 1000)) {
  const sig = crypto.createHmac("sha256", secret).update(`${ts}.${method.toUpperCase()}.${pathWithQuery}.${sha256(body)}`).digest("hex");
  return { [TS_HEADER]: String(ts), [SIG_HEADER]: sig };
}

export function verifyRequest(secret: string, method: string, pathWithQuery: string, body: string, tsHeader: string | null, sigHeader: string | null, now = Math.floor(Date.now() / 1000)): boolean {
  if (!secret || secret.length < 32 || !tsHeader || !sigHeader || !/^\d{9,11}$/.test(tsHeader) || !/^[0-9a-f]{64}$/.test(sigHeader)) return false;
  if (Math.abs(now - Number(tsHeader)) > MAX_SKEW_SECONDS) return false;
  const expected = signRequest(secret, method, pathWithQuery, body, Number(tsHeader))[SIG_HEADER];
  return crypto.timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(sigHeader, "hex"));
}
