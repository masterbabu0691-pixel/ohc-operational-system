"use client";
// Package change → running camp (owner 04-12-2026): what changed in the client's package since this camp was
// created, and "Apply to this camp" with the choice of who gets an added test.
import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { applyCampPackage, getCampPackageDiff } from "@/actions/camp-package-actions";
import type { PackageDiff, PackageScope } from "@/lib/camp-package-update";

export const SCOPE_CHOICES: { key: PackageScope; label: string; help: string }[] = [
  { key: "upcoming_onsite", label: "Not checked in yet + on site", help: "People still to come, and people checked in who have not left. People who already left are not changed." },
  { key: "everyone", label: "Everyone in the camp", help: "Also people who already left – the new desk shows as pending for them." },
  { key: "past_only", label: "Only people already checked in", help: "People already examined (on site or left). People who come later do NOT get it." },
];

export function PackageDiffText({ d }: { d: PackageDiff }) {
  return (
    <div className="space-y-0.5 text-xs">
      {d.addedForEveryone.length > 0 && <div><b className="text-emerald-700">+ For everyone:</b> {d.addedForEveryone.map((x) => x.name).join(", ")}</div>}
      {d.addedSelectedOnly.length > 0 && <div><b className="text-sky-700">+ Selected employees only:</b> {d.addedSelectedOnly.map((x) => x.name).join(", ")} <span className="text-slate-500">(nobody gets it automatically – choose people as usual)</span></div>}
      {d.removed.length > 0 && <div><b className="text-rose-700">– Removed:</b> {d.removed.map((x) => x.name).join(", ")} <span className="text-slate-500">(goes from everyone who has not done it; done results are kept)</span></div>}
    </div>
  );
}

export function ScopeChoice({ value, onChange, disabled }: { value: PackageScope | ""; onChange: (s: PackageScope) => void; disabled?: boolean }) {
  return (
    <div className="space-y-1">
      <div className="text-xs font-bold text-slate-700">Who gets the new test(s)?</div>
      {SCOPE_CHOICES.map((c) => (
        <label key={c.key} className="flex items-start gap-2 text-xs">
          <input type="radio" disabled={disabled} checked={value === c.key} onChange={() => onChange(c.key)} className="mt-0.5" />
          <span><b>{c.label}</b> <span className="text-slate-500">– {c.help}</span></span>
        </label>
      ))}
    </div>
  );
}

/** Coordinator screen: shows only when the client's package changed after this camp was created. */
export function CampPackagePanel({ campId }: { campId: string }) {
  const [d, setD] = useState<PackageDiff | null>(null);
  const [scope, setScope] = useState<PackageScope | "">("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const load = useCallback(async () => {
    const r = await getCampPackageDiff(campId);
    setD("diff" in r && r.diff ? r.diff : null);
  }, [campId]);
  useEffect(() => {
    setMsg("");
    setScope("");
    load();
  }, [load]);
  if (!d?.changed && !msg) return null;
  const apply = async () => {
    if (!scope && d?.addedForEveryone.length) return alert("Choose who gets the new test(s).");
    setBusy(true);
    const r = await applyCampPackage({ campId, scope: (scope || "upcoming_onsite") as PackageScope });
    setBusy(false);
    if (!r.success) return alert(r.error);
    setMsg(`Applied: ${r.changedPeople} people updated, ${r.desksAdded} desks added, ${r.desksRemoved} pending desks removed.`);
    load();
  };
  return (
    <div className="bg-amber-50 border border-amber-300 rounded-2xl p-4 space-y-2">
      <div className="text-sm font-black text-[#002642] inline-flex items-center gap-2"><RefreshCw className="w-4 h-4 text-amber-700" /> Client&apos;s package changed after this camp was created</div>
      {msg && <div className="text-xs font-bold text-emerald-800">{msg}</div>}
      {d?.changed && (
        <>
          <PackageDiffText d={d} />
          {d.addedForEveryone.length > 0 && <ScopeChoice value={scope} onChange={setScope} disabled={busy} />}
          <button onClick={apply} disabled={busy} className="px-3 py-2 rounded-xl bg-[#002642] text-white text-xs font-bold disabled:opacity-40">{busy ? "Applying…" : "Apply to this camp"}</button>
          <div className="text-[11px] text-slate-500">Until applied, this camp keeps the tests it was created with.</div>
        </>
      )}
    </div>
  );
}
