"use client";
// Camp laptop: automatic copy to a USB pen drive (owner 09-12-2026). Choose the drive once; the laptop copies the whole
// camp every few minutes even with zero internet. Red when the last copy failed (drive pulled out / full).
import React, { useEffect, useState } from "react";
import { HardDrive, Loader2 } from "lucide-react";
import { getUsbBackup, runUsbBackupNow, saveUsbBackup } from "@/actions/camp-server-actions";

type Cfg = { folder: string; everyMinutes: number; keep: number; lastAt?: string | null; lastOk?: boolean; lastError?: string | null; lastFile?: string | null; lastSizeMb?: number | null; lastFilesCopied?: number | null };

export function UsbBackupPanel() {
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [folder, setFolder] = useState("");
  const [every, setEvery] = useState(5);
  const [keep, setKeep] = useState(24);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const apply = (c: Cfg) => {
    setCfg(c);
    setFolder(c.folder);
    setEvery(c.everyMinutes);
    setKeep(c.keep);
  };
  const load = async () => {
    const r = await getUsbBackup();
    if (r.success) apply(r.config as Cfg);
  };
  useEffect(() => {
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = async () => {
    setBusy(true);
    setMsg("");
    const r = await saveUsbBackup({ folder, everyMinutes: every, keep });
    setBusy(false);
    if (!r.success) return setMsg(r.error);
    await load();
  };
  const now = async () => {
    setBusy(true);
    setMsg("");
    const r = await runUsbBackupNow();
    setBusy(false);
    if (!r.success) return setMsg(r.error);
    apply(r.config as Cfg);
  };

  const bad = cfg?.folder && cfg.lastOk === false;
  return (
    <div className={`bg-white border-2 rounded-2xl p-5 space-y-3 ${!cfg?.folder || bad ? "border-rose-300" : "border-emerald-300"}`}>
      <div className="flex items-center gap-2 font-black text-[#002642]">
        <HardDrive className="w-4 h-4" /> Pen drive copy (works without internet)
      </div>
      {!cfg?.folder && <div className="text-xs font-bold text-rose-700">Not set – plug in a pen drive and type its drive letter (e.g. E:\). Until then the camp data is only on this laptop.</div>}
      {cfg?.folder && cfg.lastAt && (
        <div className={`text-xs font-bold ${bad ? "text-rose-700" : "text-emerald-700"}`}>
          {bad
            ? `LAST COPY FAILED ${new Date(cfg.lastAt).toLocaleTimeString("en-IN")}: ${cfg.lastError} – trying again every minute.`
            : `Last copy ${new Date(cfg.lastAt).toLocaleTimeString("en-IN")} · ${cfg.lastSizeMb ?? "?"} MB · ${cfg.lastFilesCopied ?? 0} new report file(s) · next in about ${cfg.everyMinutes} min`}
        </div>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-[1fr_120px_120px] gap-2 text-xs">
        <label className="space-y-1">
          <span className="font-semibold text-slate-600">Pen drive / folder</span>
          <input value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="E:\" className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono" />
        </label>
        <label className="space-y-1">
          <span className="font-semibold text-slate-600">Every (minutes)</span>
          <input type="number" min={2} max={60} value={every} onChange={(e) => setEvery(Number(e.target.value))} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
        </label>
        <label className="space-y-1">
          <span className="font-semibold text-slate-600">Copies to keep</span>
          <input type="number" min={3} max={200} value={keep} onChange={(e) => setKeep(Number(e.target.value))} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        <button onClick={save} disabled={busy} className="px-4 py-2 bg-[#002642] text-white rounded-xl text-xs font-bold disabled:opacity-50 inline-flex items-center gap-1.5">
          {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Save &amp; copy now
        </button>
        {cfg?.folder && (
          <button onClick={now} disabled={busy} className="px-4 py-2 border border-slate-300 rounded-xl text-xs font-bold disabled:opacity-50">
            Copy now
          </button>
        )}
      </div>
      {msg && <div className="text-xs font-bold text-rose-700">{msg}</div>}
      <div className="text-[11px] text-slate-500">
        The copy holds patient data – keep the pen drive with the Camp Coordinator. Copies go to the folder &quot;Vyora-Camp-Backup&quot; on the drive.
      </div>
    </div>
  );
}
