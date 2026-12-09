// src/app/doctor/field/page.tsx
"use client";

import { PersonStrip } from "@/components/shared/PersonStrip";
import { CampServerNotice } from "@/components/shared/CampServerNotice";
import { runOrQueue } from "@/lib/save-queue";
import { AddedDeskTabs } from "@/components/desk/AddedDeskTabs";
import { recheckArrival, DONE_LOCKED_MSG } from "@/lib/desk-recheck";
import React, { useState, useEffect } from "react";
import { getCampsList } from "@/actions/camp-actions";
import {
  getStationEmployeesWithStatus,
  getStationCounts,
  toggleEmployeeArrivalAtStation,
  submitFieldDoctorExam,
  requestCorrectionUnlock,
  getClinicalLists,
} from "@/actions/clinical-actions";
import {
  EMPTY_HISTORY,
  FieldHistoryForm,
  historyMissing,
  historyPayload,
  type FieldHistoryState,
} from "@/components/doctor/FieldHistoryForm";
import { Search, Building2, Edit3, CheckCircle2, Clock, Lock, AlertTriangle } from "lucide-react";
import { BackButton } from "@/components/shared/BackButton";
import { PreviousVisitsPanel } from "@/components/persons/PreviousVisitsPanel";
import { StationAttendanceBar } from "@/components/shared/StationAttendanceBar";
import { useLiveRefresh } from "@/lib/use-live-refresh";
import { notify } from "@/lib/notify";
import {
  TemplateBanner,
  TemplateNote,
  prefill,
  templateInputClass,
  useNormalTemplates,
  useTemplateTracker,
} from "@/components/shared/useNormalTemplates";

const FINDING_FIELDS = [
  { key: "entFinding", label: "ENT", normal: "Normal" },
  { key: "oralFinding", label: "Oral", normal: "Normal, Good Oral Hygiene" },
  { key: "headNeckFinding", label: "Head & Neck", normal: "Normal, No Lymphadenopathy" },
  { key: "cvsFinding", label: "Cardiovascular (CVS)", normal: "S1 S2 Normal, No Murmurs" },
  { key: "rsFinding", label: "Respiratory (RS / Lungs & Chest)", normal: "Bilateral Vesicular Breath Sounds Clear" },
  { key: "abdomenFinding", label: "Abdomen", normal: "Soft, No Organomegaly" },
  { key: "cnsFinding", label: "CNS / Reflexes", normal: "Reflexes Intact, Normal" },
  { key: "musculoskeletal", label: "Spine & Musculoskeletal", normal: "Spine and joints range of motion normal" },
  { key: "skinInspection", label: "Skin Inspection", normal: "Normal, No occupational dermatosis" },
  { key: "herniaHydrocele", label: "Hernia / Hydrocele", normal: "Absent" },
] as const;
type FindingKey = (typeof FINDING_FIELDS)[number]["key"];
const EMPTY_FINDINGS = Object.fromEntries(FINDING_FIELDS.map((f) => [f.key, ""])) as Record<FindingKey, string>;

