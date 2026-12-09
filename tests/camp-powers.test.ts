import { describe, expect, it } from "vitest";
import { allowedAddIds, maySplit, snapshotAfterSplit, swapTest } from "@/lib/camp-powers";
import type { CampConfigSnapshot } from "@/db/schema";

const svc = (id: string, station: string) => ({ id, code: id, name: id, mainCategory: "", subCategory: "", station, schemaDefinition: null, isActive: true });
const snap: CampConfigSnapshot = {
  packageId: "p", packageName: "P", serviceIds: ["vit", "pft", "pfr", "zinc"], optionalServiceIds: ["zinc"], services: [svc("vit", "VITALS"), svc("pft", "SPIROMETRY_PFT"), svc("pfr", "SPIROMETRY_PFT")],
  snapshotAt: "", source: "", campPowers: { extraTests: ["ecg"], splits: [{ from: "pfr", to: "desk_pfr" }] },
};

describe("camp-day powers (owner 09-12-2026)", () => {
  it("swap keeps order and never duplicates", () => {
    expect(swapTest(["a", "pfr", "b"], "pfr", "desk_pfr")).toEqual(["a", "desk_pfr", "b"]);
    expect(swapTest(["desk_pfr", "pfr"], "pfr", "desk_pfr")).toEqual(["desk_pfr"]);
  });
  it("split: the camp uses the new desk test; applying twice changes nothing", () => {
    const a = snapshotAfterSplit(snap, { from: "pfr", to: "desk_pfr" }, svc("desk_pfr", "DESK_PFR"), "Coord", "t");
    expect(a.serviceIds).toEqual(["vit", "pft", "desk_pfr", "zinc"]);
    expect(a.services.some((s) => s.id === "desk_pfr")).toBe(true);
    expect(a.campPowers?.active).toEqual([{ from: "pfr", to: "desk_pfr", at: "t", by: "Coord" }]);
    expect(snapshotAfterSplit(a, { from: "pfr", to: "desk_pfr" }, svc("desk_pfr", "DESK_PFR"), "X")).toEqual(a);
  });
  it("only pre-approved splits for the coordinator; Super Admin any; others none", () => {
    expect(maySplit("CAMP_COORDINATOR", snap, { from: "pfr", to: "desk_pfr" })).toBe(true);
    expect(maySplit("CAMP_COORDINATOR", snap, { from: "pft", to: "desk_pft" })).toBe(false);
    expect(maySplit("SUPER_ADMIN", snap, { from: "pft", to: "desk_pft" })).toBe(true);
    expect(maySplit("RECEPTIONIST", snap, { from: "pfr", to: "desk_pfr" })).toBe(false);
  });
  it("pre-approved extra tests may be added by the coordinator", () => {
    expect(allowedAddIds(snap, snap.serviceIds)).toContain("ecg");
  });
});
