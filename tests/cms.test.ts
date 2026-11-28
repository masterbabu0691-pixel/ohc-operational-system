import { describe, expect, it } from "vitest";
import { DEFAULT_CMS, cmsDiff, fitnessText, normalizeCms, stationName } from "@/lib/cms";

describe("Lists & Content", () => {
  it("fills anything missing with the defaults", () => {
    const c = normalizeCms(null);
    expect(c).toEqual(DEFAULT_CMS);
    expect(normalizeCms({ texts: { summaryTitle: "  " } }).texts.summaryTitle).toBe("MEDICAL EXAMINATION REPORT");
  });

  it("keeps 'No significant history' first and removes duplicates / blanks", () => {
    const c = normalizeCms({ pastHistory: ["Surgery", "surgery", "", "No significant history", "Allergy"], comorbidities: ["Diabetes", "Anaemia", "diabetes"] });
    expect(c.pastHistory).toEqual(["No significant history", "Surgery", "Allergy"]);
    expect(c.comorbidities).toEqual(["Diabetes", "Anaemia"]);
  });

  it("reads the older list settings when nothing new is saved", () => {
    expect(normalizeCms(undefined, { comorbidities: ["Gout"] }).comorbidities).toEqual(["Gout"]);
  });

  it("renames fitness categories and desks without changing the categories", () => {
    const c = normalizeCms({ fitnessLabels: { FIT: "FIT FOR DUTY", BOGUS: "x" }, stationNames: { CHEST_XRAY: { label: "X-Ray Chest PA", short: "CXR" } } });
    expect(fitnessText(c, "FIT")).toBe("FIT FOR DUTY");
    expect(fitnessText(c, "UNFIT")).toBe("UNFIT");
    expect(stationName(c, "CHEST_XRAY", "short")).toBe("CXR");
    expect(stationName(c, "ECG")).toBe("ECG");
    expect(Object.keys(c.fitnessLabels)).not.toContain("BOGUS");
  });

  it("lists what changed for the history", () => {
    const after = normalizeCms({ ...DEFAULT_CMS, comorbidities: [...DEFAULT_CMS.comorbidities, "Anaemia"], fitnessLabels: { ...DEFAULT_CMS.fitnessLabels, FIT: "FIT FOR DUTY" } });
    expect(cmsDiff(DEFAULT_CMS, after)).toEqual(["Co-morbidities: added Anaemia", 'Fitness "FIT": "FIT" → "FIT FOR DUTY"']);
    expect(cmsDiff(DEFAULT_CMS, DEFAULT_CMS)).toEqual([]);
  });
});
