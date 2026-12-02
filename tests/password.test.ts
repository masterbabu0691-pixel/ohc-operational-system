// Password storage: scrypt (non-blocking), old bcrypt accounts still sign in and are marked for upgrade.
import { describe, it, expect } from "vitest";
import bcrypt from "bcryptjs";
import { dummyHash, hashPassword, needsUpgrade, verifyPassword } from "@/lib/password";

describe("password storage", () => {
  it("hashes in the scrypt format and verifies", async () => {
    const h = await hashPassword("Correct-Horse-1");
    expect(h).toMatch(/^scrypt\$32768\$8\$1\$/);
    expect(await verifyPassword("Correct-Horse-1", h)).toBe(true);
    expect(await verifyPassword("correct-horse-1", h)).toBe(false);
    expect(needsUpgrade(h)).toBe(false);
  });
  it("two hashes of the same password differ (random salt)", async () => {
    expect(await hashPassword("same")).not.toBe(await hashPassword("same"));
  });
  it("old bcrypt accounts still sign in and are marked for upgrade", async () => {
    const old = bcrypt.hashSync("Legacy-Pass-9", 10);
    expect(await verifyPassword("Legacy-Pass-9", old)).toBe(true);
    expect(await verifyPassword("wrong", old)).toBe(false);
    expect(needsUpgrade(old)).toBe(true);
  });
  it("rejects empty or unknown formats", async () => {
    expect(await verifyPassword("x", null)).toBe(false);
    expect(await verifyPassword("x", "plaintext")).toBe(false);
    expect(await verifyPassword("x", "scrypt$32768$8$1$$")).toBe(false);
  });
  it("dummy hash never matches", async () => {
    expect(await verifyPassword("anything", await dummyHash())).toBe(false);
  });
});
