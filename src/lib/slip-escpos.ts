// src/lib/slip-escpos.ts
// Check-in slip as ESC/POS printer commands (owner 10-12-2026): for DIRECT printing on Android through the free RawBT
// app – no print dialog. Same content as the HTML slip (checkin-slip.ts slipHtml). Pure: returns bytes.
import { slipTime, type SlipData, type SlipSettings } from "@/lib/checkin-slip";
import { COMPANY } from "@/lib/company";

const ESC = 0x1b, GS = 0x1d, LF = 0x0a;

/** Printer text is plain ASCII: accents dropped, dashes / dots simplified, anything else removed. */
function ascii(s: unknown): string {
  return String(s ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[–—]/g, "-")
    .replace(/[·•]/g, "-")
    .replace(/[^\x20-\x7e]/g, "");
}

/** Printer columns. Owner 16-12-2026: always 32 – a 58 mm printer prints a "80 mm" slip broken (wrapped lines,
 *  split UHID, broken box); 32 columns print cleanly on 58 mm AND 80 mm printers whatever the setting says. */
const COLS = 32;

/** Short desk name for the 2-column desk list ("Nursing Station" → "Nurse", "Chest X-Ray" → "X-Ray"). */
export function shortDesk(label: string): string {
  const t = ascii(label)
    .replace(/\(.*?\)/g, "")
    .replace(/\b(Station|Screening|Exam(ination)?|Desk|Chest|Field|Test|Check)\b/gi, "")
    .replace(/\bNursing\b/i, "Nurse")
    .replace(/\bPhlebotomy\b/i, "Blood")
    .replace(/\bAudiometry\b/i, "Audio")
    .replace(/\bSpirometry\b/i, "PFT")
    .replace(/[_\s]+/g, " ")
    .trim();
  return (t || ascii(label)).slice(0, 12);
}

/** Short test name ("Complete Blood Count (CBC)" → "CBC", "Fasting Blood Sugar" → "FBS", "SGPT (ALT)" → "SGPT"). */
export function shortTest(name: string): string {
  const n = ascii(name).trim();
  const par = n.match(/\(([^)]+)\)/)?.[1]?.trim();
  const before = n.replace(/\(.*?\)/g, "").trim();
  if (par && before.length <= 8) return before;
  if (par && par.length <= 10) return par;
  const words = before.split(/\s+/).filter((w) => w && !/^(&|and|of|for|in)$/i.test(w));
  if (words.length >= 3) return words.map((w) => w[0].toUpperCase()).join("");
  return before.length <= 18 ? before : before.slice(0, 18);
}

/** CODE128 data for ESC/POS (GS k 73): digit runs in set C (half the width) so the UHID fits a 58 mm printer. */
export function code128Data(text: string): number[] {
  const t = ascii(text);
  const out: number[] = [];
  let set = "";
  for (let i = 0; i < t.length; ) {
    const run = t.slice(i).match(/^\d+/)?.[0] ?? "";
    if (run.length >= 4) {
      const even = run.length - (run.length % 2);
      if (set !== "C") {
        out.push(0x7b, 0x43);
        set = "C";
      }
      for (let j = 0; j < even; j += 2) out.push(Number(run.slice(j, j + 2)));
      i += even;
    } else {
      if (set !== "B") {
        out.push(0x7b, 0x42);
        set = "B";
      }
      out.push(t.charCodeAt(i));
      i += 1;
    }
  }
  return out;
}

/** Stands for the tick (√) inside slip text; printed as byte 0xFB of code page PC437 (owner 21-12-2026). */
const TICK = "`";

