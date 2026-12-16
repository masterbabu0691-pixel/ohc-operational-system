"use client";
// src/components/admin/CampSpecialistsPanel.tsx — per-camp specialist per test (overrides the
// client default; "Not needed" turns it off for this camp). Coordinators / admins only.
import { useEffect, useState } from "react";
import { getCampSpecialists, getSpecialistConfig, listSpecialists, setCampSpecialists } from "@/actions/specialist-actions";

export function CampSpecialistsPanel({ campId }: { campId: string }) {
  const [rules, setRules] = useState<{ station: string; specialty: string }[]>([]);
  const [labels, setLabels] = useState<{ station: string; label: string }[]>([]);
  const [docs, setDocs] = useState<{ id: string; name: string; specialty: string | null }[]>([]);
  const [own, setOwn] = useState<Record<string, string>>({});
  const [effective, setEffective] = useState<Record<string, string>>({});
  const [allowed, setAllowed] = useState(true);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    if (!campId) return;
    Promise.all([getSpecialistConfig(), listSpecialists(), getCampSpecialists(campId)])
      .then(([c, l, a]) => {
        setRules(c.config.rules);
        setLabels(c.stations);
        setDocs(l);
        setOwn(a.camp);
        setEffective(a.effective);
      })
      .catch(() => setAllowed(false));
  }, [campId]);

  if (!campId || !allowed || rules.length === 0) return null;
  const save = async () => {
    const r = await setCampSpecialists({ campId, assignments: own });
    if (r.success && r.effective) {
      setEffective(r.effective);
      setMsg("Saved.");
    } else alert(r.error || "Could not save.");
  };
  const nameOf = (id?: string) => docs.find((d) => d.id === id)?.name;

  return (
    <div className="p-3 rounded-lg border border-slate-200 bg-slate-50 text-xs space-y-1.5">
      <div className="font-semibold text-slate-700">Specialists for this camp</div>
      {rules.map((r) => (
        <label key={r.station} className="flex flex-wrap items-center gap-2">
          <span className="w-24 text-slate-600">{labels.find((x) => x.station === r.station)?.label || r.station}</span>
          <select
            value={r.station in own ? own[r.station] : "__default__"}
            onChange={(e) =>
              setOwn((o) => {
                const n = { ...o };
                if (e.target.value === "__default__") delete n[r.station];
                else n[r.station] = e.target.value;
                return n;
              })
            }
            className="flex-1 px-2 py-1 border border-slate-300 rounded-md bg-white"
          >
            <option value="__default__">Client default</option>
            <option value="">Not needed for this camp</option>
            {docs
              .slice()
              .sort((a, b) => Number(b.specialty === r.specialty) - Number(a.specialty === r.specialty) || a.name.localeCompare(b.name))
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}{d.specialty && d.specialty !== r.specialty ? ` (${d.specialty})` : ""}
                </option>
              ))}
          </select>
          <span className="text-[11px] text-slate-500 w-full sm:w-auto">Now: {nameOf(effective[r.station]) || "not needed"}</span>
        </label>
      ))}
      <button type="button" onClick={save} className="px-3 py-1 rounded-md bg-[#002642] text-white font-bold">
        Save camp specialists
      </button>
      {msg && <span className="ml-2 text-emerald-700 font-bold">{msg}</span>}
    </div>
  );
}
