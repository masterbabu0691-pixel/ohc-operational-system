// src/app/print/card/page.tsx
// Health cards (I-card) — one patient or a whole camp. Staff choose the layout each time:
//   layout=a4     A4 sheet, 10 cards per sheet with cut marks (fronts sheet, then mirrored backs sheet)
//   layout=cr80   direct CR80 card printer: one card per page (front page, then back page)
//   layout=epson  Epson L8050 PVC tray: same 10-up sheet without cut marks; position adjustable
// Query: ?camp=<id>&ids=<id,..>&layout=a4|cr80|epson&signed=1|0&ox&oy&gx&gy (mm, tray calibration)
import QRCode from "qrcode";
import { AuthError, assertCampAccess, requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { PRINT_ROLES, isClientScoped } from "@/lib/policy";
import { buildSummaries, type SummaryData } from "@/lib/summary-report";
import { loadSiteSettings, stampImageDataUrl } from "@/lib/site-settings";
import type { StampConfig } from "@/components/print/SignatureBlock";
import { CARD_CSS, CardBack, CardFront } from "@/components/print/HealthCard";
import { CardPrintToolbar } from "@/components/print/CardPrintToolbar";

export const dynamic = "force-dynamic";

type SP = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const num = (v: string, d: number, min: number, max: number) => {
  const n = Number(v);
  return v !== "" && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d;
};

const CW = 85.6; // mm
const CH = 53.98; // mm
const PER_SHEET = 10; // 2 x 5

export default async function PrintCardPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const campId = one(sp.camp);
  const ids = one(sp.ids).split(",").map((s) => s.trim()).filter(Boolean);
  const layout = (["a4", "cr80", "epson"].includes(one(sp.layout)) ? one(sp.layout) : "a4") as "a4" | "cr80" | "epson";
  let signedOnly = one(sp.signed) === "1";
  // Sheet geometry (mm). Epson tray: adjustable after a test print.
  const gx = num(one(sp.gx), 6, 0, 30);
  const gy = num(one(sp.gy), 2, 0, 30);
  const ox = num(one(sp.ox), 0, -30, 30);
  const oy = num(one(sp.oy), 0, -30, 30);

  let data: SummaryData[] = [];
  let qr: string | null = null;
  let stamp: StampConfig = { mode: "none", text: "", imageDataUrl: null };
  let companyName = "";
  try {
    const user = await requireUser(PRINT_ROLES);
    if (!campId) throw new AuthError("FORBIDDEN", "Choose a camp to print.");
    await assertCampAccess(user, campId);
    if (isClientScoped(user.role)) signedOnly = true;
    data = await buildSummaries(campId, { employeeIds: ids.length ? ids : undefined, signedOnly });
    const site = await loadSiteSettings();
    stamp = { mode: site.stampMode, text: site.stampText, imageDataUrl: await stampImageDataUrl(site) };
    companyName = site.companyName;
    qr = await QRCode.toDataURL(site.qrUrl, { margin: 0, width: 240, errorCorrectionLevel: "M" });
    await writeAudit(user, {
      action: "CARDS_PRINTED",
      entityType: "CAMP",
      entityId: campId,
      newState: { count: data.length, employeeIds: data.map((d) => d.employeeId).slice(0, 500), layout, signedOnly },
    });
  } catch (err) {
    const msg = err instanceof AuthError ? err.message : "Could not prepare the cards.";
    if (!(err instanceof AuthError)) console.error("[print card]", err);
    return <div style={{ padding: 40, fontFamily: "Arial" }}>{msg}</div>;
  }

  const left = (210 - (2 * CW + gx)) / 2 + ox;
  const top = (297 - (5 * CH + 4 * gy)) / 2 + oy;
  const sheets: SummaryData[][] = [];
  for (let i = 0; i < data.length; i += PER_SHEET) sheets.push(data.slice(i, i + PER_SHEET));

  const slot = (i: number, mirrored: boolean) => {
    const row = Math.floor(i / 2);
    let col = i % 2;
    if (mirrored) col = 1 - col; // backs line up when the sheet is turned over (long edge)
    return { left: `${left + col * (CW + gx)}mm`, top: `${top + row * (CH + gy)}mm` };
  };

  return (
    <div className="pc-root">
      <style>{CARD_CSS + SHEET_CSS + (layout === "cr80" ? "@page { size: 85.6mm 53.98mm; margin: 0; }" : "@page { size: A4; margin: 0; }")}</style>
      <CardPrintToolbar count={data.length} layout={layout} signedOnly={signedOnly} unsigned={data.filter((d) => !d.signed).length} ox={ox} oy={oy} gx={gx} gy={gy} />
      {data.length === 0 && <div className="pc-empty">No cards to print{signedOnly ? " (no signed reports yet)" : ""}.</div>}

      {layout === "cr80"
        ? data.map((d) => (
            <div key={d.employeeId}>
              <div className="pc-cr80">
                <CardFront d={d} qrDataUrl={qr} />
              </div>
              <div className="pc-cr80">
                <CardBack d={d} stamp={stamp} companyName={companyName} />
              </div>
            </div>
          ))
        : sheets.map((sheet, si) => (
            <div key={si}>
              <div className="pc-sheet">
                <div className="pc-label no-print">Sheet {si + 1} – FRONTS</div>
                {sheet.map((d, i) => (
                  <div key={d.employeeId} className="pc-slot" style={slot(i, false)}>
                    {layout === "a4" && <CutMarks />}
                    <CardFront d={d} qrDataUrl={qr} />
                  </div>
                ))}
              </div>
              <div className="pc-sheet">
                <div className="pc-label no-print">Sheet {si + 1} – BACKS (print on the reverse side)</div>
                {sheet.map((d, i) => (
                  <div key={d.employeeId} className="pc-slot" style={slot(i, true)}>
                    {layout === "a4" && <CutMarks />}
                    <CardBack d={d} stamp={stamp} companyName={companyName} />
                  </div>
                ))}
              </div>
            </div>
          ))}
    </div>
  );
}

