// src/lib/checkin-slip.ts
// Reception check-in slip (owner 07-12-2026): printed on a thermal printer (80 mm or 58 mm) when the UHID is made.
// Shows who the person is, the desks they must visit (their own tests), the phlebotomy tests and an empty box
// for the lab kit sticker. Super Admin switches each part on/off per client (clients.slip_settings).
// Pure helpers only (used by the server action, the print screen and the tests). No database, no browser.
import { COMPANY } from "@/lib/company";

export interface SlipSettings {
  /** Paper width of the thermal printer. */
  paper: "80" | "58";
  /** Owner 09-12-2026: thermal slip printing in use for this client (off = no automatic printing; the Print button
   *  still works on any printer). A camp coordinator may switch it per camp (camp setting wins). */
  enabled: boolean;
  /** Print dialog opens by itself right after check-in (a Reprint button is always there). */
  autoPrint: boolean;
  /** Owner 10-12-2026: print straight to the printer, no print dialog (Android: RawBT app; laptop/PC: the
   *  "Vyora Reception (direct print)" shortcut, which starts Chrome with direct printing). */
  directPrint: boolean;
  showCompany: boolean;
  showBodyMeasures: boolean;
  showBarcode: boolean;
  showDesks: boolean;
  showTickBoxes: boolean;
  showTests: boolean;
  showKitBox: boolean;
}

export const DEFAULT_SLIP_SETTINGS: SlipSettings = {
  paper: "80",
  enabled: true,
  autoPrint: true,
  directPrint: false,
  showCompany: true,
  showBodyMeasures: true,
  showBarcode: true,
  showDesks: true,
  showTickBoxes: true,
  showTests: true,
  showKitBox: true,
};

export const SLIP_SETTING_LABELS: Record<Exclude<keyof SlipSettings, "paper">, string> = {
  enabled: "Thermal printer in use for this client (off = no automatic slip printing)",
  autoPrint: "Print automatically after check-in",
  directPrint: "Print directly – no print dialog (phone: Vyora Print app for Bluetooth, USB printer, or RawBT · laptop/PC: “Vyora Reception (direct print)” shortcut)",
  showCompany: "Company name (only if not hidden on reports)",
  showBodyMeasures: "Height / weight / BMI",
  showBarcode: "UHID barcode",
  showDesks: "Desks to visit",
  showTickBoxes: "Tick box per desk",
  showTests: "Phlebotomy tests",
  showKitBox: "Box to paste the lab kit sticker",
};

/** Stored value (any shape, maybe from an older version) → complete settings. */
export function normalizeSlipSettings(stored: unknown): SlipSettings {
  const s = (stored && typeof stored === "object" ? stored : {}) as Record<string, unknown>;
  const out: SlipSettings = { ...DEFAULT_SLIP_SETTINGS };
  out.paper = s.paper === "58" ? "58" : "80";
  for (const k of Object.keys(SLIP_SETTING_LABELS) as (keyof typeof SLIP_SETTING_LABELS)[]) {
    if (typeof s[k] === "boolean") out[k] = s[k] as boolean;
  }
  return out;
}

/** Per-camp switch set by the Camp Coordinator (camp snapshot): "client" = follow the client setting. */
export type CampSlipMode = "client" | "on" | "off";
export function effectiveSlipSettings(client: SlipSettings, campMode: CampSlipMode | null | undefined): SlipSettings {
  const enabled = campMode === "on" ? true : campMode === "off" ? false : client.enabled;
  return { ...client, enabled, autoPrint: enabled && client.autoPrint, directPrint: enabled && client.directPrint };
}

// ---------------------------------------------------------------- desks to visit
/** Desks that are not "visited" after reception: done at reception, or after the camp. */
const NOT_ON_SLIP = new Set(["REGISTRATION", "VITALS_ANTHROPOMETRY", "PATHOLOGY_LAB", "OFFICE_DOCTOR_REVIEW", "DOCTOR_EXAMINATION"]);
/** The usual walking order through a camp; desks added in settings go before the field doctor. */
const ORDER = ["NURSING_STATION", "VISION_SCREENING", "PHLEBOTOMY", "CHEST_XRAY", "ECG", "SPIROMETRY_PFT", "AUDIOMETRY"];

export interface SlipDeskRow {
  station: string;
  arrivalStatus: string;
}

/**
 * The desks this person must visit, in walking order. Desks marked not applicable / skipped, post-camp desks and
 * desks added in settings that are done before or after the camp (timing PRE / POST) are left out.
 */
