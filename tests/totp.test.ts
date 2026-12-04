import { describe, expect, it } from "vitest";
import { base32Decode, base32Encode, newTotpSecret, otpauthUrl, totpAt, verifyTotp } from "@/lib/totp";

// RFC 6238 appendix B (SHA-1): secret = ASCII "12345678901234567890"; 6-digit codes are the last 6 digits of the 8-digit ones.
const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890"));
const vectors: [number, string][] = [
  [59, "287082"],
  [1111111109, "081804"],
  [1111111111, "050471"],
  [1234567890, "005924"],
  [2000000000, "279037"],
];

describe("two-step login codes (TOTP)", () => {
  it("base32 round trip", () => {
    const b = Buffer.from([0, 1, 2, 250, 255, 7, 8]);
    expect(base32Decode(base32Encode(b)).equals(b)).toBe(true);
  });
  it("matches the RFC 6238 test vectors", () => {
    for (const [t, code] of vectors) expect(totpAt(RFC_SECRET, Math.floor(t / 30))).toBe(code);
  });
  it("accepts the current code and ±30 s drift, rejects older ones and junk", () => {
    const now = 1111111111 * 1000;
    expect(verifyTotp(RFC_SECRET, "050471", now)).toBe(Math.floor(1111111111 / 30));
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, Math.floor(1111111111 / 30) - 1), now)).not.toBeNull();
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, Math.floor(1111111111 / 30) - 3), now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, "12345", now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, "abcdef", now)).toBeNull();
  });
  it("new secrets are 160-bit and the QR link names the app", () => {
    const s = newTotpSecret();
    expect(base32Decode(s).length).toBe(20);
    expect(otpauthUrl(s, "a@b.c")).toContain("issuer=Vyora%20OHC");
  });
});
