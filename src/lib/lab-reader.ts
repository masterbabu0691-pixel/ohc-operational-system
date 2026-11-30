// src/lib/lab-reader.ts
// Browser-side: reads the text of a lab report file.
//  - Soft-copy PDFs (sent by the lab) already contain text: it is read directly (seconds).
//  - Only pages with no text (scanned paper / photos) go through OCR, which is slow.
// The pdf.js helper is served from this app (/vendor/pdf.worker.min.mjs), not from the internet.
import type { Worker as OcrWorker } from "tesseract.js";

export interface ReadProgress {
  (message: string): void;
}

const MIN_TEXT_CHARS_PER_PAGE = 30;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const NUMERIC_VALUE = /^[<>≤≥]?\s*\d[\d,]*(?:\.\d+)?(?:\s*-\s*\d+(?:\.\d+)?)?/;
const SKIP_LINE = /^(Method|Machine|Bio\.|Reference|Ref\.|Note|Sample|Specimen|Interpretation)/i;
// Result words a numeric test may still print instead of a number.
const RESULT_WORD = /^(nil|negative|positive|absent|present|trace|normal|reactive|non[- ]reactive|[0-9]?\+{1,4})$/i;
// What may come before the test name on a result row: serial no., bullet, and a specimen word
// ("Serum HDL Cholesterol", "Urine Protein").
const ROW_PREFIX = /^[\s\d.)\]\-•*#]{0,6}(?:(?:SERUM|PLASMA|URINE|URINARY|S\.|SR\.)\s+)?$/;

type ParseParam = {
  canonicalKey: string;
  aliases: string[];
  group?: string | null;
  normalMin?: string | null;
  normalMax?: string | null;
  normalMinFemale?: string | null;
  normalMaxFemale?: string | null;
  normalText?: string | null;
};

/**
 * Finds each parameter's value in the report text.
 *  - Only RESULT ROWS count: the test name must start the line (after a serial no. / bullet at most).
 *    Explanation paragraphs ("…increase in RBC MCV may…") and headings ("DEPARTMENT OF … HBA1C") never do.
 *  - Every line belongs to the parameter whose printed name matches it LONGEST
 *    (so "Glycosylated Haemoglobin (HbA1c)" is HbA1c, never Hb).
 *  - Names must match as whole words ("HB" does not match "HBA1C").
 *  - Urine items are only looked for in the urine section of the report.
 *  - The value is on the same line after the name (a bracket such as "(PLT)" and a word such as
 *    "Calculated" are skipped), or on one of the next short lines.
 * Blood group (with Rh) is also returned, as bloodGroup, when printed.
 */