function CutMarks() {
  return (
    <>
      <i className="cm h tl" /> <i className="cm v tl" /> <i className="cm h tr" /> <i className="cm v tr" />
      <i className="cm h bl" /> <i className="cm v bl" /> <i className="cm h br" /> <i className="cm v br" />
    </>
  );
}

const SHEET_CSS = `
  html, body { margin: 0; background: #e2e8f0; }
  .pc-root { padding: 10px 0 30px; font-family: Arial, sans-serif; }
  .pc-empty { margin: 40px auto; text-align: center; color: #475569; }
  .pc-sheet { width: 210mm; height: 297mm; margin: 12px auto; background: #fff; position: relative; box-shadow: 0 4px 18px rgba(0,0,0,.15);
              page-break-after: always; break-after: page; overflow: hidden; }
  .pc-label { position: absolute; top: 2mm; left: 0; right: 0; text-align: center; font-size: 9pt; color: #64748b; }
  .pc-slot { position: absolute; width: 85.6mm; height: 53.98mm; }
  .pc-slot .hc-card { outline: .1mm solid #e2e8f0; }
  .pc-cr80 { width: 85.6mm; height: 53.98mm; margin: 12px auto; background: #fff; box-shadow: 0 4px 18px rgba(0,0,0,.15); page-break-after: always; break-after: page; }
  .pc-cr80 .hc-card { border-radius: 0; }
  .cm { position: absolute; background: #000; }
  .cm.h { height: .15mm; width: 3mm; }
  .cm.v { width: .15mm; height: 3mm; }
  .cm.h.tl { top: 0; left: -4mm; } .cm.v.tl { left: 0; top: -4mm; }
  .cm.h.tr { top: 0; right: -4mm; } .cm.v.tr { right: 0; top: -4mm; }
  .cm.h.bl { bottom: 0; left: -4mm; } .cm.v.bl { left: 0; bottom: -4mm; }
  .cm.h.br { bottom: 0; right: -4mm; } .cm.v.br { right: 0; bottom: -4mm; }
  @media print {
    html, body { background: #fff; }
    .pc-root { padding: 0; }
    .no-print { display: none !important; }
    .pc-sheet, .pc-cr80 { margin: 0; box-shadow: none; }
    .pc-slot .hc-card { outline: 0; }
  }
  @media screen and (max-width: 860px) { .pc-sheet { transform: scale(.45); transform-origin: top center; margin-bottom: calc(-297mm * .55); } }
`;
