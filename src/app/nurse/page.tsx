// src/app/nurse/page.tsx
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
  submitNurseVitals,
  submitVisionScreening,
  requestCorrectionUnlock,
} from "@/actions/clinical-actions";
import { Search, Building2, Lock, CheckCircle2, Clock, AlertTriangle } from "lucide-react";
import {
  TemplateBanner,
  TemplateNote,
  prefill,
  templateInputClass,
  useNormalTemplates,
  useTemplateTracker,
} from "@/components/shared/useNormalTemplates";
import { BackButton } from "@/components/shared/BackButton";
import { StationAttendanceBar } from "@/components/shared/StationAttendanceBar";

import { useLiveRefresh } from "@/lib/use-live-refresh";
import { notify } from "@/lib/notify";
// Owner decision 25-11-2026: vitals and vision are separate desks, usually run by two nurses.
type Desk = "VITALS" | "VISION";
const DESK_STATION: Record<Desk, "NURSING_STATION" | "VISION_SCREENING"> = {
  VITALS: "NURSING_STATION",
  VISION: "VISION_SCREENING",
};
const DISTANCE_OPTIONS = ["6/6", "6/9", "6/12", "6/18", "6/24", "6/36", "6/60"];
const NEAR_OPTIONS = ["N6", "N8", "N10", "N12", "N18", "N24", "N36"];
const COLOR_OPTIONS = ["Normal", "Red green deficiency", "Blue-yellow deficiency", "Complete color vision"];
const VISION_OPTIONS: Record<string, string[]> = {
  visionDistRight: DISTANCE_OPTIONS,
  visionDistLeft: DISTANCE_OPTIONS,
  visionNearRight: NEAR_OPTIONS,
  visionNearLeft: NEAR_OPTIONS,
  colorVision: COLOR_OPTIONS,
};

