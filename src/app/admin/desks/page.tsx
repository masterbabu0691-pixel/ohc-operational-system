// src/app/admin/desks/page.tsx
// Desks & Samples settings (Super Admin): add a new desk without code (owner decisions 27-11-2026).
"use client";

import React, { useEffect, useState } from "react";
import { completePendingDeskUploads, countPendingDeskUploads, listDesks, saveDesk, setDeskActive } from "@/actions/desk-actions";
import { SamplesPanel } from "@/components/admin/SamplesPanel";
import { getAdminServices } from "@/actions/admin-actions";
import {
  DESK_FIELD_TYPES,
  DESK_FIELD_TYPE_LABELS,
  DESK_UPLOAD_MODES,
  DESK_UPLOAD_MODE_LABELS,
  type DeskUploadMode,
  DESK_OPERATOR_ROLE_CHOICES,
  DESK_PARENT_CHOICES,
  DESK_TIMINGS,
  DESK_TIMING_LABELS,
  deskFieldRange,
  type CustomDesk,
  type DeskField,
  type DeskFieldType,
} from "@/lib/desks";

type FieldDraft = {
  key?: string;
  label: string;
  type: DeskFieldType;
  optionsText: string;
  unit: string;
  normalMin: string;
  normalMax: string;
  abnormalValues: string[];
  required: boolean;
  uploadMode: "any" | "photo";
};

type Draft = {
  code?: string;
  name: string;
  parent: string;
  timing: string;
  allowReport: boolean;
  reportMode: DeskUploadMode;
  reportRequired: boolean;
  staffMode: "EXISTING" | "NEW_ROLE";
  operatorRoles: string[];
  roleLabel: string;
  fields: FieldDraft[];
  /** owner 09-12-2026: tests this desk takes over (e.g. Peak Flow from PFT) */
  takesOver: string[];
};

const EMPTY: Draft = {
  name: "",
  parent: "",
  timing: "DURING",
  allowReport: true,
  reportMode: "any",
  reportRequired: false,
  staffMode: "EXISTING",
  operatorRoles: [],
  roleLabel: "",
  fields: [],
  takesOver: [],
};

const newField = (): FieldDraft => ({
  label: "",
  type: "text",
  optionsText: "",
  unit: "",
  normalMin: "",
  normalMax: "",
  abnormalValues: [],
  required: false,
  uploadMode: "any",
});

function toDraft(d: CustomDesk): Draft {
  return {
    code: d.code,
    name: d.name,
    parent: d.parent ?? "",
    timing: d.timing,
    allowReport: d.allowReport,
    reportMode: d.reportMode ?? (d.allowReport ? "any" : "none"),
    reportRequired: Boolean(d.reportRequired),
    staffMode: d.staffMode,
    operatorRoles: [...d.operatorRoles],
    roleLabel: d.roleLabel,
    takesOver: [...(d.takesOver ?? [])],
    fields: d.fields.map((f) => ({
      key: f.key,
      label: f.label,
      type: f.type,
      optionsText: (f.options ?? []).join(", "),
      unit: f.unit ?? "",
      normalMin: f.normalMin == null ? "" : String(f.normalMin),
      normalMax: f.normalMax == null ? "" : String(f.normalMax),
      abnormalValues: [...(f.abnormalValues ?? [])],
      required: Boolean(f.required),
      uploadMode: f.uploadMode === "photo" ? "photo" : "any",
    })),
  };
}

function fieldOptions(f: FieldDraft): string[] {
  if (f.type === "yesno") return ["Yes", "No"];
  if (f.type === "select") return f.optionsText.split(",").map((o) => o.trim()).filter(Boolean);
  return [];
}

