// src/lib/converter/read.ts
// CONVERTER v2: client workbook (XLS / XLSX / CSV) -> sheets with ORIGINAL row numbers. Pure apart from SheetJS.
// Runs in the browser (client files are never uploaded). Nothing is dropped silently: blank rows are counted,
// hidden rows / sheets are kept and marked, repeated header rows are listed with their row numbers.
import * as XLSX from "xlsx";
import { HEADER_PATTERNS, normHeader } from "./mapping";

export type SourceRow = { rowNo: number; cells: unknown[]; hidden: boolean };
export type RawSheet = {
  fileId: string;
  fileName: string;
  sheetName: string;
  hiddenSheet: boolean;
  /** Every non-blank row with its Excel row number (1-based). */
  rows: SourceRow[];
  blankRows: number;
  mergedCells: number;
};
export type ReadResult = { ok: true; sheets: RawSheet[]; fingerprint: string } | { ok: false; error: string };

export type ReadLimits = { maxFileMb: number; maxRowsPerSheet: number };
export const DEFAULT_READ_LIMITS: ReadLimits = { maxFileMb: 15, maxRowsPerSheet: 20000 };

/** Simple content fingerprint (same file uploaded twice = same fingerprint). */
export function fingerprint(bytes: Uint8Array): string {
  let h1 = 0x811c9dc5, h2 = 0;
  for (let i = 0; i < bytes.length; i++) {
    h1 = Math.imul(h1 ^ bytes[i], 16777619) >>> 0;
    h2 = (h2 + bytes[i] * (i % 251 + 1)) >>> 0;
  }
  return `${bytes.length.toString(36)}-${h1.toString(36)}-${h2.toString(36)}`;
}

export function readWorkbook(bytes: Uint8Array, fileName: string, fileId: string, limits: ReadLimits = DEFAULT_READ_LIMITS): ReadResult {
  if (bytes.length > limits.maxFileMb * 1024 * 1024) return { ok: false, error: `${fileName}: file is larger than ${limits.maxFileMb} MB.` };
  if (!/\.(xls|xlsx|xlsm|csv)$/i.test(fileName)) return { ok: false, error: `${fileName}: only Excel (.xls, .xlsx) or .csv files can be read.` };
  let wb: XLSX.WorkBook;
  try {
    // raw: true keeps CSV cells as text (leading zeros stay: "00123"); dates stay Excel numbers (parsed later).
    wb = XLSX.read(bytes, { type: "array", raw: /\.csv$/i.test(fileName), cellDates: false, cellFormula: false, cellHTML: false });
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    if (/password|encrypt/i.test(m)) return { ok: false, error: `${fileName}: the file is password-protected. Open it in Excel, remove the password, save, and add it again.` };
    return { ok: false, error: `${fileName}: the file could not be read (damaged or not a real Excel file).` };
  }
  const meta = wb.Workbook?.Sheets ?? [];
  const sheets: RawSheet[] = [];
  for (const [i, name] of wb.SheetNames.entries()) {
    const ws = wb.Sheets[name];
    if (!ws || !ws["!ref"]) {
      sheets.push({ fileId, fileName, sheetName: name.trim(), hiddenSheet: Boolean(meta[i]?.Hidden), rows: [], blankRows: 0, mergedCells: 0 });
      continue;
    }
    const range = XLSX.utils.decode_range(ws["!ref"]);
    const hiddenRows = new Set<number>();
    (ws["!rows"] ?? []).forEach((r, idx) => r?.hidden && hiddenRows.add(idx));
    const all = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: "", blankrows: true, raw: true });
    if (all.length > limits.maxRowsPerSheet) return { ok: false, error: `${fileName} / ${name}: more than ${limits.maxRowsPerSheet} rows – split the file.` };
    const rows: SourceRow[] = [];
    let blank = 0;
    all.forEach((cells, idx) => {
      const rowNo = range.s.r + idx + 1;
      const trimmed = cells.map((c) => (typeof c === "string" ? c.replace(/ /g, " ").trim() : c));
      if (trimmed.every((c) => c === "" || c === null || c === undefined)) {
        blank++;
        return;
      }
      rows.push({ rowNo, cells: trimmed, hidden: hiddenRows.has(rowNo - 1) });
    });
    sheets.push({ fileId, fileName, sheetName: name.trim(), hiddenSheet: Boolean(meta[i]?.Hidden), rows, blankRows: blank, mergedCells: (ws["!merges"] ?? []).length });
  }
  return { ok: true, sheets, fingerprint: fingerprint(bytes) };
}

export type HeaderGuess = { index: number; rowNo: number; confidence: "high" | "low" };

/** Header row = the row (anywhere in the first 50) that looks most like column titles. Low confidence -> staff choose. */
export function detectHeader(rows: SourceRow[]): HeaderGuess | null {
  let best: { i: number; score: number } | null = null;
  for (let i = 0; i < Math.min(rows.length, 50); i++) {
    const cells = rows[i].cells;
    const text = cells.filter((c) => typeof c === "string" && c && !/^\d+([.,]\d+)?$/.test(c));
    if (text.length < 2) continue;
    const known = cells.filter((c) => typeof c === "string" && HEADER_PATTERNS.some(([, re]) => re.test(normHeader(c)))).length;
    const score = known * 3 + text.length;
    if (!best || score > best.score) best = { i, score };
  }
  if (!best) return null;
  const known = rows[best.i].cells.filter((c) => typeof c === "string" && HEADER_PATTERNS.some(([, re]) => re.test(normHeader(c)))).length;
  return { index: best.i, rowNo: rows[best.i].rowNo, confidence: known >= 2 ? "high" : "low" };
}

export type Table = {
  headers: string[];
  headerRowNo: number;
  records: SourceRow[];
  /** Rows above the header (titles) – kept for display, never treated as employees. */
  titleRows: SourceRow[];
  /** Repeated header rows inside the data (skipped, with row numbers). */
  repeatedHeaderRows: number[];
};

/** Splits a sheet at the chosen header row. */
export function tableFrom(sheet: RawSheet, headerIndex: number): Table {
  const head = sheet.rows[headerIndex];
  const headers = (head?.cells ?? []).map((c) => String(c ?? "").trim());
  const key = headers.map((h) => normHeader(h)).join("|");
  const records: SourceRow[] = [];
  const repeated: number[] = [];
  for (const r of sheet.rows.slice(headerIndex + 1)) {
    const k = headers.map((_, i) => normHeader(String(r.cells[i] ?? ""))).join("|");
    if (k === key) repeated.push(r.rowNo);
    else records.push(r);
  }
  return { headers, headerRowNo: head?.rowNo ?? 0, records, titleRows: sheet.rows.slice(0, headerIndex), repeatedHeaderRows: repeated };
}
