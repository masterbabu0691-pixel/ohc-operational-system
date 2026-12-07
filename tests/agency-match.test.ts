import { describe, expect, it } from "vitest";
import { agencyKey, similarAgencies } from "@/lib/agency-match";

const list = [
  { id: "a1", name: "AMAR ENGINEERING CO" },
  { id: "a2", name: "Shree Ganesh Enterprises" },
  { id: "a3", name: "M/s. Patel & Sons Pvt. Ltd." },
  { id: "a4", name: "Direct Payroll" },
  { id: "a5", name: "ABC" },
];

describe("agency names", () => {
  it("same agency whatever the spelling of Pvt Ltd / Engg / capitals / punctuation", () => {
    expect(agencyKey("Amar Engg. Co.")).toBe(agencyKey("AMAR ENGINEERING COMPANY"));
    expect(similarAgencies("amar engg co", list).exact?.id).toBe("a1");
    expect(similarAgencies("Patel and Sons", list).exact?.id).toBe("a3");
    expect(similarAgencies("SHREE GANESH ENTERPRISE", list).exact?.id).toBe("a2");
  });
  it("similar names are shown, not silently merged", () => {
    const r = similarAgencies("Amar Engineers Works", list);
    expect(r.exact).toBeNull();
    expect(r.similar.map((a) => a.id)).toContain("a1");
    expect(similarAgencies("Shri Ganesh Enterprises", list).similar.map((a) => a.id)).toContain("a2"); // one-letter typo
  });
  it("a different agency is not flagged; short names never match inside others", () => {
    expect(similarAgencies("Kiran Transport", list)).toEqual({ exact: null, similar: [] });
    expect(similarAgencies("ABCD Labour Contractor", list).similar.map((a) => a.id)).not.toContain("a5");
    expect(similarAgencies("  ", list)).toEqual({ exact: null, similar: [] });
  });
});
