"use client";
// src/app/templates/page.tsx
// Normal templates per desk (Phase 3C). Editable by Super Admin and Office Doctor; read-only for others.
import { useEffect, useState } from "react";
import { getNormalTemplates, saveNormalTemplates } from "@/actions/template-actions";
import { TEMPLATE_DESKS, defaultTemplates, type NormalTemplates, type TemplateDesk } from "@/lib/templates";
import { BackButton } from "@/components/shared/BackButton";

export default function NormalTemplatesPage() {
  const [templates, setTemplates] = useState<NormalTemplates>(defaultTemplates);
  const [canEdit, setCanEdit] = useState(false);
  const [savingDesk, setSavingDesk] = useState<TemplateDesk | null>(null);
  const [message, setMessage] = useState("");

  useEffect(() => {
    getNormalTemplates().then((r) => {
      setTemplates(r.templates);
      setCanEdit(r.canEdit);
    });
  }, []);

  const setText = (desk: TemplateDesk, key: string, text: string) =>
    setTemplates((t) => ({ ...t, [desk]: { ...t[desk], [key]: text } }));

  const save = async (desk: TemplateDesk) => {
    setSavingDesk(desk);
    setMessage("");
    const res = await saveNormalTemplates({ desk, values: templates[desk] });
    setSavingDesk(null);
    if (res.success) setMessage(`Saved: ${TEMPLATE_DESKS.find((d) => d.desk === desk)?.title}.`);
    else alert(res.error || "Could not save.");
  };

  const resetDesk = (desk: TemplateDesk) =>
    setTemplates((t) => ({ ...t, [desk]: { ...defaultTemplates()[desk] } }));

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 p-4 sm:p-6">
      <div className="max-w-5xl mx-auto space-y-5">
        <BackButton fallbackHref="/" label="Back" />
        <div className="border-b border-slate-200 pb-3">
          <h1 className="text-2xl font-black text-[#002642]">Normal Templates</h1>
          <p className="text-xs text-slate-500 max-w-3xl">
            This text is pre-filled at each desk when a patient is opened. Pre-filled boxes stay yellow (&quot;template – check&quot;)
            until staff change or confirm them, and saved records note which boxes were left as template. Leave a box empty for no
            template. BP, pulse, SpO2, height, weight and lab values are never pre-filled.
          </p>
          {!canEdit && (
            <p className="mt-2 text-xs font-bold text-amber-700">View only — Super Admin or Office Doctor can edit templates.</p>
          )}
          {message && <p className="mt-2 text-xs font-bold text-emerald-700">{message}</p>}
        </div>

        {TEMPLATE_DESKS.map((d) => (
          <section key={d.desk} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-black text-[#002642]">{d.title}</h2>
              {canEdit && (
                <div className="flex gap-2">
                  <button type="button" onClick={() => resetDesk(d.desk)} className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold">
                    Use standard wording
                  </button>
                  <button
                    type="button"
                    onClick={() => save(d.desk)}
                    disabled={savingDesk === d.desk}
                    className="px-4 py-1.5 rounded-lg bg-[#008C8C] text-white text-xs font-bold disabled:opacity-50"
                  >
                    {savingDesk === d.desk ? "Saving..." : "Save"}
                  </button>
                </div>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              {d.fields.map((f) => (
                <label key={f.key} className="block">
                  <span className="block font-semibold text-slate-600 mb-1">{f.label}</span>
                  <textarea
                    rows={f.key === "findingsSummary" ? 3 : 1}
                    value={templates[d.desk]?.[f.key] ?? ""}
                    onChange={(e) => setText(d.desk, f.key, e.target.value)}
                    disabled={!canEdit}
                    placeholder="(no template)"
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-xl disabled:bg-slate-50"
                  />
                </label>
              ))}
            </div>
            {d.desk === "VISION_SCREENING" && (
              <p className="text-[11px] text-slate-500">Vision templates must match a choice in the desk&apos;s lists (e.g. 6/6, N6, Normal), otherwise they are not pre-filled.</p>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