export function parseLabTextWithAliases(raw: string, params: ParseParam[]) {
  const result: Record<string, string> = {};
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const urineStart = lines.findIndex((l) => /\bURINE\b/i.test(l));

  const matchers = params.flatMap((p) =>
    (p.aliases || []).filter(Boolean).map((a) => ({
      p,
      len: a.length,
      re: new RegExp(`(?:^|[^A-Z0-9])(${escapeRe(a.toUpperCase())})(?![A-Z0-9])`),
    }))
  );

  // Lines naming any test anywhere (e.g. "Non-HDL Cholesterol 117"): never borrow a value from them.
  const mentions = lines.map((l) => {
    const upper = l.toUpperCase();
    return matchers.some((m) => m.re.test(upper));
  });
  const ownerOf = (i: number) => {
    const upper = lines[i].toUpperCase();
    let best: { p: ParseParam; end: number; len: number } | null = null;
    for (const m of matchers) {
      const isUrine = m.p.group === "Urine Test";
      if (isUrine && (urineStart === -1 || i < urineStart)) continue;
      const hit = m.re.exec(upper);
      if (!hit) continue;
      const nameAt = hit.index + hit[0].length - hit[1].length;
      if (!ROW_PREFIX.test(upper.slice(0, nameAt))) continue; // name not at the start: not a result row
      const end = hit.index + hit[0].length;
      // Longest name wins; on a tie the earliest-printed one.
      if (!best || m.len > best.len) best = { p: m.p, end, len: m.len };
    }
    return best;
  };
  const owners = lines.map((_, i) => ownerOf(i));

  const valueFrom = (text: string, p: ParseParam): string | null => {
    const rest = text
      .replace(/^[\s:=\-–]+/, "")
      .replace(/^(\([^)]*\)\s*)+/, "") // "(PLT)  344" / "(Glycosylated Hemoglobin)  6.80"
      .replace(/^[\s:=\-–]+/, "");
    const chunks = rest.split(/\s{2,}|\t/).map((c) => c.trim()).filter(Boolean);
    const numeric = Boolean(p.normalMin || p.normalMax || p.normalMinFemale || p.normalMaxFemale);
    if (numeric) {
      // The first number among the next two columns ("Calculated  83.20" -> 83.20).
      for (const chunk of chunks.slice(0, 2)) {
        const num = chunk.match(NUMERIC_VALUE);
        if (num) return num[0].replace(/\s+/g, "");
        if (RESULT_WORD.test(chunk)) return chunk;
        if (!/^[A-Za-z][A-Za-z ,.\-]{0,25}$/.test(chunk)) break; // not a word like "Calculated"
      }
      return null;
    }
    const chunk = chunks[0] ?? "";
    if (!chunk) return null;
    const num = chunk.match(NUMERIC_VALUE);
    if (num) return num[0].replace(/\s+/g, "");
    if (/^[(\[]/.test(chunk) || /^(g\/dl|mg\/dl|u\/l|%|\/hpf|cells|mill|10\^)/i.test(chunk)) return null;
    // Words such as Nil / Negative / Occasional / Pale yellow / 1+ / Trace
    return chunk.length <= 30 ? chunk : null;
  };

  for (let i = 0; i < lines.length; i++) {
    const own = owners[i];
    if (!own || result[own.p.canonicalKey]) continue;
    let v = valueFrom(lines[i].slice(own.end), own.p);
    for (let j = i + 1; !v && j <= Math.min(i + 4, lines.length - 1); j++) {
      if (owners[j] || mentions[j]) break; // another test's line: stop
      if (SKIP_LINE.test(lines[j])) continue;
      if (lines[j].length > 60) break; // a paragraph, not a value
      v = valueFrom(lines[j], own.p);
    }
    if (v) result[own.p.canonicalKey] = v;
  }

  const bg = readBloodGroup(lines);
  if (bg) result.bloodGroup = bg;
  return result;
}

const BG_LABEL = /^[\s\d.)\-•*]{0,6}(BLOOD\s*GROUP(?:ING)?|BLOOD\s*TYPE|ABO\b)/i;
const BG_GROUP = /^(AB|A|B|O)(\+VE|-VE|\+|-|POS(?:ITIVE)?|NEG(?:ATIVE)?)?$/;
const BG_SIGN = /^(RH)?(\+VE|-VE|\+|-|POS(?:ITIVE)?|NEG(?:ATIVE)?)$/;

/**
 * Blood group with Rh, in the layouts labs use, e.g.
 *  "Blood Group  B +ve" · "Blood Group (ABO & Rh typing)  B Positive" · "ABO Group : O" + "Rh Type : Positive"
 *  `Blood Group  "O"  Rh Positive` · "BLOOD GROUP  AB-VE".
 */