export default function NurseStationPage() {
  const [desk, setDesk] = useState<Desk>("VITALS");
  const station = DESK_STATION[desk];
  const [camps, setCamps] = useState<any[]>([]);
  const [selectedCampId, setSelectedCampId] = useState("");
  const [employees, setEmployees] = useState<any[]>([]);
  const [selectedEmp, setSelectedEmp] = useState<any | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [queueTab, setQueueTab] = useState<"pending" | "completed">("pending");
  // Big camps: only this tab + search (first 100) comes from the server; counts separately.
  const [counts, setCounts] = useState({ waiting: 0, done: 0 });

  // Blank vitals with grey placeholders; Vision & Color Vision stay defaults
  const [bpSystolic, setBpSystolic] = useState("");
  const [bpDiastolic, setBpDiastolic] = useState("");
  const [pulseBpm, setPulseBpm] = useState("");
  const [spo2, setSpo2] = useState("");
  const [visionDistRight, setVisionDistRight] = useState("");
  const [visionDistLeft, setVisionDistLeft] = useState("");
  const [visionNearRight, setVisionNearRight] = useState("");
  const [visionNearLeft, setVisionNearLeft] = useState("");
  const [colorVision, setColorVision] = useState("");
  // Phase 3C: vision is pre-filled from the normal template; yellow until the nurse checks it.
  const templates = useNormalTemplates();
  const tpl = useTemplateTracker();
  const [isSaving, setIsSaving] = useState(false);

  const [showUnlockModal, setShowUnlockModal] = useState(false);
  const [unlockReason, setUnlockReason] = useState("");

  useEffect(() => {
    async function load() {
      const data = await getCampsList();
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
      getStationEmployeesWithStatus(selectedCampId, station, { tab: queueTab, search: searchQuery, limit: 100 }),
      getStationCounts(selectedCampId, station),
    ]);
    setCounts(c);
    // Vision desk: only employees whose package includes vision (they have a Vision station).
    setEmployees(desk === "VISION" ? list.filter((e) => e.checklistId) : list);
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
    setSelectedEmp(null);
    loadList();
  }, [selectedCampId, desk]);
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

  const handleSelectEmployee = (emp: any) => {
    setSelectedEmp(emp);
    setBpSystolic(emp.nurseBpSystolic || "");
    setBpDiastolic(emp.nurseBpDiastolic || "");
    setPulseBpm(emp.nursePulseBpm || "");
    setSpo2(emp.nurseSpo2 || "");
    const saved = {
      visionDistRight: emp.nurseVisionDistanceRight || "",
      visionDistLeft: emp.nurseVisionDistanceLeft || "",
      visionNearRight: emp.nurseVisionNearRight || "",
      visionNearLeft: emp.nurseVisionNearLeft || "",
      colorVision: emp.nurseColorVision || "",
    };
    // Pre-fill only a new, unlocked vision entry, and only with values the lists offer.
    const nothingSaved = !Object.values(saved).some(Boolean);
    const usable = Object.fromEntries(
      Object.entries(templates.VISION_SCREENING).filter(([k, v]) => (VISION_OPTIONS[k] || []).includes(v))
    );
    const { values, filled } = nothingSaved && !emp.isLocked ? prefill(saved, usable) : { values: saved, filled: [] as string[] };
    setVisionDistRight(values.visionDistRight);
    setVisionDistLeft(values.visionDistLeft);
    setVisionNearRight(values.visionNearRight);
    setVisionNearLeft(values.visionNearLeft);
    setColorVision(values.colorVision);
    tpl.mark(filled);
  };

  const handleToggleArrived = async () => {
    if (!selectedEmp) return;
    // "Keep and retry": say which state is wanted, so a replayed press never flips it back.
    const want = selectedEmp.arrivalStatus === "ARRIVED" ? "PENDING" : "ARRIVED";
    const res = await runOrQueue<any>("toggleEmployeeArrivalAtStation", [{ employeeId: selectedEmp.id, campId: selectedCampId, station, want }], `Mark as arrived – ${selectedEmp.fullName}`, { arrivalStatus: want });
    if (res.success) {
      setSelectedEmp({ ...selectedEmp, arrivalStatus: res.arrivalStatus });
      if (!res.queued) loadList();
    } else {
      // Show why it was refused (previously failures were silently ignored).
      alert(res.error || "Could not update arrival status.");
    }
  };

  const handleSubmitVitals = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEmp) return;

    if (selectedEmp.arrivalStatus !== "ARRIVED") {
      // re-entry after a coordinator unlock: the screen may still show the old "done" status
      const fresh = selectedEmp.arrivalStatus === "COMPLETED" ? await recheckArrival("clinical", selectedEmp.id, selectedCampId, station) : null;
      if (fresh === "ARRIVED") selectedEmp.arrivalStatus = "ARRIVED";
      else {
        alert(fresh === "COMPLETED" ? DONE_LOCKED_MSG : "Mandatory Rule: Please click 'Mark As Arrived' first before saving.");
        return;
      }
    }

    setIsSaving(true);
    const res =
      desk === "VITALS"
        ? await runOrQueue<any>("submitNurseVitals", [{ employeeId: selectedEmp.id, campId: selectedCampId, bpSystolic, bpDiastolic, pulseBpm, spo2 }], `Nurse vitals – ${selectedEmp.fullName}`)
        : await runOrQueue<any>("submitVisionScreening", [{
            employeeId: selectedEmp.id,
            campId: selectedCampId,
            visionDistRight,
            visionDistLeft,
            visionNearRight,
            visionNearLeft,
            colorVision,
            templateFields: tpl.templated,
          }], `Vision – ${selectedEmp.fullName}`);
    setIsSaving(false);

    if (res.success) {
      if (res.queued) alert(`${selectedEmp.fullName}: Saved on this device (no network) – it will be sent automatically when the network returns.`);
      else notify(`${desk === "VITALS" ? "Vitals" : "Vision"} recorded for ${selectedEmp.fullName}.`);
      setSelectedEmp(null);
      loadList();
    } else {
      alert(res.error);
    }
  };

  const handleRequestUnlock = async () => {
    if (!selectedEmp || !unlockReason.trim()) return;
    const res = await requestCorrectionUnlock({
      campId: selectedCampId,
      employeeId: selectedEmp.id,
      station,
      reason: unlockReason,
    });
    if (res.success) {
      notify("Correction request sent to Camp Coordinator Desk.");
      setShowUnlockModal(false);
      setUnlockReason("");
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

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 p-3 sm:p-6 space-y-5">
      <div className="max-w-6xl mx-auto space-y-4 sm:space-y-5">
        <BackButton fallbackHref="/admin" label="Back to Dashboard" />
        {selectedCampId && <CampServerNotice campId={selectedCampId} />}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <h1 className="text-lg sm:text-2xl font-black text-[#002642]">
              Nurse Workstation: {desk === "VITALS" ? "Vitals Desk" : "Vision Desk"}
            </h1>
            <p className="text-xs text-slate-500">
              {desk === "VITALS" ? "Blood pressure, pulse and SpO2." : "Distance & near vision and colour vision."}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex bg-slate-200/70 p-1 rounded-xl text-sm font-bold" role="tablist" aria-label="Nurse desk">
              {(["VITALS", "VISION"] as Desk[]).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDesk(d)}
                  className={`px-4 py-2 rounded-lg ${desk === d ? "bg-white text-[#002642] shadow-xs" : "text-slate-600"}`}
                >
                  {d === "VITALS" ? "Vitals desk" : "Vision desk"}
                </button>
              ))}
            </div>
            <StationAttendanceBar campId={selectedCampId} stationName={station} />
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

