// Owner 21-12-2026: everything staff need to install, in one place (sidebar → Downloads; Coordinator → Downloads).
// Files are served by this same server, so on the camp laptop they download with no internet too.
import React from "react";
import Link from "next/link";
import { Download, Laptop, MonitorSmartphone, Printer, Smartphone } from "lucide-react";

const card = "bg-white border border-slate-200 rounded-2xl p-4 space-y-2";
const btn = "inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#002642] text-white text-sm font-bold";

export function DownloadsPanel({ superAdmin }: { superAdmin: boolean }) {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <div className={card}>
        <h2 className="font-black text-[#002642] flex items-center gap-2"><Smartphone className="w-5 h-5 text-[#008C8C]" /> Vyora Print – Android phone</h2>
        <p className="text-sm text-slate-600">Check-in slips print on a Bluetooth thermal printer (e.g. pocketPOS) straight from the phone.</p>
        <ol className="text-xs text-slate-600 list-decimal pl-5 space-y-0.5">
          <li>Download and install (allow “install unknown apps” once).</li>
          <li>Pair the printer in phone Settings → Bluetooth (PIN 0000 or 1234).</li>
          <li>Open Vyora Print → choose the printer → Test print.</li>
          <li>Battery: set Vyora Print to “Unrestricted / Don’t optimise”.</li>
        </ol>
        <a href="/downloads/vyora-print.apk" download className={btn}><Download className="w-4 h-4" /> Download for Android (.apk)</a>
      </div>

      <div className={card}>
        <h2 className="font-black text-[#002642] flex items-center gap-2"><MonitorSmartphone className="w-5 h-5 text-[#008C8C]" /> Vyora Print – Windows PC / laptop</h2>
        <p className="text-sm text-slate-600">Slips print on a thermal printer connected by <b>USB cable</b> or <b>paired by Bluetooth</b> – no driver, no print window.</p>
        <ol className="text-xs text-slate-600 list-decimal pl-5 space-y-0.5">
          <li>Download, unzip, double-click “Install Vyora Print.cmd” → a test slip prints.</li>
          <li>Bluetooth: pair first in Settings → Bluetooth &amp; devices, then run the installer again.</li>
          <li>No slip on Bluetooth? Device Manager → Ports: note the “Standard Serial over Bluetooth link (COM…)”, write it (e.g. COM5) in a file <code>printer-port.txt</code> in <code>%LOCALAPPDATA%\VyoraPrint</code>, run the installer again.</li>
        </ol>
        <a href="/downloads/vyora-print-pc.zip" download className={btn}><Download className="w-4 h-4" /> Download for Windows (.zip)</a>
      </div>

      <div className={card}>
        <h2 className="font-black text-[#002642] flex items-center gap-2"><Printer className="w-5 h-5 text-[#008C8C]" /> Reception with direct printing (Windows)</h2>
        <p className="text-sm text-slate-600">Opens Reception in Chrome so the slip goes to the Windows default printer without a print window. Use it only when the printer is installed in Windows (otherwise use Vyora Print above).</p>
        <p className="text-xs text-slate-500">On the camp laptop use the copy inside the camp folder – it opens the camp server.</p>
        <a href="/downloads/vyora-reception-direct-print.cmd" download className={btn}><Download className="w-4 h-4" /> Download launcher (.cmd)</a>
      </div>

      <div className={card}>
        <h2 className="font-black text-[#002642] flex items-center gap-2"><Laptop className="w-5 h-5 text-[#008C8C]" /> Camp laptop package (offline camps)</h2>
        <p className="text-sm text-slate-600">One ZIP that installs a camp laptop that works with zero internet.</p>
        {superAdmin ? (
          <Link href="/admin/camp-package" className={btn}><Download className="w-4 h-4" /> Open camp laptop package</Link>
        ) : (
          <p className="text-xs text-slate-500">Only a Super Admin can download it (Admin → Camp laptop package).</p>
        )}
      </div>
    </div>
  );
}
