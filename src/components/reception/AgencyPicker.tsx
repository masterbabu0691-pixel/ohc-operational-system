"use client";
// Agency / contractor choice at reception with "+ Add new agency" (owner 07-12-2026).
// While typing, agencies that already exist with the same or a similar name are shown ("Already present"),
// so one contractor is not added three times with different spellings.
import React, { useMemo, useState } from "react";
import { Plus, Check } from "lucide-react";
import { addAgencyAtReception } from "@/actions/reception-actions";
import { similarAgencies } from "@/lib/agency-match";

type Agency = { id: string; name: string };

export function AgencyPicker({
  campId,
  agencies,
  value,
  onChange,
  onAdded,
}: {
  campId: string;
  agencies: Agency[];
  value: string;
  onChange: (id: string) => void;
  onAdded: (a: Agency) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [askConfirm, setAskConfirm] = useState(false);
  const match = useMemo(() => (name.trim().length >= 3 ? similarAgencies(name, agencies) : { exact: null, similar: [] }), [name, agencies]);

  const use = (a: Agency) => {
    onChange(a.id);
    setAdding(false);
    setName("");
    setMsg("");
    setAskConfirm(false);
  };
  const add = async (confirmNew: boolean) => {
    if (!name.trim()) return;
    setBusy(true);
    setMsg("");
    const r = await addAgencyAtReception({ campId, name, confirmNew });
    setBusy(false);
    if (r.success) {
      if (!r.existed) onAdded(r.agency);
      use(r.agency);
      return;
    }
    if ("similar" in r && r.similar?.length) {
      setAskConfirm(true);
      setMsg(r.error);
    } else setMsg(r.error);
  };

  if (!adding) {
    return (
      <div className="flex gap-2">
        <select value={value} onChange={(e) => onChange(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white">
          <option value="">Direct Payroll</option>
          {agencies.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <button type="button" onClick={() => setAdding(true)} className="shrink-0 px-2.5 border border-[#008C8C] text-[#008C8C] rounded-xl text-xs font-bold flex items-center gap-1" title="Add a new agency / contractor">
          <Plus className="w-3.5 h-3.5" /> New
        </button>
      </div>
    );
  }
  return (
    <div className="space-y-2 border border-[#008C8C]/40 rounded-xl p-2.5 bg-teal-50/40">
      <input
        autoFocus
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          setAskConfirm(false);
          setMsg("");
        }}
        placeholder="Type the agency / contractor name"
        className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
      />
      {match.exact && (
        <div className="text-xs bg-emerald-50 border border-emerald-300 text-emerald-900 rounded-lg p-2 flex items-center justify-between gap-2">
          <span>
            Already present: <b>{match.exact.name}</b>
          </span>
          <button type="button" onClick={() => use(match.exact!)} className="px-2 py-1 bg-emerald-600 text-white rounded-md font-bold flex items-center gap-1">
            <Check className="w-3 h-3" /> Use
          </button>
        </div>
      )}
      {!match.exact && match.similar.length > 0 && (
        <div className="text-xs bg-amber-50 border border-amber-300 text-amber-900 rounded-lg p-2 space-y-1">
          <div className="font-bold">Similar name already present – is it one of these?</div>
          {match.similar.slice(0, 5).map((a) => (
            <div key={a.id} className="flex items-center justify-between gap-2">
              <span>{a.name}</span>
              <button type="button" onClick={() => use(a)} className="px-2 py-0.5 bg-amber-600 text-white rounded-md font-bold">
                Use
              </button>
            </div>
          ))}
        </div>
      )}
      {msg && <div className="text-xs text-rose-700 font-semibold">{msg}</div>}
      <div className="flex gap-2">
        <button type="button" onClick={() => { setAdding(false); setName(""); setMsg(""); setAskConfirm(false); }} className="flex-1 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold">
          Cancel
        </button>
        {!match.exact && (
          <button
            type="button"
            disabled={busy || !name.trim()}
            onClick={() => add(askConfirm || match.similar.length > 0)}
            className="flex-1 py-1.5 bg-[#008C8C] text-white rounded-lg text-xs font-bold disabled:opacity-50"
          >
            {busy ? "Adding…" : match.similar.length > 0 || askConfirm ? `Add "${name.trim()}" as new` : "Add agency"}
          </button>
        )}
      </div>
    </div>
  );
}
