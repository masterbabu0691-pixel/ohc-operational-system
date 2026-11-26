"use client";
// src/app/admin/settings/page.tsx — Card & report settings (Super Admin edits, no code change).
import { useEffect, useState } from "react";
import { getSiteSettings, saveSiteSettings } from "@/actions/settings-actions";
import type { SiteSettings } from "@/lib/site-settings";

const FIELDS: { key: keyof SiteSettings; label: string; help?: string }[] = [
  { key: "qrUrl", label: "QR code link (health card)", help: "Printed as a QR code under the Valid Till date, e.g. www.vyorahealthcare.com" },
  { key: "companyName", label: "Company name (letterhead)" },
  { key: "regOffice", label: "Registered office address (letterhead)" },
  { key: "cin", label: "CIN (letterhead)" },
  { key: "phone", label: "Phone (letterhead footer)" },
  { key: "email", label: "Email (letterhead footer)" },
  { key: "website", label: "Website (letterhead footer)" },
];

export default function SiteSettingsPage() {
  const [s, setS] = useState<SiteSettings | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    getSiteSettings()
      .then((r) => {
        setS(r.settings);
        setCanEdit(r.canEdit);
      })
      .catch(() => setMsg("You are not allowed to view these settings."));
  }, []);

  const save = async () => {
    if (!s) return;
    setSaving(true);
    setMsg("");
    const r = await saveSiteSettings(s);
    setSaving(false);
    if (r.success && r.settings) {
      setS(r.settings);
      setMsg("Saved. New prints use these details.");
    } else alert(r.error || "Could not save.");
  };

  return (
    <div className="p-4 sm:p-6 max-w-3xl space-y-4">
      <div>
        <h1 className="text-xl font-black text-[#002642]">Card &amp; Report Settings</h1>
        <p className="text-xs text-slate-500">Change what is printed on health cards and summaries without any code change. Every change is logged.</p>
        {!canEdit && s && <p className="text-xs font-bold text-amber-700 mt-1">View only — only Super Admin can change these.</p>}
        {msg && <p className="text-xs font-bold text-emerald-700 mt-1">{msg}</p>}
      </div>
      {s && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
          {FIELDS.map((f) => (
            <label key={f.key} className="block text-xs">
              <span className="block font-semibold text-slate-700 mb-1">{f.label}</span>
              <input
                value={s[f.key]}
                disabled={!canEdit}
                onChange={(e) => setS({ ...s, [f.key]: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl disabled:bg-slate-50"
              />
              {f.help && <span className="block text-[11px] text-slate-500 mt-0.5">{f.help}</span>}
            </label>
          ))}
          {canEdit && (
            <button type="button" onClick={save} disabled={saving} className="px-5 py-2 rounded-xl bg-[#008C8C] text-white text-xs font-bold disabled:opacity-50">
              {saving ? "Saving..." : "Save settings"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
