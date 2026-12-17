// src/app/print/summary/page.tsx
// A4 Medical Examination Report (summary) — one patient or a whole camp, ready to print.
// Query: ?camp=<id>&ids=<id,id> (optional) &lh=1|0 (letterhead) &signed=1|0 (signed only)
// "Letterhead OFF" = pre-printed paper: letterhead, signature and stamp left off, space kept blank.
import { AuthError, assertCampAccess, getCurrentUser, requireUser } from "@/lib/authz";
import { cookies } from "next/headers";
import { PRINT_PASS_COOKIE, verifyPrintPass } from "@/lib/print-pass";
import { writeAudit } from "@/lib/audit";
import { PRINT_ROLES, isClientScoped } from "@/lib/policy";
import { buildSummaries, type SummaryData, type SummaryRow } from "@/lib/summary-report";
import { COMPANY } from "@/lib/company";
import { loadSiteSettings, stampImageDataUrl, type SiteSettings } from "@/lib/site-settings";
import { DoctorBlock, RoundStamp, SIGNATURE_BLOCK_CSS, type StampConfig } from "@/components/print/SignatureBlock";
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
  let site: SiteSettings | null = null;
  let stamp: StampConfig = { mode: "none", text: "", imageDataUrl: null };
  try {
    // The server's own print pass (client report link): that camp, signed reports only, no login.
    const passCamp = (await getCurrentUser()) ? null : await verifyPrintPass((await cookies()).get(PRINT_PASS_COOKIE)?.value);
    if (passCamp) {
      if (!campId || campId !== passCamp) throw new AuthError("FORBIDDEN", "This print pass is for another camp.");
      data = await buildSummaries(campId, { employeeIds: ids.length ? ids : undefined, signedOnly: true });
      site = await loadSiteSettings();
      stamp = { mode: site.stampMode, text: site.stampText, imageDataUrl: await stampImageDataUrl(site) };
      signedOnly = true;
      return renderSummaries(data, letterhead, signedOnly, site, stamp);
    }
    const user = await requireUser(PRINT_ROLES);
    if (!campId) throw new AuthError("FORBIDDEN", "Choose a camp to print.");
    await assertCampAccess(user, campId);
    if (isClientScoped(user.role)) signedOnly = true; // clients only ever get signed reports
    data = await buildSummaries(campId, { employeeIds: ids.length ? ids : undefined, signedOnly });
    site = await loadSiteSettings();
    stamp = { mode: site.stampMode, text: site.stampText, imageDataUrl: await stampImageDataUrl(site) };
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

  return renderSummaries(data, letterhead, signedOnly, site!, stamp);
}

function renderSummaries(data: SummaryData[], letterhead: boolean, signedOnly: boolean, site: SiteSettings, stamp: StampConfig) {
  return (
    <div className="print-root">
      <style>{CSS + SIGNATURE_BLOCK_CSS}</style>
      <PrintToolbar count={data.length} letterhead={letterhead} signedOnly={signedOnly} unsigned={data.filter((d) => !d.signed).length} />
      {data.length === 0 && <div className="empty">No reports to print{signedOnly ? " (no signed reports yet)" : ""}.</div>}
      {data.map((d) => (
        <SummaryPage key={d.employeeId} d={blankNotDone(d)} letterhead={letterhead} site={site} stamp={stamp} />
      ))}
      <script dangerouslySetInnerHTML={{ __html: FIT_SCRIPT }} />
    </div>
  );
}

/** Owner 17-12-2026: a test that was not done (or whose report is still pending) prints as a BLANK – only the
 *  person's own tests are listed at all (dynamic summary). */
