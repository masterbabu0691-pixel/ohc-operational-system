// Tests per employee (0026) and reading client Excel values.
import { describe, it, expect } from "vitest";
import { everyoneTests, extraTests, plannedTests, testChanges, visitTests } from "@/lib/visit-tests";
import { ageFrom, isYesMark, normalizeBloodGroup, normalizeGender, parseFlexibleDate } from "@/lib/import-values";

const PKG = ["vitals", "pefr", "doctor", "cbc", "xray", "pft", "audio"];
const OPT = ["xray", "pft", "audio"];

describe("tests per employee", () => {
  it("everyone gets the package minus 'selected only' tests", () => {
    expect(everyoneTests(PKG, OPT)).toEqual(["vitals", "pefr", "doctor", "cbc"]);
    expect(everyoneTests(PKG, [])).toEqual(PKG); // old packages behave as before
    expect(everyoneTests(PKG, null)).toEqual(PKG);
  });
  it("a person's tests: assigned list, else the 'for everyone' tests", () => {
    expect(visitTests(null, PKG, OPT)).toEqual(["vitals", "pefr", "doctor", "cbc"]);
    expect(visitTests([], PKG, OPT)).toEqual(["vitals", "pefr", "doctor", "cbc"]);
    expect(visitTests(["vitals", "xray", "xray"], PKG, OPT)).toEqual(["vitals", "xray"]);
  });
  it("planned = import plan, else 'for everyone'", () => {
    expect(plannedTests(["vitals", "pefr", "doctor", "cbc", "xray"], PKG, OPT)).toContain("xray");
    expect(plannedTests(null, PKG, OPT)).not.toContain("xray");
  });
  it("extras = tests not in the client's plan", () => {
    expect(extraTests(["vitals", "pefr", "xray", "ecg"], ["vitals", "pefr", "xray"])).toEqual(["ecg"]);
    expect(extraTests(["vitals"], ["vitals", "xray"])).toEqual([]);
  });
  it("changes between two lists", () => {
    expect(testChanges(["a", "b"], ["b", "c"])).toEqual({ added: ["c"], removed: ["a"] });
  });
});

describe("client Excel values", () => {
  it("dates: Excel numbers and Indian formats", () => {
    expect(parseFlexibleDate(32874)).toBe("1990-01-01");
    expect(parseFlexibleDate("32874")).toBe("1990-01-01");
    expect(parseFlexibleDate("05-03-1988")).toBe("1988-03-05");
    expect(parseFlexibleDate("5/3/88")).toBe("1988-03-05");
    expect(parseFlexibleDate("1992-11-30")).toBe("1992-11-30");
    expect(parseFlexibleDate("12-Jan-1985")).toBe("1985-01-12");
    expect(parseFlexibleDate("31-02-1990")).toBeNull();
    expect(parseFlexibleDate("NA")).toBeNull();
    expect(parseFlexibleDate("")).toBeNull();
  });
  it("age from date of birth", () => {
    expect(ageFrom("1990-06-15", new Date("2026-06-14"))).toBe(35);
    expect(ageFrom("1990-06-15", new Date("2026-06-15"))).toBe(36);
    expect(ageFrom(null)).toBeNull();
  });
  it("blood group spellings", () => {
    expect(normalizeBloodGroup("O +VE")).toBe("O+");
    expect(normalizeBloodGroup("A+ve")).toBe("A+");
    expect(normalizeBloodGroup("B -VE")).toBe("B-");
    expect(normalizeBloodGroup("AB+")).toBe("AB+");
    expect(normalizeBloodGroup("ab pos")).toBe("AB+");
    expect(normalizeBloodGroup("NA")).toBeNull();
    expect(normalizeBloodGroup("")).toBeNull();
  });
  it("gender: N / NA / blank = not given", () => {
    expect(normalizeGender("M")).toBe("MALE");
    expect(normalizeGender("female")).toBe("FEMALE");
    expect(normalizeGender("N")).toBeNull();
    expect(normalizeGender("")).toBeNull();
  });
  it("yes marks in test columns", () => {
    for (const v of ["Y", "yes", "X-RAY", "AUDIOMETRY", "1", "✓"]) expect(isYesMark(v)).toBe(true);
    for (const v of ["", "N", "no", "-", "NA", "0"]) expect(isYesMark(v)).toBe(false);
  });
});

import { allowedTestChange } from "@/lib/visit-tests";
describe("who may change tests at check-in (owner 09-12-2026)", () => {
  const before = ["vit", "cbc"], camp = ["vit", "cbc", "zinc", "xray"];
  it("receptionist (10-12): tick / untick within the camp's tests, nothing outside", () => {
    expect(allowedTestChange("RECEPTIONIST", before, ["vit", "cbc", "zinc", "ecg"], camp)).toEqual({ tests: ["vit", "cbc", "zinc"], refused: ["ecg"] });
    expect(allowedTestChange("RECEPTIONIST", before, ["vit"], camp).tests).toEqual(["vit"]);
  });
  it("coordinator: only within the camp's tests", () => {
    expect(allowedTestChange("CAMP_COORDINATOR", before, ["vit", "zinc", "ecg"], camp)).toEqual({ tests: ["vit", "zinc"], refused: ["ecg"] });
  });
  it("super admin: any test", () => {
    expect(allowedTestChange("SUPER_ADMIN", before, ["vit", "ecg"], camp).tests).toEqual(["vit", "ecg"]);
  });
  it("nothing sent: keep the tests", () => {
    expect(allowedTestChange("CAMP_COORDINATOR", before, [], camp).tests).toEqual(before);
  });
});
