// src/app/exit/page.tsx
// Exit / check-out desk. Anyone leaving with pending stations is recorded as ESCAPED.
"use client";

import { PersonStrip } from "@/components/shared/PersonStrip";
import React, { useEffect, useRef, useState } from "react";
import { LogOut, Search, CheckCircle2, AlertTriangle, RotateCcw, XCircle } from "lucide-react";
import { getCampsList } from "@/actions/camp-actions";
import { confirmExit, findVisitsForExit, reopenVisitAfterExit } from "@/actions/exit-actions";
import { getCurrentUserSummary } from "@/actions/auth-actions";
import { BackButton } from "@/components/shared/BackButton";
import { ExitDutyPanel } from "@/components/exit/ExitDutyPanel";

type Visit = Awaited<ReturnType<typeof findVisitsForExit>>[number];

const label = (s: string) => s.replace(/_/g, " ");

export default function ExitDeskPage() {
  const [camps, setCamps] = useState<{ id: string; name: string; clientName: string }[]>([]);
  const [campId, setCampId] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Visit[]>([]);
  const [selected, setSelected] = useState<Visit | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "warn" | "error"; text: string } | null>(null);
  const [role, setRole] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    // owner 21-12-2026: Reception opens this page with ?camp=…&q=… ("Where should he go?")
    const sp = new URLSearchParams(window.location.search);
    const wantCamp = sp.get("camp") ?? "";
    const wantQ = sp.get("q") ?? "";
    if (wantQ) setQuery(wantQ);
    getCampsList().then((c) => {
      setCamps(c);
      if (wantCamp && c.some((x) => x.id === wantCamp)) setCampId(wantCamp);
      else if (c.length) setCampId(c[0].id);
    });
    getCurrentUserSummary().then((u) => setRole(u?.role ?? ""));
  }, []);

  const search = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setMessage(null);
    setSelected(null);
    if (!campId || query.trim().length < 2) return;
    const list = await findVisitsForExit(campId, query);
    setResults(list);
    if (list.length === 1) setSelected(list[0]);
    if (list.length === 0) setMessage({ kind: "warn", text: "No employee found in this camp for that search." });
  };

  const refreshSelected = async () => {
    if (!selected) return;
    const list = await findVisitsForExit(campId, selected.uhid);
    const fresh = list.find((v) => v.id === selected.id) ?? null;
    setSelected(fresh);
  };

  const doExit = async () => {
    if (!selected) return;
    setBusy(true);
    const res = await confirmExit({ employeeId: selected.id, campId, reason });
    setBusy(false);
    if (res.success) {
      setMessage(
        res.exitStatus === "ESCAPED"
          ? { kind: "warn", text: `${selected.fullName} checked out as ESCAPED. Missed: ${res.missedStations.map(label).join(", ")}.` }
          : { kind: "ok", text: `${selected.fullName} checked out. All stations completed.` }
      );
      setReason("");
      await refreshSelected();
      setQuery("");
      inputRef.current?.focus();
    } else {
      setMessage({ kind: "error", text: res.error || "Check-out failed." });
    }
  };

  const doReopen = async () => {
    if (!selected) return;
    const r = window.prompt(`Reason for re-opening ${selected.fullName}'s visit (e.g. came back):`);
    if (!r?.trim()) return;
    const res = await reopenVisitAfterExit({ employeeId: selected.id, campId, reason: r });
    setMessage(res.success ? { kind: "ok", text: "Visit re-opened." } : { kind: "error", text: res.error || "Failed." });
    await refreshSelected();
  };

  const canReopen = role === "SUPER_ADMIN" || role === "CAMP_COORDINATOR";
  const pending = selected?.pending ?? [];

  return (
    <div className="min-h-screen bg-slate-50 p-3 sm:p-6">
      <div className="max-w-4xl mx-auto space-y-5">
        <BackButton fallbackHref="/reception" label="Back" />
        {/* 05-12-2026: Reception / Coordinator / Admin / Super Admin give Exit desk duty to other staff */}
        {["RECEPTIONIST", "CAMP_COORDINATOR", "ADMIN", "SUPER_ADMIN"].includes(role) && <ExitDutyPanel />}

        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <div className="flex items-center gap-2 text-[#008C8C] font-bold text-xs uppercase tracking-wider">
              <LogOut className="w-4 h-4" />
              Exit / Check-out Desk
            </div>
            <h1 className="text-lg sm:text-2xl font-black text-[#002642]">Check employees out of the camp</h1>
            <p className="text-xs text-slate-500">Anyone leaving with pending stations is recorded as ESCAPED.</p>
          </div>
          <select
            value={campId}
            onChange={(e) => {
              setCampId(e.target.value);
              setResults([]);
              setSelected(null);
            }}
            className="w-full sm:w-auto px-3 py-2.5 sm:py-2 bg-white border border-slate-300 rounded-xl text-sm font-semibold"
          >
            {camps.map((c) => (
              <option key={c.id} value={c.id}>
                [{c.clientName}] {c.name}
              </option>
            ))}
          </select>
        </div>

        <form onSubmit={search} className="flex gap-2">
          <div className="relative flex-1">
            <Search className="w-5 h-5 absolute left-3 top-3.5 text-slate-400" />
            <input
              ref={inputRef}
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Scan or type UHID, Emp Code, kit barcode or name"
              className="w-full pl-10 pr-3 py-3 border border-slate-300 rounded-xl text-base focus:outline-none focus:ring-2 focus:ring-[#008C8C]"
            />
          </div>
          <button type="submit" className="px-5 py-3 bg-[#002642] text-white rounded-xl font-bold">
            Find
          </button>
        </form>

        {message && (
          <div
            className={`rounded-xl border px-4 py-3 text-sm font-semibold flex items-start gap-2 ${
              message.kind === "ok"
                ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                : message.kind === "warn"
                ? "bg-amber-50 border-amber-200 text-amber-900"
                : "bg-rose-50 border-rose-200 text-rose-900"
            }`}
          >
            {message.kind === "ok" ? <CheckCircle2 className="w-5 h-5 shrink-0" /> : <AlertTriangle className="w-5 h-5 shrink-0" />}
            <span>{message.text}</span>
          </div>
        )}

        {results.length > 1 && !selected && (
          <div className="bg-white border border-slate-200 rounded-2xl divide-y">
            {results.map((v) => (
              <button
                key={v.id}
                onClick={() => setSelected(v)}
                className="w-full text-left px-4 py-3.5 sm:py-3 hover:bg-slate-50 flex flex-col sm:flex-row sm:justify-between gap-0.5"
              >
                <span className="font-semibold text-[#002642]">{v.fullName}</span>
                <span className="text-xs text-slate-500 font-mono">
                  {v.uhid} · {v.empCode}
                </span>
              </button>
            ))}
          </div>
        )}

        {selected && (
          <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4 shadow-sm">
            <div className="flex flex-wrap justify-between gap-2">
              <div>
                <div className="text-lg font-black text-[#002642]">{selected.fullName}</div>
                <div className="text-xs text-slate-500 font-mono">
                  {selected.uhid} · Emp {selected.empCode} · {selected.department || "No department"}
                </div>
                <PersonStrip p={selected} className="mt-1.5" />
              </div>
              {selected.exitStatus && (
                <span
                  className={`self-start px-3 py-1 rounded-full text-xs font-bold ${
                    selected.exitStatus === "ESCAPED" ? "bg-rose-100 text-rose-800" : "bg-emerald-100 text-emerald-800"
                  }`}
                >
                  {selected.exitStatus === "ESCAPED" ? "ESCAPED" : "CHECKED OUT"}
                </span>
              )}
            </div>

            {selected.checkInStatus !== "CHECKED_IN" ? (
              <p className="text-sm text-amber-800">This employee has not been checked in at reception.</p>
            ) : (
              <>
                <div className="flex flex-wrap gap-2">
                  {selected.stations.map((s) => {
                    const done = ["COMPLETED", "SKIPPED", "NA"].includes(s.status);
                    const postCamp = !selected.pending.includes(s.station) && !done;
                    return (
                      <span
                        key={s.station}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
                          done
                            ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                            : postCamp
                            ? "bg-slate-50 border-slate-200 text-slate-500"
                            : "bg-rose-50 border-rose-300 text-rose-800"
                        }`}
                      >
                        {done ? "✓ " : "• "}
                        {s.name || label(s.station)}
                        {postCamp ? " (post-camp)" : ""}
                      </span>
                    );
                  })}
                  {selected.stations.length === 0 && <span className="text-xs text-slate-500">No stations assigned.</span>}
                </div>

                {selected.exitStatus ? (
                  <div className="text-sm text-slate-600 space-y-1">
                    <div>
                      Checked out {selected.exitedAt ? new Date(selected.exitedAt).toLocaleString() : ""} by {selected.exitedBy}
                    </div>
                    {selected.exitReason && <div>Reason: {selected.exitReason}</div>}
                    {canReopen && (
                      <button
                        onClick={doReopen}
                        className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 border border-slate-300 rounded-xl text-sm font-bold"
                      >
                        <RotateCcw className="w-4 h-4" /> Re-open visit (came back)
                      </button>
                    )}
                  </div>
                ) : pending.length > 0 ? (
                  <div className="space-y-3 rounded-xl border border-rose-200 bg-rose-50/50 p-4">
                    <div className="flex items-center gap-2 text-rose-800 font-bold text-sm">
                      <XCircle className="w-5 h-5" />
                      {pending.length} station(s) still pending: {pending.map(label).join(", ")}
                    </div>
                    <p className="text-xs text-slate-600">
                      Please send the employee back to these stations. If they insist on leaving, enter a reason. They will
                      be recorded as ESCAPED.
                    </p>
                    <textarea
                      rows={2}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="Reason (e.g. refused X-ray, left for shift)"
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                    />
                    <div className="flex gap-2">
                      <button
                        onClick={() => {
                          setSelected(null);
                          setMessage({ kind: "ok", text: "Employee sent back to pending stations." });
                          inputRef.current?.focus();
                        }}
                        className="flex-1 sm:flex-none px-4 sm:px-5 py-3.5 sm:py-3 bg-[#008C8C] text-white rounded-xl font-bold text-sm"
                      >
                        Send back to stations
                      </button>
                      <button
                        disabled={busy || !reason.trim()}
                        onClick={doExit}
                        className="flex-1 sm:flex-none px-4 sm:px-5 py-3.5 sm:py-3 bg-rose-600 text-white rounded-xl font-bold text-sm disabled:opacity-40"
                      >
                        Check out as ESCAPED
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    disabled={busy}
                    onClick={doExit}
                    className="w-full sm:w-auto px-6 py-4 sm:py-3 bg-emerald-600 text-white rounded-xl font-bold disabled:opacity-40"
                  >
                    All stations done: check out
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
