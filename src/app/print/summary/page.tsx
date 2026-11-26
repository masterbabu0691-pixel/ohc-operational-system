// src/app/print/summary/page.tsx
// A4 Medical Examination Report (summary) — one patient or a whole camp, ready to print.
// Query: ?camp=<id>&ids=<id,id> (optional) &lh=1|0 (letterhead) &signed=1|0 (signed only)
// "Letterhead OFF" = pre-printed paper: letterhead, signature and stamp left off, space kept blank.
import { AuthError, assertCampAccess, requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { PRINT_ROLES, isClientScoped } from "@/lib/policy";
import { buildSummaries, campHidesJudgementFor, type SummaryData, type SummaryRow } from "@/lib/summary-report";
import { COMPANY } from "@/lib/company";
import { loadSiteSettings, type SiteSettings } from "@/lib/site-settings";
import { printDate } from "@/lib/validity";
import { PrintToolbar } from "@/components/print/PrintToolbar";

export const dynamic = "force-dynamic";

type SP = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default async function PrintSummaryPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const campId = one(sp.camp);
  const ids = one(sp.ids).split(",").map((s) => s.trim()).filter(Boolean);
  const letterhead = one(sp.lh) !== "0";
  let signedOnly = one(sp.signed) === "1";

  let data: SummaryData[] = [];
  let hideJudgement = false;
  let site: SiteSettings | null = null;
  try {
    const user = await requireUser(PRINT_ROLES);
    if (!campId) throw new AuthError("FORBIDDEN", "Choose a camp to print.");
    await assertCampAccess(user, campId);
    if (isClientScoped(user.role)) signedOnly = true; // clients only ever get signed reports
    data = await buildSummaries(campId, { employeeIds: ids.length ? ids : undefined, signedOnly });
    hideJudgement = await campHidesJudgementFor(campId);
    site = await loadSiteSettings();
    await writeAudit(user, {
      action: "SUMMARY_PRINTED",
      entityType: "CAMP",
      entityId: campId,
      newState: { count: data.length, employeeIds: data.map((d) => d.employeeId).slice(0, 500), letterhead, signedOnly },
    });
  } catch (err) {
    const msg = err instanceof AuthError ? err.message : "Could not prepare the reports.";
    if (!(err instanceof AuthError)) console.error("[print summary]", err);
    return <div style={{ padding: 40, fontFamily: "Arial" }}>{msg}</div>;
  }

  return (
    <div className="print-root">
      <style>{CSS}</style>
      <PrintToolbar count={data.length} letterhead={letterhead} signedOnly={signedOnly} unsigned={data.filter((d) => !d.signed).length} />
      {data.length === 0 && <div className="empty">No reports to print{signedOnly ? " (no signed reports yet)" : ""}.</div>}
      {data.map((d) => (
        <SummaryPage key={d.employeeId} d={d} letterhead={letterhead} hideJudgement={hideJudgement} site={site!} />
      ))}
    </div>
  );
}

