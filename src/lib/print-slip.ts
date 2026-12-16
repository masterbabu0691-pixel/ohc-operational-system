// src/lib/print-slip.ts
// Browser side: prints one check-in slip on the thermal printer (owner 07-12-2026).
// The slip is put into the page itself and everything else is hidden while printing – works the same in Chrome on a
// laptop (USB printer) and on Android (Bluetooth printer through a print-service app such as RawBT); no pop-up window.
import { slipHtml, type SlipData, type SlipSettings } from "@/lib/checkin-slip";
import { rawBtIntentUrl, slipEscPos } from "@/lib/slip-escpos";
import { printViaUsb, printViaVyoraApp } from "@/lib/slip-transport";

const ROOT_ID = "vyora-slip";

/** The slip's own CSS, scoped to the slip box and active only while printing. */
function printCss(fullHtml: string): string {
  const css = fullHtml.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? "";
  const page = css.match(/@page\s*\{[^}]*\}/)?.[0] ?? "";
  const rules = css
    .replace(/@page\s*\{[^}]*\}/, "")
    .replace(/html,\s*body\s*\{[^}]*\}/, "")
    .replace(/(^|\})\s*\*\s*\{/g, `$1 #${ROOT_ID} * {`)
    .replace(/(^|\})\s*body\s*\{/g, `$1 #${ROOT_ID} {`)
    .replace(/(^|\})\s*(\.[a-z][\w-]*(?:\s+[a-z.][\w.-]*)?)\s*\{/gi, `$1 #${ROOT_ID} $2 {`)
    .replace(/(^|\})\s*hr\s*\{/g, `$1 #${ROOT_ID} hr {`);
  return `${page}
@media screen { #${ROOT_ID} { display: none !important; } }
@media print {
  html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; }
  body > *:not(#${ROOT_ID}) { display: none !important; }
  #${ROOT_ID} { display: block !important; }
  ${rules}
}`;
}

/**
 * Prints the slip. Safe to call again for a reprint. `fromTap` = called right after a tap (Chrome may then show
 * its one-time USB "Allow?" list).
 * Direct print on a phone / tablet (owner 16-12-2026 – no preview, no app opening): Vyora Print app (Bluetooth) →
 * USB printer → RawBT app. Laptop / PC: Vyora Print for Windows (USB thermal printer, no driver) → otherwise the
 * "Vyora Reception (direct print)" shortcut / print dialog.
 */
export async function printCheckInSlip(slip: SlipData, settings: SlipSettings, fromTap = true): Promise<void> {
  if (typeof document === "undefined") return;
  if (settings.directPrint && /Android/i.test(navigator.userAgent)) {
    const bytes = slipEscPos(slip, settings);
    if (await printViaVyoraApp(bytes)) return;
    if (await printViaUsb(bytes, fromTap)) return;
    window.location.href = rawBtIntentUrl(bytes);
    return;
  }
  if (settings.directPrint && (await printViaVyoraApp(slipEscPos(slip, settings), 2500))) return;
  const html = slipHtml(slip, settings);
  document.getElementById(ROOT_ID)?.remove();
  document.getElementById(`${ROOT_ID}-css`)?.remove();
  const style = document.createElement("style");
  style.id = `${ROOT_ID}-css`;
  style.textContent = printCss(html);
  const root = document.createElement("div");
  root.id = ROOT_ID;
  root.innerHTML = html.match(/<body>([\s\S]*)<\/body>/)?.[1] ?? "";
  document.head.appendChild(style);
  document.body.appendChild(root);
  const cleanUp = () => {
    window.removeEventListener("afterprint", cleanUp);
    root.remove();
    style.remove();
  };
  window.addEventListener("afterprint", cleanUp);
  // let the browser lay the slip out first
  setTimeout(() => window.print(), 50);
}