export function slipEscPos(s: SlipData, settings: SlipSettings): Uint8Array {
  const W = COLS;
  const b: number[] = [];
  const raw = (...x: number[]) => b.push(...x);
  const text = (t: string) => {
    for (const ch of ascii(t)) b.push(ch === TICK ? 0xfb : ch.charCodeAt(0));
  };
  const line = (t = "") => {
    text(ascii(t).slice(0, W));
    raw(LF);
  };
  const align = (n: 0 | 1) => raw(ESC, 0x61, n);
  const bold = (on: boolean) => raw(ESC, 0x45, on ? 1 : 0);
  const tall = (on: boolean) => raw(GS, 0x21, on ? 0x01 : 0x00); // double HEIGHT only – never wider
  const list = (label: string, items: string[]) => {
    // "Lab: CBC, SGPT, FBS" wrapped with a hanging indent
    const pad = " ".repeat(label.length);
    let cur = label;
    items.forEach((it, i) => {
      const add = (cur === label ? "" : ", ") + it;
      if (cur.length + add.length > W) {
        line(cur + (i < items.length ? "," : ""));
        cur = pad + it;
      } else cur += add;
    });
    line(cur);
  };

  raw(ESC, 0x40); // reset
  raw(ESC, 0x74, 0); // character set PC437 (has the tick √)
  raw(ESC, 0x33, 30); // slightly tighter line spacing (default 30–32 dots)
  align(1);
  bold(true);
  line(COMPANY.name.toUpperCase()); // owner 21-12-2026: our company name on every slip
  bold(false);
  line(s.campName);
  // one line only: the agency (contractor) when there is one – most useful at the camp – otherwise the company
  if (settings.showCompany && (s.agency || s.company)) line(String(s.agency || s.company));
  line(slipTime(s.checkedInAt));
  if (settings.showBarcode && s.uhid) {
    const d = code128Data(s.uhid);
    raw(GS, 0x68, 48, GS, 0x77, 2, GS, 0x48, 0, GS, 0x6b, 73, d.length, ...d, LF);
  }
  bold(true);
  tall(true);
  line(s.uhid);
  tall(false);
  line(ascii(s.fullName).toUpperCase());
  bold(false);
  const who = [s.empCode, [s.gender ? s.gender.charAt(0).toUpperCase() : "", s.age ? `${s.age}y` : ""].filter(Boolean).join(" ")].filter(Boolean).join(" | ");
  line(who);
  if (settings.showBodyMeasures && (s.heightCm || s.weightKg)) line(`${s.heightCm || "-"}cm | ${s.weightKg || "-"}kg${s.bmi ? ` | BMI ${s.bmi}` : ""}`);

  align(0);
  const t = s.tests;
  const hasTests = t.blood.length + t.urine.length + t.other.length > 0;
  const desks = settings.showDesks ? s.desks : [];
  if (desks.length || (settings.showTests && hasTests)) line("-".repeat(W));
  if (desks.length) {
    const cell = (d: { label: string; done: boolean }) => `${settings.showTickBoxes ? (d.done ? `[${TICK}]` : "[ ]") : "-"} ${shortDesk(d.label)}`;
    for (let i = 0; i < desks.length; i += 2) line(cell(desks[i]).padEnd(W / 2) + (desks[i + 1] ? cell(desks[i + 1]) : ""));
  }
  if (settings.showTests && hasTests) {
    if (t.blood.length) list("Blood: ", t.blood.map(shortTest));
    if (t.urine.length) list("Urine: ", t.urine.map(shortTest));
    if (t.other.length) list("Other: ", t.other.map(shortTest));
  }
  if (settings.showKitBox && hasTests) {
    // owner 21-12-2026: a clear, continuous rectangle (PC437 box lines) with "Stick barcode here" inside
    const inner = W - 2;
    const row = (l: number, fill: number, r: number) => { raw(l, ...Array(inner).fill(fill), r, LF); };
    const label = "Stick barcode here";
    const left = Math.floor((inner - label.length) / 2);
    row(0xda, 0xc4, 0xbf); // ┌────┐
    raw(0xb3, ...Array(left).fill(0x20));
    text(label);
    raw(...Array(inner - left - label.length).fill(0x20), 0xb3, LF); // │ Stick barcode here │
    for (let k = 0; k < 4; k++) row(0xb3, 0x20, 0xb3); // │            │
    row(0xc0, 0xc4, 0xd9); // └────┘
  }
  raw(LF, LF, LF);
  raw(GS, 0x56, 0x42, 0); // cut (printers without a cutter ignore it)
  return new Uint8Array(b);
}

/** Android: hand the slip to the RawBT app (opens the Play Store page if it is not installed). */
export function rawBtIntentUrl(bytes: Uint8Array): string {
  let bin = "";
  bytes.forEach((x) => (bin += String.fromCharCode(x)));
  const b64 = btoa(bin);
  return `intent:base64,${b64}#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;`;
}
