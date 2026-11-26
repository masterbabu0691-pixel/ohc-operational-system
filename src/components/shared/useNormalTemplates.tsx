"use client";
// src/components/shared/useNormalTemplates.tsx
// Desk-side helpers for the Phase 3C normal templates (pre-filled on open, owner decision).
// A pre-filled box stays marked "template" until a person changes it or clicks "OK" on it;
// the desk sends the still-template field names with the save (templateFields).
import { useCallback, useEffect, useState } from "react";
import { getNormalTemplates } from "@/actions/template-actions";
import { defaultTemplates, type NormalTemplates } from "@/lib/templates";

export function useNormalTemplates(): NormalTemplates {
  const [templates, setTemplates] = useState<NormalTemplates>(defaultTemplates);
  useEffect(() => {
    getNormalTemplates().then((r) => setTemplates(r.templates)).catch(() => undefined);
  }, []);
  return templates;
}

/** Tracks which fields still hold untouched template text. */
export function useTemplateTracker() {
  const [templated, setTemplated] = useState<string[]>([]);
  const mark = useCallback((keys: string[]) => setTemplated(keys), []);
  const touch = useCallback((key: string) => setTemplated((t) => (t.includes(key) ? t.filter((k) => k !== key) : t)), []);
  const confirmAll = useCallback(() => setTemplated([]), []);
  const isTemplated = useCallback((key: string) => templated.includes(key), [templated]);
  return { templated, mark, touch, confirmAll, isTemplated };
}

/** Pre-fills EMPTY fields from a template; returns the merged values and the keys it filled. */
export function prefill<T extends Record<string, string>>(current: T, template: Record<string, string> | undefined, keys?: string[]) {
  const next = { ...current } as Record<string, string>;
  const filled: string[] = [];
  for (const [k, text] of Object.entries(template || {})) {
    if (keys && !keys.includes(k)) continue;
    if (!text || String(next[k] ?? "").trim()) continue;
    next[k] = text;
    filled.push(k);
  }
  return { values: next as T, filled };
}

/** Tint + note for a pre-filled box that nobody has checked yet. */
export const templateInputClass = (on: boolean) => (on ? "bg-amber-50 border-amber-400" : "");

export function TemplateNote({ on, onConfirm }: { on: boolean; onConfirm?: () => void }) {
  if (!on) return null;
  return (
    <span className="ml-1 inline-flex items-center gap-1 text-[10px] font-bold text-amber-700">
      template – check
      {onConfirm && (
        <button type="button" onClick={onConfirm} className="px-1 rounded border border-amber-400 bg-white text-amber-800">
          OK
        </button>
      )}
    </span>
  );
}

/** Banner shown while any pre-filled box is unchecked. */
export function TemplateBanner({ count, onConfirmAll }: { count: number; onConfirmAll: () => void }) {
  if (count === 0) return null;
  return (
    <div className="p-2.5 rounded-xl border border-amber-300 bg-amber-50 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
      <span>
        <strong>{count}</strong> box(es) pre-filled with the normal template (yellow). Change anything that is not normal.
        Boxes saved unchanged are recorded as &quot;template&quot;.
      </span>
      <button type="button" onClick={onConfirmAll} className="px-2.5 py-1 rounded-lg bg-amber-600 text-white font-bold">
        I checked all – confirm
      </button>
    </div>
  );
}

