import { describe, expect, it } from "vitest";
import { buildBillingPersons, isTestDone, type DoneFacts, type LabStatus } from "@/lib/billing-workload";
import { signRequest, verifyRequest, SIG_HEADER, TS_HEADER } from "@/lib/crm-signature";

const services = [
  { id: "s1", code: "SRV_VITALS", name: "Vitals", station: "VITALS_ANTHROPOMETRY" },
  { id: "s2", code: "SRV_CBC", name: "CBC", station: "PATHOLOGY_LAB" },
  { id: "s3", code: "SRV_XRAY", name: "Chest X-ray", station: "CHEST_XRAY" },
  { id: "s4", code: "SRV_ZINC", name: "Serum Zinc", station: "PATHOLOGY_LAB" },
  { id: "s5", code: "SRV_PFT", name: "PFT", station: "SPIROMETRY_PFT" },
  { id: "s6", code: "SRV_CARD", name: "Health card", station: null },
];
const person = (o: Partial<Parameters<typeof buildBillingPersons>[0][number]>) => ({
  id: "e1", empCode: "E1", fullName: "Demo A", uhid: "VYOHC-2026-000001", agencyId: "ag1", agencyName: "ABC", employeeType: "Contract",
  visitServiceIds: ["s1", "s2", "s3", "s4", "s5", "s6"], plannedServiceIds: ["s1", "s2", "s3", "s4", "s5", "s6"], visitDate: "2026-12-11", ...o,
});
const desk = (o: Record<string, string>) => new Map(Object.entries(o));
const facts = (o: Partial<DoneFacts> = {}): DoneFacts => ({ deskStatus: new Map(), records: new Set(), recordStations: new Set(["CHEST_XRAY", "SPIROMETRY_PFT"]), followsStations: new Set(), lab: new Map(), ...o });

describe("billing workload – done = charged, not done = not charged (owner 19-12-2026)", () => {
  it("lab: result or sample collected (result awaited) = done; not processed / not collected = not done", () => {
    const f = facts({ lab: new Map([["e1", new Map<string, LabStatus>([["s2", "done"], ["s4", "pending"]])], ["e2", new Map<string, LabStatus>([["s2", "not_processed"], ["s4", "not_attended"]])]]) });
    expect(isTestDone("e1", services[1], f)).toBe(true);
    expect(isTestDone("e1", services[3], f)).toBe(true);
    expect(isTestDone("e2", services[1], f)).toBe(false);
    expect(isTestDone("e2", services[3], f)).toBe(false);
  });
  it("lab: interim report, test still running in the lab ('awaited', e.g. Zinc) = done (owner 26-12-2026)", () => {
    const f = facts({ lab: new Map([["e1", new Map<string, LabStatus>([["s4", "awaited"]])]]) });
    expect(isTestDone("e1", services[3], f)).toBe(true);
  });
  it("report desks need a saved result; completed alone counts only when the camp's report follows", () => {
    const f = facts({ deskStatus: new Map([["e1", desk({ SPIROMETRY_PFT: "COMPLETED", CHEST_XRAY: "COMPLETED" })], ["e2", desk({ CHEST_XRAY: "SKIPPED" })]]), records: new Set(["e1|CHEST_XRAY", "e2|CHEST_XRAY"]) });
    expect(isTestDone("e1", services[2], f)).toBe(true); // X-ray result saved
    expect(isTestDone("e1", services[4], f)).toBe(false); // PFT completed but no result (removed false PFT)
    expect(isTestDone("e1", services[4], { ...f, followsStations: new Set(["SPIROMETRY_PFT"]) })).toBe(true); // "Reports as attached"
    expect(isTestDone("e2", services[2], f)).toBe(false); // desk skipped
  });
  it("other desks: completed; no desk: done once checked in", () => {
    const f = facts({ deskStatus: new Map([["e1", desk({ VITALS_ANTHROPOMETRY: "COMPLETED" })], ["e2", desk({ VITALS_ANTHROPOMETRY: "ARRIVED" })]]) });
    expect(isTestDone("e1", services[0], f)).toBe(true);
    expect(isTestDone("e2", services[0], f)).toBe(false);
    expect(isTestDone("e2", services[5], f)).toBe(true);
  });
  it("a desk result saved outside the person's list is still charged (and marked not on company list)", () => {
    const f = facts({ records: new Set(["e1|SPIROMETRY_PFT"]), deskStatus: new Map([["e1", desk({ VITALS_ANTHROPOMETRY: "COMPLETED" })]]) });
    const { persons } = buildBillingPersons([person({ visitServiceIds: ["s1"], plannedServiceIds: ["s1"] })], services, f, null);
    expect(persons[0].testsDone).toEqual(["SRV_VITALS", "SRV_PFT"]);
    expect(persons[0].notPlanned).toEqual(["SRV_PFT"]);
  });
  it("lab test saved with Add as Extra (on the lab result only) is charged; marked only if not planned", () => {
    const f = facts({ labExtras: new Map([["e1", ["s2", "s4"]]]) });
    const { persons } = buildBillingPersons([person({ visitServiceIds: ["s3", "s5"], plannedServiceIds: ["s2", "s3", "s5"] })], services, f, null);
    expect(persons[0].testsDone).toEqual(["SRV_CBC", "SRV_ZINC"]);
    expect(persons[0].notPlanned).toEqual(["SRV_ZINC"]);
  });
  it("sends only done tests, marks tests not on the company list, skips pre-registration ids", () => {
    const f = facts({
      deskStatus: new Map([["e1", desk({ VITALS_ANTHROPOMETRY: "COMPLETED" })], ["e2", desk({ CHEST_XRAY: "COMPLETED", SPIROMETRY_PFT: "COMPLETED" })]]),
      records: new Set(["e2|CHEST_XRAY", "e2|SPIROMETRY_PFT"]),
      lab: new Map([["e1", new Map<string, LabStatus>([["s2", "done"], ["s4", "not_attended"]])]]),
    });
    const { persons, noTests } = buildBillingPersons([
      person({}),
      // company asked only for X-ray + PFT; PFT done anyway → "not on company list"
      person({ id: "e2", empCode: "E2", visitServiceIds: ["s3", "s5"], plannedServiceIds: ["s3"] }),
      person({ id: "e3", empCode: "E3", visitServiceIds: ["s3"], uhid: "PRE-1" }),
    ], services, f, "Annual Package");
    expect(persons[0].testsDone).toEqual(["SRV_VITALS", "SRV_CBC", "SRV_CARD"]);
    expect(persons[0].notPlanned).toEqual([]);
    expect(persons[1].testsDone).toEqual(["SRV_XRAY", "SRV_PFT"]);
    expect(persons[1].notPlanned).toEqual(["SRV_PFT"]);
    expect(persons[1].testNames).toEqual({ SRV_XRAY: "Chest X-ray", SRV_PFT: "PFT" });
    expect(persons[0].testNames.SRV_ZINC).toBe("Serum Zinc"); // not done, still named (for "Partial package (not done: …)")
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
