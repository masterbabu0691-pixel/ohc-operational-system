// Last Updated: 20-11-2026 15:53 IST
// src/app/admin/services/page.tsx
"use client";

import React, { useState, useEffect, useMemo } from "react";
import { getAdminServices, createOrUpdateService } from "@/actions/admin-actions";
import { getLabParameterAliases, saveLabParameterAlias } from "@/actions/diagnostic-actions";
import { listDesks } from "@/actions/desk-actions";
import { Plus, Check, Sparkles, Pencil } from "lucide-react";

const MAIN_CATEGORIES = [
  { value: "VITALS_ANTHROPOMETRY", label: "Vitals & Anthropometry" },
  { value: "DIAGNOSTICS", label: "Diagnostics (X-Ray / ECG / PFT / Audio)" },
  { value: "PATHOLOGY", label: "Pathology (Blood / Urine / Stool / Special)" },
  { value: "DOCTOR_FITNESS", label: "Doctor Systemic Exam & Fitness" },
  { value: "CUSTOM_DESKS", label: "Other desks (added in settings)" },
];

const SUB_CATEGORY_OPTIONS: Record<string, string[]> = {
  VITALS_ANTHROPOMETRY: ["Anthropometry & Vitals", "Vision Screening"],
  DIAGNOSTICS: ["X-Ray", "ECG", "Spirometry / PFT", "Audiometry", "Other Diagnostic"],
  PATHOLOGY: ["Blood Test", "Urine Test", "Stool Test", "Special Test"],
  DOCTOR_FITNESS: ["Field Doctor Physical Exam", "Office Doctor Fitness Review"],
  CUSTOM_DESKS: ["Other desk"],
};

function toCamelKey(label: string) {
  return label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+(.)/g, (_, chr) => chr.toUpperCase())
    .replace(/[^a-zA-Z0-9]/g, "");
}

