import { describe, expect, it } from "vitest";
import { normalizeBloodGroup } from "@/lib/import-values";

describe("blood group reading (lab box, client Excel)", () => {
  it("reads the usual spellings", () => {
    const cases: [string, string][] = [
      ["B+", "B+"], ["b positive", "B+"], ["B POSITIVE", "B+"], ["B+ve", "B+"], ["B +VE", "B+"], ["o pos", "O+"],
      ["O -ve", "O-"], ["AB Negative", "AB-"], ["ab neg", "AB-"], ["A Rh+", "A+"], ["AB RH NEGATIVE", "AB-"], ["O+VE", "O+"],
    ];
    for (const [input, out] of cases) expect(normalizeBloodGroup(input), input).toBe(out);
  });
  it("refuses unclear values", () => {
    for (const bad of ["X+", "B", "NA", "", "positive", "C-"]) expect(normalizeBloodGroup(bad), bad).toBeNull();
    expect(normalizeBloodGroup(null)).toBeNull();
  });
});
