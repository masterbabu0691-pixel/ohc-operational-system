import { describe, expect, it } from "vitest";
import { isPostCampStation, stationsForServiceStations } from "@/lib/station-routing";

describe("station routing (owner decision 25-11-2026)", () => {
  it("vitals → reception + nurse vitals desk", () => {
    expect(stationsForServiceStations(["VITALS_ANTHROPOMETRY"])).toEqual(["VITALS_ANTHROPOMETRY", "NURSING_STATION"]);
  });
  it("doctor exam → field doctor + office doctor (not the old combined desk)", () => {
    const s = stationsForServiceStations(["DOCTOR_EXAMINATION"]);
    expect(s).toEqual(["FIELD_DOCTOR_EXAM", "OFFICE_DOCTOR_REVIEW"]);
    expect(s).not.toContain("DOCTOR_EXAMINATION");
  });
  it("any blood test → phlebotomy + lab, without duplicates", () => {
    expect(stationsForServiceStations(["PATHOLOGY_LAB", "PATHOLOGY_LAB"])).toEqual(["PHLEBOTOMY", "PATHOLOGY_LAB"]);
  });
  it("vision is its own nurse desk; diagnostics unchanged", () => {
    expect(stationsForServiceStations(["VISION_SCREENING", "CHEST_XRAY", "ECG"])).toEqual([
      "VISION_SCREENING",
      "CHEST_XRAY",
      "ECG",
    ]);
  });
  it("no vision in package → no vision desk", () => {
    expect(stationsForServiceStations(["VITALS_ANTHROPOMETRY", "ECG"])).not.toContain("VISION_SCREENING");
  });
  it("post-camp stations never count as escaped", () => {
    for (const s of ["PATHOLOGY_LAB", "OFFICE_DOCTOR_REVIEW"]) expect(isPostCampStation(s)).toBe(true);
    for (const s of ["NURSING_STATION", "VISION_SCREENING", "PHLEBOTOMY", "CHEST_XRAY", "FIELD_DOCTOR_EXAM"]) {
      expect(isPostCampStation(s)).toBe(false);
    }
  });
});