export default function AdminServicesPage() {
  const [services, setServices] = useState<any[]>([]);
  const [aliases, setAliases] = useState<any[]>([]);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [mainCategory, setMainCategory] = useState("PATHOLOGY");
  const [subCategory, setSubCategory] = useState("Blood Test");
  const [station, setStation] = useState<any>("PATHOLOGY_LAB");
  const [fieldsInput, setFieldsInput] = useState("Hb, WBC, Platelets");
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState("");
  // Desks added in Desks & Samples settings can also have tests.
  const [desks, setDesks] = useState<{ code: string; name: string; active: boolean }[]>([]);
  useEffect(() => {
    listDesks().then((r) => setDesks(r.desks));
  }, []);

  const [aliasKey, setAliasKey] = useState("sgpt");
  const [customAliasKey, setCustomAliasKey] = useState("");
  const [aliasLabel, setAliasLabel] = useState("SGPT / ALT");
  const [aliasUnit, setAliasUnit] = useState("U/L");
  const [aliasMin, setAliasMin] = useState("3");
  const [aliasMax, setAliasMax] = useState("35");
  const [aliasNormalText, setAliasNormalText] = useState("");
  const [aliasMinF, setAliasMinF] = useState("");
  const [aliasMaxF, setAliasMaxF] = useState("");
  const [aliasDoctor, setAliasDoctor] = useState("");
  const [aliasValues, setAliasValues] = useState("ALANINE AMINOTRANSFERASE (ALT/SGPT), ALT (SGPT) SERUM, SGPT, ALT");

  const load = async () => {
    const [list, aliasList] = await Promise.all([getAdminServices(), getLabParameterAliases()]);
    setServices(list);
    setAliases(aliasList);
  };

  useEffect(() => {
    load();
  }, []);

  const availableParamKeys = useMemo(() => {
    const map = new Map<string, string>();
    aliases.forEach((a) => map.set(a.canonicalKey, a.displayLabel || a.canonicalKey));
    services
      .filter((s) => s.station === "PATHOLOGY_LAB")
      .forEach((s) => {
        const fields: string[] = s.schemaDefinition?.fields || [];
        fields.forEach((f) => {
          const k = toCamelKey(f);
          if (k && !map.has(k)) map.set(k, f.trim());
        });
      });
    return Array.from(map.entries()).map(([key, label]) => ({ key, label }));
  }, [services, aliases]);

  const handleStationChange = (nextStation: string) => {
    setStation(nextStation);
    const desk = desks.find((d) => d.code === nextStation);
    if (desk) {
      setMainCategory("CUSTOM_DESKS");
      setSubCategory("Other desk");
      return;
    }
    if (nextStation === "PATHOLOGY_LAB" || nextStation === "PHLEBOTOMY") {
      setMainCategory("PATHOLOGY");
      setSubCategory("Blood Test");
    } else if (nextStation === "CHEST_XRAY") {
      setMainCategory("DIAGNOSTICS");
      setSubCategory("X-Ray");
    } else if (nextStation === "ECG") {
      setMainCategory("DIAGNOSTICS");
      setSubCategory("ECG");
    } else if (nextStation === "SPIROMETRY_PFT") {
      setMainCategory("DIAGNOSTICS");
      setSubCategory("Spirometry / PFT");
    } else if (nextStation === "AUDIOMETRY") {
      setMainCategory("DIAGNOSTICS");
      setSubCategory("Audiometry");
    } else if (nextStation === "VITALS_ANTHROPOMETRY" || nextStation === "VISION_SCREENING") {
      setMainCategory("VITALS_ANTHROPOMETRY");
      setSubCategory(nextStation === "VISION_SCREENING" ? "Vision Screening" : "Anthropometry & Vitals");
    } else {
      setMainCategory("DOCTOR_FITNESS");
      setSubCategory("Field Doctor Physical Exam");
    }
  };

  const handleEditService = (srv: any) => {
    setCode(srv.code);
    setName(srv.name);
    setStation(srv.station);
    setMainCategory(srv.mainCategory || "PATHOLOGY");
    setSubCategory(srv.subCategory || "Blood Test");
    const fields = Array.isArray(srv.schemaDefinition?.fields) ? srv.schemaDefinition.fields : [];
    setFieldsInput(fields.join(", "));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleSelectAliasDropdown = (selectedKey: string) => {
    setAliasKey(selectedKey);
    if (selectedKey === "__CUSTOM__") {
      setCustomAliasKey("");
      setAliasLabel("");
      setAliasUnit("");
      setAliasMin("");
      setAliasMax("");
      setAliasNormalText("");
      setAliasMinF("");
      setAliasMaxF("");
      setAliasDoctor("");
      setAliasValues("");
      return;
    }
    const found = aliases.find((a) => a.canonicalKey === selectedKey);
    if (found) {
      setAliasLabel(found.displayLabel || selectedKey);
      setAliasUnit(found.unit || "");
      setAliasMin(found.normalMin || "");
      setAliasMax(found.normalMax || "");
      setAliasNormalText(found.normalText || "");
      setAliasMinF(found.normalMinFemale || "");
      setAliasMaxF(found.normalMaxFemale || "");
      setAliasDoctor("");
      setAliasValues((found.aliases || []).join(", "));
    } else {
      const fromSvc = availableParamKeys.find((p) => p.key === selectedKey);
      setAliasLabel(fromSvc?.label || selectedKey);
      setAliasUnit("");
      setAliasMin("");
      setAliasMax("");
      setAliasNormalText("");
      setAliasValues((fromSvc?.label || selectedKey).toUpperCase());
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code || !name) {
      alert("Please provide test code and name.");
      return;
    }

    setIsSaving(true);
    const fieldsArray = fieldsInput.split(",").map((f) => f.trim()).filter(Boolean);
    const res = await createOrUpdateService({
      code,
      name,
      mainCategory,
      subCategory,
      station,
      fields: fieldsArray,
      isActive: true,
    });
    setIsSaving(false);

    if (res.success) {
      setMessage(`Service "${name}" saved! Any new lab parameters were also added to the OCR Alias Dictionary.`);
      setCode("");
      setName("");
      load();
    } else {
      alert("Error: " + res.error);
    }
  };

  const handleSaveAlias = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetKey = aliasKey === "__CUSTOM__" ? toCamelKey(customAliasKey) : aliasKey;
    if (!targetKey || !aliasLabel.trim()) {
      alert("Please provide a valid parameter key and display label.");
      return;
    }

    const res = await saveLabParameterAlias({
      canonicalKey: targetKey,
      displayLabel: aliasLabel,
      unit: aliasUnit,
      normalMin: aliasMin,
      normalMax: aliasMax,
      normalText: aliasNormalText,
      normalMinFemale: aliasMinF,
      normalMaxFemale: aliasMaxF,
      checkedByDoctor: aliasDoctor,
      aliases: aliasValues.split(",").map((a) => a.trim()).filter(Boolean),
    });
    if (res.success) {
      setMessage(`OCR Alias & Normal Range updated for "${aliasLabel}"!`);
      setAliasKey(targetKey);
      load();
    } else {
      alert("Error: " + res.error);
    }
  };

  // 05-12-2026 (owner: "looks too odd"): light design like the rest of the system, two tabs, search.
  const [tab, setTab] = useState<"tests" | "ocr">("tests");
  const [testSearch, setTestSearch] = useState("");
  const [aliasSearch, setAliasSearch] = useState("");
  const shownServices = services.filter((s) => {
    const t = testSearch.trim().toLowerCase();
    return !t || `${s.code} ${s.name} ${s.mainCategory ?? ""} ${s.subCategory ?? ""} ${(s.schemaDefinition?.fields || []).join(" ")}`.toLowerCase().includes(t);
  });
  const shownAliases = aliases.filter((a) => {
    const t = aliasSearch.trim().toLowerCase();
    return !t || `${a.canonicalKey} ${a.displayLabel} ${(a.aliases || []).join(" ")}`.toLowerCase().includes(t);
  });
  const notChecked = aliases.filter((a) => !a.reviewedByName).length;
  const input = "w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#008C8C] focus:ring-2 focus:ring-teal-100";
  const label = "block text-xs font-bold text-slate-700 mb-1";
  const card = "bg-white border border-slate-200 rounded-2xl shadow-sm";
  const toForm = () => document.getElementById("catalog-form")?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <div className="space-y-5 max-w-7xl mx-auto pb-12">
      <div className="space-y-1">
        <div className="flex items-center gap-2 text-[#008C8C] font-bold text-xs uppercase tracking-wider">
          <Sparkles className="w-4 h-4" /> Settings
        </div>
        <h1 className="text-xl sm:text-2xl font-black text-[#002642] tracking-tight">Tests &amp; lab reading (OCR)</h1>
        <p className="text-sm text-slate-500">The tests you offer, and how lab report values are recognised and checked against normal ranges.</p>
      </div>

      <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1 text-sm font-bold">
        {[
          { k: "tests" as const, t: `Tests (${services.length})` },
          { k: "ocr" as const, t: `Lab names & normal ranges (${aliases.length})` },
        ].map((x) => (
          <button key={x.k} type="button" onClick={() => setTab(x.k)} className={`px-4 py-2 rounded-lg transition ${tab === x.k ? "bg-white text-[#002642] shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>
            {x.t}
            {x.k === "ocr" && notChecked > 0 && <span className="ml-2 px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px]">{notChecked} to check</span>}
          </button>
        ))}
      </div>

      {message && (
        <div className="bg-emerald-50 border border-emerald-300 text-emerald-800 px-4 py-2.5 rounded-xl text-sm font-semibold flex items-center gap-2">
          <Check className="w-4 h-4" />
          <span>{message}</span>
        </div>
      )}

      {tab === "tests" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
          <form id="catalog-form" onSubmit={handleSave} className={`${card} p-5 space-y-4 lg:sticky lg:top-2`}>
            <h2 className="text-sm font-black text-[#002642] flex items-center gap-2">
              <Plus className="w-4 h-4 text-[#008C8C]" /> Add or change a test
            </h2>
            <div>
              <label className={label}>Test code *</label>
              <input type="text" placeholder="e.g. SRV_LIPID" value={code} onChange={(e) => setCode(e.target.value)} className={`${input} font-mono uppercase`} />
              <p className="text-[11px] text-slate-400 mt-1">Same code = you are changing that test.</p>
            </div>
            <div>
              <label className={label}>Test name *</label>
              <input type="text" placeholder="e.g. Lipid Profile" value={name} onChange={(e) => setName(e.target.value)} className={input} />
            </div>
            <div>
              <label className={label}>Done at which desk *</label>
              <select value={station} onChange={(e) => handleStationChange(e.target.value)} className={input}>
                <option value="PATHOLOGY_LAB">Pathology laboratory</option>
                <option value="CHEST_XRAY">X-ray</option>
                <option value="ECG">ECG</option>
                <option value="SPIROMETRY_PFT">Spirometry / PFT</option>
                <option value="AUDIOMETRY">Audiometry</option>
                <option value="VISION_SCREENING">Vision</option>
                <option value="VITALS_ANTHROPOMETRY">Vitals</option>
                <option value="DOCTOR_EXAMINATION">Doctor examination</option>
                {desks
                  .filter((d) => d.active)
                  .map((d) => (
                    <option key={d.code} value={d.code}>
                      {d.name} (added desk)
                    </option>
                  ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={label}>Category</label>
                <select
                  value={mainCategory}
                  onChange={(e) => {
                    const mc = e.target.value;
                    setMainCategory(mc);
                    setSubCategory(SUB_CATEGORY_OPTIONS[mc]?.[0] || "General");
                  }}
                  className={input}
                >
                  {MAIN_CATEGORIES.map((m) => (
                    <option key={m.value} value={m.value}>{m.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={label}>Group</label>
                <select value={subCategory} onChange={(e) => setSubCategory(e.target.value)} className={input}>
                  {(SUB_CATEGORY_OPTIONS[mainCategory] || ["General"]).map((sub) => (
                    <option key={sub} value={sub}>{sub}</option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className={label}>Values recorded (comma-separated)</label>
              <textarea rows={2} value={fieldsInput} onChange={(e) => setFieldsInput(e.target.value)} className={input} />
              <p className="text-[11px] text-slate-400 mt-1">New lab values are also added to “Lab names &amp; normal ranges”.</p>
            </div>
            <button type="submit" disabled={isSaving} className="w-full py-2.5 bg-[#008C8C] hover:bg-[#006e6e] text-white font-bold text-sm rounded-xl disabled:opacity-60">
              {isSaving ? "Saving…" : "Save test"}
            </button>
          </form>

          <div className={`lg:col-span-2 ${card} overflow-hidden`}>
            <div className="px-5 py-3 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center gap-2 justify-between">
              <div className="text-sm font-black text-[#002642]">All tests</div>
              <input value={testSearch} onChange={(e) => setTestSearch(e.target.value)} placeholder="Search test, code or value…" className={`${input} sm:w-72`} />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-slate-500 font-bold uppercase text-[10px] tracking-wider">
                  <tr>
                    <th className="py-2.5 px-4">Test</th>
                    <th className="py-2.5 px-4">Category / group</th>
                    <th className="py-2.5 px-4 text-right"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {shownServices.map((srv) => (
                    <tr key={srv.id} className="hover:bg-teal-50/40">
                      <td className="py-3 px-4 align-top">
                        <div className="font-bold text-slate-900">{srv.name}</div>
                        <div className="font-mono text-[11px] text-[#008C8C]">{srv.code}</div>
                        {(srv.schemaDefinition?.fields || []).length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-1.5">
                            {(srv.schemaDefinition?.fields || []).slice(0, 12).map((f: string) => (
                              <span key={f} className="px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px]">{f}</span>
                            ))}
                            {(srv.schemaDefinition?.fields || []).length > 12 && <span className="text-[10px] text-slate-400">+{(srv.schemaDefinition?.fields || []).length - 12} more</span>}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 align-top">
                        <span className="inline-block px-2 py-0.5 rounded-full bg-[#002642]/5 text-[#002642] text-[11px] font-bold">{srv.mainCategory || "PATHOLOGY"}</span>
                        <div className="text-[11px] text-slate-500 mt-1">{srv.subCategory || srv.station}</div>
                      </td>
                      <td className="py-3 px-4 text-right align-top">
                        <button
                          type="button"
                          onClick={() => { handleEditService(srv); toForm(); }}
                          className="px-3 py-1.5 border border-slate-200 hover:border-[#008C8C] hover:text-[#008C8C] text-slate-600 rounded-lg text-xs font-bold inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <Pencil className="w-3 h-3" /> Edit
                        </button>
                      </td>
                    </tr>
                  ))}
                  {shownServices.length === 0 && (
                    <tr><td colSpan={3} className="py-6 text-center text-sm text-slate-400">No test matches “{testSearch}”.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === "ocr" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
          <form id="catalog-form" onSubmit={handleSaveAlias} className={`${card} p-5 space-y-3 lg:sticky lg:top-2`}>
            <h2 className="text-sm font-black text-[#002642] flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#008C8C]" /> Lab value: names &amp; normal range
            </h2>
            <div>
              <label className={label}>Lab value</label>
              <select value={aliasKey} onChange={(e) => handleSelectAliasDropdown(e.target.value)} className={input}>
                {availableParamKeys.map((p) => (
                  <option key={p.key} value={p.key}>{p.label} ({p.key})</option>
                ))}
                <option value="__CUSTOM__">+ New lab value</option>
              </select>
            </div>
            {aliasKey === "__CUSTOM__" && (
              <div>
                <label className={label}>New value key *</label>
                <input type="text" placeholder="e.g. totalCholesterol" value={customAliasKey} onChange={(e) => setCustomAliasKey(e.target.value)} className={`${input} font-mono`} />
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={label}>Name on reports *</label>
                <input type="text" value={aliasLabel} onChange={(e) => setAliasLabel(e.target.value)} className={input} />
              </div>
              <div>
                <label className={label}>Unit</label>
                <input type="text" placeholder="e.g. U/L, mg/dl" value={aliasUnit} onChange={(e) => setAliasUnit(e.target.value)} className={input} />
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-2">
              <div className="text-[11px] font-black text-slate-600 uppercase tracking-wider">Normal range</div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">Min</label>
                  <input type="text" placeholder="e.g. 3" value={aliasMin} onChange={(e) => setAliasMin(e.target.value)} className={input} />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">Max</label>
                  <input type="text" placeholder="e.g. 35" value={aliasMax} onChange={(e) => setAliasMax(e.target.value)} className={input} />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">or text</label>
                  <input type="text" placeholder="e.g. Negative" value={aliasNormalText} onChange={(e) => setAliasNormalText(e.target.value)} className={input} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">Female min (if different)</label>
                  <input type="text" placeholder="blank = same" value={aliasMinF} onChange={(e) => setAliasMinF(e.target.value)} className={input} />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">Female max (if different)</label>
                  <input type="text" placeholder="blank = same" value={aliasMaxF} onChange={(e) => setAliasMaxF(e.target.value)} className={input} />
                </div>
              </div>
            </div>
            <div>
              <label className={label}>Range checked by doctor (name)</label>
              <input type="text" placeholder="e.g. Dr. A. Shah – blank if not checked" value={aliasDoctor} onChange={(e) => setAliasDoctor(e.target.value)} className={input} />
              <p className="text-[11px] text-slate-400 mt-1">Changing a range without a doctor&apos;s name marks it “Not checked” again.</p>
            </div>
            <div>
              <label className={label}>How labs write it (comma-separated)</label>
              <textarea rows={3} value={aliasValues} onChange={(e) => setAliasValues(e.target.value)} className={input} />
              <p className="text-[11px] text-slate-400 mt-1">Every spelling the lab reading should recognise, e.g. SGPT, ALT, ALT (SGPT) SERUM.</p>
            </div>
            <button type="submit" className="w-full py-2.5 bg-[#008C8C] hover:bg-[#006e6e] text-white font-bold text-sm rounded-xl">
              Save lab value
            </button>
          </form>

          <div className={`lg:col-span-2 ${card} overflow-hidden`}>
            <div className="px-5 py-3 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center gap-2 justify-between">
              <div className="text-sm font-black text-[#002642]">All lab values</div>
              <input value={aliasSearch} onChange={(e) => setAliasSearch(e.target.value)} placeholder="Search value or lab spelling…" className={`${input} sm:w-72`} />
            </div>
            {notChecked > 0 && (
              <div className="mx-5 mt-3 p-3 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-xs font-semibold">
                {notChecked} normal range(s) are standard defaults not yet checked by a doctor. Ask your doctor to check them, then save each one with the doctor&apos;s name.
              </div>
            )}
            <div className="divide-y divide-slate-100">
              {shownAliases.map((a) => (
                <div key={a.canonicalKey} className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-teal-50/40">
                  <div className="space-y-1.5 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-900">{a.displayLabel}</span>
                      <span className="font-mono text-[11px] text-[#008C8C]">{a.canonicalKey}</span>
                      {(a.normalMin || a.normalMax || a.normalText) && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800 font-semibold">
                          Normal: {a.normalMin || a.normalMax ? `${a.normalMin || "–"} – ${a.normalMax || "–"}` : a.normalText} {a.unit || ""}
                          {a.normalMinFemale || a.normalMaxFemale ? ` · F: ${a.normalMinFemale || a.normalMin || "–"} – ${a.normalMaxFemale || a.normalMax || "–"}` : ""}
                        </span>
                      )}
                      {a.reviewedByName ? (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-teal-50 border border-teal-200 text-teal-800">Checked: {a.reviewedByName}</span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 border border-amber-200 text-amber-800">Not checked by doctor</span>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {(a.aliases || []).slice(0, 10).map((x: string) => (
                        <span key={x} className="px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-mono">{x}</span>
                      ))}
                      {(a.aliases || []).length > 10 && <span className="text-[10px] text-slate-400">+{(a.aliases || []).length - 10} more</span>}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => { handleSelectAliasDropdown(a.canonicalKey); toForm(); }}
                    className="px-3 py-1.5 border border-slate-200 hover:border-[#008C8C] hover:text-[#008C8C] text-slate-600 rounded-lg text-xs font-bold inline-flex items-center gap-1 self-start shrink-0"
                  >
                    <Pencil className="w-3 h-3" /> Edit
                  </button>
                </div>
              ))}
              {shownAliases.length === 0 && <div className="py-6 text-center text-sm text-slate-400">No lab value matches “{aliasSearch}”.</div>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
