"use client";
// Shown on the MAIN system's camp-day screens while the selected camp runs on a camp server
// (zero-internet camp). Super Admin: "Force unlock" when the camp laptop is lost or broken.
import React, { useEffect, useState } from "react";
import { liveIdleState } from "@/lib/use-live-refresh";
import { Server } from "lucide-react";
import { forceUnlockCamp, getCampOfflineInfo } from "@/actions/camp-link-actions";

type Info = Awaited<ReturnType<typeof getCampOfflineInfo>>;
const t = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");

export function CampServerNotice({ campId }: { campId: string }) {
  const [info, setInfo] = useState<Info>(null);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    let alive = true;
    const load = () => campId && getCampOfflineInfo(campId).then((i) => alive && setInfo(i));
    load();
    // owner 19-12-2026 (cost): every 5 min, only while the tab is visible and in use (was every minute, also in
    // hidden tabs – that alone kept the cloud database awake 24/7); at once when the tab is opened again
    const id = setInterval(() => {
      if (document.visibilityState === "visible" && liveIdleState() !== "paused") load();
    }, 5 * 60_000);
    const onShow = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onShow);
    return () => {
      alive = false;
      clearInterval(id);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [campId]);

  if (!info) return null;
  const unlock = async () => {
    setMsg("");
    const r = await forceUnlockCamp(campId, reason);
    if (!r.success) return setMsg(r.error);
    setInfo(null);
    setOpen(false);
  };

  return (
    <div className="p-3 sm:p-4 rounded-2xl border-2 border-amber-400 bg-amber-50 text-amber-950 text-xs space-y-2">
      <div className="flex items-start gap-2">
        <Server className="w-5 h-5 shrink-0 text-amber-700" />
        <div className="space-y-0.5">
          <div className="text-sm font-black">This camp is running on the camp server (zero-internet camp)</div>
          <div>
            Since {t(info.since)} · moved by {info.linkedBy} · last data received: <b>{info.lastSyncAt ? t(info.lastSyncAt) : "not yet"}</b>
          </div>
          <div>Reception and the camp-day desks work on the camp server until the coordinator presses &quot;Camp finished&quot;. Lab, office doctor and reports keep working here.</div>
        </div>
      </div>
      {info.canForceUnlock && (
        <div>
          {!open ? (
            <button type="button" onClick={() => setOpen(true)} className="text-[11px] font-bold text-rose-700 underline">
              Force unlock (camp laptop lost or broken)…
            </button>
          ) : (
            <div className="p-2 bg-white border border-rose-300 rounded-xl space-y-2">
              <div className="text-rose-800 font-semibold">
                Work not yet sent from that laptop will NOT arrive, and its UHID block ({info.uhidFrom}–{info.uhidTo}) is not reused. Use only if the laptop is lost or broken.
              </div>
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Reason (required)"
                className="w-full px-2 py-1.5 border border-slate-300 rounded-lg text-xs text-slate-900"
              />
              {msg && <div className="text-rose-700 font-semibold">{msg}</div>}
              <div className="flex gap-2">
                <button type="button" onClick={unlock} disabled={!reason.trim()} className="px-3 py-1.5 bg-rose-600 text-white rounded-lg font-bold disabled:opacity-40">
                  Force unlock
                </button>
                <button type="button" onClick={() => setOpen(false)} className="px-3 py-1.5 border border-slate-300 rounded-lg font-bold text-slate-700">
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
