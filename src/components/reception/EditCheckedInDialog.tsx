"use client";
// "Edit details" for a person who is already checked in (owner decision 30-11-2026):
// Reception within 15 minutes of check-in, Camp Coordinator until the camp is completed, Super Admin always.
// The server decides; this form only collects the change and the reason. UHID and tests never change here.
import React, { useState } from "react";
import { X } from "lucide-react";
import { editCheckedInDetails } from "@/actions/reception-actions";

type Emp = {
  id: string;
  uhid: string;
  empCode: string;
  fullName: string;
  age?: number | null;
  gender?: string | null;
  phone?: string | null;
  heightCm?: string | null;
  weightKg?: string | null;
  specialContainerRequired?: boolean | null;
  specialContainerName?: string | null;
  validityMonths?: number | null;
};

const input = "w-full px-3 py-2 border border-slate-300 rounded-lg text-sm text-slate-900 bg-white focus:outline-none focus:border-[#008C8C]";
const label = "block text-[11px] font-bold text-slate-600 mb-1";

export function EditCheckedInDialog({ emp, campId, onClose, onSaved }: { emp: Emp; campId: string; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    fullName: emp.fullName || "",
    age: emp.age == null ? "" : String(emp.age),
    gender: (emp.gender || "").toUpperCase(),
    phone: emp.phone || "",
    heightCm: emp.heightCm || "",
    weightKg: emp.weightKg || "",
    special: Boolean(emp.specialContainerRequired),
    specialName: emp.specialContainerName || "",
    validityMonths: emp.validityMonths == null ? "" : String(emp.validityMonths),
    reason: "",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setF({ ...f, [k]: e.target.type === "checkbox" ? (e.target as HTMLInputElement).checked : e.target.value });

  const h = Number(f.heightCm), w = Number(f.weightKg);
  const bmi = h > 0 && w > 0 ? (w / (h / 100) ** 2).toFixed(1) : "—";

  const save = async () => {
    setError("");
    if (!f.reason.trim()) return setError("Write why this is being changed.");
    setSaving(true);
    const res = await editCheckedInDetails({
      employeeId: emp.id,
      campId,
      fullName: f.fullName,
      age: f.age,
      gender: f.gender,
      phone: f.phone,
      heightCm: f.heightCm,
      weightKg: f.weightKg,
      specialContainerRequired: f.special,
      specialContainerName: f.specialName,
      validityMonths: f.validityMonths,
      reason: f.reason,
    });
    setSaving(false);
    if (!res.success) return setError(("error" in res && res.error) || "Could not save.");
    onSaved();
  };

  return (
    <div className="fixed inset-0 bg-slate-950/60 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white rounded-t-2xl sm:rounded-2xl max-w-lg w-full p-4 sm:p-6 shadow-2xl space-y-4 max-h-[94vh] overflow-y-auto">
        <div className="flex items-start justify-between">
          <div>
            <h3 className="font-black text-[#002642]">Edit details</h3>
            <p className="text-xs text-slate-500">
              UHID <span className="font-mono font-bold text-slate-700">{emp.uhid}</span> stays the same · Emp ID {emp.empCode}
            </p>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600" aria-label="Close">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2">
            <label className={label}>Full name *</label>
            <input className={input} value={f.fullName} onChange={set("fullName")} />
          </div>
          <div>
            <label className={label}>Age</label>
            <input className={input} inputMode="numeric" value={f.age} onChange={set("age")} />
          </div>
          <div>
            <label className={label}>Gender</label>
            <select className={input} value={f.gender} onChange={set("gender")}>
              <option value="">—</option>
              <option value="MALE">Male</option>
              <option value="FEMALE">Female</option>
              <option value="OTHER">Other</option>
            </select>
          </div>
          <div className="col-span-2">
            <label className={label}>Phone</label>
            <input className={input} inputMode="tel" value={f.phone} onChange={set("phone")} />
          </div>
          <div>
            <label className={label}>Height (cm)</label>
            <input className={input} inputMode="decimal" value={f.heightCm} onChange={set("heightCm")} />
          </div>
          <div>
            <label className={label}>Weight (kg)</label>
            <input className={input} inputMode="decimal" value={f.weightKg} onChange={set("weightKg")} />
          </div>
          <div className="col-span-2 text-xs text-slate-600">
            BMI: <span className="font-bold text-slate-900">{bmi}</span>
          </div>
          <div className="col-span-2 flex items-center gap-2">
            <input id="edit-special" type="checkbox" checked={f.special} onChange={set("special")} />
            <label htmlFor="edit-special" className="text-xs font-bold text-slate-700">Needs a special container (e.g. Zinc)</label>
          </div>
          {f.special && (
            <div className="col-span-2">
              <label className={label}>Container name *</label>
              <input className={input} value={f.specialName} onChange={set("specialName")} placeholder="e.g. Zinc" />
            </div>
          )}
          <div className="col-span-2">
            <label className={label}>Certificate validity (months, empty = client default)</label>
            <input className={input} inputMode="numeric" value={f.validityMonths} onChange={set("validityMonths")} />
          </div>
          <div className="col-span-2">
            <label className={label}>Why is this being changed? *</label>
            <input className={input} value={f.reason} onChange={set("reason")} placeholder="e.g. name spelling wrong, weight typed wrong" />
          </div>
        </div>

        {error && <div className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2">{error}</div>}
        <p className="text-[11px] text-slate-500">
          Reception can edit within 15 minutes of check-in; the Camp Coordinator until the camp is completed; the Super Admin anytime. Every change is logged.
        </p>
        <div className="flex gap-2 justify-end">
          <button onClick={onClose} className="px-4 py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-700">
            Cancel
          </button>
          <button onClick={save} disabled={saving} className="px-4 py-2 bg-[#008C8C] hover:bg-[#006e6e] text-white rounded-xl text-xs font-bold disabled:opacity-60">
            {saving ? "Saving…" : "Save changes"}
          </button>
        </div>
      </div>
    </div>
  );
}
