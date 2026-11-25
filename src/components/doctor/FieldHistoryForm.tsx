// src/components/doctor/FieldHistoryForm.tsx
// Field doctor history (owner decisions 25-11-2026): past history as a tick list with notes,
// present complaints, and co-morbidities — each with medicine and duration (number + months/years).
// Nothing is pre-selected: the doctor must record every part explicitly.
"use client";

import React from "react";
import { AlertTriangle } from "lucide-react";

export const PAST_NONE = "No significant history";

export interface FieldHistoryState {
  past: Record<string, { checked: boolean; note: string }>;
  presentComplaints: string;
  comorbidityMode: "" | "NONE" | "PRESENT";
  comorbidities: Record<string, { checked: boolean; otherName: string; medicine: string; durationValue: string; durationUnit: "months" | "years" }>;
}

export const EMPTY_HISTORY: FieldHistoryState = { past: {}, presentComplaints: "", comorbidityMode: "", comorbidities: {} };

/** Converts the form state into the server payload. */
export function historyPayload(h: FieldHistoryState) {
  return {
    pastHistory: Object.entries(h.past)
      .filter(([, v]) => v.checked)
      .map(([item, v]) => ({ item, note: v.note.trim() || undefined })),
    presentComplaints: h.presentComplaints,
    noComorbidities: h.comorbidityMode === "NONE",
    comorbidities:
      h.comorbidityMode === "PRESENT"
        ? Object.entries(h.comorbidities)
            .filter(([, v]) => v.checked)
            .map(([name, v]) => ({
              name: name === "Other" ? v.otherName.trim() : name,
              medicine: v.medicine.trim(),
              durationValue: Number(v.durationValue),
              durationUnit: v.durationUnit,
            }))
        : [],
  };
}

/** Plain-language list of what is still missing (shown before saving). */
export function historyMissing(h: FieldHistoryState): string[] {
  const out: string[] = [];
  const ticked = Object.entries(h.past).filter(([, v]) => v.checked);
  if (!ticked.length) out.push("Past history");
  else if (ticked.some(([k, v]) => k !== PAST_NONE && !v.note.trim())) out.push("Past history notes");
  if (!h.presentComplaints.trim()) out.push("Present complaints");
  if (!h.comorbidityMode) out.push("Co-morbidities");
  if (h.comorbidityMode === "PRESENT") {
    const list = Object.entries(h.comorbidities).filter(([, v]) => v.checked);
    if (!list.length) out.push("Which co-morbidities");
    else if (list.some(([k, v]) => !v.medicine.trim() || !Number(v.durationValue) || (k === "Other" && !v.otherName.trim()))) {
      out.push("Medicine / duration for each co-morbidity");
    }
  }
  return out;
}