function fromDraft(d: Draft) {
  return {
    code: d.code,
    name: d.name,
    parent: d.parent || null,
    timing: d.timing,
    allowReport: d.reportMode !== "none",
    reportMode: d.reportMode,
    reportRequired: d.reportMode !== "none" && d.reportRequired,
    staffMode: d.staffMode,
    operatorRoles: d.operatorRoles,
    roleLabel: d.roleLabel,
    takesOver: d.takesOver,
    fields: d.fields.map(
      (f): Partial<DeskField> => ({
        key: f.key,
        label: f.label,
        type: f.type,
        options: f.type === "select" ? fieldOptions(f) : undefined,
        unit: f.type === "number" ? f.unit : undefined,
        normalMin: f.type === "number" && f.normalMin !== "" ? Number(f.normalMin) : null,
        normalMax: f.type === "number" && f.normalMax !== "" ? Number(f.normalMax) : null,
        abnormalValues: f.type === "yesno" || f.type === "select" ? f.abnormalValues : undefined,
        required: f.required,
        uploadMode: f.type === "upload" ? f.uploadMode : undefined,
      })
    ),
  };
}

const parentLabel = (p: string | null) => DESK_PARENT_CHOICES.find((c) => c.station === p)?.label;
const roleLabel = (r: string) => DESK_OPERATOR_ROLE_CHOICES.find((c) => c.role === r)?.label ?? r;
const inputCls = "w-full px-3 py-2.5 sm:py-2 border border-slate-300 rounded-lg text-sm sm:text-xs bg-white";

