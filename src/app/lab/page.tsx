// Last Updated: 20-11-2026 16:32 IST
// src/app/lab/page.tsx
"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import { getCampsList } from "@/actions/camp-actions";
import {
  getLabQueue,
  getLabParameterAliases,
  getLabTestCatalogue,
  markDiagnosticArrived,
  saveLabPathologyResult,
} from "@/actions/diagnostic-actions";
import { requestCorrectionUnlock } from "@/actions/clinical-actions";
import { checkPdfIdentityMatch, parseLabTextWithAliases, readLabReportText } from "@/lib/lab-reader";
import { fileUrl, uploadClinicalFile } from "@/lib/upload-client";
import { isParamAbnormal, rangeLabel, type LabParameter } from "@/lib/lab-params";
import type { LabTest } from "@/lib/lab-library";
import {
  Microscope,
  Upload,
  Sparkles,
  CheckCircle2,
  Building2,
  Search,
  Lock,
  Loader2,
  AlertTriangle,
} from "lucide-react";
import { BackButton } from "@/components/shared/BackButton";
import { StationAttendanceBar } from "@/components/shared/StationAttendanceBar";

/**
 * One patient's report reading. Each job belongs to ONE patient only: its values can only ever be
 * put into that patient's form, never into whoever happens to be open when it finishes.
 */
type LabReadJob = {
  status: "reading" | "done" | "failed";
  progress: string;
  files: { id: string; name: string }[];
  text: string;
  usedOcr: boolean;
  values: Record<string, string>;
  bloodGroup?: string;
  mismatch: boolean;
  mismatchNote: string;
  error?: string;
};