export function FieldHistoryForm({
  value,
  onChange,
  pastItems,
  comorbidityItems,
  disabled,
}: {
  value: FieldHistoryState;
  onChange: (v: FieldHistoryState) => void;
  pastItems: string[];
  comorbidityItems: string[];
  disabled?: boolean;
}) {
  const setPast = (item: string, patch: Partial<{ checked: boolean; note: string }>) => {
    const cur = value.past[item] ?? { checked: false, note: "" };
    const next = { ...value.past, [item]: { ...cur, ...patch } };
    // "No significant history" excludes every other item (and vice versa).
    if (patch.checked && item === PAST_NONE) for (const k of Object.keys(next)) if (k !== PAST_NONE) next[k] = { ...next[k], checked: false };
    if (patch.checked && item !== PAST_NONE && next[PAST_NONE]) next[PAST_NONE] = { ...next[PAST_NONE], checked: false };
    onChange({ ...value, past: next });
  };
  const setCo = (name: string, patch: Partial<FieldHistoryState["comorbidities"][string]>) => {
    const cur = value.comorbidities[name] ?? { checked: false, otherName: "", medicine: "", durationValue: "", durationUnit: "years" as const };
    onChange({ ...value, comorbidities: { ...value.comorbidities, [name]: { ...cur, ...patch } } });
  };
  const flagged = value.comorbidityMode === "PRESENT" && Object.values(value.comorbidities).some((c) => c.checked);

  return (
    <div className="space-y-5 text-sm">
      {/* Past history */}
      <section className="space-y-2">
        <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
          Past history <span className="text-rose-600">*</span>
        </h4>
        <div className="grid sm:grid-cols-2 gap-2">
          {pastItems.map((item) => {
            const v = value.past[item] ?? { checked: false, note: "" };
            return (
              <div key={item} className={`rounded-xl border p-2.5 ${v.checked ? "border-[#008C8C] bg-teal-50/40" : "border-slate-200"}`}>
                <label className="flex items-center gap-2 font-semibold cursor-pointer">
                  <input type="checkbox" className="w-5 h-5" disabled={disabled} checked={v.checked} onChange={(e) => setPast(item, { checked: e.target.checked })} />
                  {item}
                </label>
                {v.checked && item !== PAST_NONE && (
                  <input
                    disabled={disabled}
                    value={v.note}
                    onChange={(e) => setPast(item, { note: e.target.value })}
                    placeholder="Details (what, when) *"
                    className="mt-2 w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Present complaints */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Present complaints <span className="text-rose-600">*</span>
          </h4>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChange({ ...value, presentComplaints: "No complaints" })}
            className="px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-semibold"
          >
            No complaints
          </button>
        </div>
        <textarea
          rows={2}
          disabled={disabled}
          value={value.presentComplaints}
          onChange={(e) => onChange({ ...value, presentComplaints: e.target.value })}
          placeholder="Current symptoms / complaints"
          className="w-full px-3 py-2 border border-slate-300 rounded-xl"
        />
      </section>

      {/* Co-morbidities */}
      <section className="space-y-2">
        <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
          Co-morbidities <span className="text-rose-600">*</span>
        </h4>
        <div className="flex gap-2">
          {(["NONE", "PRESENT"] as const).map((m) => (
            <button
              key={m}
              type="button"
              disabled={disabled}
              onClick={() => onChange({ ...value, comorbidityMode: m })}
              className={`px-4 py-2.5 rounded-xl border-2 font-bold ${
                value.comorbidityMode === m
                  ? m === "NONE"
                    ? "border-emerald-600 bg-emerald-50 text-emerald-900"
                    : "border-rose-600 bg-rose-50 text-rose-900"
                  : "border-slate-200 text-slate-600"
              }`}
            >
              {m === "NONE" ? "No co-morbidities" : "Co-morbidities present"}
            </button>
          ))}
        </div>

        {flagged && (
          <div className="flex items-center gap-2 rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs font-bold text-rose-800">
            <AlertTriangle className="w-4 h-4" /> Flagged for the Office Doctor: co-morbidities present
          </div>
        )}

        {value.comorbidityMode === "PRESENT" && (
          <div className="space-y-2">
            {comorbidityItems.map((name) => {
              const c = value.comorbidities[name] ?? { checked: false, otherName: "", medicine: "", durationValue: "", durationUnit: "years" as const };
              return (
                <div key={name} className={`rounded-xl border p-2.5 ${c.checked ? "border-rose-300 bg-rose-50/30" : "border-slate-200"}`}>
                  <label className="flex items-center gap-2 font-semibold cursor-pointer">
                    <input type="checkbox" className="w-5 h-5" disabled={disabled} checked={c.checked} onChange={(e) => setCo(name, { checked: e.target.checked })} />
                    {name}
                  </label>
                  {c.checked && (
                    <div className="mt-2 grid sm:grid-cols-4 gap-2">
                      {name === "Other" && (
                        <input
                          disabled={disabled}
                          value={c.otherName}
                          onChange={(e) => setCo(name, { otherName: e.target.value })}
                          placeholder="Condition *"
                          className="px-3 py-2 border border-slate-300 rounded-lg"
                        />
                      )}
                      <input
                        disabled={disabled}
                        value={c.medicine}
                        onChange={(e) => setCo(name, { medicine: e.target.value })}
                        placeholder="Medicine & dose * (or 'Not on medication')"
                        className={`px-3 py-2 border border-slate-300 rounded-lg ${name === "Other" ? "" : "sm:col-span-2"}`}
                      />
                      <div className="flex gap-2 sm:col-span-2">
                        <input
                          type="number"
                          min={1}
                          max={100}
                          disabled={disabled}
                          value={c.durationValue}
                          onChange={(e) => setCo(name, { durationValue: e.target.value })}
                          placeholder="Since *"
                          className="w-24 px-3 py-2 border border-slate-300 rounded-lg"
                        />
                        <select
                          disabled={disabled}
                          value={c.durationUnit}
                          onChange={(e) => setCo(name, { durationUnit: e.target.value as "months" | "years" })}
                          className="px-3 py-2 border border-slate-300 rounded-lg bg-white"
                        >
                          <option value="months">months</option>
                          <option value="years">years</option>
                        </select>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
