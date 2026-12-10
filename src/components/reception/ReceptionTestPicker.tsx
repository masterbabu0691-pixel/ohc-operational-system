"use client";
// Reception "Special Assign Desk" (owner 09-12-2026): only THIS client's tests, grouped by desk in the order people walk
// through the camp – no catalogue tests the camp does not use (no "Peak flow" next to "PFR", no "Blood test" next to
// "Blood collection"). Lab tests are one group "Blood & urine (Phlebotomy → Lab)".
//  - Receptionist: sees the tests, cannot change them – "Request change" goes to the Camp Coordinator.
//  - Coordinator / Admin: tick / untick within this camp's tests.
//  - Super Admin: may also add any other test ("Add a test not in this camp").
import React, { useMemo, useState } from "react";
import { CheckSquare } from "lucide-react";

type Svc = { id: string; name: string; station: string };

// Walking order of a camp; desks added in settings (DESK_…) come after the built-in desk they usually follow.
const ORDER = ["VITALS_ANTHROPOMETRY", "NURSING_STATION", "VISION_SCREENING", "PHLEBOTOMY", "PATHOLOGY_LAB", "SPIROMETRY_PFT", "AUDIOMETRY", "CHEST_XRAY", "ECG", "FIELD_DOCTOR_EXAM", "DOCTOR_EXAMINATION", "OFFICE_DOCTOR_REVIEW"];
const rank = (st: string) => {
  const i = ORDER.indexOf(st);
  if (i >= 0) return i;
  if (/VISION/.test(st)) return 2.5;
  if (/PFR|PFT|SPIRO|PEAK/.test(st)) return 5.5;
  return 9.5; // other added desks: before the doctors
};

export function ReceptionTestPicker({
  allServices,
  contractedIds,
  optionalIds,
  extraIds = [],
  plan,
  selected,
  role,
  onToggle,
  onRequest,
}: {
  allServices: Svc[];
  contractedIds: string[];
  optionalIds: string[];
  /** extra tests Super Admin pre-approved for camp day (Coordinator may add them) */
  extraIds?: string[];
  plan: string[];
  selected: string[];
  role: string;
  onToggle: (id: string) => void;
  onRequest: () => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const [labOpen, setLabOpen] = useState(false);
  // owner 10-12-2026: reception may tick / untick too (within this camp's tests)
  const canEdit = role === "SUPER_ADMIN" || role === "ADMIN" || role === "CAMP_COORDINATOR" || role === "RECEPTIONIST";
  const isSuper = role === "SUPER_ADMIN";

  // this camp's tests + anything this person already has (so an earlier extra is still visible)
  const inCamp = useMemo(() => {
    const ids = new Set([...contractedIds, ...selected]);
    return allServices.filter((s) => ids.has(s.id)).sort((a, b) => rank(a.station) - rank(b.station) || a.name.localeCompare(b.name));
  }, [allServices, contractedIds, selected]);
  const others = useMemo(() => allServices.filter((s) => !inCamp.some((x) => x.id === s.id)).sort((a, b) => a.name.localeCompare(b.name)), [allServices, inCamp]);
  const preApproved = others.filter((s) => extraIds.includes(s.id));
  const lab = inCamp.filter((s) => s.station === "PATHOLOGY_LAB");
  const desks = inCamp.filter((s) => s.station !== "PATHOLOGY_LAB");
  const labOn = lab.filter((s) => selected.includes(s.id));
  const labPos = desks.findIndex((s) => rank(s.station) > rank("PATHOLOGY_LAB"));

  const row = (s: Svc) => {
    const checked = selected.includes(s.id);
    const extra = checked && !plan.includes(s.id);
    return (
      <label key={s.id} className={`flex items-center gap-2 text-[12px] p-1.5 rounded ${canEdit ? "cursor-pointer hover:bg-white" : "cursor-default"}`}>
        <input type="checkbox" checked={checked} disabled={!canEdit} onChange={() => onToggle(s.id)} className="rounded text-[#008C8C]" />
        <span className={`truncate font-medium ${checked ? "text-slate-800" : "text-slate-400"}`}>{s.name}</span>
        {optionalIds.includes(s.id) && <span className="text-[9px] font-bold text-amber-700 shrink-0">selected only</span>}
        {extra && <span className="text-[9px] font-black text-rose-700 shrink-0">EXTRA</span>}
      </label>
    );
  };
  const labGroup = lab.length ? (
    <div key="lab" className="col-span-2 border border-slate-200 rounded-lg bg-white">
      <button type="button" onClick={() => setLabOpen((o) => !o)} className="w-full flex items-center justify-between p-1.5 text-[12px] font-bold text-slate-800">
        <span>{labOpen ? "▾" : "▸"} Blood &amp; urine tests (Phlebotomy → Lab)</span>
        <span className={labOn.length ? "text-[#008C8C]" : "text-slate-400"}>{labOn.length ? `${labOn.length} of ${lab.length}` : "none"}</span>
      </button>
      {labOpen && <div className="grid grid-cols-2 gap-0.5 px-1 pb-1">{lab.map(row)}</div>}
      {!labOpen && labOn.length > 0 && <div className="px-2 pb-1.5 text-[10px] text-slate-500 truncate">{labOn.map((s) => s.name).join(", ")}</div>}
    </div>
  ) : null;

  const items: React.ReactNode[] = desks.map(row);
  if (labGroup) items.splice(labPos < 0 ? items.length : labPos, 0, labGroup);

  return (
    <div className="pt-2 border-t border-slate-100 space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
          <CheckSquare className="w-3.5 h-3.5 text-[#008C8C]" />
          <span>Tests for this employee (client&apos;s list)</span>
        </span>
        <span className="text-[10px] text-slate-400">{selected.length} selected</span>
      </div>
      {!canEdit && (
        <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
          <span>Set by the client. Something wrong? Ask the Camp Coordinator.</span>
          <button type="button" onClick={onRequest} className="px-2 py-1 rounded-md bg-[#002642] text-white font-bold shrink-0">Request change</button>
        </div>
      )}
      <div className="grid grid-cols-2 gap-1 max-h-56 overflow-y-auto p-2 bg-slate-50 rounded-xl border border-slate-200">{items}</div>
      {canEdit && !isSuper && preApproved.length > 0 && (
        <div className="text-[11px] space-y-1">
          <div className="font-bold text-slate-600">Extra tests allowed for this camp (pre-approved by Super Admin):</div>
          <div className="grid grid-cols-2 gap-1 p-2 bg-amber-50/50 rounded-xl border border-amber-200">{preApproved.map(row)}</div>
        </div>
      )}
      {isSuper && others.length > 0 && (
        <div className="text-[11px]">
          <button type="button" onClick={() => setShowAll((x) => !x)} className="font-bold text-[#008C8C] underline">
            {showAll ? "Hide other tests" : `Add a test not in this camp (${others.length})`}
          </button>
          {showAll && <div className="mt-1 grid grid-cols-2 gap-1 p-2 bg-rose-50/40 rounded-xl border border-rose-200 max-h-40 overflow-y-auto">{others.map(row)}</div>}
        </div>
      )}
    </div>
  );
}
