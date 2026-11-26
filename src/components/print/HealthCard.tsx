// src/components/print/HealthCard.tsx
// The PVC health card (I-card), exactly as the owner's reference (CR80: 85.60 x 53.98 mm).
// Band 2 is built from the tests in the client's package — every test individually with its
// result, abnormal first; text shrinks when the package is big. Band 3 always sits at the bottom.
import type { SummaryData } from "@/lib/summary-report";
import { COMPANY } from "@/lib/company";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const cardDate = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return `${String(d).padStart(2, "0")} ${MONTHS[m - 1]} ${y}`;
};

function Header({ title, big }: { title: React.ReactNode; big?: boolean }) {
  return (
    <div className="hc-hd">
      <div className="hc-hd-l">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={COMPANY.logo} alt="" />
        <div className="hc-brand">
          <span className="hc-brand-name">{"Vyora"}</span>
          <span className="hc-brand-sub">{"/ Healthcare"}</span>
        </div>
      </div>
      <div className={`hc-hd-r ${big ? "hc-hd-r-big" : ""}`}>{title}</div>
    </div>
  );
}

export function CardFront({ d, qrDataUrl }: { d: SummaryData; qrDataUrl: string | null }) {
  const c = d.card;
  const rows: [React.ReactNode, string][] = [
    ["EMP ID", c.empCode],
    ["NAME", c.name],
    ["AGE / SEX", c.ageSex],
    ...(d.agencyName !== null ? ([["AGENCY", d.agencyName.toUpperCase()]] as [string, string][]) : []),
    ...(d.clientName !== null ? ([["CLIENT NAME", d.clientName.toUpperCase()]] as [string, string][]) : []),
    ["BLOOD GROUP", c.bloodGroup],
  ];
  return (
    <div className="hc-card">
      <Header
        title={
          <>
            OCCUPATIONAL HEALTH
            <br />
            MEDICAL EXAMINATION CARD
          </>
        }
      />
      <div className="hc-front">
        <table className="hc-id">
          <tbody>
            {rows.map(([k, v], i) => (
              <tr key={i}>
                <td className="k">{k}</td>
                <td>{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="hc-dates">
          <div className="hc-dbox">
            <div className="t">MEDICAL EXAMINATION DATE</div>
            <div className="v">{cardDate(d.examinationDate)}</div>
          </div>
          <div className="hc-dbox">
            <div className="t">VALID TILL DATE</div>
            <div className="v">{cardDate(d.validTill)}</div>
          </div>
          {/* QR to the website (link set by Super Admin in Card & Report Settings) */}
          {qrDataUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={qrDataUrl} alt="QR" className="hc-qr" />
          )}
        </div>
      </div>
      <table className="hc-vit">
        <thead>
          <tr>
            <th>HT <small>(cm)</small></th>
            <th>WT <small>(kg)</small></th>
            <th>BMI</th>
            <th>PULSE <small>(bpm)</small></th>
            <th>SpO₂ <small>(%)</small></th>
            <th>BP <small>(mmHg)</small></th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>{c.vitals.ht}</td>
            <td>{c.vitals.wt}</td>
            <td>{c.vitals.bmi}</td>
            <td>{c.vitals.pulse}</td>
            <td>{c.vitals.spo2}</td>
            <td>{c.vitals.bp}</td>
          </tr>
        </tbody>
      </table>
      <div className="hc-ft" />
      {!d.signed && <div className="hc-draft">DRAFT</div>}
    </div>
  );
}

export function CardBack({ d }: { d: SummaryData }) {
  const c = d.card;
  const cells = c.cells.length ? c.cells : [{ label: "Tests", value: "None in package" }];
  // Fill the last row so every cell has its border.
  const rows: (typeof cells)[] = [];
  for (let i = 0; i < cells.length; i += 4) rows.push(cells.slice(i, i + 4));
  const n = cells.length;
  const size = n <= 8 ? "s8" : n <= 12 ? "s12" : n <= 16 ? "s16" : n <= 20 ? "s20" : "s24";
  return (
    <div className="hc-card">
      <Header title="MEDICAL EXAMINATION DETAILS" big />
      <div className="hc-back">
        <div className="hc-band">
          <div className="t">BAND 1 : VISION &amp; SYSTEMIC</div>
          {c.vision && (
            <div className="c">
              <b>Vision :</b> {c.vision}
            </div>
          )}
          <div className="c">
            <b>Systemic :</b> {c.systemic}
          </div>
        </div>
        <div className="hc-band hc-band-grow">
          <div className="t">BAND 2 : LAB &amp; DIAGNOSTIC VALUES</div>
          <table className={`hc-grid ${size}`}>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  {[0, 1, 2, 3].map((j) => {
                    const cell = r[j];
                    return (
                      <td key={j}>
                        {cell ? (
                          <>
                            <b>{cell.label} :</b> <span className={cell.abnormal ? "ab" : ""}>{cell.value}{cell.abnormal ? "*" : ""}</span>
                          </>
                        ) : (
                          " "
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="hc-band hc-band-bottom">
          <div className="t">BAND 3 : {c.remarks !== null ? "REMARKS & " : ""}DOCTOR</div>
          <div className={`hc-rm ${c.remarks === null ? "hc-rm-nor" : ""}`}>
            {c.remarks !== null && (
              <div className="txt">
                <span>
                  <b>Remarks :</b> {c.remarks}
                </span>
              </div>
            )}
            <div className="hc-stamp">
              <span>{COMPANY.stampName}</span>
            </div>
            <div className="hc-doc">
              {d.doctor?.signatureDataUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={d.doctor.signatureDataUrl} alt="" className="sig" />
              ) : (
                <div className="sig-space" />
              )}
              {d.doctor ? (
                <>
                  <b>{d.doctor.name}</b>
                  {d.doctor.qualification ? <div>({d.doctor.qualification})</div> : null}
                  <div>Reg: {d.doctor.regNo}</div>
                </>
              ) : (
                <i>Not signed yet</i>
              )}
            </div>
          </div>
        </div>
      </div>
      <div className="hc-ft" />
    </div>
  );
}

/** Card styles in real units (mm / pt) so the printed card is exactly CR80. */
export const CARD_CSS = `
  .hc-card { width: 85.6mm; height: 53.98mm; background: #fff; border-radius: 3.2mm; overflow: hidden; display: flex; flex-direction: column;
             position: relative; font-family: "Segoe UI", Arial, sans-serif; color: #0f172a; box-sizing: border-box; }
  .hc-card * { box-sizing: border-box; }
  .hc-hd { display: flex; height: 9.6mm; flex-shrink: 0; }
  .hc-hd-l { background: #0b2e4f; width: 42%; display: flex; align-items: center; justify-content: center; gap: 1.4mm; color: #fff;
             clip-path: polygon(0 0, 100% 0, 90% 100%, 0 100%); padding-right: 6%; }
  .hc-hd-l img { height: 7.6mm; width: 7.6mm; border-radius: 50%; background: #fff; padding: .25mm; object-fit: contain; }
  .hc-brand { display: flex; flex-direction: column; color: #fff; font-style: italic; line-height: 1; }
  .hc-brand-name { display: block; font-weight: 900; font-size: 12pt; color: #fff; letter-spacing: .01em; }
  .hc-brand-sub { display: block; font-weight: 600; font-size: 5.2pt; color: #fff; margin-top: .3mm; padding-left: 3mm; }
  .hc-hd-r { flex: 1; background: #0e8f8a; margin-left: -5%; display: flex; align-items: center; padding-left: 9%; color: #fff;
             font-weight: 900; font-size: 6.6pt; line-height: 1.2; }
  .hc-hd-r-big { font-size: 7.6pt; }
  .hc-ft { height: 2.6mm; margin-top: auto; flex-shrink: 0;
           background: linear-gradient(100deg, #0b2e4f 0 78%, #fff 78% 79%, #0e8f8a 79% 81%, #fff 81% 82%, #0e8f8a 82%); }
  .hc-front { flex: 1; display: grid; grid-template-columns: 63% 1fr; gap: 1.5mm; padding: 1.3mm 2.2mm 0; min-height: 0; }
  table.hc-id { width: 100%; height: 100%; border-collapse: collapse; font-size: 6.6pt; }
  table.hc-id td { border: .25mm solid #1e3a5f; padding: 0 1.2mm; line-height: 1.15; vertical-align: middle; }
  table.hc-id td.k { background: #dbe9f4; font-weight: 800; width: 46%; white-space: nowrap; }
  .hc-dates { display: flex; flex-direction: column; gap: .9mm; justify-content: space-between; align-items: stretch; }
  .hc-qr { width: 9.5mm; height: 9.5mm; align-self: center; image-rendering: pixelated; }
  .hc-dbox { border: .25mm solid #1e3a5f; border-radius: .8mm; overflow: hidden; text-align: center; }
  .hc-dbox .t { background: #0b2e4f; color: #fff; font-weight: 800; font-size: 4.4pt; padding: .3mm .3mm; }
  .hc-dbox .v { font-weight: 900; font-size: 7pt; padding: .3mm .3mm; }
  table.hc-vit { margin: 1.3mm 2.2mm 1.1mm; width: calc(100% - 4.4mm); border-collapse: collapse; table-layout: fixed; flex-shrink: 0; }
  table.hc-vit th { background: #0e8f8a; color: #fff; font-weight: 800; font-size: 5pt; padding: .35mm .2mm; border: .25mm solid #1e3a5f; }
  table.hc-vit th small { font-weight: 600; font-size: 3.9pt; }
  table.hc-vit td { text-align: center; font-size: 6.8pt; font-weight: 600; padding: .35mm .2mm; border: .25mm solid #1e3a5f; }
  .hc-back { flex: 1; padding: 1.1mm 2.2mm .9mm; display: flex; flex-direction: column; gap: .9mm; min-height: 0; }
  .hc-band { border: .25mm solid #1e3a5f; border-radius: .8mm; overflow: hidden; flex-shrink: 0; }
  .hc-band .t { background: #0b2e4f; color: #fff; font-weight: 900; font-size: 5.3pt; padding: .2mm 1.4mm; letter-spacing: .02em; }
  .hc-band .c { padding: .25mm 1.6mm; font-size: 6pt; line-height: 1.35; border-top: .25mm solid #1e3a5f; }
  .hc-band .t + .c { border-top: 0; }
  .hc-band-grow { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; }
  .hc-band-bottom { margin-top: auto; }
  table.hc-grid { width: 100%; border-collapse: collapse; table-layout: fixed; }
  table.hc-grid td { border-top: .25mm solid #1e3a5f; border-left: .25mm solid #1e3a5f; padding: .15mm 1.1mm; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  table.hc-grid tr:first-child td { border-top: 0; }
  table.hc-grid td:first-child { border-left: 0; }
  table.hc-grid.s8 td { font-size: 6.4pt; line-height: 1.45; }
  table.hc-grid.s12 td { font-size: 5.6pt; line-height: 1.35; }
  table.hc-grid.s16 td { font-size: 5pt; line-height: 1.3; }
  table.hc-grid.s20 td { font-size: 4.5pt; line-height: 1.25; }
  table.hc-grid.s24 td { font-size: 4pt; line-height: 1.2; }
  table.hc-grid .ab { font-weight: 900; }
  .hc-rm { display: grid; grid-template-columns: 1fr auto auto; align-items: center; gap: 1.4mm; padding: .5mm 1.6mm; min-height: 9.5mm; }
  .hc-rm-nor { grid-template-columns: 1fr auto; justify-items: end; }
  .hc-rm-nor .hc-stamp { justify-self: end; }
  .hc-rm .txt { font-size: 6pt; border-right: .35mm solid #334155; padding-right: 1.4mm; align-self: stretch; display: flex; align-items: center; }
  .hc-stamp { width: 8.4mm; height: 8.4mm; border-radius: 50%; border: .3mm dashed #1d3fbf; color: #1d3fbf; display: flex; align-items: center;
              justify-content: center; text-align: center; font-size: 2.6pt; font-weight: 800; padding: .6mm; line-height: 1.1; }
  .hc-doc { text-align: center; font-size: 4.8pt; line-height: 1.2; min-width: 20mm; }
  .hc-doc .sig { height: 4mm; max-width: 18mm; object-fit: contain; display: block; margin: 0 auto; }
  .hc-doc .sig-space { height: 4mm; }
  .hc-draft { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-size: 22pt; font-weight: 900;
              color: rgba(220,38,38,.14); transform: rotate(-18deg); pointer-events: none; }
`;
