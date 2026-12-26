// Last Updated: 20-11-2026 16:32 IST
// src/app/lab/page.tsx
"use client";

import { LabNotProcessedButton } from "@/components/lab/LabNotProcessedButton";
import { PersonStrip } from "@/components/shared/PersonStrip";
import { IdentityCheckBanner } from "@/components/shared/IdentityCheckBanner";
import { recheckArrival, DONE_LOCKED_MSG } from "@/lib/desk-recheck";
import React, { useState, useEffect, useMemo, useRef } from "react";
import { getCampsList } from "@/actions/camp-actions";
import {
  getLabQueue,
  getLabQueueSummary,
  getLabParameterAliases,
  getLabTestCatalogue,
  markDiagnosticArrived,
  saveLabPathologyResult,
} from "@/actions/diagnostic-actions";
import { requestCorrectionUnlock } from "@/actions/clinical-actions";
import { fileUrl } from "@/lib/upload-client";
import { useLabReading } from "@/components/lab/LabReadingProvider";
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

import { useLiveRefresh } from "@/lib/use-live-refresh";
import { notify } from "@/lib/notify";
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
  // 04-12-2026: the list is searched and paged on the server (fast on big camps / phones).
  const [summary, setSummary] = useState<{ total: number; mismatch: number }>({ total: 0, mismatch: 0 });
  const LAB_PAGE = 100;

  const [bloodGroup, setBloodGroup] = useState("");
  const [labValues, setLabValues] = useState<Record<string, string>>({});
  // Phase 1: no pre-written "all normal" summary; the technician writes the actual findings.
  const [findingsSummary, setFindingsSummary] = useState("");
  const [isAbnormal, setIsAbnormal] = useState(false);

  // Report readings per patient, kept app-wide (continue on other pages, resume after reopening).
  const { jobs, startReading, clearJob } = useLabReading();
  const appliedRef = useRef("");
  const [identityMismatch, setIdentityMismatch] = useState(false);
  const [identityMismatchNote, setIdentityMismatchNote] = useState("");
  // Ticked "I checked, it's correct" for a report whose name does not match.
  const [identityConfirmed, setIdentityConfirmed] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  // owner 26-12-2026: interim lab report (e.g. Zinc still in the lab) – sign-off allowed, final report added later
  const [isInterim, setIsInterim] = useState(false);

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

  const loadQueue = async (o?: { silent?: boolean }) => {
    if (!selectedCampId) return;
    const [list, sum] = await Promise.all([getLabQueue(selectedCampId, { search: searchQuery, limit: LAB_PAGE }), getLabQueueSummary(selectedCampId)]);
    setQueue(list);
    setSummary(sum);
    if (selectedEmp && !o?.silent) {
      const updated = list.find((e) => e.employeeId === selectedEmp.employeeId);
      if (updated) setSelectedEmp(updated);
    }
  };

  // Live queue: samples handed over / reports pending show up by themselves.
  useLiveRefresh(loadQueue, { enabled: Boolean(selectedCampId), paused: isSaving });

  useEffect(() => {
    loadQueue();
  }, [selectedCampId]);
  // search on the server, shortly after typing stops
  useEffect(() => {
    const t = setTimeout(() => loadQueue({ silent: true }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery]);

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

  // 0030 (owner 05-12-2026): Blood Group test → the Blood Group box is required; group + Rh pick-lists (e.g. "B +ve").
  const needsBloodGroup = patientTests.some((t) => t.code === "SRV_BLOOD_GROUP" || t.code === "SRV_BLOOD GROUP");
  const bgParsed = (() => {
    const s = String(bloodGroup || "").toUpperCase().replace(/\s+/g, "").replace(/RH/g, "").replace(/(POSITIVE|POS)$/, "+").replace(/(NEGATIVE|NEG)$/, "-").replace(/([+-])VE$/, "$1");
    const m = s.match(/^(AB|A|B|O)([+-])?$/);
    return { group: m?.[1] ?? "", rh: m?.[2] ?? "", unclear: Boolean(bloodGroup.trim()) && !m };
  })();
  const setBg = (group: string, rh: string) => setBloodGroup(group && rh ? `${group} ${rh === "+" ? "+ve" : "-ve"}` : group ? group : "");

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
    appliedRef.current = "";
    const saved = emp.savedLabData || {};
    setBloodGroup(emp.bloodGroup || "");
    setLabValues({ ...saved });
    setFindingsSummary(emp.savedFindings || "");
    setIsAbnormal(Boolean(emp.savedAbnormal));
    setIdentityMismatch(Boolean(emp.identityMismatch));
    setIdentityMismatchNote(emp.identityMismatchNote || "");
    // An earlier save already carries the check; a NEW reading asks again.
    setIdentityConfirmed(Boolean(emp.identityMismatch));
    setExtraTestIds(emp.savedExtraServiceIds || []);
    setExtraPick("");
    setIsInterim(false);
  };

  // A finished reading for the OPEN patient fills that patient's form once (for checking before
  // saving). Readings for other patients only show "Scan done" on their card.
  const openJob = selectedEmp ? jobs[selectedEmp.employeeId] : undefined;
  useEffect(() => {
    if (!selectedEmp || openJob?.status !== "done" || openJob.employeeId !== selectedEmp.employeeId) return;
    const key = `${openJob.employeeId}:${openJob.files.map((f) => f.id).join(",")}`;
    if (appliedRef.current === key) return;
    appliedRef.current = key;
    setLabValues((prev) => ({ ...prev, ...openJob.values }));
    if (openJob.bloodGroup) setBloodGroup(openJob.bloodGroup);
    setIdentityMismatch(openJob.mismatch);
    setIdentityMismatchNote(openJob.mismatchNote);
    setIdentityConfirmed(false);
    if (valuesAbnormal(openJob.values, selectedEmp.gender)) setIsAbnormal(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openJob, selectedEmp]);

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

  const handleOcrUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = "";
    // Snapshot of THIS patient and THIS patient's parameters: the result belongs to them only.
    const emp = selectedEmp;
    if (picked.length === 0 || !emp) return;
    if (dynamicFields.length === 0 && !needsBloodGroup) {
      alert("No lab tests in this patient's package. Add a test as \"Extra\" first, then upload the report.");
      return;
    }
    if (emp.isLocked || emp.checklistStatus === "COMPLETED") {
      alert("Lab values for this patient are already saved. Ask the coordinator to unlock before changing them.");
      return;
    }
    if (jobs[emp.employeeId]?.status === "reading") return;
    startReading({
      patient: emp,
      campId: selectedCampId,
      files: picked,
      fieldKeys: dynamicFields.map((f) => f.key),
      library: aliases,
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEmp) return;
    if (selectedEmp.arrivalStatus !== "ARRIVED") {
      const fresh = selectedEmp.arrivalStatus === "COMPLETED" ? await recheckArrival("diagnostic", selectedEmp.employeeId, selectedCampId, "PATHOLOGY_LAB") : null;
      if (fresh === "ARRIVED") selectedEmp.arrivalStatus = "ARRIVED";
      else {
        alert(fresh === "COMPLETED" ? DONE_LOCKED_MSG : "Mandatory Rule: Please click 'Mark As Arrived' first before saving Lab results.");
        return;
      }
    }
    const job = jobs[selectedEmp.employeeId];
    if (job?.status === "reading") {
      alert("This patient's report is still being read. Please wait for 'Scan done'.");
      return;
    }

    if (needsBloodGroup && !(bgParsed.group && bgParsed.rh)) {
      alert("Choose the blood group and Rh (+ve / -ve) – Blood Group is in this patient's package.");
      return;
    }
    if (bloodGroup.trim() && !(bgParsed.group && bgParsed.rh)) {
      alert("Blood group must be A, B, AB or O with Rh +ve / -ve.");
      return;
    }

    if (identityMismatch && !identityConfirmed) {
      alert(`MISMATCH: the report does not match ${selectedEmp.fullName}. Check it and tick "I checked, it's correct", or upload the right report.`);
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
      identityConfirmed,
      extractedViaOcr: job?.status === "done",
      fileIds: job?.status === "done" ? job.files.map((f) => f.id) : [],
      extraServiceIds: patientTests.filter((t) => t.extra).map((t) => t.id),
      interim: isInterim,
    });
    setIsSaving(false);

    if (res.success) {
      clearJob(selectedEmp.employeeId);
      notify(`Lab values saved for ${selectedEmp.fullName}.`);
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
    notify("Correction request sent to Camp Coordinator.");
  };

  // already searched on the server; also keep it instant while the next answer is on its way
  const filtered = queue.filter(
    (e) =>
      !searchQuery.trim() ||
      e.fullName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      e.uhid.toLowerCase().includes(searchQuery.toLowerCase()) ||
      String(e.empCode ?? "").toLowerCase().includes(searchQuery.toLowerCase()) ||
      (e.labKitBarcode && e.labKitBarcode.toLowerCase().includes(searchQuery.toLowerCase()))
  );

  const mismatchCount = summary.mismatch;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 p-3 sm:p-6 space-y-5">
      <div className="max-w-7xl mx-auto space-y-5">
        <BackButton fallbackHref="/admin" label="Back to Dashboard" />

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <div className="flex items-center space-x-2 text-blue-600 font-bold text-xs uppercase tracking-wider">
              <Microscope className="w-4 h-4" />
              <span>Pathology & Lab Results Entry (Strict Package Mode)</span>
            </div>
            <h1 className="text-lg sm:text-2xl font-black text-[#002642]">Laboratory Queue & Multi-Page PDF OCR</h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a href="/lab/bulk" className="px-3 py-2 rounded-xl bg-[#008C8C] text-white text-xs font-bold" title="Many lab report PDFs at once – matched to each person automatically">Bulk upload reports</a>
            <a href="/lab/report-handover" className="px-3 py-2 rounded-xl bg-[#002642] text-white text-xs font-bold" title="Scan the kit barcode on paper lab reports – received / pending, sorted by camp location and agency">Report handover (hard copy)</a>
            <StationAttendanceBar campId={selectedCampId} stationName="PATHOLOGY_LAB" />
            <select
              value={selectedCampId}
              onChange={(e) => setSelectedCampId(e.target.value)}
              className="w-full sm:w-auto px-3 py-2.5 sm:py-1.5 bg-white border border-slate-300 rounded-xl text-sm sm:text-xs font-bold"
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
          <div className={`bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3 ${selectedEmp ? "hidden lg:block" : ""}`}>
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                placeholder="Search name, UHID, code or barcode..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-3 py-2.5 sm:py-1.5 border border-slate-300 rounded-xl text-sm sm:text-xs outline-none"
              />
            </div>

            <div className="text-[11px] text-slate-500">
              {queue.length >= LAB_PAGE
                ? `Showing the first ${LAB_PAGE} of ${summary.total} – type a name, UHID, code or barcode to find anyone.`
                : `${filtered.length} of ${summary.total} checked-in people`}
            </div>
            <div className="space-y-2 lg:max-h-[540px] lg:overflow-y-auto">
              {filtered.map((emp) => (
                <div
                  key={emp.employeeId}
                  onClick={() => handleSelectEmp(emp)}
                  className={`p-3.5 sm:p-3 rounded-xl border text-xs cursor-pointer transition space-y-1 ${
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

          <div className={`lg:col-span-2 bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-xs ${selectedEmp ? "" : "hidden lg:block"}`}>
            {selectedEmp ? (
              <form onSubmit={handleSave} className="space-y-5 pb-28 lg:pb-0">
                <button type="button" onClick={() => setSelectedEmp(null)} className="lg:hidden -mt-1 text-sm font-bold text-blue-700">
                  ← Back to list
                </button>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-black text-[#002642] text-sm">{selectedEmp.fullName}</div>
                    <div className="text-slate-500 font-mono">UHID: {selectedEmp.uhid} | Kit: {selectedEmp.labKitBarcode || "Not Scanned"}</div>
                    <PersonStrip p={selectedEmp} className="mt-1.5" />
                  </div>
                  {selectedEmp.checklistStatus !== "COMPLETED" && (
                    <button
                      type="button"
                      onClick={handleToggleArrived}
                      className={`px-3.5 py-2.5 sm:py-1.5 text-white rounded-lg font-bold ${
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

                <IdentityCheckBanner
                  mismatch={identityMismatch}
                  note={identityMismatchNote}
                  confirmed={identityConfirmed}
                  onConfirm={setIdentityConfirmed}
                />
                {openJob?.status === "done" && openJob.employeeId === selectedEmp.employeeId && (openJob.notice || (openJob.notFound?.length ?? 0) > 0) && (
                  <div className="p-3 bg-amber-50 border border-amber-300 rounded-xl text-xs text-amber-900 space-y-1">
                    {openJob.notice && <div className="font-bold">{openJob.notice}</div>}
                    {(openJob.notFound?.length ?? 0) > 0 && (
                      <div>
                        Not found on the report: <span className="font-semibold">{openJob.notFound!.join(", ")}</span>. Type them in, or (new lab) ask the
                        Super Admin to add the lab&apos;s name for the test in the Test Catalogue.
                      </div>
                    )}
                  </div>
                )}

                {selectedCampId && (
                  <div className="flex justify-end">
                    <LabNotProcessedButton key={selectedEmp.employeeId} employeeId={selectedEmp.employeeId} campId={selectedCampId} />
                  </div>
                )}
                {selectedEmp.isLocked && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <span className="flex items-center space-x-2 font-bold text-amber-900">
                      <Lock className="w-4 h-4 text-amber-600" />
                      <span>Lab Entry Locked.</span>
                    </span>
                    <button type="button" onClick={handleRequestUnlock} className="px-3 py-2 sm:py-1 bg-amber-600 text-white rounded-lg font-bold">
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
                          className={`px-3.5 py-3 sm:py-1.5 text-white rounded-lg text-sm sm:text-xs font-bold flex items-center justify-center space-x-1.5 w-full sm:w-fit ${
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
                  <div className="col-span-2 sm:col-span-2">
                    <label className="block font-semibold text-slate-600 mb-1">
                      Blood Group{needsBloodGroup ? " *" : ""}
                      {needsBloodGroup && <span className="ml-1 font-normal text-teal-700">(in this client&apos;s package)</span>}
                    </label>
                    <div className="flex gap-2">
                      <select value={bgParsed.group} disabled={selectedEmp.isLocked} onChange={(e) => setBg(e.target.value, bgParsed.rh)} className="flex-1 px-3 py-2.5 sm:py-1.5 border rounded-xl text-sm sm:text-xs bg-white text-slate-900">
                        <option value="">Group…</option>
                        {["A", "B", "AB", "O"].map((g) => <option key={g} value={g}>{g}</option>)}
                      </select>
                      <select value={bgParsed.rh} disabled={selectedEmp.isLocked} onChange={(e) => setBg(bgParsed.group, e.target.value)} className="flex-1 px-3 py-2.5 sm:py-1.5 border rounded-xl text-sm sm:text-xs bg-white text-slate-900">
                        <option value="">Rh…</option>
                        <option value="+">Positive (+ve)</option>
                        <option value="-">Negative (-ve)</option>
                      </select>
                    </div>
                    {bgParsed.unclear && <p className="mt-1 text-[11px] font-semibold text-amber-700">Read from the report: &quot;{bloodGroup}&quot; – choose group and Rh.</p>}
                  </div>
                </div>

                {patientTests.length === 0 && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs font-bold text-amber-900">
                    No lab tests in this patient&apos;s package. If a test was done anyway, add it below as &quot;Extra&quot;.
                  </div>
                )}

                {patientTests.map((t) => (
                  <div key={t.id} className="border border-slate-200 rounded-xl p-3 space-y-2">
                    {t.keys.length === 0 && (t.code === "SRV_BLOOD_GROUP" || t.code === "SRV_BLOOD GROUP") && (
                      <p className="text-[11px] text-slate-500 order-last">Recorded in the Blood Group box above (group + Rh).</p>
                    )}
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
                                className={`w-full px-3 py-2.5 sm:py-1.5 border rounded-xl text-sm sm:text-xs ${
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
                    <select value={extraPick} onChange={(e) => setExtraPick(e.target.value)} className="flex-1 sm:flex-none px-2 py-2.5 sm:py-1.5 border border-slate-300 rounded-lg">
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
                      className="px-3 py-2.5 sm:py-1.5 rounded-lg bg-amber-500 text-white font-bold disabled:opacity-40"
                    >
                      Add as Extra
                    </button>
                    <span className="text-slate-500">Extra tests are shown to the Office Doctor and billing as &quot;not in package&quot;.</span>
                  </div>
                )}

                <div className="space-y-1 text-xs">
                  <label className="block font-semibold text-slate-600">Pathology Impression (optional)</label>
                  <textarea rows={2} value={findingsSummary} onChange={(e) => setFindingsSummary(e.target.value)} disabled={selectedEmp.isLocked} className="w-full px-3 py-2 border rounded-xl text-sm sm:text-xs" />
                </div>

                <div className="fixed bottom-0 inset-x-0 z-40 bg-white border-t border-slate-200 p-3 space-y-2 lg:space-y-0 lg:static lg:z-auto lg:bg-transparent lg:p-0 lg:pt-3 lg:border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between">
                  <label className="flex items-center space-x-2 text-xs font-bold text-rose-700 cursor-pointer">
                    <input type="checkbox" checked={isAbnormal} onChange={(e) => setIsAbnormal(e.target.checked)} className="rounded text-rose-600" />
                    <span>Flag Abnormal Lab Result</span>
                  </label>
                  <label className="flex items-center space-x-2 text-xs font-bold text-amber-700 cursor-pointer" title="Some results (e.g. Zinc) are still running in the lab – the doctor can sign; the summary prints 'Report awaited'; add the final report later">
                    <input type="checkbox" checked={isInterim} onChange={(e) => setIsInterim(e.target.checked)} disabled={selectedEmp.isLocked} className="rounded text-amber-600" />
                    <span>Interim report – some results awaited (e.g. Zinc)</span>
                  </label>
                  <button
                    type="submit"
                    disabled={isSaving || selectedEmp.isLocked}
                    className="w-full lg:w-auto px-6 py-3.5 lg:py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-base lg:text-xs font-bold shadow-md disabled:opacity-40"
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