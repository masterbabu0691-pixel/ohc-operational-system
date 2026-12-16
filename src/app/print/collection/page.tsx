// src/app/print/collection/page.tsx — one-page "Sample collection report" on letterhead (owner 16-12-2026).
// Same look as the A4 summary. ?camp=<id>&lh=1|0. HR copy has no phlebotomist / rider names (see report-actions).
import { getCampHeader, getCollectionReport } from "@/actions/report-actions";
import { COMPANY } from "@/lib/company";
import { loadSiteSettings } from "@/lib/site-settings";
import { SimplePrintBar } from "@/components/print/SimplePrintBar";

export const dynamic = "force-dynamic";
type SP = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const d = (s: string) => (s ? new Date(`${s}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "–");

export default async function PrintCollectionPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const letterhead = one(sp.lh) !== "0";
  const filters = { campId: one(sp.camp) || null, clientId: one(sp.client) || null, from: one(sp.from) || null, to: one(sp.to) || null, search: one(sp.q) || null };
  const [r, site, head] = await Promise.all([getCollectionReport(filters), loadSiteSettings(), filters.campId ? getCampHeader(filters.campId) : Promise.resolve(null)]);
  if (!r.ok) return <div style={{ padding: 40, fontFamily: "Arial" }}>{r.error}</div>;
  const v = r.data;
  const camp = head && head.ok ? head.data : null;
  const specials = Object.keys(v.totals.special);
  const extras = [...new Set(v.days.flatMap((x) => Object.keys(x.extra)))];
  const dayKeys = v.days.map((x) => x.day);
  const printed = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
  return (
    <div className="print-root">
      <style>{CSS}</style>
      <SimplePrintBar title="Sample collection report" letterhead={letterhead} />
      <section className="a4">
        {letterhead ? (
          <header className="lh">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={COMPANY.logo} alt={site.companyName} />
            <div className="co"><b>{site.companyName}</b><br /><span><b>Reg. Office:</b> {site.regOffice}</span><br /><b>CIN:</b> {site.cin}</div>
          </header>
        ) : <div className="blank-lh" />}
        <h2>SAMPLE COLLECTION REPORT</h2>
        <table className="g"><tbody>
          {camp ? (
            <>
              <tr><td className="k">Client</td><td>{camp.client}</td><td className="k">Camp</td><td>{camp.name}</td></tr>
              <tr><td className="k">Site</td><td>{camp.location || "–"}</td><td className="k">Camp dates</td><td>{d(camp.startDate)} – {d(camp.endDate)}</td></tr>
            </>
          ) : (
            <tr><td className="k">Scope</td><td colSpan={3}>{v.scope.label}</td></tr>
          )}
          {(filters.from || filters.to || filters.search) && <tr><td className="k">Filters</td><td colSpan={3}>{filters.from || filters.to ? `Camp days ${d(filters.from ?? "")} – ${d(filters.to ?? "")}` : ""}{filters.search ? `${filters.from || filters.to ? " · " : ""}search “${filters.search}”` : ""}</td></tr>}
          <tr><td className="k">Checked in</td><td>{v.totals.checkedIn}</td><td className="k">Printed</td><td>{printed}</td></tr>
        </tbody></table>

        <h3>Summary</h3>
        <table className="g"><tbody>
          <tr><td className="k">Blood collected</td><td>{v.totals.bloodCollected} of {v.totals.bloodNeeded}{v.totals.bloodPending ? ` (${v.totals.bloodPending} not collected)` : ""}</td><td className="k">Urine collected</td><td>{v.totals.urineCollected} of {v.totals.urineNeeded}</td></tr>
          <tr><td className="k">Kits used</td><td>{v.totals.kits}</td><td className="k">Handover batches</td><td>{v.batches.length} ({v.batches.reduce((t, b) => t + b.count, 0)} people)</td></tr>
          {specials.length > 0 && <tr><td className="k">Special containers</td><td colSpan={3}>{specials.map((s) => `${s}: ${v.totals.special[s].collected} of ${v.totals.special[s].needed}`).join(" · ")}</td></tr>}
          {v.notHandedOver.length > 0 && <tr><td className="k">Not handed over yet</td><td colSpan={3}>{v.notHandedOver.length} person(s)</td></tr>}
        </tbody></table>

        <h3>Day-wise collection</h3>
        <table className="t"><thead><tr><th>Date</th><th>Checked in</th><th>Blood</th><th>Urine</th>{specials.map((s) => <th key={s}>{s}</th>)}{extras.map((s) => <th key={s}>{s}</th>)}<th>Kits</th><th>Batches</th><th>Handed over</th></tr></thead>
          <tbody>
            {v.days.map((x) => <tr key={x.day}><td>{d(x.day)}</td><td>{x.checkedIn}</td><td>{x.blood}</td><td>{x.urine}</td>{specials.map((s) => <td key={s}>{x.special[s] ?? 0}</td>)}{extras.map((s) => <td key={s}>{x.extra[s] ?? 0}</td>)}<td>{x.kits}</td><td>{x.batches}</td><td>{x.handedOverPeople}</td></tr>)}
            <tr className="tot"><td>Total</td><td>{v.totals.checkedIn}</td><td>{v.totals.bloodCollected}</td><td>{v.totals.urineCollected}</td>{specials.map((s) => <td key={s}>{v.totals.special[s].collected}</td>)}{extras.map((s) => <td key={s}>{v.totals.extra[s] ?? 0}</td>)}<td>{v.totals.kits}</td><td>{v.batches.length}</td><td>{v.batches.reduce((t, b) => t + b.count, 0)}</td></tr>
          </tbody></table>

        <h3>Agency-wise blood collection</h3>
        <table className="t"><thead><tr><th className="l">Agency / contractor</th>{dayKeys.map((x) => <th key={x}>{d(x).slice(0, 6)}</th>)}<th>Collected</th><th>Pending</th></tr></thead>
          <tbody>{v.byAgency.map((a) => <tr key={a.agency}><td className="l">{a.agency}</td>{dayKeys.map((x) => <td key={x}>{a.perDay[x] ?? "–"}</td>)}<td>{a.total}</td><td>{Math.max(0, a.needed - a.total) || "–"}</td></tr>)}</tbody></table>

        {v.byPhlebo && v.byPhlebo.length > 0 && (
          <>
            <h3>Phlebotomist-wise (internal)</h3>
            <table className="t"><thead><tr><th className="l">Phlebotomist</th>{dayKeys.map((x) => <th key={x}>{d(x).slice(0, 6)}</th>)}<th>Total</th></tr></thead>
              <tbody>{v.byPhlebo.map((p) => <tr key={p.name}><td className="l">{p.name}</td>{dayKeys.map((x) => <td key={x}>{p.perDay[x] ?? "–"}</td>)}<td>{p.total}</td></tr>)}</tbody></table>
          </>
        )}

        {letterhead ? (
          <footer className="foot"><span>☎ {site.phone}</span><span>✉ {site.email}</span><span>🌐 {site.website}</span></footer>
        ) : <div className="blank-foot" />}
      </section>
    </div>
  );
}

const CSS = `
  @page { size: A4; margin: 0; }
  html, body { margin: 0; background: #e2e8f0; }
  .print-root { font-family: Arial, Helvetica, sans-serif; color: #0f172a; padding: 12px 0 30px; }
  .a4 { width: 210mm; min-height: 297mm; margin: 12px auto; background: #fff; padding: 10mm 11mm 8mm 13mm; box-shadow: 0 4px 18px rgba(0,0,0,.15);
        display: flex; flex-direction: column; font-size: 10.5px; box-sizing: border-box; }
  .lh { display: flex; justify-content: space-between; align-items: center; border-bottom: 3px solid #002642; padding-bottom: 5px; min-height: 30mm; }
  .lh img { height: 27mm; }
  .lh .co { text-align: right; font-size: 11.5px; line-height: 1.5; max-width: 115mm; }
  .lh .co > b:first-child { font-size: 15px; }
  .blank-lh { min-height: 30mm; border-bottom: 3px solid transparent; padding-bottom: 5px; }
  h2 { text-align: center; font-size: 13px; text-decoration: underline; margin: 8px 0 2px; }
  h3 { font-size: 11.5px; margin: 9px 0 0; color: #002642; }
  table.g, table.t { width: 100%; border-collapse: collapse; margin-top: 4px; }
  table.g td { border: 1px solid #1e293b; padding: 3.5px 6px; vertical-align: top; }
  table.g td.k { font-weight: bold; width: 19%; background: #f8fafc; white-space: nowrap; }
  table.t th, table.t td { border: 1px solid #1e293b; padding: 3px 5px; text-align: right; }
  table.t th { background: #f1f5f9; font-weight: bold; }
  table.t .l { text-align: left; }
  table.t td:first-child, table.t th:first-child { text-align: left; }
  table.t tr.tot td { font-weight: bold; background: #f8fafc; }
  .foot { border-top: 3px solid #002642; margin-top: auto; padding-top: 4px; display: flex; justify-content: space-between; font-size: 11px; }
  .blank-foot { min-height: 8mm; margin-top: auto; }
  @media print { html, body { background: #fff; } .print-root { padding: 0; } .no-print { display: none !important; } .a4 { margin: 0; box-shadow: none; } }
`;