export function slipDesks(rows: SlipDeskRow[], label: (station: string) => string, timingOf: (station: string) => string | null = () => null): { station: string; label: string; done: boolean }[] {
  const seen = new Set<string>();
  const list = rows.filter((r) => {
    if (seen.has(r.station)) return false;
    seen.add(r.station);
    if (NOT_ON_SLIP.has(r.station)) return false;
    if (r.arrivalStatus === "NA" || r.arrivalStatus === "SKIPPED") return false;
    const t = timingOf(r.station);
    return !(t === "PRE" || t === "POST");
  });
  const rank = (s: string) => (s === "FIELD_DOCTOR_EXAM" ? 1000 : ORDER.includes(s) ? ORDER.indexOf(s) : 500);
  return list
    .sort((a, b) => rank(a.station) - rank(b.station) || a.station.localeCompare(b.station))
    .map((r) => ({ station: r.station, label: label(r.station), done: r.arrivalStatus === "COMPLETED" }));
}

// ---------------------------------------------------------------- phlebotomy tests
export interface SlipTestService {
  name: string;
  station: string | null;
  subCategory?: string | null;
}

/** Laboratory tests of this person, grouped by sample: blood, urine, other (stool …). */
export function slipTests(list: SlipTestService[]): { blood: string[]; urine: string[]; other: string[] } {
  const out = { blood: [] as string[], urine: [] as string[], other: [] as string[] };
  for (const s of list) {
    if (s.station !== "PATHOLOGY_LAB") continue;
    const what = `${s.subCategory ?? ""} ${s.name}`;
    const bucket = /urine/i.test(what) ? out.urine : /stool|sputum|swab|semen/i.test(what) ? out.other : out.blood;
    if (!bucket.includes(s.name)) bucket.push(s.name);
  }
  return out;
}

// ---------------------------------------------------------------- Code 128 barcode (set B), drawn as SVG
// Bar/space widths for symbols 0..106 (106 = stop, 7 elements). Standard table.
const C128 = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
  "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
  "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
  "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
  "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
  "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
  "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
  "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
  "114131", "311141", "411131", "211412", "211214", "211232", "2331112",
];
const START_B = 104;
const STOP = 106;

/** Code 128-B modules for printable ASCII text (32..126): "1" = bar, "0" = space, with 10-module quiet zones. */
export function code128Modules(text: string): string {
  const chars = Array.from(String(text));
  if (!chars.length) throw new Error("Nothing to encode.");
  const codes = chars.map((ch) => {
    const c = ch.charCodeAt(0);
    if (c < 32 || c > 126) throw new Error(`Cannot put "${ch}" in a barcode.`);
    return c - 32;
  });
  let sum = START_B;
  codes.forEach((v, i) => (sum += v * (i + 1)));
  const symbols = [START_B, ...codes, sum % 103, STOP];
  let bits = "0".repeat(10);
  for (const s of symbols) {
    const w = C128[s];
    for (let i = 0; i < w.length; i++) bits += (i % 2 === 0 ? "1" : "0").repeat(Number(w[i]));
  }
  return bits + "0".repeat(10);
}

/** SVG markup of a Code 128 barcode (crisp on thermal printers: whole-module rectangles, no anti-aliasing). */
export function code128Svg(text: string, opts: { height?: number; module?: number } = {}): string {
  const bits = code128Modules(text);
  const m = opts.module ?? 2;
  const h = opts.height ?? 48;
  let rects = "";
  for (let i = 0; i < bits.length; ) {
    if (bits[i] === "1") {
      let j = i;
      while (j < bits.length && bits[j] === "1") j++;
      rects += `<rect x="${i * m}" y="0" width="${(j - i) * m}" height="${h}"/>`;
      i = j;
    } else i++;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${bits.length * m} ${h}" width="100%" height="${h}" preserveAspectRatio="none" shape-rendering="crispEdges" fill="#000">${rects}</svg>`;
}

// ---------------------------------------------------------------- the printed slip (HTML for the print window)
export interface SlipData {
  uhid: string;
  empCode: string;
  fullName: string;
  gender: string | null;
  age: number | null;
  department: string | null;
  heightCm: string | null;
  weightKg: string | null;
  bmi: string | null;
  company: string | null;
  agency: string | null;
  campName: string;
  checkedInAt: string | null;
  desks: { station: string; label: string; done: boolean }[];
  tests: { blood: string[]; urine: string[]; other: string[] };
}

const esc = (v: unknown) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

/** dd-mm-yyyy hh:mm in India time. */
export function slipTime(iso: string | null | undefined): string {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return "";
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })
      .formatToParts(d)
      .map((x) => [x.type, x.value])
  );
  return `${p.day}-${p.month}-${p.year} ${p.hour}:${p.minute}`;
}