export default function FieldDoctorPortal() {
  const [camps, setCamps] = useState<any[]>([]);
  const [selectedCampId, setSelectedCampId] = useState("");
  const [employees, setEmployees] = useState<any[]>([]);
  const [selectedEmp, setSelectedEmp] = useState<any | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [queueTab, setQueueTab] = useState<"pending" | "completed">("pending");
  // Big camps: only this tab + search (first 100) comes from the server; counts separately.
  const [counts, setCounts] = useState({ waiting: 0, done: 0 });

  // Optional Vitals Re-write (BP, Pulse, SpO2 ONLY)
  const [rewriteVitals, setRewriteVitals] = useState(false);
  const [docBpSys, setDocBpSys] = useState("");
  const [docBpDia, setDocBpDia] = useState("");
  const [docPulse, setDocPulse] = useState("");
  const [docSpo2, setDocSpo2] = useState("");

  // Physical Examination Only. Phase 1: every finding starts EMPTY and must be entered.
  // The doctor may explicitly apply standard "normal" wording to the fields still empty
  // (an attested action), but nothing is pre-filled.
  const [findings, setFindings] = useState<Record<FindingKey, string>>(EMPTY_FINDINGS);
  // Phase 3C: normal templates are pre-filled when a patient is opened (owner decision);
  // a box stays "template" (yellow) until the doctor changes or confirms it.
  const templates = useNormalTemplates();
  const tpl = useTemplateTracker();
  const setFinding = (key: FindingKey, value: string) => {
    tpl.touch(key);
    setFindings((f) => ({ ...f, [key]: value }));
  };
  const missingFindings = FINDING_FIELDS.filter((f) => !findings[f.key].trim());
  const [clinicalRemarks, setClinicalRemarks] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  // Phase 3: past history, present complaints, co-morbidities (with medicine and duration).
  const [history, setHistory] = useState<FieldHistoryState>(EMPTY_HISTORY);
  const [lists, setLists] = useState<{ pastHistory: string[]; comorbidities: string[] }>({ pastHistory: [], comorbidities: [] });

  useEffect(() => {
    async function load() {
      const [data, l] = await Promise.all([getCampsList(), getClinicalLists()]);
      setLists(l);
      setCamps(data);
      if (data.length > 0) setSelectedCampId(data[0].id);
    }
    load();
  }, []);

  const loadList = async (o?: { silent?: boolean }) => {
    try {
    if (!selectedCampId) return;
    // List + counts together (one wait instead of two).
    const [list, c] = await Promise.all([
      getStationEmployeesWithStatus(selectedCampId, "FIELD_DOCTOR_EXAM", { tab: queueTab, search: searchQuery, limit: 100 }),
      getStationCounts(selectedCampId, "FIELD_DOCTOR_EXAM"),
    ]);
    setCounts(c);
    setEmployees(list);
    if (selectedEmp && !o?.silent) {
      const updated = list.find((e) => e.id === selectedEmp.id);
      if (updated) setSelectedEmp(updated);
    }
    } catch {
      // No network: keep showing the current list (saves are kept and sent later).
      return undefined;
    }
  };

  // Live list: new arrivals / finished people show up by themselves (every few seconds).
  useLiveRefresh(loadList, { enabled: Boolean(selectedCampId), paused: isSaving });

  useEffect(() => {
    loadList();
  }, [selectedCampId]);
  // Tab change or search: ask the server again (search waits until typing stops).
  useEffect(() => {
    loadList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queueTab]);
  useEffect(() => {
    const t = setTimeout(() => loadList(), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery]);

  const handleSelectEmp = (emp: any) => {
    setSelectedEmp(emp);
    setRewriteVitals(false);
    setDocBpSys(emp.doctorBpSystolic || emp.nurseBpSystolic || "");
    setDocBpDia(emp.doctorBpDiastolic || emp.nurseBpDiastolic || "");
    setDocPulse(emp.doctorPulseBpm || emp.nursePulseBpm || "");
    setDocSpo2(emp.doctorSpo2 || emp.nurseSpo2 || "");
    setHistory(EMPTY_HISTORY);
    setClinicalRemarks("");
    if (emp.isLocked) {
      setFindings(EMPTY_FINDINGS);
      tpl.mark([]);
    } else {
      const { values, filled } = prefill(EMPTY_FINDINGS, templates.FIELD_DOCTOR_EXAM);
      setFindings(values);
      tpl.mark(filled);
    }
  };

  const handleToggleArrived = async () => {
    if (!selectedEmp) return;
    // "Keep and retry": say which state is wanted, so a replayed press never flips it back.
    const want = selectedEmp.arrivalStatus === "ARRIVED" ? "PENDING" : "ARRIVED";
    const res = await runOrQueue<any>("toggleEmployeeArrivalAtStation", [{ employeeId: selectedEmp.id, campId: selectedCampId, station: "FIELD_DOCTOR_EXAM", want }], `Mark as arrived – ${selectedEmp.fullName}`, { arrivalStatus: want });
    if (res.success) {
      setSelectedEmp({ ...selectedEmp, arrivalStatus: res.arrivalStatus });
      if (!res.queued) loadList();
    } else {
      // Show why it was refused (previously failures were silently ignored).
      alert(res.error || "Could not update arrival status.");
    }
  };

  const handleRequestUnlock = async () => {
    if (!selectedEmp) return;
    const reason = prompt(`Why does ${selectedEmp.fullName}'s Field Doctor exam need correction?`);
    if (!reason?.trim()) return;
    const res = await requestCorrectionUnlock({
      campId: selectedCampId,
      employeeId: selectedEmp.id,
      station: "FIELD_DOCTOR_EXAM",
      reason,
    });
    if (res.success) notify("Correction request sent to Camp Coordinator.");
  };

  const handleSubmitExam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEmp) return;

    if (selectedEmp.arrivalStatus !== "ARRIVED") {
      // re-entry after a coordinator unlock: the screen may still show the old "done" status
      const fresh = selectedEmp.arrivalStatus === "COMPLETED" ? await recheckArrival("clinical", selectedEmp.id, selectedCampId, "FIELD_DOCTOR_EXAM") : null;
      if (fresh === "ARRIVED") selectedEmp.arrivalStatus = "ARRIVED";
      else {
        alert(fresh === "COMPLETED" ? DONE_LOCKED_MSG : "Mandatory Rule: Please click 'Mark As Arrived' first before saving Physical Exam.");
        return;
      }
    }

    const missingHistory = historyMissing(history);
    if (missingHistory.length > 0) {
      alert(`Please complete the history. Missing: ${missingHistory.join(", ")}`);
      return;
    }
    if (missingFindings.length > 0) {
      alert(`Please record every examination finding. Missing: ${missingFindings.map((f) => f.label).join(", ")}`);
      return;
    }

    setIsSaving(true);
    // Doctor identity is taken from the signed-in account on the server.
    const res = await runOrQueue<any>("submitFieldDoctorExam", [{
      employeeId: selectedEmp.id,
      campId: selectedCampId,
      rewriteVitals,
      doctorBpSystolic: docBpSys,
      doctorBpDiastolic: docBpDia,
      doctorPulseBpm: docPulse,
      doctorSpo2: docSpo2,
      ...findings,
      ...historyPayload(history),
      clinicalRemarks,
      templateFields: tpl.templated,
    }], `Doctor exam – ${selectedEmp.fullName}`);
    setIsSaving(false);

    if (res.success) {
      if (res.queued) alert(`${selectedEmp.fullName}: Saved on this device (no network) – it will be sent automatically when the network returns.`);
      else notify(`Physical exam completed for ${selectedEmp.fullName}.`);
      setSelectedEmp(null);
      loadList();
    } else {
      alert("Error: " + res.error);
    }
  };

  const pendingList = employees.filter((e) => e.arrivalStatus !== "COMPLETED");
  const completedList = employees.filter((e) => e.arrivalStatus === "COMPLETED");
  const activeList = queueTab === "pending" ? pendingList : completedList;

  const filtered = activeList.filter(
    (e) =>
      e.fullName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      e.empCode.toLowerCase().includes(searchQuery.toLowerCase()) ||
      e.uhid.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (e.agencyName && e.agencyName.toLowerCase().includes(searchQuery.toLowerCase()))
  );

  const isArrived = selectedEmp?.arrivalStatus === "ARRIVED";
  const activeBpSys = selectedEmp?.doctorBpSystolic || selectedEmp?.nurseBpSystolic || "-";
  const activeBpDia = selectedEmp?.doctorBpDiastolic || selectedEmp?.nurseBpDiastolic || "-";
  const activePulse = selectedEmp?.doctorPulseBpm || selectedEmp?.nursePulseBpm || "-";
  const activeSpo2 = selectedEmp?.doctorSpo2 || selectedEmp?.nurseSpo2 || "-";

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 p-3 sm:p-6 space-y-5">
      <div className="max-w-7xl mx-auto space-y-5">
        <BackButton fallbackHref="/admin" label="Back to Dashboard" />
        {selectedCampId && <CampServerNotice campId={selectedCampId} />}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <h1 className="text-lg sm:text-2xl font-black text-[#002642]">On-Field Doctor Physical Examination</h1>
            <p className="text-xs text-slate-500">Systemic physical checkup ONLY. No fitness certification on camp floor.</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <StationAttendanceBar campId={selectedCampId} stationName="FIELD_DOCTOR" />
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

