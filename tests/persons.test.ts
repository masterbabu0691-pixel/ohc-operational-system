import { describe, expect, it } from "vitest";
import {
  MATCH_SUGGEST_THRESHOLD,
  maskPhone,
  nameOverlap,
  namesCompatible,
  normalizeName,
  phoneKey,
  scoreMatch,
} from "@/lib/persons";

describe("normalisation (must match migration 0002 SQL)", () => {
  it("uppercases, strips non-letters, collapses spaces", () => {
    expect(normalizeName("  Ayush  kumar-Singh 2 ")).toBe("AYUSH KUMAR SINGH");
    expect(normalizeName(null)).toBe("");
  });
  it("phone key = last 10 digits", () => {
    expect(phoneKey("+91 73199 63771")).toBe("7319963771");
    expect(phoneKey("12345")).toBeNull();
  });
  it("masks phone numbers", () => {
    expect(maskPhone("+91 7319963771")).toBe("******3771");
  });
});

describe("Emp Code rule: same person check", () => {
  it("accepts the same name in a different order / with extra middle name", () => {
    expect(namesCompatible("PADHIYAR DARSHAN", "Darshan Padhiyar")).toBe(true);
    expect(namesCompatible("Ayush Singh", "Ayush Kumar Singh")).toBe(true);
  });
  it("rejects a clearly different person", () => {
    expect(namesCompatible("Ayush Singh", "Meera Shah")).toBe(false);
  });
  it("overlap is order independent", () => {
    expect(nameOverlap("Ravi Kumar Shah", "SHAH KUMAR RAVI")).toBe(1);
  });
});

describe("possible same person scoring (suggest only)", () => {
  const base = { fullName: "Ramesh Patel", dob: "1990-05-01", gender: "MALE", phone: "9876500001" };
  it("same mobile alone is enough to suggest", () => {
    const s = scoreMatch(base, { fullName: "R. Patel", phone: "+91 98765 00001" });
    expect(s.score).toBeGreaterThanOrEqual(MATCH_SUGGEST_THRESHOLD);
    expect(s.reasons).toContain("Same mobile number");
  });
  it("same name + same DOB suggests", () => {
    expect(scoreMatch(base, { fullName: "RAMESH PATEL", dob: "1990-05-01" }).score).toBeGreaterThanOrEqual(
      MATCH_SUGGEST_THRESHOLD
    );
  });
  it("same name only does not suggest", () => {
    expect(scoreMatch(base, { fullName: "Ramesh Patel" }).score).toBeLessThan(MATCH_SUGGEST_THRESHOLD);
  });
  it("different gender pushes the score down", () => {
    const s = scoreMatch(base, { fullName: "Ramesh Patel", dob: "1990-05-01", gender: "FEMALE" });
    expect(s.score).toBeLessThan(MATCH_SUGGEST_THRESHOLD);
  });
});
