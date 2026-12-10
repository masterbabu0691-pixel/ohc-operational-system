// src/lib/slip-escpos.ts
// Check-in slip as ESC/POS printer commands (owner 10-12-2026): for DIRECT printing on Android through the free RawBT
// app – no print dialog. Same content as the HTML slip (checkin-slip.ts slipHtml). Pure: returns bytes.
import { slipTime, type SlipData, type SlipSettings } from "@/lib/checkin-slip";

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

/** Lines no wider than the paper (words kept whole where possible). */
function wrap(text: string, width: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of ascii(text).split(/\s+/).filter(Boolean)) {
    if (!line) line = word;
    else if (line.length + 1 + word.length <= width) line += " " + word;
    else {
      out.push(line);
      line = word;
    }
    while (line.length > width) {
      out.push(line.slice(0, width));
      line = line.slice(width);
    }
  }
  if (line) out.push(line);
  return out;
}

export function slipEscPos(s: SlipData, settings: SlipSettings): Uint8Array {
  const width = settings.paper === "58" ? 32 : 48;
  const b: number[] = [];
  const raw = (...x: number[]) => b.push(...x);
  const text = (t: string) => {
    for (const ch of ascii(t)) b.push(ch.charCodeAt(0));
  };
  const line = (t = "") => {
    text(t);
    raw(LF);
  };
  const lines = (t: string) => wrap(t, width).forEach((l) => line(l));
  const align = (n: 0 | 1) => raw(ESC, 0x61, n);
  const bold = (on: boolean) => raw(ESC, 0x45, on ? 1 : 0);
  // double width + height on 80 mm; only double height on 58 mm (a 17-character UHID would not fit twice as wide)
  const big = (on: boolean) => raw(GS, 0x21, on ? (width >= 48 ? 0x11 : 0x01) : 0x00);
  const rule = (ch = "-") => line(ch.repeat(width));

  raw(ESC, 0x40); // reset
  align(1);
  bold(true);
  line("CHECK-IN SLIP");
  bold(false);
  lines(s.campName);
  if (settings.showCompany && (s.company || s.agency)) lines([s.company, s.agency].filter(Boolean).join(" - "));
  line(slipTime(s.checkedInAt));
  if (settings.showBarcode && s.uhid) {
    // CODE128 (set B), height 60 dots, width 2, readable text below
    const data = `{B${ascii(s.uhid)}`;
    raw(GS, 0x68, 60, GS, 0x77, 2, GS, 0x48, 0);
    raw(GS, 0x6b, 73, data.length);
    text(data);
    raw(LF);
  }
  bold(true);
  big(true);
  line(ascii(s.uhid));
  big(false);
  lines(ascii(s.fullName).toUpperCase());
  bold(false);
  const who = [s.gender ? s.gender.charAt(0).toUpperCase() : "", s.age ? `${s.age} y` : ""].filter(Boolean).join(" - ");
  lines(`Emp ${s.empCode}${who ? ` - ${who}` : ""}`);
  if (s.department) lines(s.department);
  if (settings.showBodyMeasures && (s.heightCm || s.weightKg)) lines(`H ${s.heightCm || "-"} cm - W ${s.weightKg || "-"} kg${s.bmi ? ` - BMI ${s.bmi}` : ""}`);

  align(0);
  const t = s.tests;
  const hasTests = t.blood.length + t.urine.length + t.other.length > 0;
  if ((settings.showDesks && s.desks.length) || (settings.showTests && hasTests) || (settings.showKitBox && hasTests)) rule();
  if (settings.showDesks && s.desks.length) {
    bold(true);
    line("VISIT THESE DESKS");
    bold(false);
    for (const d of s.desks) lines(`${settings.showTickBoxes ? (d.done ? "[x] " : "[ ] ") : "- "}${d.label}`);
  }
  if (settings.showTests && hasTests) {
    bold(true);
    line("PHLEBOTOMY TESTS");
    bold(false);
    for (const [k, l] of [["Blood", t.blood], ["Urine", t.urine], ["Other", t.other]] as const) if (l.length) lines(`${k}: ${l.join(", ")}`);
  }
  if (settings.showKitBox && hasTests) {
    bold(true);
    line("PASTE LAB KIT STICKER HERE");
    bold(false);
    line("+" + "-".repeat(width - 2) + "+");
    for (let i = 0; i < 6; i++) line("|" + " ".repeat(width - 2) + "|");
    line("+" + "-".repeat(width - 2) + "+");
  }
  align(1);
  lines("Keep this slip with you at every desk.");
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