const NOT_DONE = /^(not done|report pending|–|-)$/i;
function blankNotDone(d: SummaryData): SummaryData {
  const blank = <T extends { value: string; abnormal?: boolean }>(r: T): T => (NOT_DONE.test(String(r.value ?? "").trim()) ? { ...r, value: "", abnormal: false } : r);
  return {
    ...d,
    diagnostics: d.diagnostics.map(blank),
    desks: d.desks.map(blank),
    lab: d.lab ? d.lab.map(blank) : d.lab,
  };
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

function SummaryPage({ d, letterhead, site, stamp }: { d: SummaryData; letterhead: boolean; site: SiteSettings; stamp: StampConfig }) {
  const names: SummaryRow[] = [
    ...(d.clientName !== null ? [{ label: "Client Name", value: d.clientName }] : []),
    ...(d.agencyName !== null ? [{ label: "Agency / Contractor", value: d.agencyName }] : []),
  ];
  const left = [...d.vitals, ...(d.vision ?? [])];
  const diagRows = [...(d.urine ? [{ label: "Urine R/M", value: d.urine, abnormal: d.urine !== "Normal" }] : []), ...d.diagnostics];
  return (
    <section className="a4">
      {!d.signed && <div className="draft">DRAFT – NOT SIGNED</div>}
      <div className="a4in">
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

      <h2>{d.texts.summaryTitle}</h2>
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
          {d.signed ? <RoundStamp stamp={stamp} word={d.stampWord} size="a4" /> : <span />}
          <DoctorBlock doctor={d.doctor} company={site.companyName} size="a4" />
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
      </div>
      <div className="ohc">{d.texts.ohcNote}</div>
    </section>
  );
}

/** One A4 page per person: content shrinks evenly (CSS zoom, down to 75 %). If it still cannot fit, the report is
 *  split onto TWO A4 pages, both with the letterhead (or its blank space): page 1 keeps the employee details and
 *  whatever else fits, page 2 continues with the rest, then signature and footer. Text is never cut off. */
const FIT_SCRIPT = `(function(){
  var MIN = 0.75; // smallest comfortable size (about 8 px text); below this the report goes onto two pages
  function availOf(page){ var cs = getComputedStyle(page); return page.getBoundingClientRect().height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom); }
  function reset(inner){ inner.style.zoom = ''; inner.style.width = ''; inner.style.minHeight = '0'; }
  /** Shrinks the page content until it fits; true when it fits. */
  function shrink(page, min){
    var inner = page.querySelector('.a4in'); if(!inner) return true;
    reset(inner);
    var avail = availOf(page);
    var h = inner.getBoundingClientRect().height;
    if (h <= avail + 1) { inner.style.minHeight = ''; return true; }
    var z = Math.max(min, avail / h - 0.005);
    for (var i = 0; i < 6; i++) {
      inner.style.zoom = String(z); inner.style.width = (100 / z) + '%';
      var hz = inner.getBoundingClientRect().height;
      if (hz <= avail + 1) { inner.style.minHeight = Math.floor(avail / z) + 'px'; return true; }
      if (z <= min) break;
      z = Math.max(min, z * (avail / hz) - 0.005);
    }
    reset(inner); inner.style.minHeight = '';
    return false;
  }
  function split(page){
    var inner = page.querySelector('.a4in');
    var kids = Array.prototype.slice.call(inner.children);
    if (kids.length < 6) return false;
    var header = kids[0], foot = kids[kids.length - 1], sign = kids[kids.length - 2];
    var middle = kids.slice(1, kids.length - 2);           // dates, title, employee details, history, …
    var KEEP = 3;                                           // dates + title + employee details stay on page 1
    var p2 = document.createElement('section'); p2.className = 'a4 a4-cont';
    var draft = page.querySelector('.draft'); if (draft) p2.appendChild(draft.cloneNode(true));
    var in2 = document.createElement('div'); in2.className = 'a4in'; p2.appendChild(in2);
    in2.appendChild(header.cloneNode(true));
    page.parentNode.insertBefore(p2, page.nextSibling);
    var footCopy = foot.cloneNode(true);
    inner.appendChild(footCopy);                            // page 1 keeps a footer too
    in2.appendChild(sign); in2.appendChild(foot);           // signature + footer go to the end of page 2
    var avail = availOf(page);
    reset(inner);
    var moved = 0;
    for (var i = middle.length - 1; i >= KEEP; i--) {
      if (inner.getBoundingClientRect().height <= avail + 1) break;
      in2.insertBefore(middle[i], in2.children[1]);         // after the letterhead of page 2, in order
      moved++;
    }
    page.setAttribute('data-split', '1');
    if (!shrink(page, MIN)) { page.style.height = 'auto'; page.style.overflow = 'visible'; page.classList.add('a4-long'); }
    if (!shrink(p2, MIN)) { p2.style.height = 'auto'; p2.style.overflow = 'visible'; p2.classList.add('a4-long'); }
    return moved > 0;
  }
  function fitPage(page){
    if (page.getAttribute('data-split') === '1' || page.classList.contains('a4-cont')) return;
    if (!shrink(page, MIN)) split(page);
  }
  function fit(){ document.querySelectorAll('.a4').forEach(fitPage); }
  fit();
  window.addEventListener('load', fit);
  window.addEventListener('beforeprint', fit);
})();`;

const CSS = `
  @page { size: A4; margin: 0; }
  html, body { margin: 0; background: #e2e8f0; }
  .print-root { font-family: Arial, Helvetica, sans-serif; color: #0f172a; padding: 12px 0 30px; }
  .empty { margin: 40px auto; max-width: 600px; text-align: center; font-size: 14px; color: #475569; }
  .a4 { width: 210mm; height: 297mm; overflow: hidden; margin: 12px auto; background: #fff; padding: 10mm 11mm 8mm 13mm; box-shadow: 0 4px 18px rgba(0,0,0,.15);
        font-size: 10.5px; position: relative; box-sizing: border-box; page-break-after: always; break-after: page; }
  /* owner 17-12-2026: one page always – fitSummaryPages() shrinks this block evenly when it is taller than the page */
  .a4in { display: flex; flex-direction: column; min-height: 100%; width: 100%; }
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
    .a4 { margin: 0; box-shadow: none; height: 296.5mm; }
    /* one page per person: no extra blank page after the last one (rounding / forced break) */
    .a4:last-of-type { page-break-after: auto; break-after: auto; }
  }
  @media screen and (max-width: 860px) {
    .a4 { transform: scale(.46); transform-origin: top center; margin-bottom: calc(-297mm * .54); }
  }
`;