/** A complete HTML page for one slip, sized for the thermal paper (printable 72 mm on 80 mm paper, 48 mm on 58 mm). */
export function slipHtml(s: SlipData, settings: SlipSettings): string {
  const narrow = settings.paper === "58";
  const width = narrow ? 48 : 72;
  const who = [s.gender ? s.gender.charAt(0).toUpperCase() : "", s.age ? `${s.age} y` : ""].filter(Boolean).join(" · ");
  const body = settings.showBodyMeasures && (s.heightCm || s.weightKg)
    ? `<div class="row">H ${esc(s.heightCm || "-")} cm · W ${esc(s.weightKg || "-")} kg${s.bmi ? ` · BMI ${esc(s.bmi)}` : ""}</div>`
    : "";
  const desks = settings.showDesks && s.desks.length
    ? `<div class="sec">VISIT THESE DESKS</div>${s.desks
        .map((d) => `<div class="desk">${settings.showTickBoxes ? `<span class="box">${d.done ? "&#10003;" : ""}</span>` : "&bull; "}${esc(d.label)}</div>`)
        .join("")}`
    : "";
  const t = s.tests;
  const testLines = [["Blood", t.blood], ["Urine", t.urine], ["Other", t.other]]
    .filter(([, l]) => (l as string[]).length)
    .map(([k, l]) => `<div class="test"><b>${k}:</b> ${(l as string[]).map(esc).join(", ")}</div>`)
    .join("");
  const tests = settings.showTests && testLines ? `<div class="sec">PHLEBOTOMY TESTS</div>${testLines}` : "";
  const kit = settings.showKitBox && (t.blood.length || t.urine.length || t.other.length)
    ? `<div class="kit"><span>Stick barcode here</span></div>`
    : "";
  let barcode = "";
  if (settings.showBarcode) {
    try {
      barcode = `<div class="bar">${code128Svg(s.uhid, { height: narrow ? 40 : 46 })}</div>`;
    } catch {
      barcode = "";
    }
  }
  const company = settings.showCompany && (s.company || s.agency)
    ? `<div class="sub">${esc([s.company, s.agency].filter(Boolean).join(" · "))}</div>`
    : "";
  return `<!doctype html><html><head><meta charset="utf-8"><title>Slip ${esc(s.uhid)}</title><style>
@page { size: ${narrow ? 58 : 80}mm auto; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; color: #000; }
body { width: ${width}mm; margin: 0 auto; padding: 2mm 0 4mm; font: 600 ${narrow ? 10.5 : 12}px/1.3 Arial, Helvetica, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.c { text-align: center; }
.title { font-size: ${narrow ? 12 : 14}px; font-weight: 800; letter-spacing: .5px; }
.sub { text-align: center; font-size: ${narrow ? 10 : 11}px; }
.uhid { text-align: center; font: 800 ${narrow ? 14 : 17}px/1.2 "Courier New", monospace; margin-top: 1mm; }
.name { text-align: center; font-size: ${narrow ? 12 : 14}px; font-weight: 800; margin-top: 1mm; text-transform: uppercase; word-break: break-word; }
.row { text-align: center; }
.bar { margin: 2mm ${narrow ? 0 : 3}mm 0; }
.bar svg { display: block; }
hr { border: 0; border-top: 1px dashed #000; margin: 2mm 0; }
.sec { font-weight: 800; font-size: ${narrow ? 10.5 : 12}px; margin: 2mm 0 1mm; border-bottom: 1px solid #000; }
.desk { padding: .6mm 0; font-size: ${narrow ? 11 : 13}px; }
.box { display: inline-block; width: ${narrow ? 3.2 : 3.8}mm; height: ${narrow ? 3.2 : 3.8}mm; border: 1.5px solid #000; margin-right: 2mm; vertical-align: -0.6mm; text-align: center; line-height: ${narrow ? 3 : 3.6}mm; font-size: 10px; }
.test { word-break: break-word; }
.kit { height: 28mm; border: 2px solid #000; margin-top: 2mm; display: flex; align-items: flex-start; justify-content: center; }
.kit span { font-size: 10px; font-weight: 700; margin-top: 1mm; }
.foot { text-align: center; font-size: 9px; margin-top: 2mm; }
</style></head><body>
<div class="c" style="font-weight:800;font-size:12px">${esc(COMPANY.name.toUpperCase())}</div>
<div class="title c">CHECK-IN SLIP</div>
<div class="sub">${esc(s.campName)}</div>
${company}
<div class="sub">${esc(slipTime(s.checkedInAt))}</div>
${barcode}
<div class="uhid">${esc(s.uhid)}</div>
<div class="name">${esc(s.fullName)}</div>
<div class="row">Emp ${esc(s.empCode)}${who ? ` · ${esc(who)}` : ""}</div>
${s.department ? `<div class="row">${esc(s.department)}</div>` : ""}
${body}
${desks || tests || kit ? "<hr>" : ""}
${desks}
${tests}
${kit}
<div class="foot">Keep this slip with you at every desk.</div>
</body></html>`;
}
