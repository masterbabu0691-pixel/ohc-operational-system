"use client";
// src/components/print/PrintToolbar.tsx — screen-only toolbar above printable pages.
import { usePathname, useRouter, useSearchParams } from "next/navigation";

export function PrintToolbar({ count, letterhead, signedOnly, unsigned }: { count: number; letterhead: boolean; signedOnly: boolean; unsigned: number }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const set = (k: string, v: string) => {
    const q = new URLSearchParams(sp.toString());
    q.set(k, v);
    router.replace(`${pathname}?${q.toString()}`);
  };
  return (
    <div className="no-print" style={{ position: "sticky", top: 0, zIndex: 10, background: "#fff", borderBottom: "1px solid #cbd5e1", padding: "8px 12px", display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", fontFamily: "Arial", fontSize: 13 }}>
      <b style={{ color: "#002642" }}>{count} report(s)</b>
      <label style={{ border: "1px solid #cbd5e1", borderRadius: 8, padding: "5px 9px", cursor: "pointer" }}>
        <input type="checkbox" checked={letterhead} onChange={(e) => set("lh", e.target.checked ? "1" : "0")} /> Print on letterhead
      </label>
      <label style={{ border: "1px solid #cbd5e1", borderRadius: 8, padding: "5px 9px", cursor: "pointer" }}>
        <input type="checkbox" checked={signedOnly} onChange={(e) => set("signed", e.target.checked ? "1" : "0")} /> Signed only
      </label>
      {unsigned > 0 && <span style={{ color: "#b45309", fontWeight: "bold" }}>{unsigned} not signed yet (marked DRAFT)</span>}
      <button type="button" onClick={() => window.print()} style={{ marginLeft: "auto", background: "#002642", color: "#fff", border: 0, borderRadius: 8, padding: "8px 16px", fontWeight: "bold", cursor: "pointer" }}>
        Print
      </button>
      <span style={{ width: "100%", fontSize: 11, color: "#64748b" }}>
        In the print window choose paper A4, margins &quot;None&quot;, and turn OFF &quot;Headers and footers&quot;. Letterhead OFF = pre-printed paper.
      </span>
    </div>
  );
}
