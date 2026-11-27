"use client";
// src/app/admin/settings/page.tsx — Card & report settings (Super Admin edits, no code change):
// QR link, letterhead details, Vyora's round stamp, and approval of doctors' signatures.
import { useEffect, useState } from "react";
import { getSiteSettings, saveSiteSettings, uploadStampImage } from "@/actions/settings-actions";
import { listPendingSignatures, reviewSignature } from "@/actions/signature-actions";
import type { SiteSettings } from "@/lib/site-settings";
import { fileUrl } from "@/lib/upload-client";
import { SpecialistConfigPanel } from "@/components/admin/SpecialistConfigPanel";

const FIELDS: { key: keyof SiteSettings; label: string; help?: string }[] = [
  { key: "qrUrl", label: "QR code link (health card)", help: "Printed as a QR code under the Valid Till date, e.g. www.vyorahealthcare.com" },
  { key: "companyName", label: "Company name (letterhead & under the doctor's signature)" },
  { key: "regOffice", label: "Registered office address (letterhead)" },
  { key: "cin", label: "CIN (letterhead)" },
  { key: "phone", label: "Phone (letterhead footer)" },
  { key: "email", label: "Email (letterhead footer)" },
  { key: "website", label: "Website (letterhead footer)" },
];

type Pending = Awaited<ReturnType<typeof listPendingSignatures>>[number];

export default function SiteSettingsPage() {
  const [s, setS] = useState<SiteSettings | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");
  const [pending, setPending] = useState<Pending[]>([]);

  const loadPending = () => listPendingSignatures().then(setPending);
  useEffect(() => {
    getSiteSettings()
      .then((r) => {
        setS(r.settings);
        setCanEdit(r.canEdit);
        if (r.canEdit) loadPending();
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

  const pickStamp = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    if (!/^image\/(png|jpeg|webp)$/.test(f.type)) return alert("Choose a PNG or JPG image of the stamp.");
    if (f.size > 1024 * 1024) return alert("The image is larger than 1 MB.");
    const reader = new FileReader();
    reader.onload = async () => {
      const r = await uploadStampImage({ imageDataUrl: String(reader.result) });
      if (r.success && r.settings) {
        setS(r.settings);
        setMsg("Stamp image uploaded and selected.");
      } else alert(r.error || "Upload failed.");
    };
    reader.readAsDataURL(f);
  };

  const review = async (p: Pending, approve: boolean) => {
    const reason = approve ? "" : prompt(`Why is ${p.name}'s signature rejected?`) || "";
    if (!approve && !reason.trim()) return;
    const r = await reviewSignature({ userId: p.userId, approve, reason });
    if (r.success) {
      setMsg(approve ? `${p.name}'s signature approved.` : `${p.name}'s signature rejected.`);
      loadPending();
    } else alert(r.error || "Could not update.");
  };

  return (
    <div className="p-4 sm:p-6 max-w-3xl space-y-4">
      <div>
        <h1 className="text-xl font-black text-[#002642]">Card &amp; Report Settings</h1>
        <p className="text-xs text-slate-500">Change what is printed on health cards and summaries without any code change. Every change is logged.</p>
        {!canEdit && s && <p className="text-xs font-bold text-amber-700 mt-1">View only — only Super Admin can change these.</p>}
        {msg && <p className="text-xs font-bold text-emerald-700 mt-1">{msg}</p>}
      </div>

      {canEdit && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
          <h2 className="text-sm font-black text-[#002642]">Doctor signatures waiting for approval ({pending.length})</h2>
          {pending.length === 0 && <p className="text-xs text-slate-500">Nothing waiting. Doctors add their signature from &quot;My signature&quot; on the Office Doctor page.</p>}
          {pending.map((p) => (
            <div key={p.userId} className="flex flex-wrap items-center gap-3 border border-slate-200 rounded-xl p-2 text-xs">
              <div className="min-w-[160px]">
                <div className="font-bold text-[#002642]">{p.name}</div>
                <div className="text-slate-500">
                  {p.qualification || "—"} · Reg {p.registrationNumber || "—"}
                </div>
              </div>
              {p.pendingFileId && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={fileUrl(p.pendingFileId)} alt="New signature" className="h-12 border rounded bg-white" />
              )}
              {p.currentFileId && <span className="text-slate-400">(replaces current)</span>}
              <div className="ml-auto flex gap-2">
                <button type="button" onClick={() => review(p, true)} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-bold">
                  Approve
                </button>
                <button type="button" onClick={() => review(p, false)} className="px-3 py-1.5 rounded-lg border border-rose-300 text-rose-700 font-bold">
                  Reject
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {s && <SpecialistConfigPanel />}

      {s && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 text-xs">
          <h2 className="text-sm font-black text-[#002642]">Round stamp (summary &amp; health card)</h2>
          <div className="flex flex-wrap gap-3">
            {[
              ["none", "No stamp"],
              ["drawn", "Drawn stamp (text below)"],
              ["image", "Uploaded stamp image"],
            ].map(([v, l]) => (
              <label key={v} className="flex items-center gap-1.5">
                <input type="radio" name="stampMode" disabled={!canEdit} checked={s.stampMode === v} onChange={() => setS({ ...s, stampMode: v })} />
                {l}
              </label>
            ))}
          </div>
          {s.stampMode === "drawn" && (
            <label className="block">
              <span className="block font-semibold text-slate-700 mb-1">Stamp text</span>
              <input value={s.stampText} disabled={!canEdit} onChange={(e) => setS({ ...s, stampText: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
            </label>
          )}
          <div className="flex items-center gap-3">
            {s.stampImageFileId && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={fileUrl(s.stampImageFileId)} alt="Stamp" className="h-16 w-16 object-contain border rounded-full bg-white" />
            )}
            {canEdit && (
              <label className="px-3 py-1.5 border rounded-lg cursor-pointer font-semibold">
                {s.stampImageFileId ? "Replace stamp image" : "Upload stamp image"}
                <input type="file" accept="image/png,image/jpeg,image/webp" onChange={pickStamp} className="hidden" />
              </label>
            )}
          </div>
          <p className="text-[11px] text-slate-500">
            The fitness word inside the drawn stamp is a per-client choice (Client Manager → &quot;Show fitness word in stamp&quot;). Doctors never upload stamps.
          </p>
        </div>
      )}

      {s && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
          <h2 className="text-sm font-black text-[#002642]">QR link &amp; letterhead</h2>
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
        </div>
      )}

      {s && canEdit && (
        <button type="button" onClick={save} disabled={saving} className="px-5 py-2 rounded-xl bg-[#008C8C] text-white text-xs font-bold disabled:opacity-50">
          {saving ? "Saving..." : "Save settings"}
        </button>
      )}
    </div>
  );
}
