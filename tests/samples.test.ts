import { describe, expect, it } from "vitest";
import { neededSampleKeys, normalizeSamplesConfig, phleboComplete } from "@/lib/samples";

describe("samples added in settings", () => {
  const cfg = normalizeSamplesConfig({
    samples: [
      { name: "Stool", mode: "DROP_SCAN", serviceCodes: ["srv_stool_rm", "SRV_STOOL_RM"] },
      { name: "Sputum", mode: "AT_DESK", serviceCodes: ["SRV_AFB"], active: false },
      { name: "Blood", mode: "AT_DESK" },
      { name: "stool", mode: "AT_DESK" },
      { name: "" },
    ],
  });

  it("cleans the list: built-ins and duplicates refused, codes upper-cased, stable keys", () => {
    expect(cfg.samples.map((s) => s.key)).toEqual(["stool", "sputum"]);
    expect(cfg.samples[0].serviceCodes).toEqual(["SRV_STOOL_RM"]);
    expect(cfg.samples[0].mode).toBe("DROP_SCAN");
    const again = normalizeSamplesConfig({ samples: [{ ...cfg.samples[0], name: "Stool (R/M)" }] });
    expect(again.samples[0].key).toBe("stool");
  });

  it("a patient needs a sample only when a test needing it is in the package (active samples only)", () => {
    expect(neededSampleKeys(cfg, ["SRV_CBC", "srv_stool_rm"])).toEqual(["stool"]);
    expect(neededSampleKeys(cfg, ["SRV_AFB"])).toEqual([]);
    expect(neededSampleKeys(cfg, ["SRV_CBC"])).toEqual([]);
  });

  it("phlebotomy is complete only when every needed sample is in", () => {
    const base = { bloodCollected: true, urineCollected: true, specialContainerRequired: false };
    expect(phleboComplete({ ...base, neededSamples: ["stool"], extraSamples: {} })).toBe(false);
    expect(phleboComplete({ ...base, neededSamples: ["stool"], extraSamples: { stool: "2026-11-27T10:00:00Z" } })).toBe(true);
    expect(phleboComplete({ ...base })).toBe(true);
    expect(phleboComplete({ ...base, specialContainerRequired: true, specialContainerCollected: false })).toBe(false);
  });
});