function readBloodGroup(lines: string[]): string | null {
  for (let i = 0; i < lines.length; i++) {
    if (!BG_LABEL.test(lines[i])) continue;
    const block = [lines[i], ...lines.slice(i + 1, i + 3).filter((l) => l.length <= 60)];
    const near = block
      .map((l) => l.replace(/\bMETHOD\b.*$/i, ""))
      .join("  ")
      .toUpperCase()
      // label words out, so their letters are never taken as the group ("ABO" is not "AB")
      .replace(/BLOOD\s*GROUP(ING)?|BLOOD\s*TYPE|\bABO\b|\bTYPING\b|\bGROUP(ING)?\b|\bFACTOR\b|\bTYPE\b|\bANTI\s*-?\s*D\b|\(D\)|\bAND\b|&/g, " ")
      .replace(/\bRH\s*(\+|-)/g, "RH$1");
    const tokens = near.split(/[\s:,"'()=/]+/).filter(Boolean);
    let group = "";
    let sign = "";
    for (let t = 0; t < tokens.length; t++) {
      const g = tokens[t].match(BG_GROUP);
      if (!g) continue;
      group = g[1];
      sign = g[2] || "";
      for (let u = t + 1; !sign && u < Math.min(t + 4, tokens.length); u++) {
        if (tokens[u] === "RH") continue;
        const m = tokens[u].match(BG_SIGN);
        if (m) sign = m[2];
        else break;
      }
      break;
    }
    if (!group) continue;
    if (!sign) {
      // "Rh Type : Positive" printed as its own row
      const rh = lines
        .slice(i, i + 4)
        .join("  ")
        .toUpperCase()
        .match(/\bRH\b[^A-Z+\-]*(?:\([^)]*\))?[^A-Z+\-]*(?:TYPE|FACTOR)?[^A-Z+\-]*(POSITIVE|NEGATIVE|POS|NEG|\+VE|-VE|\+|-)/);
      if (rh) sign = rh[1];
    }
    const s = /^(\+|POS)/.test(sign) ? "+ve" : /^(-|NEG)/.test(sign) ? "-ve" : "";
    return `${group}${s ? " " + s : ""}`;
  }
  return null;
}

const NAME_LABEL = /^[\s\d.)\-•*]{0,4}(?:PATIENT'?S?\s*NAME|NAME\s+OF\s+(?:THE\s+)?PATIENT|PATIENT|NAME)\s*[:\-]\s*(.+)$/i;
const TITLES = new Set(["MR", "MRS", "MS", "MISS", "DR", "MASTER", "BABY", "SHRI", "SMT", "KUMARI", "KU"]);
const nameTokens = (name: string) =>
  name
    .toUpperCase()
    .replace(/[^A-Z\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !TITLES.has(t));

/** The patient name(s) printed on the report ("Patient Name : Hiral K Patel"), each distinct name once. */
export function printedPatientNames(rawText: string): string[] {
  const out: string[] = [];
  for (const line of rawText.split(/\r?\n/)) {
    const m = line.trim().match(NAME_LABEL);
    if (!m) continue;
    const value = m[1].split(/\s{2,}|\t|\s+(?:AGE|SEX|GENDER|UHID|SIN|BARCODE|REG|LAB\s*NO|DATE|REF)\b/i)[0].trim();
    if (!/[A-Za-z]{2,}/.test(value) || /^(VYORA|PARTNER)/i.test(value)) continue;
    if (!out.some((n) => n.toUpperCase() === value.toUpperCase())) out.push(value);
  }
  return out;
}

/** True when two names are the same person's: every word of the shorter name is in the other (initials ignored). */
export function namesAgree(a: string, b: string): boolean {
  const ta = nameTokens(a);
  const tb = nameTokens(b);
  if (!ta.length || !tb.length) return false;
  const [short, long] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  return short.every((t) => long.includes(t));
}

/**
 * Is this report the patient's? (owner 30-11-2026: wrong-person reports must be flagged)
 *  1. Every "Patient Name" printed on the report must agree with the employee's name
 *     (so a PDF holding two people's reports is flagged too).
 *  2. With no printed name line: the UHID / kit barcode, or ALL the employee's name words, as whole words.
 */
export function checkPdfIdentityMatch(
  rawText: string,
  emp: { fullName?: string | null; uhid?: string | null; labKitBarcode?: string | null }
) {
  const upper = rawText.toUpperCase();
  const word = (w: string) => new RegExp(`(?:^|[^A-Z0-9])${escapeRe(w.toUpperCase())}(?![A-Z0-9])`).test(upper);
  const fullName = emp.fullName || "";
  const printed = printedPatientNames(rawText);
  if (printed.length) {
    const wrong = printed.filter((n) => !namesAgree(n, fullName));
    if (!wrong.length) return { mismatch: false, note: "" };
    return {
      mismatch: true,
      note: `MISMATCH: this report is for "${wrong.join('", "')}", but the patient here is "${fullName}" (${emp.uhid || "no UHID"}). Check it is the right report.`,
    };
  }
  if ((emp.uhid && word(emp.uhid)) || (emp.labKitBarcode && word(emp.labKitBarcode))) return { mismatch: false, note: "" };
  const tokens = nameTokens(fullName).filter((t) => t.length >= 3);
  if (tokens.length && tokens.every(word)) return { mismatch: false, note: "" };
  return {
    mismatch: true,
    note: `MISMATCH: the patient's name (${fullName}), UHID (${emp.uhid || "-"}) or kit barcode (${emp.labKitBarcode || "-"}) was not found on this report. Check it is the right report.`,
  };
}

/** Rebuilds visual lines from pdf.js text items (same height = same line, left to right). */
export function itemsToLines(items: { str: string; transform: number[] }[]): string {
  const rows: { y: number; parts: { x: number; s: string }[] }[] = [];
  for (const it of items) {
    if (!it.str || !it.str.trim()) continue;
    const x = it.transform[4];
    const y = it.transform[5];
    let row = rows.find((r) => Math.abs(r.y - y) < 3);
    if (!row) {
      row = { y, parts: [] };
      rows.push(row);
    }
    row.parts.push({ x, s: it.str });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows
    .map((r) =>
      r.parts
        .sort((a, b) => a.x - b.x)
        .map((p) => p.s.trim())
        .join("  ")
    )
    .join("\n");
}

export async function readLabReportText(file: File, onProgress: ReadProgress): Promise<{ text: string; usedOcr: boolean }> {
  let ocr: OcrWorker | null = null;
  const getOcr = async () => {
    if (!ocr) {
      onProgress("Starting scanner for a scanned page (slower)...");
      const { createWorker } = await import("tesseract.js");
      ocr = await createWorker("eng");
    }
    return ocr;
  };

  try {
    const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    if (!isPdf) {
      onProgress("Scanning photo (slower)...");
      const w = await getOcr();
      const { data } = await w.recognize(file);
      return { text: data.text, usedOcr: true };
    }

    const pdfjsLib = await import("pdfjs-dist");
    pdfjsLib.GlobalWorkerOptions.workerSrc = "/vendor/pdf.worker.min.mjs";
    const task = pdfjsLib.getDocument({ data: await file.arrayBuffer() });
    const pdf = await task.promise;
    let text = "";
    let usedOcr = false;
    for (let n = 1; n <= pdf.numPages; n++) {
      onProgress(`Reading page ${n} of ${pdf.numPages}...`);
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      let pageText = itemsToLines(content.items as { str: string; transform: number[] }[]);
      if (pageText.replace(/\s/g, "").length < MIN_TEXT_CHARS_PER_PAGE) {
        // No real text on this page: it is a scan, so read it with OCR.
        onProgress(`Scanning page ${n} of ${pdf.numPages} (scanned page, slower)...`);
        const viewport = page.getViewport({ scale: 2.0 });
        const canvas = document.createElement("canvas");
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await page.render({ canvasContext: canvas.getContext("2d")!, viewport, canvas }).promise;
        const w = await getOcr();
        pageText = (await w.recognize(canvas)).data.text;
        usedOcr = true;
      }
      text += `\n--- Page ${n} ---\n${pageText}`;
    }
    await task.destroy();
    return { text, usedOcr };
  } finally {
    if (ocr) await (ocr as OcrWorker).terminate();
  }
}