export default function LaboratoryQueuePage() {
  const [camps, setCamps] = useState<any[]>([]);
  const [selectedCampId, setSelectedCampId] = useState("");
  const [queue, setQueue] = useState<any[]>([]);
  const [aliases, setAliases] = useState<LabParameter[]>([]);
  // Lab tests that can be added as "Extra (not in package)", and the extras chosen for the open patient.
  const [catalogue, setCatalogue] = useState<LabTest[]>([]);
  const [extraTestIds, setExtraTestIds] = useState<string[]>([]);
  const [extraPick, setExtraPick] = useState("");
  const [selectedEmp, setSelectedEmp] = useState<any | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  const [bloodGroup, setBloodGroup] = useState("");
  const [labValues, setLabValues] = useState<Record<string, string>>({});
  // Phase 1: no pre-written "all normal" summary; the technician writes the actual findings.
  const [findingsSummary, setFindingsSummary] = useState("");
  const [isAbnormal, setIsAbnormal] = useState(false);

  // Report readings per patient (employeeId -> job). The technician can move on while one reads.
  const [jobs, setJobs] = useState<Record<string, LabReadJob>>({});
  const selectedIdRef = useRef<string | null>(null);
  const [identityMismatch, setIdentityMismatch] = useState(false);
  const [identityMismatchNote, setIdentityMismatchNote] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    async function load() {
      const [data, aliasRows] = await Promise.all([
        getCampsList(),
        getLabParameterAliases(),
      ]);
      getLabTestCatalogue().then(setCatalogue);
      setCamps(data);
      setAliases(aliasRows);
      if (data.length > 0) setSelectedCampId(data[0].id);
    }
    load();
  }, []);

  const loadQueue = async () => {
    if (!selectedCampId) return;
    const list = await getLabQueue(selectedCampId);
    setQueue(list);
    if (selectedEmp) {
      const updated = list.find((e) => e.employeeId === selectedEmp.employeeId);
      if (updated) setSelectedEmp(updated);
    }
  };

  useEffect(() => {
    loadQueue();
  }, [selectedCampId]);

  const aliasMap = useMemo(() => {
    const m = new Map<string, LabParameter>();
    aliases.forEach((a) => m.set(a.canonicalKey, a));
    return m;
  }, [aliases]);

  /** This patient's tests: package tests first, then tests added here as "Extra". */
  const patientTests = useMemo(() => {
    if (!selectedEmp) return [] as (LabTest & { extra: boolean })[];
    const pkg: LabTest[] = selectedEmp.labTests || [];
    const pkgIds = new Set(pkg.map((t) => t.id));
    const extras = extraTestIds
      .filter((id) => !pkgIds.has(id))
      .map((id) => catalogue.find((t) => t.id === id))
      .filter((t): t is LabTest => Boolean(t));
    return [...pkg.map((t) => ({ ...t, extra: false })), ...extras.map((t) => ({ ...t, extra: true }))];
  }, [selectedEmp, extraTestIds, catalogue]);

  const dynamicFields = useMemo(() => {
    const seen = new Set<string>();
    const list: { key: string; label: string; test: string; alias?: LabParameter }[] = [];
    for (const t of patientTests) {
      for (const key of t.keys) {
        if (seen.has(key)) continue;
        seen.add(key);
        const alias = aliasMap.get(key);
        list.push({ key, label: alias?.displayLabel || key, test: t.name, alias });
      }
    }
    return list;
  }, [patientTests, aliasMap]);

  const valuesAbnormal = (values: Record<string, string>, gender?: string | null) =>
    Object.entries(values).some(([k, v]) => isParamAbnormal(v, aliasMap.get(k), gender));

  const handleSelectEmp = (emp: any) => {
    setSelectedEmp(emp);
    selectedIdRef.current = emp.employeeId;
    const saved = emp.savedLabData || {};
    setBloodGroup(emp.bloodGroup || "");
    setLabValues({ ...saved });
    setFindingsSummary(emp.savedFindings || "");
    setIsAbnormal(Boolean(emp.savedAbnormal));
    setIdentityMismatch(Boolean(emp.identityMismatch));
    setIdentityMismatchNote(emp.identityMismatchNote || "");
    setExtraTestIds(emp.savedExtraServiceIds || []);
    setExtraPick("");
    // A finished reading for THIS patient fills THIS patient's form (for checking before saving).
    const job = jobs[emp.employeeId];
    if (job?.status === "done") {
      setLabValues({ ...saved, ...job.values });
      if (job.bloodGroup) setBloodGroup(job.bloodGroup);
      setIdentityMismatch(job.mismatch);
      setIdentityMismatchNote(job.mismatchNote);
      if (valuesAbnormal(job.values, emp.gender)) setIsAbnormal(true);
    }
  };

  const handleValueChange = (key: string, val: string) => {
    const next = { ...labValues, [key]: val };
    setLabValues(next);
    const anyAbn = dynamicFields.some((f) => isParamAbnormal(next[f.key], aliasMap.get(f.key), selectedEmp?.gender));
    if (anyAbn) setIsAbnormal(true);
  };

  const handleToggleArrived = async () => {
    if (!selectedEmp) return;
    const res = await markDiagnosticArrived(selectedEmp.employeeId, selectedCampId, "PATHOLOGY_LAB");
    if (res.success) {
      setSelectedEmp({ ...selectedEmp, arrivalStatus: res.arrivalStatus });
      loadQueue();
    } else {
      // Show why it was refused (previously failures were silently ignored).
      alert(res.error || "Could not update arrival status.");
    }
  };

  const updateJob = (employeeId: string, patch: Partial<LabReadJob>) =>
    setJobs((prev) => ({ ...prev, [employeeId]: { ...(prev[employeeId] as LabReadJob), ...patch } }));

  const handleOcrUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = "";
    // Snapshot of THIS patient and THIS patient's contracted fields: the result belongs to them only.
    const emp = selectedEmp;
    const fields = dynamicFields;
    if (picked.length === 0 || !emp) return;
    if (fields.length === 0) {
      alert("No lab tests in this patient's package. Add a test as \"Extra\" first, then upload the report.");
      return;
    }
    if (emp.isLocked || emp.checklistStatus === "COMPLETED") {
      alert("Lab values for this patient are already saved. Ask the coordinator to unlock before changing them.");
      return;
    }
    if (jobs[emp.employeeId]?.status === "reading") return;

    const id = emp.employeeId;
    setJobs((prev) => ({
      ...prev,
      [id]: { status: "reading", progress: "Starting...", files: [], text: "", usedOcr: false, values: {}, mismatch: false, mismatchNote: "" },
    }));

    try {
      let text = "";
      let usedOcr = false;
      const stored: { id: string; name: string }[] = [];
      for (const [i, file] of picked.entries()) {
        const label = picked.length > 1 ? `File ${i + 1} of ${picked.length}: ` : "";
        // Keep the PDF as the patient's lab report (stored securely) while its text is read.
        const [up, read] = await Promise.all([
          uploadClinicalFile(file, { kind: "LAB_REPORT", station: "PATHOLOGY_LAB", campId: selectedCampId, employeeId: id }),
          readLabReportText(file, (m) => updateJob(id, { progress: label + m })),
        ]);
        stored.push({ id: up.id, name: up.name });
        text += `\n=== ${file.name} ===\n${read.text}`;
        usedOcr = usedOcr || read.usedOcr;
      }

      const parsed = parseLabTextWithAliases(text, aliases);
      const values: Record<string, string> = {};
      fields.forEach((f) => {
        if (parsed[f.key]) values[f.key] = parsed[f.key];
      });
      const idCheck = checkPdfIdentityMatch(text, emp);
      const job: LabReadJob = {
        status: "done",
        progress: "",
        files: stored,
        text,
        usedOcr,
        values,
        bloodGroup: parsed.bloodGroup,
        mismatch: idCheck.mismatch,
        mismatchNote: idCheck.note,
      };
      setJobs((prev) => ({ ...prev, [id]: job }));

      // Fill the form now ONLY if this same patient is still open; otherwise their card shows "Scan done".
      if (selectedIdRef.current === id) {
        setLabValues((prev) => ({ ...prev, ...values }));
        if (parsed.bloodGroup) setBloodGroup(parsed.bloodGroup);
        setIdentityMismatch(idCheck.mismatch);
        setIdentityMismatchNote(idCheck.note);
        if (valuesAbnormal(values, emp.gender)) setIsAbnormal(true);
      }
    } catch (err: any) {
      updateJob(id, { status: "failed", progress: "", error: err?.message || "Could not read the file." });
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEmp) return;
    if (selectedEmp.arrivalStatus !== "ARRIVED") {
      alert("Mandatory Rule: Please click 'Mark As Arrived' first before saving Lab results.");
      return;
    }
    const job = jobs[selectedEmp.employeeId];
    if (job?.status === "reading") {
      alert("This patient's report is still being read. Please wait for 'Scan done'.");
      return;
    }

    setIsSaving(true);
    const res = await saveLabPathologyResult({
      employeeId: selectedEmp.employeeId,
      campId: selectedCampId,
      bloodGroup,
      labValues,
      findingsSummary,
      isAbnormal,
      identityMismatch,
      identityMismatchNote,
      extractedViaOcr: job?.status === "done",
      fileIds: job?.status === "done" ? job.files.map((f) => f.id) : [],
      extraServiceIds: patientTests.filter((t) => t.extra).map((t) => t.id),
    });
    setIsSaving(false);

    if (res.success) {
      const savedId = selectedEmp.employeeId;
      setJobs((prev) => {
        const next = { ...prev };
        delete next[savedId];
        return next;
      });
      selectedIdRef.current = null;
      alert(`Lab values saved for ${selectedEmp.fullName}!`);
      setSelectedEmp(null);
      loadQueue();
    } else {
      alert(res.error || "Save failed");
    }
  };

  const handleRequestUnlock = async () => {
    if (!selectedEmp) return;
    const reason = prompt(`Why does ${selectedEmp.fullName}'s Lab Report need correction?`);
    if (!reason?.trim()) return;
    await requestCorrectionUnlock({
      campId: selectedCampId,
      employeeId: selectedEmp.employeeId,
      station: "PATHOLOGY_LAB",
      reason,
    });
    alert("Correction request sent to Camp Coordinator.");
  };

  const filtered = queue.filter(
    (e) =>
      e.fullName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      e.uhid.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (e.labKitBarcode && e.labKitBarcode.toLowerCase().includes(searchQuery.toLowerCase()))
  );

  const mismatchCount = queue.filter((e) => e.identityMismatch).length;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 p-4 sm:p-6 space-y-5">
      <div className="max-w-7xl mx-auto space-y-5">
        <BackButton fallbackHref="/admin" label="Back to Dashboard" />

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <div className="flex items-center space-x-2 text-blue-600 font-bold text-xs uppercase tracking-wider">
              <Microscope className="w-4 h-4" />
              <span>Pathology & Lab Results Entry (Strict Package Mode)</span>
            </div>
            <h1 className="text-2xl font-black text-[#002642]">Laboratory Queue & Multi-Page PDF OCR</h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <StationAttendanceBar campId={selectedCampId} stationName="PATHOLOGY_LAB" />
            <select
              value={selectedCampId}
              onChange={(e) => setSelectedCampId(e.target.value)}
              className="px-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs font-bold"
            >
              {camps.map((c) => (
                <option key={c.id} value={c.id}>[{c.clientName}] {c.name}</option>
              ))}
            </select>
          </div>
        </div>

        {mismatchCount > 0 && (
          <div className="p-3 bg-rose-50 border border-rose-300 rounded-xl text-xs font-bold text-rose-800 flex items-center space-x-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>
              LAB IDENTITY MISMATCH ALERT: {mismatchCount} employee report(s) in this camp had a PDF Name/UHID/Barcode mismatch flag!
            </span>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                placeholder="Search name, UHID, or barcode..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 border border-slate-300 rounded-xl text-xs outline-none"
              />
            </div>

            <div className="space-y-2 max-h-[540px] overflow-y-auto">
              {filtered.map((emp) => (
                <div
                  key={emp.employeeId}
                  onClick={() => handleSelectEmp(emp)}
                  className={`p-3 rounded-xl border text-xs cursor-pointer transition space-y-1 ${
                    selectedEmp?.employeeId === emp.employeeId ? "border-blue-600 bg-blue-50/40" : "border-slate-200 bg-white"
                  }`}
                >
                  <div className="flex justify-between items-center gap-1">
                    <span className="font-bold text-[#002642] truncate">{emp.fullName}</span>
                    {emp.identityMismatch && (
                      <span className="px-1.5 py-0.5 bg-rose-600 text-white text-[9px] font-bold rounded">MISMATCH</span>
                    )}
                    {jobs[emp.employeeId]?.status === "reading" && (
                      <span className="px-1.5 py-0.5 bg-blue-100 text-blue-800 text-[9px] font-bold rounded flex items-center gap-1">
                        <Loader2 className="w-2.5 h-2.5 animate-spin" /> Reading
                      </span>
                    )}
                    {jobs[emp.employeeId]?.status === "done" && (
                      <span className="px-1.5 py-0.5 bg-emerald-600 text-white text-[9px] font-bold rounded">Scan done ✓</span>
                    )}
                    {jobs[emp.employeeId]?.status === "failed" && (
                      <span className="px-1.5 py-0.5 bg-amber-500 text-white text-[9px] font-bold rounded">Scan failed</span>
                    )}
                    {emp.checklistStatus === "COMPLETED" && (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-teal-700">
                    {emp.uhid} {emp.labKitBarcode ? `• Kit: ${emp.labKitBarcode}` : ""}
                  </div>
                  <div className="text-[10px] font-bold text-indigo-700 flex items-center space-x-1">
                    <Building2 className="w-3 h-3" />
                    <span>{emp.agencyName}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-2xl p-6 shadow-xs">
            {selectedEmp ? (
              <form onSubmit={handleSave} className="space-y-5">
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between text-xs">
                  <div>
                    <div className="font-black text-[#002642] text-sm">{selectedEmp.fullName}</div>
                    <div className="text-slate-500 font-mono">UHID: {selectedEmp.uhid} | Kit: {selectedEmp.labKitBarcode || "Not Scanned"}</div>
                  </div>
                  {selectedEmp.checklistStatus !== "COMPLETED" && (
                    <button
                      type="button"
                      onClick={handleToggleArrived}
                      className={`px-3.5 py-1.5 text-white rounded-lg font-bold ${
                        selectedEmp.arrivalStatus === "ARRIVED" ? "bg-blue-600" : "bg-[#002642]"
                      }`}
                    >
                      {selectedEmp.arrivalStatus === "ARRIVED" ? "Arrived" : "Mark As Arrived"}
                    </button>
                  )}
                </div>

                {selectedEmp.arrivalStatus !== "ARRIVED" && selectedEmp.checklistStatus !== "COMPLETED" && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs font-bold text-amber-900 flex items-center space-x-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>Mandatory: Click &quot;Mark As Arrived&quot; above before saving Lab results.</span>
                  </div>
                )}

                {identityMismatch && (
                  <div className="p-3.5 bg-rose-50 border-2 border-rose-500 rounded-xl text-xs font-bold text-rose-900 flex items-start space-x-2">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <div>
                      <div>PATIENT IDENTITY MISMATCH DETECTED IN PDF/IMAGE</div>
                      <div className="font-normal text-rose-700 mt-0.5">{identityMismatchNote}</div>
                    </div>
                  </div>
                )}

                {selectedEmp.isLocked && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-center justify-between text-xs">
                    <span className="flex items-center space-x-2 font-bold text-amber-900">
                      <Lock className="w-4 h-4 text-amber-600" />
                      <span>Lab Entry Locked.</span>
                    </span>
                    <button type="button" onClick={handleRequestUnlock} className="px-3 py-1 bg-amber-600 text-white rounded-lg font-bold">
                      Request Coordinator Unlock
                    </button>
                  </div>
                )}

                <div className="p-4 bg-blue-50/60 border border-blue-200 rounded-xl space-y-2">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="text-xs font-bold text-blue-900 flex items-center space-x-1.5">
                      <Sparkles className="w-4 h-4 text-blue-600" />
                      <span>Read this patient&apos;s lab report (fills contracted parameters only)</span>
                    </div>
                    {(() => {
                      const job = jobs[selectedEmp.employeeId];
                      const done = selectedEmp.isLocked || selectedEmp.checklistStatus === "COMPLETED";
                      const reading = job?.status === "reading";
                      return (
                        <label
                          className={`px-3.5 py-1.5 text-white rounded-lg text-xs font-bold flex items-center space-x-1.5 w-fit ${
                            done || reading ? "bg-slate-400 cursor-not-allowed" : "bg-blue-600 hover:bg-blue-700 cursor-pointer"
                          }`}
                        >
                          {reading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                          <span>{reading ? job.progress || "Reading..." : done ? "Lab entry already saved" : `Upload PDF(s) for ${selectedEmp.fullName}`}</span>
                          <input type="file" accept="image/*,application/pdf" multiple onChange={handleOcrUpload} className="hidden" disabled={done || reading} />
                        </label>
                      );
                    })()}
                  </div>
                  {jobs[selectedEmp.employeeId]?.status === "reading" && (
                    <div className="text-[11px] text-blue-800">You can open the next patient meanwhile. This patient&apos;s card will show &quot;Scan done ✓&quot;.</div>
                  )}
                  {jobs[selectedEmp.employeeId]?.status === "failed" && (
                    <div className="text-[11px] font-bold text-amber-800">
                      Could not read the file ({jobs[selectedEmp.employeeId].error}). Please enter the values by hand or upload again.
                    </div>
                  )}
                  {jobs[selectedEmp.employeeId]?.status === "done" && (
                    <div className="space-y-1">
                      <div className="text-[11px] font-bold text-emerald-800">
                        Scan done ✓ – {Object.keys(jobs[selectedEmp.employeeId].values).length} value(s) filled. Please check them before saving.
                        {jobs[selectedEmp.employeeId].usedOcr ? " (Some pages were scans – check carefully.)" : ""}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {jobs[selectedEmp.employeeId].files.map((f) => (
                          <a key={f.id} href={fileUrl(f.id)} target="_blank" rel="noreferrer" className="px-2 py-0.5 rounded-md border border-blue-200 bg-white text-[11px] font-semibold text-blue-800">
                            Open {f.name}
                          </a>
                        ))}
                      </div>
                      <details className="text-[10px] text-slate-600">
                        <summary className="cursor-pointer">Show text read from the report</summary>
                        <pre className="bg-white p-2 rounded border border-blue-100 max-h-40 overflow-y-auto whitespace-pre-wrap">{jobs[selectedEmp.employeeId].text}</pre>
                      </details>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">Blood Group</label>
                    <input type="text" value={bloodGroup} onChange={(e) => setBloodGroup(e.target.value)} placeholder="e.g. O +ve" disabled={selectedEmp.isLocked} className="w-full px-3 py-1.5 border rounded-xl" />
                  </div>
                </div>

                {patientTests.length === 0 && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs font-bold text-amber-900">
                    No lab tests in this patient&apos;s package. If a test was done anyway, add it below as &quot;Extra&quot;.
                  </div>
                )}

                {patientTests.map((t) => (
                  <div key={t.id} className="border border-slate-200 rounded-xl p-3 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-black text-[#002642]">{t.name}</span>
                      {t.extra && (
                        <span className="flex items-center gap-2">
                          <span className="px-1.5 py-0.5 bg-amber-500 text-white text-[10px] font-bold rounded">Extra (not in package)</span>
                          {!selectedEmp.isLocked && (
                            <button type="button" onClick={() => setExtraTestIds((ids) => ids.filter((id) => id !== t.id))} className="text-[11px] font-bold text-rose-700 underline">
                              Remove
                            </button>
                          )}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                      {dynamicFields
                        .filter((f) => f.test === t.name)
                        .map((field) => {
                          const val = labValues[field.key] || "";
                          const alias = field.alias;
                          const abnormal = isParamAbnormal(val, alias, selectedEmp.gender);
                          const range = alias ? rangeLabel(alias, selectedEmp.gender) : "";
                          return (
                            <div key={field.key}>
                              <label className="block font-semibold text-slate-600 mb-1 truncate" title={field.label}>
                                {field.label}
                              </label>
                              <input
                                type="text"
                                value={val}
                                onChange={(e) => handleValueChange(field.key, e.target.value)}
                                placeholder={range || "Enter result"}
                                disabled={selectedEmp.isLocked}
                                className={`w-full px-3 py-1.5 border rounded-xl ${
                                  abnormal ? "border-rose-500 bg-rose-50 font-bold text-rose-900" : "border-slate-300"
                                }`}
                              />
                              <div className={`mt-0.5 text-[10px] ${abnormal ? "font-bold text-rose-700" : "text-slate-400"}`}>
                                {abnormal ? "Abnormal · " : ""}
                                {range ? `Normal: ${range}` : alias?.unit || ""}
                              </div>
                            </div>
                          );
                        })}
                    </div>
                  </div>
                ))}

                {!selectedEmp.isLocked && selectedEmp.checklistStatus !== "COMPLETED" && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <select value={extraPick} onChange={(e) => setExtraPick(e.target.value)} className="px-2 py-1.5 border border-slate-300 rounded-lg">
                      <option value="">Add a test not in the package…</option>
                      {catalogue
                        .filter((t) => !patientTests.some((pt) => pt.id === t.id))
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                    </select>
                    <button
                      type="button"
                      disabled={!extraPick}
                      onClick={() => {
                        setExtraTestIds((ids) => Array.from(new Set([...ids, extraPick])));
                        setExtraPick("");
                      }}
                      className="px-3 py-1.5 rounded-lg bg-amber-500 text-white font-bold disabled:opacity-40"
                    >
                      Add as Extra
                    </button>
                    <span className="text-slate-500">Extra tests are shown to the Office Doctor and billing as &quot;not in package&quot;.</span>
                  </div>
                )}

                <div className="space-y-1 text-xs">
                  <label className="block font-semibold text-slate-600">Pathology Impression (optional)</label>
                  <textarea rows={2} value={findingsSummary} onChange={(e) => setFindingsSummary(e.target.value)} disabled={selectedEmp.isLocked} className="w-full px-3 py-2 border rounded-xl" />
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-slate-100">
                  <label className="flex items-center space-x-2 text-xs font-bold text-rose-700 cursor-pointer">
                    <input type="checkbox" checked={isAbnormal} onChange={(e) => setIsAbnormal(e.target.checked)} className="rounded text-rose-600" />
                    <span>Flag Abnormal Lab Result</span>
                  </label>
                  <button
                    type="submit"
                    disabled={isSaving || selectedEmp.isLocked}
                    className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-md disabled:opacity-40"
                  >
                    {isSaving ? "Saving..." : "Save & Lock Lab Report"}
                  </button>
                </div>
              </form>
            ) : (
              <div className="text-center py-20 text-slate-400 text-xs">
                Select an employee from the left queue to enter or OCR-scan lab values.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}