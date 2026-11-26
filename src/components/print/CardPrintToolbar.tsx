"use client";
// src/components/print/CardPrintToolbar.tsx — choose the card layout; Epson tray position is
// adjustable (mm) and remembered on this computer after a test print.
import { useEffect } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

const STORE = "vyora.cardTray.v1";
const box: React.CSSProperties = { border: "1px solid #cbd5e1", borderRadius: 8, padding: "5px 9px" };

export function CardPrintToolbar(p: { count: number; layout: string; signedOnly: boolean; unsigned: number; ox: number; oy: number; gx: number; gy: number }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const go = (patch: Record<string, string>) => {
    const q = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) q.set(k, v);
    router.replace(`${pathname}?${q.toString()}`);
  };

  // Epson: apply the saved tray position once (if the link does not already carry one).
  useEffect(() => {
    if (p.layout !== "epson" || sp.get("ox") !== null) return;
    try {
      const saved = JSON.parse(localStorage.getItem(STORE) || "null");
      if (saved) go({ ox: String(saved.ox ?? 0), oy: String(saved.oy ?? 0), gx: String(saved.gx ?? 6), gy: String(saved.gy ?? 2) });
    } catch {
      /* ignore */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.layout]);

  const setTray = (k: "ox" | "oy" | "gx" | "gy", v: string) => {
    const next = { ox: p.ox, oy: p.oy, gx: p.gx, gy: p.gy, [k]: Number(v) || 0 };
    try {
      localStorage.setItem(STORE, JSON.stringify(next));
    } catch {
      /* ignore */
    }
    go({ [k]: String(next[k]) });
  };

  const help =
    p.layout === "cr80"
      ? "Card printer: choose the card printer, paper size CR80 (85.6 × 54 mm), margins None, double-sided ON. Each card = front page + back page."
      : p.layout === "epson"
      ? "Epson L8050 PVC tray: print the FRONTS sheet, turn the cards over in the tray, then print the BACKS sheet. Adjust the position below after a test print on plain paper; it is remembered on this computer."
      : "A4 sheet: 10 cards per sheet with cut marks. Print the FRONTS page, then the BACKS page on the reverse side (flip on long edge). Paper A4, margins None, scale 100%.";

  return (
    <div className="no-print" style={{ position: "sticky", top: 0, zIndex: 10, background: "#fff", borderBottom: "1px solid #cbd5e1", padding: "8px 12px", display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", fontFamily: "Arial", fontSize: 13 }}>
      <b style={{ color: "#002642" }}>{p.count} card(s)</b>
      <label style={box}>
        Layout{" "}
        <select value={p.layout} onChange={(e) => go({ layout: e.target.value })}>
          <option value="a4">A4 sheet with cut marks (10 per sheet)</option>
          <option value="cr80">Direct card printer (CR80)</option>
          <option value="epson">Epson L8050 PVC tray</option>
        </select>
      </label>
      <label style={{ ...box, cursor: "pointer" }}>
        <input type="checkbox" checked={p.signedOnly} onChange={(e) => go({ signed: e.target.checked ? "1" : "0" })} /> Signed only
      </label>
      {p.unsigned > 0 && <span style={{ color: "#b45309", fontWeight: "bold" }}>{p.unsigned} not signed (DRAFT)</span>}
      {p.layout === "epson" && (
        <span style={{ ...box, display: "inline-flex", gap: 6, alignItems: "center" }}>
          Tray position (mm): ←→
          <input type="number" step="0.5" value={p.ox} onChange={(e) => setTray("ox", e.target.value)} style={{ width: 56 }} />
          ↑↓
          <input type="number" step="0.5" value={p.oy} onChange={(e) => setTray("oy", e.target.value)} style={{ width: 56 }} />
          gap ↔
          <input type="number" step="0.5" value={p.gx} onChange={(e) => setTray("gx", e.target.value)} style={{ width: 56 }} />
          gap ↕
          <input type="number" step="0.5" value={p.gy} onChange={(e) => setTray("gy", e.target.value)} style={{ width: 56 }} />
        </span>
      )}
      <button type="button" onClick={() => window.print()} style={{ marginLeft: "auto", background: "#002642", color: "#fff", border: 0, borderRadius: 8, padding: "8px 16px", fontWeight: "bold", cursor: "pointer" }}>
        Print
      </button>
      <span style={{ width: "100%", fontSize: 11, color: "#64748b" }}>{help}</span>
    </div>
  );
}
