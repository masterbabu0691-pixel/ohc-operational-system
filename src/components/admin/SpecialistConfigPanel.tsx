"use client";
// src/components/admin/SpecialistConfigPanel.tsx — Super Admin: specialties, which test needs which
// specialty, and where the signature block goes on that test's report (all clients). No code change.
import { useEffect, useState } from "react";
import { getSpecialistConfig, saveSpecialistConfig } from "@/actions/specialist-actions";
import type { SpecialistConfig } from "@/lib/specialist-config";

const POSITIONS: [string, string][] = [
  ["bottom-right", "Bottom right"],
  ["bottom-left", "Bottom left"],
  ["bottom-center", "Bottom centre"],
  ["top-right", "Top right"],
  ["top-left", "Top left"],
];

export function SpecialistConfigPanel() {
  const [cfg, setCfg] = useState<SpecialistConfig | null>(null);
  const [stations, setStations] = useState<{ station: string; label: string }[]>([]);
  const [canEdit, setCanEdit] = useState(false);
  const [newSpec, setNewSpec] = useState("");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    getSpecialistConfig()
      .then((r) => {
        setCfg(r.config);
        setStations(r.stations);
        setCanEdit(r.canEdit);
      })
      .catch(() => undefined);
  }, []);
  if (!cfg) return null;

  const rules = cfg.rules;
  const setRule = (station: string, patch: Partial<SpecialistConfig["rules"][number]> | null) => {
    const others = rules.filter((r) => r.station !== station);
    if (patch === null) return setCfg({ ...cfg, rules: others });
    const cur = rules.find((r) => r.station === station) ?? { station, specialty: cfg.specialties[0] ?? "", position: "bottom-right" as const };
    setCfg({ ...cfg, rules: [...others, { ...cur, ...patch }].sort((a, b) => stations.findIndex((s) => s.station === a.station) - stations.findIndex((s) => s.station === b.station)) });
  };

  const save = async () => {
    const r = await saveSpecialistConfig(cfg);
    if (r.success && r.config) {
      setCfg(r.config);
      setMsg("Saved.");
    } else alert(r.error || "Could not save.");
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 text-xs">
      <h2 className="text-sm font-black text-[#002642]">Specialist sign-off</h2>
      <p className="text-slate-500">
        Which test can need a specialist, which specialty, and where the signature goes on that test&apos;s report (for all clients). Each client then
        chooses which of these tests need sign-off and the default specialist (Client Manager); a camp can change it.
      </p>
      {msg && <p className="font-bold text-emerald-700">{msg}</p>}
      <div>
        <div className="font-semibold text-slate-700 mb-1">Specialties</div>
        <div className="flex flex-wrap gap-1.5">
          {cfg.specialties.map((sp) => (
            <span key={sp} className="px-2 py-1 rounded-full bg-slate-100 border border-slate-200 flex items-center gap-1">
              {sp}
              {canEdit && !rules.some((r) => r.specialty === sp) && (
                <button type="button" onClick={() => setCfg({ ...cfg, specialties: cfg.specialties.filter((x) => x !== sp) })} className="text-rose-600 font-bold" aria-label={`Remove ${sp}`}>
                  ×
                </button>
              )}
            </span>
          ))}
          {canEdit && (
            <span className="flex gap-1">
              <input value={newSpec} onChange={(e) => setNewSpec(e.target.value)} placeholder="Add specialty" className="px-2 py-1 border border-slate-300 rounded-lg w-36" />
              <button
                type="button"
                onClick={() => {
                  const v = newSpec.trim();
                  if (v && !cfg.specialties.includes(v)) setCfg({ ...cfg, specialties: [...cfg.specialties, v] });
                  setNewSpec("");
                }}
                className="px-2 py-1 border rounded-lg font-semibold"
              >
                Add
              </button>
            </span>
          )}
        </div>
      </div>
      <div className="overflow-x-auto -mx-1 px-1">
      <div className="mb-2 p-2 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
        Step 2 after choosing a test here: pick the actual doctor for each client (Client Manager → “Specialist sign-off”) or for a camp. Until a doctor is chosen, nobody sees that test’s reports to sign.
      </div>
      <table className="w-full min-w-[520px] border-collapse">
        <thead>
          <tr className="text-left text-slate-500">
            <th className="py-1">Test</th>
            <th>Needs specialist</th>
            <th>Specialty</th>
            <th>Signature position on report</th>
          </tr>
        </thead>
        <tbody>
          {stations.map((s) => {
            const r = rules.find((x) => x.station === s.station);
            return (
              <tr key={s.station} className="border-t border-slate-100">
                <td className="py-1.5 font-semibold">{s.label}</td>
                <td>
                  <input type="checkbox" disabled={!canEdit} checked={Boolean(r)} onChange={(e) => setRule(s.station, e.target.checked ? {} : null)} />
                </td>
                <td>
                  {r && (
                    <select disabled={!canEdit} value={r.specialty} onChange={(e) => setRule(s.station, { specialty: e.target.value })} className="px-2 py-1 border rounded-lg">
                      {cfg.specialties.map((sp) => (
                        <option key={sp} value={sp}>
                          {sp}
                        </option>
                      ))}
                    </select>
                  )}
                </td>
                <td>
                  {r && (
                    <select
                      disabled={!canEdit}
                      value={r.position}
                      onChange={(e) => setRule(s.station, { position: e.target.value as SpecialistConfig["rules"][number]["position"] })}
                      className="px-2 py-1 border rounded-lg"
                    >
                      {POSITIONS.map(([v, l]) => (
                        <option key={v} value={v}>
                          {l}
                        </option>
                      ))}
                    </select>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>
      {canEdit && (
        <button type="button" onClick={save} className="px-4 py-1.5 rounded-lg bg-[#008C8C] text-white font-bold">
          Save specialist settings
        </button>
      )}
    </div>
  );
}
