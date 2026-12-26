// src/lib/print-cover.ts
// Agency cover page (owner 26-12-2026): every agency's print file starts with a cover – logo + company band, set badge
// (ORIGINAL / DUPLICATE), agency, client, camp, camp days, contents, counts, printed on / by, the list of the SELECTED
// people in print order with a "received" tick box, and Prepared / Checked / Received-by-company signature boxes.
// Built in the browser with pdf-lib (no server work); the logo is the small app icon, loaded once.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";

export type CoverPerson = { empCode: string; name: string; uhid: string; day?: string };

/** Standard PDF fonts know basic Latin only – typographic marks become plain ones, the rest is dropped. */
const latin = (t: string) =>
  String(t ?? "")
    .replace(/[·•–—]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .normalize("NFKD")
    .replace(/[^\x20-\x7E]/g, "");

// owner 26-12-2026: printed on a BLACK & WHITE printer – no dark filled areas (they print as heavy black blocks):
// white background, black text, thin outlines; only a very light grey for alternate rows.
const NAVY = rgb(0, 0, 0);
const TEAL = rgb(0.15, 0.15, 0.15);
const GREY = rgb(0.35, 0.35, 0.35);
const LINE = rgb(0.55, 0.55, 0.55);
const ZEBRA = rgb(0.95, 0.95, 0.95);

export async function agencyCoverPdf(o: {
  company: string;
  client?: string;
  camp: string;
  agency: string;
  setLabel: string;
  /** ORIGINAL / DUPLICATE – drawn as the badge */
  setKind?: "ORIGINAL" | "DUPLICATE";
  contents?: string;
  campDays?: string;
  printedBy?: string;
  reportPages?: number;
  people: CoverPerson[];
  part?: { n: number; of: number };
  logoPng?: Uint8Array | null;
}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(latin(`${o.agency} – ${o.setLabel}`));
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let logo: PDFImage | null = null;
  try {
    logo = o.logoPng ? await doc.embedPng(o.logoPng) : null;
  } catch {
    logo = null;
  }
  const W = 595.28, H = 841.89, M = 40;
  const when = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const fit = (t: string, f: PDFFont, size: number, max: number) => {
    let s = latin(t);
    while (s.length > 1 && f.widthOfTextAtSize(s, size) > max) s = s.slice(0, -2) + ".";
    return s;
  };
  const text = (p: PDFPage, t: string, x: number, y: number, size: number, f: PDFFont = font, color = rgb(0.11, 0.16, 0.22), max = W - x - M) =>
    p.drawText(fit(t, f, size, max), { x, y, size, font: f, color });

  // ---- layout of the people table
  const cols = [
    { k: "sr", label: "Sr", x: M + 8, w: 26 },
    { k: "code", label: "Emp code", x: M + 36, w: 78 },
    { k: "name", label: "Employee name", x: M + 118, w: 180 },
    { k: "uhid", label: "UHID", x: M + 302, w: 98 },
    { k: "day", label: "Camp day", x: M + 404, w: 54 },
    { k: "tick", label: "Received", x: W - M - 58, w: 54 },
  ];
  const rowH = 16.5;
  const firstTop = H - 330; // table header y on page 1
  const nextTop = H - 92;
  const bottomFirst = 150; // room for the signature boxes on the LAST page
  const rowsOn = (top: number, last: boolean) => Math.floor((top - 22 - (last ? bottomFirst : 60)) / rowH);
  // pages needed (the last page keeps room for the signature boxes)
  const n = o.people.length;
  let pages = 1;
  if (n > rowsOn(firstTop, true)) {
    let left = n - rowsOn(firstTop, false);
    pages = 2;
    while (left > rowsOn(nextTop, true)) {
      left -= rowsOn(nextTop, false);
      pages++;
    }
  }

  const band = (p: PDFPage, big: boolean) => {
    const bh = big ? 78 : 46;
    const ls = big ? 50 : 28;
    if (logo) p.drawImage(logo, { x: M, y: H - 14 - ls, width: ls, height: ls });
    const tx = logo ? M + ls + 12 : M;
    text(p, o.company, tx, H - (big ? 38 : 30), big ? 17 : 12, bold, NAVY, 300);
    if (big) text(p, "Occupational Health Services  |  Medical report bundle", tx, H - 54, 9, font, GREY, 300);
    // double rule under the header
    p.drawLine({ start: { x: M, y: H - bh - 2 }, end: { x: W - M, y: H - bh - 2 }, thickness: 1.6, color: NAVY });
    p.drawLine({ start: { x: M, y: H - bh - 5 }, end: { x: W - M, y: H - bh - 5 }, thickness: 0.5, color: NAVY });
    // set badge: ORIGINAL = double border, DUPLICATE = single border (both readable in black & white)
    const kind = o.setKind ?? (/original/i.test(o.setLabel) ? "ORIGINAL" : "DUPLICATE");
    const badge = `${kind} SET`;
    const size = big ? 14 : 10;
    const bw = bold.widthOfTextAtSize(badge, size) + 24;
    const bhh = big ? 28 : 18;
    const by = H - 14 - (big ? 38 : 22);
    p.drawRectangle({ x: W - M - bw, y: by, width: bw, height: bhh, borderColor: NAVY, borderWidth: 1.6 });
    if (kind === "ORIGINAL") p.drawRectangle({ x: W - M - bw + 3, y: by + 3, width: bw - 6, height: bhh - 6, borderColor: NAVY, borderWidth: 0.6 });
    p.drawText(badge, { x: W - M - bw + 12, y: by + (big ? 9 : 5), size, font: bold, color: NAVY });
  };
  const footer = (p: PDFPage, pageNo: number) => {
    p.drawLine({ start: { x: M, y: 34 }, end: { x: W - M, y: 34 }, thickness: 0.5, color: LINE });
    text(p, "Confidential medical documents - handle with care  |  Generated by Vyora OHC", M, 22, 7.5, font, GREY, 380);
    const t = `Page ${pageNo} of ${pages}`;
    p.drawText(t, { x: W - M - font.widthOfTextAtSize(t, 8), y: 22, size: 8, font, color: GREY });
  };
  const tableHead = (p: PDFPage, y: number) => {
    p.drawLine({ start: { x: M, y: y + 14 }, end: { x: W - M, y: y + 14 }, thickness: 1.2, color: NAVY });
    for (const c of cols) p.drawText(c.label.toUpperCase(), { x: c.x, y: y, size: 7.8, font: bold, color: NAVY });
    p.drawLine({ start: { x: M, y: y - 6 }, end: { x: W - M, y: y - 6 }, thickness: 1.2, color: NAVY });
    return y - 20;
  };

  let i = 0;
  for (let pg = 1; pg <= pages; pg++) {
    const p = doc.addPage([W, H]);
    const last = pg === pages;
    band(p, pg === 1);
    let y: number;
    if (pg === 1) {
      // agency title
      text(p, "AGENCY", M, H - 112, 8.5, bold, TEAL);
      text(p, o.agency, M, H - 138, 24, bold, NAVY);
      // details card
      const cy = H - 298, ch = 140;
      p.drawRectangle({ x: M, y: cy, width: W - 2 * M, height: ch, borderColor: NAVY, borderWidth: 0.9 });
      const left: [string, string][] = [
        ["Client", o.client || "-"],
        ["Camp", o.camp],
        ["Camp days", o.campDays || "-"],
        ["Contents", o.contents || o.setLabel],
      ];
      const right: [string, string][] = [
        ["Set", o.setLabel + (o.part && o.part.of > 1 ? `  (part ${o.part.n} of ${o.part.of})` : "")],
        ["Employees", String(n)],
        ["Report pages", o.reportPages ? String(o.reportPages) : "As attached"],
        ["Printed on", when],
      ];
      const colW = (W - 2 * M) / 2;
      left.forEach(([k, v], r) => {
        text(p, k.toUpperCase(), M + 14, cy + ch - 24 - r * 28, 7.5, bold, GREY);
        const maxW = colW - 24, vy = cy + ch - 36 - r * 28;
        if (bold.widthOfTextAtSize(latin(v), 10) <= maxW) text(p, v, M + 14, vy, 10, bold, NAVY, maxW);
        else {
          // long text (e.g. Contents): two lines in a smaller size
          const words = latin(v).split(" ");
          let l1 = "";
          while (words.length && bold.widthOfTextAtSize((l1 + " " + words[0]).trim(), 8.5) <= maxW) l1 = (l1 + " " + words.shift()).trim();
          text(p, l1, M + 14, vy + 2, 8.5, bold, NAVY, maxW);
          text(p, words.join(" "), M + 14, vy - 8.5, 8.5, bold, NAVY, maxW);
        }
      });
      right.forEach(([k, v], r) => {
        text(p, k.toUpperCase(), M + colW + 10, cy + ch - 24 - r * 28, 7.5, bold, GREY);
        text(p, v, M + colW + 10, cy + ch - 36 - r * 28, 10, bold, NAVY, colW - 24);
      });
      p.drawLine({ start: { x: M + colW, y: cy + 12 }, end: { x: M + colW, y: cy + ch - 12 }, thickness: 0.5, color: LINE });
      text(p, `EMPLOYEES IN THIS BUNDLE  (${n})  -  same order as the pages behind this cover`, M, firstTop + 22, 8.5, bold, TEAL);
      y = tableHead(p, firstTop);
    } else {
      text(p, `${o.agency}  -  ${o.setLabel}  (continued)`, M, H - 72, 11, bold, NAVY);
      y = tableHead(p, nextTop);
    }
    const max = rowsOn(pg === 1 ? firstTop : nextTop, last);
    for (let r = 0; r < max && i < n; r++, i++) {
      const e = o.people[i];
      if (r % 2 === 1) p.drawRectangle({ x: M, y: y - 5, width: W - 2 * M, height: rowH, color: ZEBRA });
      const vals: Record<string, string> = { sr: String(i + 1), code: e.empCode, name: e.name, uhid: e.uhid, day: e.day ?? "" };
      for (const c of cols) {
        if (c.k === "tick") p.drawRectangle({ x: c.x + 14, y: y - 2, width: 10, height: 10, borderColor: GREY, borderWidth: 0.8 });
        else text(p, vals[c.k], c.x, y, 8.5, c.k === "name" ? bold : font, rgb(0.11, 0.16, 0.22), c.w);
      }
      y -= rowH;
    }
    p.drawLine({ start: { x: M, y: y + rowH - 5 }, end: { x: W - M, y: y + rowH - 5 }, thickness: 0.5, color: LINE });
    if (last) {
      // signature boxes
      const bw = (W - 2 * M - 20) / 3, bh = 82, by = 46;
      ["Prepared by (Vyora)", "Checked by (Vyora)", "Received by (Company)"].forEach((t, k) => {
        const bx = M + k * (bw + 10);
        p.drawRectangle({ x: bx, y: by, width: bw, height: bh, borderColor: NAVY, borderWidth: k === 2 ? 1.6 : 0.8 });
        text(p, t.toUpperCase(), bx + 8, by + bh - 14, 7.5, bold, k === 2 ? TEAL : GREY, bw - 16);
        for (const [j, lab] of ["Name", "Sign", "Date"].entries()) {
          const ly = by + bh - 34 - j * 18;
          text(p, lab, bx + 8, ly, 7.5, font, GREY);
          p.drawLine({ start: { x: bx + 34, y: ly - 1 }, end: { x: bx + bw - 8, y: ly - 1 }, thickness: 0.5, color: LINE });
        }
      });
    }
    footer(p, pg);
  }
  return doc.save();
}
