import { describe, expect, it } from "vitest";
import { campColour, kitMatches, piles, scanCandidates } from "@/lib/lab-handover";

describe("hard-copy lab report handover (owner 17-12-2026)", () => {
  it("a scan matches the kit exactly, by main number (tube letter) or without a scanner check digit", () => {
    expect(kitMatches("397518453", scanCandidates("397518453"))).toBe(true);
    expect(kitMatches("397518453F", scanCandidates("397518453"))).toBe(true); // tube sticker saved, report shows main
    expect(kitMatches("397518453", scanCandidates("397518453P"))).toBe(true); // report shows tube code
    expect(kitMatches("397518453", scanCandidates("3975184537"))).toBe(true); // extra check digit read
    expect(kitMatches("397518454", scanCandidates("397518453"))).toBe(false);
    expect(kitMatches("ABC-1234", scanCandidates(" abc-1234 "))).toBe(true);
    expect(scanCandidates("")).toEqual([]);
  });
  it("piles: camp location → agency with received / expected, sorted", () => {
    const p = piles([
      { campId: "c2", campName: "Atladra", agency: "Shree Sai", received: true },
      { campId: "c2", campName: "Atladra", agency: "Shree Sai", received: false },
      { campId: "c1", campName: "Ankleshwar", agency: "Om", received: true },
    ]);
    expect(p).toEqual([
      { campId: "c1", campName: "Ankleshwar", agency: "Om", received: 1, expected: 1 },
      { campId: "c2", campName: "Atladra", agency: "Shree Sai", received: 1, expected: 2 },
    ]);
  });
  it("each camp location keeps one colour", () => {
    expect(campColour("c2", ["c2", "c1"])).toBe(campColour("c2", ["c1", "c2"]));
    expect(campColour("c1", ["c1", "c2"])).not.toBe(campColour("c2", ["c1", "c2"]));
  });
});
