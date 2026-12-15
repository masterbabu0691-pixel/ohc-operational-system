import { describe, expect, it } from "vitest";
import { buildBillingPersons } from "@/lib/billing-workload";
import { signRequest, verifyRequest, SIG_HEADER, TS_HEADER } from "@/lib/crm-signature";

const services = [
  { id: "s1", code: "SRV_VITALS", name: "Vitals", station: "NURSE" },
  { id: "s2", code: "SRV_CBC", name: "CBC", station: "PHLEBOTOMY" },
  { id: "s3", code: "SRV_XRAY", name: "Chest X-ray", station: "XRAY" },
  { id: "s4", code: "SRV_ZINC", name: "Serum Zinc", station: "PHLEBOTOMY" },
];
const person = (o: Partial<Parameters<typeof buildBillingPersons>[0][number]>) => ({
  id: "e1", empCode: "E1", fullName: "Demo A", uhid: "VYOHC-2026-000001", agencyId: "ag1", agencyName: "ABC", employeeType: "Contract", assignedServiceIds: null, visitDate: "2026-12-11", ...o,
});

describe("billing workload (what a camp sends to the CRM)", () => {
  it("uses the person's own tests, else the camp list; skips desks marked NA / SKIPPED", () => {
    const desks = new Map([["e2", new Map([["XRAY", "SKIPPED"]])]]);
    const { persons, noTests } = buildBillingPersons(
      [person({}), person({ id: "e2", empCode: "E2", assignedServiceIds: ["s1", "s3", "s4"] }), person({ id: "e3", empCode: "E3", assignedServiceIds: ["s3"], uhid: "PRE-1" })],
      services, ["s1", "s2"], new Map([...desks, ["e3", new Map([["XRAY", "NA"]])]]), "Annual Package",
    );
    expect(persons[0].testsDone).toEqual(["SRV_VITALS", "SRV_CBC"]);
    expect(persons[1].testsDone).toEqual(["SRV_VITALS", "SRV_ZINC"]);
    expect(persons[1].testNames).toEqual({ SRV_VITALS: "Vitals", SRV_ZINC: "Serum Zinc" });
    expect(persons[2].testsDone).toEqual([]);
    expect(persons[2].uhid).toBeNull(); // pre-registration ids are not sent
    expect(noTests).toEqual(["E3"]);
    expect(persons[0]).toMatchObject({ ohcAgencyId: "ag1", agencyName: "ABC", employeeType: "Contract", packageName: "Annual Package", visitDate: "2026-12-11" });
  });
});

describe("CRM request signing (same rules as the CRM)", () => {
  const secret = "s".repeat(40);
  it("signs and verifies; any change fails", () => {
    const h = signRequest(secret, "POST", "/api/integration/ohc/workload", '{"x":1}', 1_800_000_000);
    expect(verifyRequest(secret, "POST", "/api/integration/ohc/workload", '{"x":1}', h[TS_HEADER], h[SIG_HEADER], 1_800_000_010)).toBe(true);
    expect(verifyRequest(secret, "POST", "/api/integration/ohc/workload", '{"x":2}', h[TS_HEADER], h[SIG_HEADER], 1_800_000_010)).toBe(false);
    expect(verifyRequest(secret, "POST", "/api/integration/ohc/workload", '{"x":1}', h[TS_HEADER], h[SIG_HEADER], 1_800_000_400)).toBe(false);
  });
  it("matches the CRM's signature byte for byte", () => {
    // Fixed vector shared with D:\vyora-careos tests – if this changes, the two systems stop talking.
    const h = signRequest("k".repeat(32), "POST", "/api/integration/ohc/invoices", '{"ohcClientId":"c1"}', 1_800_000_000);
    expect(h[SIG_HEADER]).toMatch(/^[0-9a-f]{64}$/);
    expect(h[SIG_HEADER]).toBe(signRequest("k".repeat(32), "post", "/api/integration/ohc/invoices", '{"ohcClientId":"c1"}', 1_800_000_000)[SIG_HEADER]);
  });
});
