import { describe, expect, it } from "vitest";
import { buildCollectionReport, type CollectionPerson } from "@/lib/collection-report";

const p = (o: Partial<CollectionPerson>): CollectionPerson => ({
  id: "e", empCode: "E", name: "Demo", agency: "ABC", checkedInDay: "2026-12-11", needsBlood: true, needsUrine: true, blood: true, urine: true,
  collectedDay: "2026-12-11", kit: "397500001", special: null, extra: {}, handedOver: true, collectedBy: "Phlebo One", collectedAtText: "11-12 10:00", ...o,
});
const people = [
  p({ id: "1", empCode: "A1" }),
  p({ id: "2", empCode: "A2", collectedDay: "2026-12-12", checkedInDay: "2026-12-12", special: { name: "Zinc", collected: true }, collectedBy: "Phlebo Two" }),
  p({ id: "3", empCode: "B1", agency: "Balaji", blood: false, urine: false, kit: null, handedOver: false }),
  p({ id: "4", empCode: "B2", agency: "Balaji", handedOver: false, special: { name: "Zinc", collected: false } }),
  p({ id: "5", empCode: "N1", checkedInDay: null }), // not attended – ignored
  p({ id: "6", empCode: "X1", needsBlood: false, blood: false, urine: true, kit: null, extra: { Stool: "2026-12-12" } }),
];
const batches = [{ batch: 1, day: "2026-12-11", time: "13:00", count: 2, phlebo: "Phlebo One", rider: "Rider" }, { batch: 2, day: "2026-12-12", time: "12:00", count: 1, phlebo: "Phlebo Two", rider: "Rider" }];

describe("date-wise collection report", () => {
  const r = buildCollectionReport(people, batches, true);
  it("per day counts", () => {
    expect(r.days.map((d) => [d.day, d.checkedIn, d.blood, d.urine, d.kits, d.batches, d.handedOverPeople])).toEqual([
      ["2026-12-11", 4, 2, 3, 2, 1, 2],
      ["2026-12-12", 1, 1, 1, 1, 1, 1],
    ]);
    expect(r.days[1].special).toEqual({ Zinc: 1 });
    expect(r.days[1].extra).toEqual({ Stool: 1 });
  });
  it("totals: needed vs collected vs pending, special containers", () => {
    expect(r.totals).toMatchObject({ checkedIn: 5, bloodNeeded: 4, bloodCollected: 3, bloodPending: 1, urineNeeded: 5, urineCollected: 4, kits: 3 });
    expect(r.totals.special).toEqual({ Zinc: { needed: 2, collected: 1 } });
  });
  it("per agency, per phlebotomist, risk lists", () => {
    expect(r.byAgency.map((a) => [a.agency, a.total, a.needed])).toEqual([["ABC", 2, 2], ["Balaji", 1, 2]]);
    expect(r.byPhlebo?.map((x) => [x.name, x.total])).toEqual([["Phlebo One", 2], ["Phlebo Two", 1]]);
    expect(r.notCollected.map((x) => x.empCode)).toEqual(["B1"]);
    expect(r.notHandedOver.map((x) => x.empCode)).toEqual(["B2"]);
  });
  it("HR view: no phlebotomist or rider names anywhere", () => {
    const hr = buildCollectionReport(people, batches, false);
    expect(hr.byPhlebo).toBeNull();
    expect(hr.batches.every((b) => b.phlebo === null && b.rider === null)).toBe(true);
    expect(JSON.stringify(hr)).not.toMatch(/Phlebo One|Phlebo Two|Rider/);
  });
});
