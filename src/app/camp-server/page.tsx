"use client";
// Camp server screen (zero-internet camps, owner 30-11-2026).
//  Empty camp server: download a camp from the main system (needs internet once, before the camp).
//  Camp loaded: what is waiting to be sent, "Send now" (also automatic every minute when internet is there),
//  and "Camp finished" (last send, camp unlocked online, unused UHIDs returned, camp server wiped).
import React, { useEffect, useState } from "react";
import { UsbBackupPanel } from "@/components/camp-server/UsbBackupPanel";
import { CloudUpload, Download, Server, CheckCircle2, AlertTriangle, Loader2, Wifi } from "lucide-react";
import {
  downloadCampToServer,
  finishCampOnServer,
  getCampServerBasics,
  getCampServerStatus,
  listCampsOnMain,
  sendCampDataNow,
} from "@/actions/camp-server-actions";

const input = "w-full px-3 py-2.5 border border-slate-300 rounded-xl text-sm text-slate-900 bg-white focus:outline-none focus:border-[#008C8C]";
const LABELS: Record<string, string> = {
  agencies: "Agencies",
  persons: "People",
  client_employees: "Company links",
  employees: "Visits / check-ins",
  station_checklist: "Desk progress",
  field_doctor_exams: "Field doctor",
  diagnostic_records: "X-ray / ECG / PFT / Audio",
  phlebotomy_handovers: "Handover batches",
  correction_requests: "Correction requests",
  staff_attendance: "Staff attendance",
  files: "Report files",
  audit_logs: "Activity log",
};
type Status = Extract<Awaited<ReturnType<typeof getCampServerStatus>>, { loaded: true }>;