<AddedDeskTabs parent="FIELD_DOCTOR_EXAM" campId={selectedCampId} mainLabel="Doctor exam">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Waiting / Completed Queue (phone: shown until a patient is opened) */}
          <div className={`bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3 ${selectedEmp ? "hidden lg:block" : ""}`}>
            <div className="flex bg-slate-100 p-1 rounded-xl text-xs font-bold">
              <button
                onClick={() => setQueueTab("pending")}
                className={`flex-1 py-1.5 rounded-lg transition ${queueTab === "pending" ? "bg-white text-[#002642] shadow-xs" : "text-slate-500"}`}
              >
                Waiting ({counts.waiting})
              </button>
              <button
                onClick={() => setQueueTab("completed")}
                className={`flex-1 py-1.5 rounded-lg transition ${queueTab === "completed" ? "bg-white text-emerald-700 shadow-xs" : "text-slate-500"}`}
              >
                Completed ({counts.done})
              </button>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                placeholder="Search patient or agency..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 border border-slate-300 rounded-xl text-xs outline-none"
              />
            </div>

            <div className="space-y-2 lg:max-h-[550px] lg:overflow-y-auto">
              {filtered.map((emp) => (
                <div
                  key={emp.id}
                  onClick={() => handleSelectEmp(emp)}
                  className={`p-3.5 lg:p-3 rounded-xl border text-sm lg:text-xs cursor-pointer transition space-y-1 ${
                    selectedEmp?.id === emp.id ? "border-[#008C8C] bg-teal-50/50" : "border-slate-200 hover:border-slate-300 bg-white"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-bold text-[#002642] truncate">{emp.fullName}</div>
                    {emp.arrivalStatus === "ARRIVED" && (
                      <span className="px-1.5 py-0.5 rounded bg-blue-600 text-white text-[9px] font-bold">Arrived</span>
                    )}
                    {emp.arrivalStatus === "COMPLETED" && (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[9px] font-bold flex items-center space-x-0.5">
                        <CheckCircle2 className="w-2.5 h-2.5" />
                        <span>Done</span>
                      </span>
                    )}
                    {emp.arrivalStatus === "PENDING" && (
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 text-[9px] font-bold flex items-center space-x-0.5">
                        <Clock className="w-2.5 h-2.5" />
                        <span>Pending</span>
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-teal-700">{emp.uhid}</div>
                  <div className="text-[10px] font-bold text-indigo-700 flex items-center space-x-1">
                    <Building2 className="w-3 h-3" />
                    <span>{emp.agencyName || "Direct Payroll"}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Exam Form */}
          <div className={`lg:col-span-2 bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-xs ${selectedEmp ? "" : "hidden lg:block"}`}>
            {selectedEmp ? (
              <form onSubmit={handleSubmitExam} className="space-y-6 pb-24 lg:pb-0">
                <button type="button" onClick={() => setSelectedEmp(null)} className="lg:hidden -mt-1 text-sm font-bold text-[#008C8C]">
                  ← Back to list
                </button>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between text-xs">
                  <div>
                    <div className="font-black text-[#002642] text-sm">{selectedEmp.fullName}</div>
                    <div className="text-slate-500 font-mono">UHID: {selectedEmp.uhid} | Code: {selectedEmp.empCode}</div>
                    <div className="text-indigo-700 font-bold mt-0.5">Agency: {selectedEmp.agencyName || "Direct Payroll"}</div>
                  </div>
                  {selectedEmp.arrivalStatus !== "COMPLETED" && (
                    <button
                      type="button"
                      onClick={handleToggleArrived}
                      className={`px-3.5 py-1.5 text-white text-xs font-bold rounded-lg shadow-xs transition ${
                        isArrived ? "bg-blue-600 hover:bg-blue-700" : "bg-[#002642] hover:bg-[#001e38]"
                      }`}
                    >
                      {isArrived ? "Arrived" : "Mark As Arrived"}
                    </button>
                  )}
                </div>

                {/* Phase 2: this person's earlier visits (any client), Vyora doctors only */}
                <PreviousVisitsPanel employeeId={selectedEmp.id} />

                {!isArrived && selectedEmp.arrivalStatus !== "COMPLETED" && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs font-bold text-amber-900 flex items-center space-x-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>Mandatory: Click &quot;Mark As Arrived&quot; above before saving Physical Exam.</span>
                  </div>
                )}

                {selectedEmp.isLocked && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-center justify-between text-xs">
                    <span className="flex items-center space-x-2 font-bold text-amber-900">
                      <Lock className="w-4 h-4 text-amber-600" />
                      <span>Entry Locked after save.</span>
                    </span>
                    <button type="button" onClick={handleRequestUnlock} className="px-3 py-1 bg-amber-600 text-white rounded-lg font-bold">
                      Request Coordinator Unlock
                    </button>
                  </div>
                )}

                {/* Active Vitals + Past Nurse Reference */}
                <div className="p-4 bg-teal-50 border border-teal-200 rounded-xl space-y-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-teal-900">
                      Active Vitals {selectedEmp.doctorVitalsRewritten ? "(Doctor Corrected)" : "(From Nurse)"}
                    </span>
                    <button
                      type="button"
                      disabled={selectedEmp.isLocked}
                      onClick={() => setRewriteVitals(!rewriteVitals)}
                      className="text-indigo-700 hover:underline font-bold flex items-center space-x-1 disabled:opacity-40"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>{rewriteVitals ? "Cancel Re-Write" : "Re-Check / Re-Write BP, Pulse & SpO2"}</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono text-teal-900 font-bold">
                    <div>Age / Sex: {selectedEmp.age ? `${selectedEmp.age} y` : "-"} / {selectedEmp.gender ? selectedEmp.gender[0] : "-"}</div>
                    <div>Ht/Wt (Locked): {selectedEmp.heightCm || "-"}cm / {selectedEmp.weightKg || "-"}kg</div>
                    <div>BMI (Locked): {selectedEmp.bmi || "-"}</div>
                    <div>Active BP: {activeBpSys}/{activeBpDia} mmHg</div>
                    <div>Active Pulse: {activePulse} bpm</div>
                    <div>Active SpO2: {activeSpo2}%</div>
                  </div>

                  {selectedEmp.doctorVitalsRewritten && (
                    <div className="text-[11px] text-slate-500 font-mono pt-1 border-t border-teal-200/70">
                      Nurse Past Reference: BP {selectedEmp.nurseBpSystolic || "-"}/{selectedEmp.nurseBpDiastolic || "-"} • Pulse {selectedEmp.nursePulseBpm || "-"} • SpO2 {selectedEmp.nurseSpo2 || "-"}%
                    </div>
                  )}

                  {rewriteVitals && (
                    <div className="grid grid-cols-4 gap-2 pt-2 border-t border-teal-200">
                      <div>
                        <label className="block text-[10px] font-bold">Doctor BP Sys</label>
                        <input type="number" value={docBpSys} onChange={(e) => setDocBpSys(e.target.value)} className="w-full p-1.5 border rounded bg-white font-bold" />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold">Doctor BP Dia</label>
                        <input type="number" value={docBpDia} onChange={(e) => setDocBpDia(e.target.value)} className="w-full p-1.5 border rounded bg-white font-bold" />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold">Doctor Pulse</label>
                        <input type="number" value={docPulse} onChange={(e) => setDocPulse(e.target.value)} className="w-full p-1.5 border rounded bg-white font-bold" />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold">Doctor SpO2</label>
                        <input type="number" value={docSpo2} onChange={(e) => setDocSpo2(e.target.value)} className="w-full p-1.5 border rounded bg-white font-bold" />
                      </div>
                    </div>
                  )}
                </div>

                {/* Phase 3: history recorded by the field doctor (nothing pre-selected) */}
                <div className="rounded-2xl border border-slate-200 p-4">
                  <FieldHistoryForm
                    value={history}
                    onChange={setHistory}
                    pastItems={lists.pastHistory}
                    comorbidityItems={lists.comorbidities}
                    disabled={selectedEmp.isLocked}
                  />
                </div>

                {/* Physical Examination Fields (Matching Medical Examination Report) — no defaults */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className={missingFindings.length ? "text-amber-700 font-semibold" : "text-emerald-700 font-semibold"}>
                    {missingFindings.length
                      ? `${missingFindings.length} finding(s) not yet recorded`
                      : "All findings recorded"}
                  </span>
                  {!selectedEmp.isLocked && missingFindings.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setFindings((f) => {
                          const next = { ...f };
                          FINDING_FIELDS.forEach((fld) => {
                            if (!next[fld.key].trim()) next[fld.key] = templates.FIELD_DOCTOR_EXAM[fld.key] || fld.normal;
                          });
                          return next;
                        })
                      }
                      className="px-3 py-1.5 border border-emerald-300 bg-emerald-50 text-emerald-800 rounded-lg font-semibold"
                      title="Fills only the empty fields with standard normal wording. Use only after examining the employee."
                    >
                      I examined these: fill remaining as normal
                    </button>
                  )}
                </div>
                {!selectedEmp.isLocked && <TemplateBanner count={tpl.templated.length} onConfirmAll={tpl.confirmAll} />}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  {FINDING_FIELDS.map((fld) => (
                    <div key={fld.key}>
                      <label className="block font-medium mb-1">
                        {fld.label} <span className="text-rose-600">*</span>
                        <TemplateNote on={tpl.isTemplated(fld.key)} onConfirm={() => tpl.touch(fld.key)} />
                      </label>
                      <input
                        type="text"
                        required
                        disabled={selectedEmp.isLocked}
                        value={findings[fld.key]}
                        onChange={(e) => setFinding(fld.key, e.target.value)}
                        placeholder="Not recorded"
                        className={`w-full px-3 py-1.5 border rounded-xl ${
                          tpl.isTemplated(fld.key)
                            ? templateInputClass(true)
                            : findings[fld.key].trim()
                            ? "border-slate-300"
                            : "border-amber-400 bg-amber-50/40"
                        }`}
                      />
                    </div>
                  ))}
                </div>

                <div className="text-xs">
                  <label className="block font-medium mb-1">Clinical Observations (Sent to Office Doctor)</label>
                  <textarea
                    rows={2}
                    disabled={selectedEmp.isLocked}
                    value={clinicalRemarks}
                    onChange={(e) => setClinicalRemarks(e.target.value)}
                    placeholder="Optional physical findings..."
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>

                {/* Phone: fixed thumb bar; laptop: normal button row */}
                <div className="fixed bottom-0 inset-x-0 z-40 bg-white border-t border-slate-200 p-3 lg:static lg:z-auto lg:bg-transparent lg:border-0 lg:border-t lg:border-slate-100 lg:p-0 lg:pt-4 flex justify-end">
                  <button
                    type="submit"
                    disabled={isSaving || selectedEmp.isLocked}
                    className="w-full lg:w-auto px-6 py-3.5 lg:py-2.5 bg-[#008C8C] hover:bg-[#006e6e] text-white rounded-xl text-base lg:text-xs font-bold shadow-md transition disabled:opacity-40"
                  >
                    {selectedEmp.isLocked ? "Locked" : isSaving ? "Saving Exam..." : "Save Physical Exam & Complete"}
                  </button>
                </div>
              </form>
            ) : (
              <div className="text-center py-20 text-slate-400 text-xs">
                Select a patient from the left queue to begin physical examination.
              </div>
            )}
          </div>
        </div>
</AddedDeskTabs>
      </div>
    </div>
  );
}