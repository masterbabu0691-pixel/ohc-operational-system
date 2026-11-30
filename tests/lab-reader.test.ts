import { describe, expect, it } from "vitest";
import { checkPdfIdentityMatch, fixSymbolFontText, itemsToLines, parseLabTextWithAliases, pendingResultsNote } from "@/lib/lab-reader";

/** Builds a tiny text PDF (like a lab's soft copy) with one line of text per entry. Fake data only. */
function makeTextPdf(lines: { x: number; y: number; s: string }[]): Uint8Array {
  const esc = (t: string) => t.replace(/[\\()]/g, (c) => "\\" + c);
  const stream = "BT /F1 11 Tf\n" + lines.map((l) => `1 0 0 1 ${l.x} ${l.y} Tm (${esc(l.s)}) Tj`).join("\n") + "\nET";
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((n) => String(n).padStart(10, "0") + " 00000 n \n").join("");
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

const aliases = [
  { canonicalKey: "hb", aliases: ["Haemoglobin", "Hemoglobin", "Hb"] },
  { canonicalKey: "rbs", aliases: ["Random Blood Sugar", "RBS"] },
  { canonicalKey: "bloodGroup", aliases: ["Blood Group"] },
  { canonicalKey: "sgpt", aliases: ["SGPT", "ALT"] },
];

describe("lab report reader", () => {
  it("rebuilds table rows from PDF text pieces (same height = same line, left to right)", () => {
    const text = itemsToLines([
      { str: "13.5", transform: [1, 0, 0, 1, 300, 700] },
      { str: "Haemoglobin", transform: [1, 0, 0, 1, 50, 700.5] },
      { str: "Patient: TEST PERSON", transform: [1, 0, 0, 1, 50, 760] },
      { str: "g/dL", transform: [1, 0, 0, 1, 400, 700] },
    ]);
    expect(text.split("\n")).toEqual(["Patient: TEST PERSON", "Haemoglobin  13.5  g/dL"]);
  });

  it("reads a soft-copy PDF's text directly (no OCR) and finds the values", async () => {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const pdf = await pdfjs.getDocument({ data: makeTextPdf([
      { x: 50, y: 780, s: "Name: TEST PERSON ALPHA   UHID: VYOHC-2026-000123" },
      { x: 50, y: 700, s: "Haemoglobin" }, { x: 300, y: 700, s: "14.2" }, { x: 400, y: 700, s: "g/dL  13.0 - 17.0" },
      { x: 50, y: 680, s: "Random Blood Sugar" }, { x: 300, y: 680, s: "212" }, { x: 400, y: 680, s: "mg/dL  70 - 140" },
      { x: 50, y: 660, s: "Blood Group" }, { x: 300, y: 660, s: "B +ve" },
    ]), useWorkerFetch: false }).promise;
    const page = await pdf.getPage(1);
    const content = await page.getTextContent();
    const text = itemsToLines(content.items as { str: string; transform: number[] }[]);
    const parsed = parseLabTextWithAliases(text, aliases);
    expect(parsed).toMatchObject({ hb: "14.2", rbs: "212", bloodGroup: "B +ve" });
    expect(parsed.sgpt).toBeUndefined(); // not in the report -> left empty, never invented
    expect(checkPdfIdentityMatch(text, { fullName: "Test Person Alpha", uhid: "VYOHC-2026-000123" }).mismatch).toBe(false);
  }, 30000); // loading the PDF library can be slow on a busy machine

  it("flags a report that belongs to someone else", () => {
    const text = "Name: SOMEONE ELSE\nUHID: VYOHC-2026-000999\nHaemoglobin 12.0";
    const r = checkPdfIdentityMatch(text, { fullName: "Test Person Alpha", uhid: "VYOHC-2026-000123", labKitBarcode: "KIT-1" });
    expect(r.mismatch).toBe(true);
  });

  it("flags a report printed for another person even when a short name part appears in other words", () => {
    // "RAI" is inside "Trait"; the old check passed this report for the wrong person.
    const text = ["Patient Name  : Asha K Mehta", "Age/Gender  : 46Y /Female", "Sickle cell Trait screening  Negative"].join("\n");
    const r = checkPdfIdentityMatch(text, { fullName: "Ravi Rai", uhid: "VYOHC-2026-000001" });
    expect(r.mismatch).toBe(true);
    expect(r.note).toContain("Asha K Mehta");
  });

  it("accepts the right person with a middle name or initial printed", () => {
    const text = ["Patient Name  : MR. RAVI KUMAR RAI  Age : 40Y", "Haemoglobin 14.0"].join("\n");
    expect(checkPdfIdentityMatch(text, { fullName: "Ravi Rai" }).mismatch).toBe(false);
  });

  it("flags a PDF that holds two people's reports", () => {
    const text = ["Patient Name : Ravi Rai", "Haemoglobin 14.0", "Patient Name : Asha Mehta", "Haemoglobin 11.0"].join("\n");
    expect(checkPdfIdentityMatch(text, { fullName: "Ravi Rai" }).mismatch).toBe(true);
  });

  it("without a printed name line: needs all name words (whole words) or the UHID", () => {
    expect(checkPdfIdentityMatch("Report for Trait study", { fullName: "Ravi Rai" }).mismatch).toBe(true);
    expect(checkPdfIdentityMatch("RAVI RAI 40Y", { fullName: "Ravi Rai" }).mismatch).toBe(false);
    expect(checkPdfIdentityMatch("ID VYOHC-2026-000001", { fullName: "Ravi Rai", uhid: "VYOHC-2026-000001" }).mismatch).toBe(false);
  });

  it("reads PDFs whose letters are stored in a symbol font (Lal PathLabs)", () => {
    const shifted = Array.from("Name  :  DUMMY").map((c) => (c === " " ? " " : String.fromCharCode(c.charCodeAt(0) + 0xf000))).join("");
    expect(fixSymbolFontText(shifted)).toBe("Name  :  DUMMY");
  });

  it("warns when the report says results are still to follow", () => {
    expect(pendingResultsNote("…\nResult/s to follow:\nURINE EXAMINATION, ROUTINE")).toContain("URINE EXAMINATION, ROUTINE");
    expect(pendingResultsNote("Haemoglobin 13.0")).toBe("");
  });

  it("finds a value on the next line when the PDF splits label and value", () => {
    expect(parseLabTextWithAliases("SGPT\n38\nU/L", aliases).sgpt).toBe("38");
  });
});