<AddedDeskTabs parent={desk === "VITALS" ? "NURSING_STATION" : "VISION_SCREENING"} campId={selectedCampId} mainLabel={desk === "VITALS" ? "Nurse Vitals" : "Vision"}>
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

            <div className="space-y-2 lg:max-h-[500px] lg:overflow-y-auto">
              {filtered.map((emp) => (
                <div
                  key={emp.id}
                  onClick={() => handleSelectEmployee(emp)}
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
                        <span>Waiting</span>
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-teal-700">{emp.uhid}</div>
                  <div className="text-[10px] font-semibold text-indigo-700 flex items-center space-x-1">
                    <Building2 className="w-3 h-3" />
                    <span>{emp.agencyName || "Direct Payroll"}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Measurement Form (phone: full screen with Back) */}
          <div className={`lg:col-span-2 bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-xs ${selectedEmp ? "" : "hidden lg:block"}`}>
            {selectedEmp ? (
              <form onSubmit={handleSubmitVitals} className="space-y-6 pb-24 lg:pb-0">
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
                      className={`px-4 py-2.5 lg:px-3.5 lg:py-1.5 text-white text-sm lg:text-xs font-bold rounded-lg shadow-xs transition ${
                        isArrived ? "bg-blue-600 hover:bg-blue-700" : "bg-[#002642] hover:bg-[#001e38]"
                      }`}
                    >
                      {isArrived ? "Arrived" : "Mark As Arrived"}
                    </button>
                  )}
                </div>

                {!isArrived && selectedEmp.arrivalStatus !== "COMPLETED" && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs font-bold text-amber-900 flex items-center space-x-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>Mandatory: Click &quot;Mark As Arrived&quot; above before saving.</span>
                  </div>
                )}

                {selectedEmp.isLocked && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-center justify-between text-xs">
                    <div className="flex items-center space-x-2 text-amber-900 font-bold">
                      <Lock className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>Entry Locked: Cannot rewrite without Camp Coordinator approval.</span>
                    </div>
                    <button type="button" onClick={() => setShowUnlockModal(true)} className="px-3 py-1 bg-amber-600 text-white rounded-lg font-bold">
                      Request Correction
                    </button>
                  </div>
                )}

                {/* Age, sex and reception's height / weight / BMI (owner 03-12-2026: on every desk) */}
                <PersonStrip p={selectedEmp} />

                {desk === "VITALS" ? (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {[
                      ["BP Systolic *", bpSystolic, setBpSystolic, "120"],
                      ["BP Diastolic *", bpDiastolic, setBpDiastolic, "80"],
                      ["Pulse (bpm) *", pulseBpm, setPulseBpm, "72"],
                      ["SpO2 (%) *", spo2, setSpo2, "99"],
                    ].map(([lbl, val, setter, ph]) => (
                      <div key={lbl as string}>
                        <label className="block text-xs font-medium text-slate-600 mb-1">{lbl as string}</label>
                        <input
                          type="number"
                          inputMode="numeric"
                          required
                          disabled={selectedEmp.isLocked}
                          placeholder={ph as string}
                          value={val as string}
                          onChange={(e) => (setter as (v: string) => void)(e.target.value)}
                          className="w-full px-3 py-3 border border-slate-300 rounded-xl text-base font-bold text-[#002642] placeholder:text-slate-400 placeholder:font-normal disabled:bg-slate-100"
                        />
                      </div>
                    ))}
                  </div>
                ) : (
                  /* Vision desk: pre-filled from the normal template (yellow until checked); 'Not tested' stays empty */
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                    {!selectedEmp.isLocked && (
                      <div className="sm:col-span-2">
                        <TemplateBanner count={tpl.templated.length} onConfirmAll={tpl.confirmAll} />
                      </div>
                    )}
                    {[
                      ["visionDistRight", "Distance vision: Right", visionDistRight, setVisionDistRight, DISTANCE_OPTIONS],
                      ["visionDistLeft", "Distance vision: Left", visionDistLeft, setVisionDistLeft, DISTANCE_OPTIONS],
                      ["visionNearRight", "Near vision: Right", visionNearRight, setVisionNearRight, NEAR_OPTIONS],
                      ["visionNearLeft", "Near vision: Left", visionNearLeft, setVisionNearLeft, NEAR_OPTIONS],
                    ].map(([key, lbl, val, setter, opts]) => (
                      <div key={key as string}>
                        <label className="block font-medium mb-1">
                          {lbl as string}
                          <TemplateNote on={tpl.isTemplated(key as string)} onConfirm={() => tpl.touch(key as string)} />
                        </label>
                        <select
                          disabled={selectedEmp.isLocked}
                          value={val as string}
                          onChange={(e) => {
                            tpl.touch(key as string);
                            (setter as (v: string) => void)(e.target.value);
                          }}
                          className={`w-full px-3 py-3 border border-slate-300 rounded-xl font-bold text-[#002642] ${templateInputClass(tpl.isTemplated(key as string))}`}
                        >
                          <option value="">Not tested</option>
                          {(opts as string[]).map((o) => (
                            <option key={o} value={o}>{o}</option>
                          ))}
                        </select>
                      </div>
                    ))}
                    <div className="sm:col-span-2">
                      <label className="block font-medium mb-1">
                        Colour vision
                        <TemplateNote on={tpl.isTemplated("colorVision")} onConfirm={() => tpl.touch("colorVision")} />
                      </label>
                      <select
                        disabled={selectedEmp.isLocked}
                        value={colorVision}
                        onChange={(e) => {
                          tpl.touch("colorVision");
                          setColorVision(e.target.value);
                        }}
                        className={`w-full px-3 py-3 border border-slate-300 rounded-xl font-bold text-[#002642] ${templateInputClass(tpl.isTemplated("colorVision"))}`}
                      >
                        <option value="">Not tested</option>
                        {COLOR_OPTIONS.map((o) => (
                          <option key={o} value={o}>{o}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                {/* Phone: fixed thumb bar; laptop: normal button row */}
                <div className="fixed bottom-0 inset-x-0 z-40 bg-white border-t border-slate-200 p-3 lg:static lg:z-auto lg:bg-transparent lg:border-0 lg:border-t lg:border-slate-100 lg:p-0 lg:pt-4 flex justify-end">
                  <button
                    type="submit"
                    disabled={isSaving || selectedEmp.isLocked}
                    className="w-full lg:w-auto px-6 py-3.5 lg:py-2.5 bg-[#008C8C] hover:bg-[#006e6e] text-white rounded-xl text-base lg:text-xs font-bold shadow-md transition disabled:opacity-40"
                  >
                    {selectedEmp.isLocked ? "Locked" : isSaving ? "Saving..." : desk === "VITALS" ? "Save Vitals" : "Save Vision"}
                  </button>
                </div>
              </form>
            ) : (
              <div className="text-center py-20 text-slate-400 text-xs">
                Select a checked-in patient from the left queue.
              </div>
            )}
          </div>
        </div>
</AddedDeskTabs>
      </div>

      {showUnlockModal && (
        <div className="fixed inset-0 bg-slate-950/60 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-center space-x-2 text-amber-700 font-bold text-sm">
              <AlertTriangle className="w-4 h-4" />
              <span>Request Camp Coordinator Unlock</span>
            </div>
            <textarea
              rows={3}
              value={unlockReason}
              onChange={(e) => setUnlockReason(e.target.value)}
              placeholder="Explain why this entry needs correction..."
              className="w-full p-2.5 border border-slate-300 rounded-xl text-xs"
            />
            <div className="flex justify-end space-x-2">
              <button type="button" onClick={() => setShowUnlockModal(false)} className="px-4 py-2 border border-slate-300 rounded-xl text-xs font-semibold">Cancel</button>
              <button type="button" onClick={handleRequestUnlock} className="px-4 py-2 bg-amber-600 text-white rounded-xl text-xs font-bold">Send Request</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}