export default function CampServerPage() {
  const [basics, setBasics] = useState<Awaited<ReturnType<typeof getCampServerBasics>> | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [needLogin, setNeedLogin] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState("");
  // setup
  const [mainUrl, setMainUrl] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  // 0029: two-step code (only when two-step login is on for this account) + the 10-minute pass from "Show camps"
  const [code, setCode] = useState("");
  const [linkPass, setLinkPass] = useState<string | null>(null);
  const [camps, setCamps] = useState<{ id: string; name: string; clientName: string; available: boolean; onCampServer: boolean }[] | null>(null);
  const [campId, setCampId] = useState("");
  const [confirm, setConfirm] = useState("");

  const refresh = async () => {
    const b = await getCampServerBasics();
    setBasics(b);
    // 08-12-2026: never clear what was typed (this runs every 30 s; it used to reset the address to empty)
    if (b.isCampServer && b.mainUrl) setMainUrl((typed) => typed || b.mainUrl || "");
    if (b.isCampServer && b.loaded) {
      const s = await getCampServerStatus();
      if (s.success && s.loaded) {
        setStatus(s);
        setNeedLogin(false);
      } else if (!s.success) setNeedLogin(true);
    } else setStatus(null);
  };
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 30_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const findCamps = async () => {
    setBusy("find");
    setMsg(null);
    const r = await listCampsOnMain({ mainUrl, email, password, code });
    setBusy("");
    setCode("");
    if (!r.success) return setMsg({ ok: false, text: r.error });
    setCamps(r.camps);
    setLinkPass(r.linkPass);
    setMsg({ ok: true, text: `Signed in to the main system as ${r.name}. Choose the camp.` });
  };
  const download = async () => {
    if (!campId) return;
    setBusy("download");
    setMsg(null);
    const r = await downloadCampToServer({ mainUrl, email, password, campId, linkPass });
    setBusy("");
    if (!r.success) return setMsg({ ok: false, text: r.error });
    setPassword("");
    setLinkPass(null);
    setMsg({ ok: true, text: `"${r.campName}" is on this camp server. UHIDs ${r.uhidFrom}–${r.uhidTo} reserved. Staff can now sign in with their usual logins.` });
    refresh();
  };
  const sendNow = async () => {
    setBusy("send");
    setMsg(null);
    const r = await sendCampDataNow();
    setBusy("");
    const n = Object.values(r.sent ?? {}).reduce((a, b) => a + b, 0);
    setMsg(r.success ? { ok: true, text: n ? `Sent ${n} item(s) to the main system.` : "Everything is already sent." } : { ok: false, text: r.error });
    refresh();
  };
  const finish = async () => {
    setBusy("finish");
    setMsg(null);
    const r = await finishCampOnServer(confirm);
    setBusy("");
    if (!r.success) return setMsg({ ok: false, text: r.error });
    const back = r.returned ? ` Unused UHIDs ${r.returned.from}–${r.returned.to} went back to the main system.` : "";
    setMsg({ ok: true, text: `"${r.campName}" is finished and unlocked in the main system.${back} This camp server is now empty.` });
    setConfirm("");
    refresh();
  };

  return (
    <div className="min-h-screen bg-slate-50 p-4 sm:p-8">
      <div className="max-w-2xl mx-auto space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-[#002642] text-white flex items-center justify-center">
            <Server className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-black text-[#002642]">Camp server</h1>
            <p className="text-xs text-slate-500">Zero-internet camp: phones and tablets work here through the Wi-Fi router.</p>
          </div>
        </div>

        {msg && (
          <div className={`p-3 rounded-xl border text-sm font-semibold ${msg.ok ? "bg-emerald-50 border-emerald-300 text-emerald-900" : "bg-rose-50 border-rose-300 text-rose-900"}`}>{msg.text}</div>
        )}

        {basics && !basics.isCampServer && (
          <div className="p-4 bg-white border rounded-2xl text-sm text-slate-700">This is the main online system, not a camp server.</div>
        )}

        {basics?.isCampServer && !basics.loaded && (
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex items-center gap-2 font-black text-[#002642]">
              <Download className="w-4 h-4" /> Download a camp (needs internet once, before the camp)
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Main system address</label>
              <input className={input} value={mainUrl} onChange={(e) => setMainUrl(e.target.value)} placeholder="https://…" />
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Your main-system email (Coordinator / Super Admin)</label>
                <input className={input} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Password</label>
                <input className={input} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Two-step code (only if two-step login is on for you)</label>
                <input className={input} inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, ""))} placeholder="6-digit code" />
              </div>
            </div>
            <button onClick={findCamps} disabled={busy !== ""} className="px-4 py-2.5 bg-[#002642] text-white rounded-xl text-sm font-bold disabled:opacity-50">
              {busy === "find" ? "Connecting…" : "Show camps"}
            </button>
            {camps && (
              <div className="space-y-2">
                {camps.length === 0 && <p className="text-xs text-slate-500">No camps found for this login.</p>}
                {camps.map((c) => (
                  <label key={c.id} className={`flex items-center gap-2 p-2.5 border rounded-xl text-sm ${c.available ? "cursor-pointer" : "opacity-50"}`}>
                    <input type="radio" name="camp" disabled={!c.available} checked={campId === c.id} onChange={() => setCampId(c.id)} />
                    <span className="font-semibold text-slate-900">{c.name}</span>
                    <span className="text-xs text-slate-500">{c.clientName}</span>
                    {c.onCampServer && <span className="ml-auto text-[11px] font-bold text-amber-700">already on a camp server</span>}
                  </label>
                ))}
                <button onClick={download} disabled={!campId || busy !== ""} className="px-4 py-2.5 bg-[#008C8C] text-white rounded-xl text-sm font-bold disabled:opacity-50 flex items-center gap-2">
                  {busy === "download" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                  {busy === "download" ? "Downloading the camp…" : "Download this camp to the camp server"}
                </button>
                <p className="text-[11px] text-slate-500">
                  While the camp is on the camp server, the main system shows it view-only for the camp-day desks (lab, office doctor and reports keep working online).
                </p>
              </div>
            )}
          </div>
        )}

        {basics?.isCampServer && basics.loaded && needLogin && (
          <div className="bg-white border border-slate-200 rounded-2xl p-5 text-sm text-slate-700 space-y-2">
            <div className="font-black text-[#002642]">&quot;{basics.campName}&quot; is on this camp server.</div>
            <div>Sign in as the Camp Coordinator or Super Admin to see what is waiting to be sent.</div>
            <a href="/login?redirect=%2Fcamp-server" className="inline-block px-4 py-2 bg-[#008C8C] text-white rounded-xl font-bold text-sm">Sign in</a>
          </div>
        )}

        {status && (
          <>
            <UsbBackupPanel />
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
              <div className="font-black text-[#002642] text-base">{status.campName}</div>
              <div className="text-xs text-slate-600">
                Downloaded {new Date(status.downloadedAt).toLocaleString("en-IN")} by {status.downloadedBy} · UHIDs {status.uhidFrom}–{status.uhidTo} ({status.uhidYear})
              </div>
              <div className={`flex items-center gap-2 text-sm font-bold ${status.lastSyncOk ? "text-emerald-700" : "text-amber-700"}`}>
                {status.lastSyncOk ? <Wifi className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
                {status.lastSyncAt ? `Last sent ${new Date(status.lastSyncAt).toLocaleString("en-IN")}` : "Nothing sent yet"}
                {!status.lastSyncOk && status.lastError ? ` – ${status.lastError}` : ""}
              </div>
              {status.held.length > 0 && (
                <div className="p-3 rounded-xl bg-rose-50 border-2 border-rose-300 text-xs text-rose-900 space-y-1">
                  <div className="font-black">{status.held.length} item(s) HELD – the main system refused them. Everything else was sent. Nothing is lost: fix these (e.g. a kit used twice → correct the kit at Phlebotomy / Coordinator), then press Send now.</div>
                  {status.held.slice(0, 50).map((h) => (
                    <div key={`${h.table}-${h.id}`} className="font-semibold">• {h.label} – {h.error}</div>
                  ))}
                </div>
              )}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {Object.entries(status.pending).map(([k, v]) => (
                  <div key={k} className={`p-2 rounded-xl border text-xs ${v ? "bg-amber-50 border-amber-200" : "bg-slate-50 border-slate-200"}`}>
                    <div className="text-slate-500">{LABELS[k] ?? k}</div>
                    <div className="font-black text-slate-900">{v ? `${v} waiting` : "sent"}</div>
                  </div>
                ))}
              </div>
              <button onClick={sendNow} disabled={busy !== ""} className="px-4 py-2.5 bg-[#002642] text-white rounded-xl text-sm font-bold disabled:opacity-50 flex items-center gap-2">
                {busy === "send" ? <Loader2 className="w-4 h-4 animate-spin" /> : <CloudUpload className="w-4 h-4" />}
                {busy === "send" ? "Sending…" : `Send now${status.waiting ? ` (${status.waiting} waiting)` : ""}`}
              </button>
              <p className="text-[11px] text-slate-500">Sending also happens automatically every minute whenever this computer has internet.</p>
            </div>

            <div className="bg-white border border-rose-200 rounded-2xl p-5 space-y-3">
              <div className="flex items-center gap-2 font-black text-rose-800">
                <CheckCircle2 className="w-4 h-4" /> Camp finished
              </div>
              <p className="text-xs text-slate-600">
                Sends the last data, unlocks the camp in the main system, returns unused UHIDs and then wipes this camp from the camp server. Needs internet. Type <b>FINISHED</b> to confirm.
              </p>
              <div className="flex gap-2">
                <input className={input} value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="FINISHED" />
                <button onClick={finish} disabled={busy !== "" || confirm.trim().toUpperCase() !== "FINISHED"} className="px-4 py-2.5 bg-rose-600 text-white rounded-xl text-sm font-bold disabled:opacity-40 whitespace-nowrap">
                  {busy === "finish" ? "Finishing…" : "Camp finished"}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
