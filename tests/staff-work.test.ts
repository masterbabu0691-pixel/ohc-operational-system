import { describe, expect, it } from "vitest";
import { indiaDay, staffWork, workDays } from "@/lib/staff-work";

const ev = [
  { name: "Asha", desk: "Nurse", at: "2026-12-09T04:00:00Z" },
  { name: "Asha", desk: "Nurse", at: "2026-12-09T05:00:00Z" },
  { name: "Asha", desk: "Nurse", at: "2026-12-09T06:00:00Z" },
  { name: "Ravi", desk: "Phlebotomy", at: "2026-12-09T04:30:00Z" },
  { name: null, desk: "X-ray", at: "2026-12-10T04:30:00Z" },
];
describe("staff work report (owner 09-12-2026)", () => {
  it("counts per staff + desk, busiest first, with people per hour", () => {
    const r = staffWork(ev);
    expect(r[0]).toMatchObject({ name: "Asha", desk: "Nurse", count: 3, perHour: 1.5 });
    expect(r.find((x) => x.desk === "X-ray")?.name).toBe("(not recorded)");
  });
  it("one India day only; day list newest first", () => {
    expect(staffWork(ev, "2026-12-10").length).toBe(1);
    expect(workDays(ev)).toEqual(["2026-12-10", "2026-12-09"]);
    expect(indiaDay("2026-12-09T20:00:00Z")).toBe("2026-12-10");
  });
});
