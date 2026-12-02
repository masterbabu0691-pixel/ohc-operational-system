// src/lib/password.ts
// Password storage (owner 02-12-2026, load test): Node's built-in scrypt instead of pure-JavaScript bcrypt.
// bcryptjs took ~430 ms per check AND froze the whole server meanwhile, so 55 people signing in at once waited
// ~23 s and every desk save waited with them. scrypt runs on Node's background threads (the server keeps
// answering) and is at least as strong (memory-hard: 32 MiB per check).
//   Stored as: scrypt$<N>$<r>$<p>$<salt base64>$<hash base64>
// Old bcrypt hashes ($2a$/$2b$…) keep working; after a successful sign-in the caller upgrades them (needsUpgrade).
import crypto from "crypto";
import { promisify } from "util";
import bcrypt from "bcryptjs";

const scrypt = promisify(crypto.scrypt) as (pw: crypto.BinaryLike, salt: crypto.BinaryLike, len: number, opts: crypto.ScryptOptions) => Promise<Buffer>;
const N = 32768, R = 8, P = 1, KEYLEN = 64;
const MAXMEM = 64 * 1024 * 1024;

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password.normalize("NFKC"), salt, KEYLEN, { N, r: R, p: P, maxmem: MAXMEM });
  return `scrypt$${N}$${R}$${P}$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  if (!stored) return false;
  if (stored.startsWith("scrypt$")) {
    const [, n, r, p, saltB64, keyB64] = stored.split("$");
    const want = Buffer.from(keyB64 ?? "", "base64");
    if (!want.length) return false;
    const got = await scrypt(password.normalize("NFKC"), Buffer.from(saltB64 ?? "", "base64"), want.length, { N: Number(n), r: Number(r), p: Number(p), maxmem: MAXMEM });
    return got.length === want.length && crypto.timingSafeEqual(got, want);
  }
  if (/^\$2[aby]\$/.test(stored)) return bcrypt.compare(password, stored); // older accounts, upgraded on sign-in
  return false;
}

/** True for hashes in the old format (or weaker settings) – re-hash after a successful sign-in. */
export function needsUpgrade(stored: string | null | undefined): boolean {
  if (!stored?.startsWith("scrypt$")) return true;
  const [, n, r, p] = stored.split("$");
  return Number(n) < N || Number(r) < R || Number(p) < P;
}

/** A real-looking hash so a sign-in with an unknown email takes as long as one with a known email. */
let dummy: Promise<string> | null = null;
export function dummyHash(): Promise<string> {
  return (dummy ??= hashPassword(crypto.randomBytes(16).toString("hex")));
}
