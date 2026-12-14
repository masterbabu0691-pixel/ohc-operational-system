import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { deskReportPdf, deskReportRows } from "@/lib/specialist-signoff";

const fields = [
  { key: "spectacles", label: "Have spectacles ?", type: "yesno", abnormalValues: [] },
  { key: "distanceRight", label: "Distance vision – Right eye", type: "select", abnormalValues: ["6/12", "6/18"] },
  { key: "reading", label: "Reading", type: "upload" },
];
const block = { signature: null, name: "Dr Test", qualification: "MS Ophth", regNo: "G-1", specialty: "Ophthalmologist", company: "Vyora", signedOn: "14-12-2026", stamp: { mode: "none", text: "", image: null } };

describe("auto report page for an added desk (owner 14-12-2026)", () => {
  it("rows: the desk's own fields (not uploads), abnormal answers marked", () => {
    expect(deskReportRows(fields, { spectacles: "No", distanceRight: "6/12" })).toEqual([
      { label: "Have spectacles ?", value: "No", abnormal: false },
      { label: "Distance vision – Right eye", value: "6/12", abnormal: true },
    ]);
  });
  it("PDF: report page first, the uploaded reading behind it", async () => {
    const reading = await PDFDocument.create();
    reading.addPage();
    reading.addPage();
    const pdf = await deskReportPdf(
      { title: "VISION SCREENING REPORT (OPHTHALMIC)", name: "Test Person – A", uhid: "VYOHC-2026-000001", empCode: "E1", ageSex: "30 y / M", date: "12-12-2026", rows: deskReportRows(fields, { spectacles: "No", distanceRight: "6/6" }), findings: "Normal", remark: "" },
      [{ bytes: Buffer.from(await reading.save()), mime: "application/pdf" }],
      block as never,
      "bottom-right"
    );
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(3);
  });
});
