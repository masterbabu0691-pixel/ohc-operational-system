// Browser-side: writes one handover sheet (from handover-actions) as an .xlsx download.
import * as XLSX from "xlsx";
import type { HandoverSheet } from "@/actions/handover-actions";

export function downloadHandoverSheet(sheet: HandoverSheet) {
  const aoa: (string | number)[][] = [[sheet.title], ...sheet.info.map(([k, v]) => [k, v]), [], sheet.columns, ...sheet.rows];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = sheet.columns.map((c, i) => ({ wch: Math.max(c.length + 2, i === 4 ? 26 : 12) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheet.title.replace(/[\/?*[\]:]/g, "").slice(0, 31) || "Handover");
  XLSX.writeFile(wb, sheet.fileName);
}