function Pairs({ rows }: { rows: SummaryRow[] }) {
  const pairs: SummaryRow[][] = [];
  for (let i = 0; i < rows.length; i += 2) pairs.push(rows.slice(i, i + 2));
  return (
    <table className="g">
      <tbody>
        {pairs.map((p, i) => (
          <tr key={i}>
            {p.map((r) => (
              <FragmentCells key={r.label} r={r} span={p.length === 1 ? 3 : 1} />
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
function FragmentCells({ r, span }: { r: SummaryRow; span: number }) {
  return (
    <>
      <td className="k">{r.label}</td>
      <td colSpan={span} className={r.abnormal ? "ab" : ""}>
        {r.value}
        {r.abnormal ? " *" : ""}
      </td>
    </>
  );
}
function Col({ title, rows }: { title: string; rows: SummaryRow[] }) {
  return (
    <div>
      <div className="sec">{title}</div>
      {rows.map((r) => (
        <div className="row" key={r.label}>
          <span>{r.label}</span>
          <span className={r.abnormal ? "ab" : ""}>
            {r.value}
            {r.abnormal ? " *" : ""}
          </span>
        </div>
      ))}
    </div>
  );
}

function SummaryPage({ d, letterhead, hideJudgement, site }: { d: SummaryData; letterhead: boolean; hideJudgement: boolean; site: SiteSettings }) {
  const names: SummaryRow[] = [
    ...(d.clientName !== null ? [{ label: "Client Name", value: d.clientName }] : []),
    ...(d.agencyName !== null ? [{ label: "Agency / Contractor", value: d.agencyName }] : []),
  ];
  const left = [...d.vitals, ...(d.vision ?? [])];
  const diagRows = [...(d.urine ? [{ label: "Urine R/M", value: d.urine, abnormal: d.urine !== "Normal" }] : []), ...d.diagnostics];
  return (
    <section className="a4">
      {!d.signed && <div className="draft">DRAFT – NOT SIGNED</div>}
      {letterhead ? (
        <header className="lh">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={COMPANY.logo} alt={site.companyName} />
          <div className="co">
            <b>{site.companyName}</b>
            <br />
            <span>
              <b>Reg. Office:</b> {site.regOffice}
            </span>
            <br />
            <b>CIN:</b> {site.cin}
          </div>
        </header>
      ) : (
        <div className="blank-lh" />
      )}

      <table className="g">
        <tbody>
          <tr>
            <td className="k">Medical Exam Date</td>
            <td>{printDate(d.examinationDate)}</td>
            <td className="k">Valid Till</td>
            <td>
              {printDate(d.validTill)} ({d.validityMonths} months)
            </td>
          </tr>
          {names.length > 0 && (
            <tr>
              {names.map((n) => (
                <FragmentCells key={n.label} r={n} span={names.length === 1 ? 3 : 1} />
              ))}
            </tr>
          )}
          <tr>
            <td className="k">Serial No</td>
            <td>{d.serialNo || "–"}</td>
            <td className="k">UHID</td>
            <td>{d.uhid}</td>
          </tr>
        </tbody>
      </table>

      <h2>MEDICAL EXAMINATION REPORT</h2>
      <Pairs rows={d.person} />
      <table className="g">
        <tbody>
          <tr>
            <td className="k">Past History</td>
            <td>{d.history.past}</td>
          </tr>
          <tr>
            <td className="k">Co-morbidities</td>
            <td className={d.history.hasComorbidity ? "ab" : ""}>{d.history.comorbidities}</td>
          </tr>
          <tr>
            <td className="k">Present Complaints</td>
            <td>{d.history.complaints}</td>
          </tr>
        </tbody>
      </table>

      <div className="two">
        <Col title={d.vision ? "Vitals & Eyes" : "Vitals"} rows={left} />
        <Col title="Physical / Systemic Examination" rows={d.exam} />
      </div>

      {(d.lab || diagRows.length > 0) && (
        <div className={d.lab && diagRows.length ? "two" : "one"}>
          {d.lab && <Col title="Blood Investigation" rows={d.lab} />}
          {diagRows.length > 0 && <Col title="Urine & Diagnostics" rows={diagRows} />}
        </div>
      )}

      {d.conclusion && (
        <table className="g">
          <tbody>
            <tr>
              <td className="k">Conclusion / Remark</td>
              <td>
                <b>{d.conclusion.fitness}</b>
                {d.conclusion.advice ? ` — ${d.conclusion.advice}` : ""}
              </td>
            </tr>
          </tbody>
        </table>
      )}

      {letterhead ? (
        <div className="sign">
          {d.signed ? (
            <div className="stamp">
              <span className="ring">{COMPANY.stampName}</span>
              <span className="word">{!hideJudgement && d.conclusion ? d.conclusion.fitness.split(" – ")[0] : "OHC"}</span>
            </div>
          ) : (
            <span />
          )}
          {d.doctor ? (
            <div className="doc">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {d.doctor.signatureDataUrl && <img src={d.doctor.signatureDataUrl} alt="Signature" className="sigimg" />}
              <b>{d.doctor.name.toUpperCase()}</b>
              {d.doctor.qualification && (
                <>
                  <br />
                  {d.doctor.qualification}
                </>
              )}
              <br />
              REG. NO: {d.doctor.regNo}
              <br />
              {site.companyName.toUpperCase()}
            </div>
          ) : (
            <div className="doc muted">Not yet signed by the Office Doctor</div>
          )}
        </div>
      ) : (
        <div className="sign" />
      )}

      {letterhead ? (
        <footer className="foot">
          <span>☎ {site.phone}</span>
          <span>✉ {site.email}</span>
          <span>🌐 {site.website}</span>
        </footer>
      ) : (
        <div className="blank-foot" />
      )}
      <div className="ohc">For OHC Use Only</div>
    </section>
  );
}

const CSS = `
  @page { size: A4; margin: 0; }
  html, body { margin: 0; background: #e2e8f0; }
  .print-root { font-family: Arial, Helvetica, sans-serif; color: #0f172a; padding: 12px 0 30px; }
  .empty { margin: 40px auto; max-width: 600px; text-align: center; font-size: 14px; color: #475569; }
  .a4 { width: 210mm; min-height: 297mm; margin: 12px auto; background: #fff; padding: 10mm 11mm 8mm 13mm; box-shadow: 0 4px 18px rgba(0,0,0,.15);
        display: flex; flex-direction: column; font-size: 10.5px; position: relative; box-sizing: border-box; page-break-after: always; break-after: page; }
  .draft { position: absolute; top: 120mm; left: 0; right: 0; text-align: center; font-size: 46px; font-weight: 900; color: rgba(220,38,38,.12); transform: rotate(-24deg); pointer-events: none; }
  .lh { display: flex; justify-content: space-between; align-items: center; border-bottom: 3px solid #002642; padding-bottom: 5px; min-height: 30mm; }
  .lh img { height: 27mm; }
  .lh .co { text-align: right; font-size: 11.5px; line-height: 1.5; max-width: 115mm; }
  .lh .co > b:first-child { font-size: 15px; }
  .blank-lh { min-height: 30mm; border-bottom: 3px solid transparent; padding-bottom: 5px; }
  table.g { width: 100%; border-collapse: collapse; margin-top: 5px; }
  table.g td { border: 1px solid #1e293b; padding: 3.5px 6px; vertical-align: top; }
  table.g td.k { font-weight: bold; width: 19%; background: #f8fafc; white-space: nowrap; }
  h2 { text-align: center; font-size: 13px; text-decoration: underline; margin: 7px 0 1px; }
  .two { display: grid; grid-template-columns: 1fr 1fr; margin-top: 5px; border: 1px solid #1e293b; }
  .two > div + div { border-left: 1px solid #1e293b; }
  .one { margin-top: 5px; border: 1px solid #1e293b; }
  .sec { font-weight: bold; text-align: center; background: #f1f5f9; border-bottom: 1px solid #1e293b; padding: 3.5px; }
  .row { display: grid; grid-template-columns: 42% 1fr; border-bottom: 1px solid #cbd5e1; }
  .row:last-child { border-bottom: 0; }
  .row > span { padding: 3px 6px; }
  .row > span:first-child { font-weight: bold; }
  .ab { font-weight: 900; text-decoration: underline; }
  .sign { display: flex; justify-content: space-between; align-items: flex-end; margin-top: auto; padding-top: 8px; min-height: 34mm; }
  .stamp { width: 30mm; height: 30mm; border: 3px double #1d4ed8; border-radius: 50%; display: flex; flex-direction: column; align-items: center; justify-content: center;
           color: #1d4ed8; text-align: center; transform: rotate(-8deg); }
  .stamp .ring { font-size: 7px; font-weight: 900; letter-spacing: .03em; max-width: 24mm; }
  .stamp .word { font-size: 13px; font-weight: 900; margin-top: 3px; }
  .doc { text-align: right; font-size: 11px; line-height: 1.45; }
  .doc .sigimg { display: block; margin-left: auto; height: 14mm; max-width: 55mm; object-fit: contain; }
  .muted { color: #64748b; font-style: italic; }
  .foot { border-top: 3px solid #002642; margin-top: 5px; padding-top: 4px; display: flex; justify-content: space-between; font-size: 11px; }
  .blank-foot { min-height: 8mm; margin-top: 5px; }
  .ohc { position: absolute; left: 4mm; bottom: 45mm; transform: rotate(-90deg); transform-origin: left bottom; font-size: 9px; color: #94a3b8; }
  @media print {
    html, body { background: #fff; }
    .print-root { padding: 0; }
    .no-print { display: none !important; }
    .a4 { margin: 0; box-shadow: none; }
  }
  @media screen and (max-width: 860px) {
    .a4 { transform: scale(.46); transform-origin: top center; margin-bottom: calc(-297mm * .54); }
  }
`;
