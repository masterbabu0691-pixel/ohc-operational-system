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
 *  - Every line belongs to the parameter whose printed name matches it LONGEST
 *    (so "Glycosylated Haemoglobin (HbA1c)" is HbA1c, never Hb).
 *  - Names must match as whole words ("HB" does not match "HBA1C").
 *  - Urine items are only looked for in the urine section of the report.
 *  - The value is on the same line after the name, or on one of the next lines.
 * Blood group is also returned (as bloodGroup) when printed.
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

  const ownerOf = (i: number) => {
    const upper = lines[i].toUpperCase();
    let best: { p: ParseParam; end: number; len: number } | null = null;
    for (const m of matchers) {
      const isUrine = m.p.group === "Urine Test";
      if (isUrine && (urineStart === -1 || i < urineStart)) continue;
      const hit = m.re.exec(upper);
      if (!hit) continue;
      const end = hit.index + hit[0].length;
      // Longest name wins; on a tie the earliest-printed one.
      if (!best || m.len > best.len) best = { p: m.p, end, len: m.len };
    }
    return best;
  };
  const owners = lines.map((_, i) => ownerOf(i));

  const valueFrom = (text: string, p: ParseParam): string | null => {
    const chunk = text.replace(/^[\s:=\-–]+/, "").split(/\s{2,}|\t/)[0]?.trim() ?? "";
    if (!chunk) return null;
    const numeric = Boolean(p.normalMin || p.normalMax || p.normalMinFemale || p.normalMaxFemale);
    const num = chunk.match(NUMERIC_VALUE);
    if (num) return num[0].replace(/\s+/g, "");
    if (/^[(\[]/.test(chunk) || /^(g\/dl|mg\/dl|u\/l|%|\/hpf|cells|mill)/i.test(chunk)) return null;
    // Words such as Nil / Negative / Occasional / Pale yellow / 1+ / Trace
    if (chunk.length <= 30 && (!numeric || /^[A-Za-z+]/.test(chunk))) return chunk;
    return null;
  };

  for (let i = 0; i < lines.length; i++) {
    const own = owners[i];
    if (!own || result[own.p.canonicalKey]) continue;
    let v = valueFrom(lines[i].slice(own.end), own.p);
    for (let j = i + 1; !v && j <= Math.min(i + 4, lines.length - 1); j++) {
      if (owners[j]) break; // next parameter's line: stop
      if (SKIP_LINE.test(lines[j])) continue;
      v = valueFrom(lines[j], own.p);
    }
    if (v) result[own.p.canonicalKey] = v;
  }

  // Blood group, e.g. "Blood Group: B +ve" or "ABO Group: B" + "Rh Type: Positive"
  for (let i = 0; i < lines.length && !result.bloodGroup; i++) {
    if (!/BLOOD GROUP|ABO|BLOOD TYPE/i.test(lines[i])) continue;
    const near = [lines[i], lines[i + 1] || "", lines[i + 2] || ""].join("  ");
    const m = near.match(/(?:GROUP|TYPE|ABO)[^A-Z0-9]*[:\-]?\s*(AB|A|B|O)\b\s*(\+\s*(?:VE)?|-\s*(?:VE)?|POSITIVE|NEGATIVE)?/i);
    if (!m) continue;
    let sign = m[2] || (near.match(/\bRH\b.{0,20}?(POSITIVE|NEGATIVE|\+|-)/i)?.[1] ?? "");
    sign = /^(\+|POS)/i.test(sign) ? "+ve" : /^(-|NEG)/i.test(sign) ? "-ve" : "";
    result.bloodGroup = `${m[1].toUpperCase()}${sign ? " " + sign : ""}`;
  }
  return result;
}

/** Warns when the report text names none of: patient name, UHID, kit barcode. */
export function checkPdfIdentityMatch(
  rawText: string,
  emp: { fullName?: string | null; uhid?: string | null; labKitBarcode?: string | null }
) {
  const upper = rawText.toUpperCase();
  const uhidMatch = emp.uhid && upper.includes(emp.uhid.toUpperCase());
  const barcodeMatch = emp.labKitBarcode && upper.includes(emp.labKitBarcode.toUpperCase());
  const nameTokens = (emp.fullName || "")
    .toUpperCase()
    .split(/\s+/)
    .filter((t: string) => t.length >= 3);
  const nameMatch = nameTokens.some((t: string) => upper.includes(t));

  if (uhidMatch || barcodeMatch || nameMatch) {
    return { mismatch: false, note: "" };
  }
  return {
    mismatch: true,
    note: `PDF text did not match Name (${emp.fullName}), UHID (${emp.uhid}), or Kit Barcode (${emp.labKitBarcode || "N/A"}). Verify correct patient report!`,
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
