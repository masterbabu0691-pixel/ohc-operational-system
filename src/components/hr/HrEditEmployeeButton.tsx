"use client";
// Client HR: edit one employee's details (owner 07-12-2026). Saves directly when the company allows it,
// otherwise (or when the report is already signed) it becomes a request for Vyora to approve.
import React, { useState } from "react";
import { Pencil, X } from "lucide-react";
import { getHrEditForm, hrSaveEmployeeDetails } from "@/actions/hr-edit-actions";
import { notify } from "@/lib/notify";

type Form = Extract<Awaited<ReturnType<typeof getHrEditForm>>, { success: true }>;
const input = "w-full px-3 py-2 border border-slate-300 rounded-xl text-sm bg-white";

export function HrEditEmployeeButton({ employeeId, name, onSaved }: { employeeId: string; name: string; onSaved?: () => void }) {
  const [form, setForm] = useState<Form | null>(null);
  const [v, setV] = useState<Form["details"] | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const open = async () => {
    setErr("");
    const r = await getHrEditForm(employeeId);
    if (!r.success) return notify(r.error, { warn: true });
    setForm(r);
    setV(r.details);
    setNote("");
  };
  const save = async () => {
    if (!v) return;
    setBusy(true);
    setErr("");
    const r = await hrSaveEmployeeDetails({ employeeId, details: v, note });
    setBusy(false);
    if (!r.success) return setErr(r.error);
    if ("nothing" in r && r.nothing) return setErr("Nothing was changed.");
    notify(r.applied ? `${name}: details saved.` : `${name}: change request sent to Vyora for approval.`, { title: r.applied ? "Saved" : "Sent", scrollTop: false });
    setForm(null);
    onSaved?.();
  };
  const set = (k: keyof Form["details"]) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV((p) => (p ? { ...p, [k]: e.target.value } : p));

  return (
    <>
      <button onClick={open} className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-[11px] font-bold inline-flex items-center gap-1 text-[#002642]" title="Edit employee details">
        <Pencil className="w-3 h-3" /> Edit
      </button>
      {form && v && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={() => setForm(null)}>
          <div className="bg-white w-full max-w-lg rounded-t-2xl sm:rounded-2xl p-5 space-y-3 max-h-[92dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="font-black text-[#002642]">Edit employee details</h3>
              <button onClick={() => setForm(null)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className={`text-xs rounded-lg p-2 border ${form.direct ? "bg-emerald-50 border-emerald-200 text-emerald-900" : "bg-amber-50 border-amber-200 text-amber-900"}`}>
              {form.direct
                ? "Changes are saved straight away (and recorded)."
                : form.signed
                  ? "The report is already signed – your change goes to Vyora for approval."
                  : "Your change goes to Vyora for approval."}
              {form.requestWaiting && <div className="font-bold mt-1">A change request for this employee is already waiting.</div>}
            </div>
            <div className="grid sm:grid-cols-2 gap-3 text-xs">
              <label className="sm:col-span-2">
                <span className="font-semibold text-slate-600">Name</span>
                <input className={input} value={v.fullName ?? ""} onChange={set("fullName")} />
              </label>
              <label>
                <span className="font-semibold text-slate-600">Department</span>
                <input className={input} value={v.department ?? ""} onChange={set("department")} />
              </label>
              <label>
                <span className="font-semibold text-slate-600">Designation</span>
                <input className={input} value={v.designation ?? ""} onChange={set("designation")} />
              </label>
              <label>
                <span className="font-semibold text-slate-600">Date of birth</span>
                <input type="date" className={input} value={v.dob ?? ""} onChange={set("dob")} />
              </label>
              <label>
                <span className="font-semibold text-slate-600">Age</span>
                <input inputMode="numeric" className={input} value={v.age ?? ""} onChange={set("age")} />
              </label>
              <label>
                <span className="font-semibold text-slate-600">Gender</span>
                <select className={input} value={v.gender ?? ""} onChange={set("gender")}>
                  <option value="">–</option>
                  {["Male", "Female", "Other"].map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                  {v.gender && !["Male", "Female", "Other", ""].includes(v.gender) && <option value={v.gender}>{v.gender}</option>}
                </select>
              </label>
              <label>
                <span className="font-semibold text-slate-600">Phone</span>
                <input inputMode="tel" className={input} value={v.phone ?? ""} onChange={set("phone")} />
              </label>
              <label className="sm:col-span-2">
                <span className="font-semibold text-slate-600">Agency / contractor</span>
                <select className={input} value={v.agencyId ?? ""} onChange={set("agencyId")}>
                  <option value="">Direct Payroll</option>
                  {form.agencies.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="sm:col-span-2">
                <span className="font-semibold text-slate-600">Note (why) – optional</span>
                <input className={input} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
              </label>
            </div>
            <p className="text-[11px] text-slate-500">Tests (X-ray, PFT, zinc …): use the &quot;Tests&quot; button next to the employee.</p>
            {err && <div className="text-xs text-rose-700 font-semibold">{err}</div>}
            <div className="flex gap-2">
              <button onClick={() => setForm(null)} className="flex-1 py-2 rounded-xl bg-slate-100 text-sm font-semibold">
                Cancel
              </button>
              <button onClick={save} disabled={busy} className="flex-1 py-2 rounded-xl bg-[#002642] text-white text-sm font-bold disabled:opacity-50">
                {busy ? "Saving…" : form.direct ? "Save" : "Send for approval"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