export default function DesksSettingsPage() {
  const [desks, setDesks] = useState<CustomDesk[]>([]);
  const [canEdit, setCanEdit] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [tests, setTests] = useState<{ code: string; name: string; station: string }[]>([]);
  useEffect(() => {
    getAdminServices().then((svc) =>
      setTests(
        (Array.isArray(svc) ? svc : [])
          .filter((x: { isActive: boolean; station: string }) => x.isActive && !String(x.station).startsWith("DESK_") && x.station !== "PATHOLOGY_LAB")
          .map((x: { code: string; name: string; station: string }) => ({ code: x.code, name: x.name, station: String(x.station) }))
          .sort((a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name))
      )
    );
  }, []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  // 07-12-2026: results still waiting for an upload on desks where the upload is no longer mandatory
  const [pendingUploads, setPendingUploads] = useState<Record<string, number>>({});
  const load = async () => {
    const r = await listDesks();
    setDesks(r.desks);
    setCanEdit(r.canEdit);
    setLoaded(true);
    if (r.canEdit) {
      const counts = await Promise.all(r.desks.filter((d) => !d.reportRequired).map(async (d) => [d.code, (await countPendingDeskUploads(d.code)).total] as const));
      setPendingUploads(Object.fromEntries(counts));
    }
  };
  /** Ask, then mark the waiting results of this desk complete without an upload. */
  const offerCompletePending = async (code: string, name: string, askFirst = true) => {
    const c = await countPendingDeskUploads(code);
    if (!c.success || !c.total) return;
    const where = c.camps.map((x) => `${x.name}: ${x.n}`).join("\n");
    const ask = `Upload is no longer mandatory at "${name}".\n\n${c.total} people already done at this desk are still waiting for an upload:\n${where}\n\nOK = apply to ALL of them: mark complete without upload.\nCancel = only new people (the waiting ones stay "report pending").`;
    if (askFirst && !window.confirm(ask)) return;
    const r = await completePendingDeskUploads(code);
    if (!r.success) return setError(r.error);
    setMessage(`"${name}": ${r.count} result(s) marked complete – no upload needed.`);
    load();
  };
  useEffect(() => {
    load();
  }, []);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => (d ? { ...d, [k]: v } : d));
  const setField = (i: number, patch: Partial<FieldDraft>) =>
    setDraft((d) => (d ? { ...d, fields: d.fields.map((f, j) => (j === i ? { ...f, ...patch } : f)) } : d));
  const moveField = (i: number, dir: -1 | 1) =>
    setDraft((d) => {
      if (!d) return d;
      const j = i + dir;
      if (j < 0 || j >= d.fields.length) return d;
      const fields = [...d.fields];
      [fields[i], fields[j]] = [fields[j], fields[i]];
      return { ...d, fields };
    });

  const handleSave = async () => {
    if (!draft) return;
    setSaving(true);
    setError("");
    const wasRequired = Boolean(desks.find((x) => x.code === draft.code)?.reportRequired);
    const res = await saveDesk(fromDraft(draft));
    setSaving(false);
    if (!res.success) {
      setError(res.error);
      return;
    }
    setMessage(
      draft.code
        ? `Desk "${res.desk.name}" updated.`
        : `Desk "${res.desk.name}" added. Its test "${res.desk.name}" is now in Client Manager (group 5) – tick it in a client's package.`
    );
    setDraft(null);
    await load();
    if (wasRequired && !res.desk.reportRequired) await offerCompletePending(res.desk.code, res.desk.name);
  };

  const toggleActive = async (d: CustomDesk) => {
    const res = await setDeskActive({ code: d.code, active: !d.active });
    if (!res.success) setError(res.error);
    else {
      setMessage(d.active ? `"${d.name}" switched off (old records are kept).` : `"${d.name}" switched on.`);
      load();
    }
  };

  if (loaded && !canEdit) {
    return <div className="p-6 text-sm text-slate-600">Only the Super Admin or an Admin can manage desks.</div>;
  }

  return (
    <div className="max-w-5xl mx-auto space-y-5 pb-16">
      <div>
        <h1 className="text-lg sm:text-2xl font-black text-[#002642]">Desks & Samples</h1>
        <p className="text-xs text-slate-500 mt-1">
          Add a new desk (e.g. Dental, Treadmill / TMT) without any code change. Every change is logged.
        </p>
      </div>

      {message && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800">{message}</div>}
      {error && !draft && <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800">{error}</div>}

      {!draft && (
        <>
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-black text-[#002642]">Desks added in settings ({desks.length})</h2>
            <button
              type="button"
              onClick={() => {
                setDraft({ ...EMPTY, fields: [] });
                setError("");
                setMessage("");
              }}
              className="px-4 py-2.5 sm:py-2 bg-[#008C8C] text-white rounded-xl text-sm sm:text-xs font-bold"
            >
              + Add a new desk
            </button>
          </div>
          {desks.length === 0 && loaded && (
            <div className="p-6 text-center border border-dashed border-slate-300 rounded-2xl text-xs text-slate-500">
              No desks added yet. The built-in desks (Nurse, Lab, X-Ray, ECG, PFT, Audiometry…) are always there.
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {desks.map((d) => (
              <div key={d.code} className={`border rounded-2xl p-4 space-y-2 ${d.active ? "bg-white border-slate-200" : "bg-slate-50 border-slate-200 opacity-75"}`}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-black text-[#002642]">{d.name}</div>
                    <div className="text-[11px] text-slate-500">
                      {d.parent ? `Tab inside ${parentLabel(d.parent)}` : "Its own desk"} · {DESK_TIMING_LABELS[d.timing]}
                    </div>
                  </div>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${d.active ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-600"}`}>
                    {d.active ? "ON" : "OFF"}
                  </span>
                </div>
                <div className="text-xs text-slate-600">
                  <strong>Staff:</strong>{" "}
                  {d.staffMode === "NEW_ROLE" ? `New role "${d.roleLabel}" (opens only this desk)` : d.operatorRoles.map(roleLabel).join(", ")}
                </div>
                <div className="text-xs text-slate-600">
                  <strong>Entry:</strong> {d.reportMode === "photo" ? "camera photo" : d.allowReport ? "report / photo upload" : "no upload"}{d.reportRequired ? " (required)" : ""}
                  {d.fields.length > 0 && ` · ${d.fields.length} field(s): ${d.fields.map((f) => f.label).join(", ")}`}
                </div>
                {canEdit && !d.reportRequired && (pendingUploads[d.code] ?? 0) > 0 && (
                  <div className="text-xs bg-amber-50 border border-amber-200 text-amber-900 rounded-lg p-2 flex flex-col sm:flex-row sm:items-center gap-2">
                    <span className="flex-1">{pendingUploads[d.code]} result(s) from when the upload was mandatory still show &quot;report pending&quot;.</span>
                    <button type="button" onClick={() => offerCompletePending(d.code, d.name)} className="px-2.5 py-1.5 rounded-lg bg-amber-600 text-white font-bold">
                      Mark complete (no upload)
                    </button>
                  </div>
                )}
                <div className="flex gap-2 pt-1">
                  <button type="button" onClick={() => { setDraft(toDraft(d)); setError(""); setMessage(""); }} className="flex-1 sm:flex-none px-3 py-2 sm:py-1.5 border border-slate-300 rounded-lg text-xs font-bold">
                    Edit
                  </button>
                  <button type="button" onClick={() => toggleActive(d)} className="flex-1 sm:flex-none px-3 py-2 sm:py-1.5 border border-slate-300 rounded-lg text-xs font-bold text-slate-700">
                    {d.active ? "Switch off" : "Switch on"}
                  </button>
                  {d.active && (
                    <a href={`/desk?code=${d.code}`} className="flex-1 sm:flex-none text-center px-3 py-2 sm:py-1.5 bg-[#002642] text-white rounded-lg text-xs font-bold">
                      Open desk
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
          <SamplesPanel />
        </>
      )}

      {draft && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 space-y-5 shadow-sm">
          <h2 className="text-base font-black text-[#002642]">{draft.code ? `Edit desk: ${draft.name}` : "Add a new desk"}</h2>

          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">Desk name *</label>
            <input value={draft.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Dental Check-up" className={inputCls} />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <div className="text-xs font-bold text-slate-600 mb-1">Where</div>
              <label className="flex items-center gap-2 text-sm sm:text-xs py-1">
                <input type="radio" checked={!draft.parent} onChange={() => set("parent", "")} /> Its own desk
              </label>
              <label className="flex items-center gap-2 text-sm sm:text-xs py-1">
                <input type="radio" checked={Boolean(draft.parent)} onChange={() => set("parent", draft.parent || DESK_PARENT_CHOICES[0].station)} /> Tab inside:
              </label>
              {draft.parent && (
                <select value={draft.parent} onChange={(e) => set("parent", e.target.value)} className={inputCls}>
                  {DESK_PARENT_CHOICES.map((c) => (
                    <option key={c.station} value={c.station}>{c.label}</option>
                  ))}
                </select>
              )}
            </div>
            <div>
              <div className="text-xs font-bold text-slate-600 mb-1">When</div>
              {DESK_TIMINGS.map((t) => (
                <label key={t} className="flex items-center gap-2 text-sm sm:text-xs py-1">
                  <input type="radio" checked={draft.timing === t} onChange={() => set("timing", t)} /> {DESK_TIMING_LABELS[t]}
                </label>
              ))}
              <div className="text-[11px] text-slate-500">Pre and post camp desks never count as ESCAPED at the exit desk.</div>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-xs font-bold text-slate-600">This desk takes over a test from another desk (optional)</div>
            <div className="text-[11px] text-slate-500">
              E.g. a PFR desk takes over “Peak Flow (PFR)” from the PFT desk: in every running and new camp the PFT desk stops asking it, reception gives this desk
              instead, people still waiting move here (results already done stay).
            </div>
            <div className="flex flex-wrap gap-1.5">
              {tests.map((t) => {
                const on = draft.takesOver.includes(t.code);
                return (
                  <button
                    type="button"
                    key={t.code}
                    onClick={() => setDraft((d) => (d ? { ...d, takesOver: on ? d.takesOver.filter((c) => c !== t.code) : [...d.takesOver, t.code] } : d))}
                    className={`px-2.5 py-1.5 sm:py-1 rounded-full border text-[11px] font-semibold ${on ? "bg-[#002642] text-white border-[#002642]" : "bg-white text-slate-700 border-slate-300"}`}
                  >
                    {on ? "✓ " : ""}
                    {t.name}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-xs font-bold text-slate-600">Report upload at this desk</div>
            <div className="flex flex-wrap gap-2">
              {DESK_UPLOAD_MODES.map((m) => (
                <button
                  type="button"
                  key={m}
                  onClick={() => setDraft((d) => (d ? { ...d, reportMode: m, allowReport: m !== "none", reportRequired: m === "none" ? false : d.reportRequired } : d))}
                  className={`px-3 py-2 sm:py-1.5 rounded-full border text-xs font-semibold ${draft.reportMode === m ? "bg-[#008C8C] text-white border-[#008C8C]" : "bg-white text-slate-700 border-slate-300"}`}
                >
                  {draft.reportMode === m ? "✓ " : ""}
                  {DESK_UPLOAD_MODE_LABELS[m]}
                </button>
              ))}
            </div>
            {draft.reportMode !== "none" && (
              <label className="flex items-center gap-2 text-sm sm:text-xs">
                <input type="checkbox" checked={draft.reportRequired} onChange={(e) => set("reportRequired", e.target.checked)} />
                Required (cannot save without it – or “Done – attach report later”)
              </label>
            )}
            <div className="text-[11px] text-slate-500">Need several named uploads (e.g. “Dental photo”, “Signed consent”)? Add fields of type “Photo / file upload” below.</div>
          </div>

          <div>
            <div className="text-xs font-bold text-slate-600 mb-1">Who works here</div>
            <label className="flex items-center gap-2 text-sm sm:text-xs py-1">
              <input type="radio" checked={draft.staffMode === "EXISTING"} onChange={() => set("staffMode", "EXISTING")} /> Existing staff
            </label>
            {draft.staffMode === "EXISTING" && (
              <div className="flex flex-wrap gap-2 pl-6 pb-2">
                {DESK_OPERATOR_ROLE_CHOICES.map((c) => {
                  const on = draft.operatorRoles.includes(c.role);
                  return (
                    <button
                      type="button"
                      key={c.role}
                      onClick={() => set("operatorRoles", on ? draft.operatorRoles.filter((r) => r !== c.role) : [...draft.operatorRoles, c.role])}
                      className={`px-3 py-2 sm:py-1 rounded-full border text-xs font-semibold ${on ? "bg-[#008C8C] text-white border-[#008C8C]" : "bg-white text-slate-700 border-slate-300"}`}
                    >
                      {on ? "✓ " : ""}
                      {c.label}
                    </button>
                  );
                })}
              </div>
            )}
            <label className="flex items-center gap-2 text-sm sm:text-xs py-1">
              <input type="radio" checked={draft.staffMode === "NEW_ROLE"} onChange={() => set("staffMode", "NEW_ROLE")} /> New role (login opens only this desk)
            </label>
            {draft.staffMode === "NEW_ROLE" && (
              <div className="pl-6 space-y-1">
                <input value={draft.roleLabel} onChange={(e) => set("roleLabel", e.target.value)} placeholder="e.g. Dental Technician" className={inputCls} />
                <div className="text-[11px] text-slate-500">After saving, create the logins on the Staff page with role “Desk staff (new role)”.</div>
              </div>
            )}
            <div className="text-[11px] text-slate-500 mt-1">Camp Coordinator and Super Admin can always cover a desk.</div>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-xs font-bold text-slate-600">Fields at this desk</div>
              <button type="button" onClick={() => set("fields", [...draft.fields, newField()])} className="px-3 py-2 sm:py-1.5 border border-slate-300 rounded-lg text-xs font-bold">
                + Add field
              </button>
            </div>
            {draft.fields.length === 0 && <div className="text-[11px] text-slate-500">No fields yet. A desk with only a report upload also works.</div>}
            {draft.fields.map((f, i) => (
              <div key={i} className="border border-slate-200 rounded-xl p-3 space-y-2 bg-slate-50/60">
                <div className="grid grid-cols-1 sm:grid-cols-[1fr_160px] gap-2">
                  <input value={f.label} onChange={(e) => setField(i, { label: e.target.value })} placeholder="Field name, e.g. Caries present" className={inputCls} />
                  <select value={f.type} onChange={(e) => setField(i, { type: e.target.value as DeskFieldType, abnormalValues: [] })} className={inputCls}>
                    {DESK_FIELD_TYPES.map((t) => (
                      <option key={t} value={t}>{DESK_FIELD_TYPE_LABELS[t]}</option>
                    ))}
                  </select>
                </div>
                {f.type === "upload" && (
                  <div className="flex flex-wrap gap-2 text-xs">
                    {(["any", "photo"] as const).map((m) => (
                      <button type="button" key={m} onClick={() => setField(i, { uploadMode: m })} className={`px-2.5 py-1.5 sm:py-1 rounded-full border font-semibold ${f.uploadMode === m ? "bg-[#002642] text-white border-[#002642]" : "bg-white border-slate-300 text-slate-700"}`}>
                        {f.uploadMode === m ? "✓ " : ""}
                        {m === "any" ? "File or photo" : "Camera photo only"}
                      </button>
                    ))}
                  </div>
                )}
                {f.type === "select" && (
                  <input value={f.optionsText} onChange={(e) => setField(i, { optionsText: e.target.value })} placeholder="Choices, comma separated: Good, Fair, Poor" className={inputCls} />
                )}
                {f.type === "number" && (
                  <div className="grid grid-cols-3 gap-2">
                    <input value={f.unit} onChange={(e) => setField(i, { unit: e.target.value })} placeholder="Unit" className={inputCls} />
                    <input value={f.normalMin} onChange={(e) => setField(i, { normalMin: e.target.value })} placeholder="Normal min" inputMode="decimal" className={inputCls} />
                    <input value={f.normalMax} onChange={(e) => setField(i, { normalMax: e.target.value })} placeholder="Normal max" inputMode="decimal" className={inputCls} />
                  </div>
                )}
                {(f.type === "yesno" || f.type === "select") && fieldOptions(f).length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-slate-500">Abnormal answer(s):</span>
                    {fieldOptions(f).map((o) => {
                      const on = f.abnormalValues.includes(o);
                      return (
                        <button
                          type="button"
                          key={o}
                          onClick={() => setField(i, { abnormalValues: on ? f.abnormalValues.filter((x) => x !== o) : [...f.abnormalValues, o] })}
                          className={`px-2.5 py-1.5 sm:py-0.5 rounded-full border font-semibold ${on ? "bg-rose-600 text-white border-rose-600" : "bg-white border-slate-300 text-slate-700"}`}
                        >
                          {o}
                        </button>
                      );
                    })}
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={f.required} onChange={(e) => setField(i, { required: e.target.checked })} /> {f.type === "upload" ? "Must be attached" : "Must be filled"}
                  </label>
                  <div className="flex gap-1.5">
                    <button type="button" onClick={() => moveField(i, -1)} className="px-2.5 py-1.5 sm:py-1 border border-slate-300 rounded-lg" aria-label="Move up">↑</button>
                    <button type="button" onClick={() => moveField(i, 1)} className="px-2.5 py-1.5 sm:py-1 border border-slate-300 rounded-lg" aria-label="Move down">↓</button>
                    <button type="button" onClick={() => set("fields", draft.fields.filter((_, j) => j !== i))} className="px-2.5 py-1.5 sm:py-1 border border-rose-200 text-rose-700 rounded-lg font-bold">
                      Remove
                    </button>
                  </div>
                </div>
                {f.type === "number" && (f.normalMin || f.normalMax) && (
                  <div className="text-[11px] text-slate-500">
                    Normal: {deskFieldRange({ key: "x", label: f.label, type: "number", unit: f.unit, normalMin: f.normalMin === "" ? null : Number(f.normalMin), normalMax: f.normalMax === "" ? null : Number(f.normalMax) })} – values outside are flagged abnormal.
                  </div>
                )}
              </div>
            ))}
          </div>

          {error && <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800">{error}</div>}

          <div className="sticky bottom-0 -mx-4 sm:mx-0 px-4 sm:px-0 py-3 bg-white border-t border-slate-100 flex gap-2 justify-end">
            <button type="button" onClick={() => { setDraft(null); setError(""); }} className="flex-1 sm:flex-none px-5 py-3 sm:py-2 border border-slate-300 rounded-xl text-sm sm:text-xs font-semibold">
              Cancel
            </button>
            <button type="button" disabled={saving} onClick={handleSave} className="flex-[2] sm:flex-none px-6 py-3 sm:py-2 bg-[#008C8C] text-white rounded-xl text-sm sm:text-xs font-bold disabled:opacity-50">
              {saving ? "Saving…" : "Save desk"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
