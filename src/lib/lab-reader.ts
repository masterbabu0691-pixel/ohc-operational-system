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

/** Finds each contracted parameter's value in the report text (same line or next lines). */
export function parseLabTextWithAliases(
  raw: string,
  aliasList: { canonicalKey: string; aliases: string[] }[]
) {
  const result: Record<string, string> = {};
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const item of aliasList) {
    if (result[item.canonicalKey]) continue;
    const sortedAliases = [...(item.aliases || [])].sort((a, b) => b.length - a.length);

    for (const alias of sortedAliases) {
      const upperAlias = alias.toUpperCase();
      let matched = false;

      for (let i = 0; i < lines.length; i++) {
        const lineUpper = lines[i].toUpperCase();
        const idx = lineUpper.indexOf(upperAlias);
        if (idx === -1) continue;

        const afterAlias = lines[i].slice(idx + alias.length).replace(/^[\s:=-]+/, "").trim();
        const sameLineVal = afterAlias.match(/^(\d+(?:\.\d+)?(?:\s*-\s*\d+(?:\.\d+)?)?|Negative|Positive|Normal|Nil|Absent|[ABO]{1,2}\s*[+-](?:ve)?)/i);
        if (sameLineVal?.[1]) {
          result[item.canonicalKey] = sameLineVal[1].trim();
          matched = true;
          break;
        }

        for (let j = i + 1; j <= Math.min(i + 4, lines.length - 1); j++) {
          const nextLine = lines[j];
          if (/^(Method|Machine|Bio\.|Reference|Note)/i.test(nextLine)) continue;
          const nextVal = nextLine.match(/^(\d+(?:\.\d+)?(?:\s*-\s*\d+(?:\.\d+)?)?|Negative|Positive|Normal|Nil|Absent|[ABO]{1,2}\s*[+-](?:ve)?)\b/i);
          if (nextVal?.[1]) {
            result[item.canonicalKey] = nextVal[1].trim();
            matched = true;
            break;
          }
        }
        if (matched) break;
      }
      if (matched) break;
    }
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
