// src/lib/action-errors.ts
// Converts thrown errors into safe, user-facing messages. Raw database errors
// (which may contain SQL, table names or values) are logged server-side only.
import { AuthError } from "@/lib/authz";

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

function pgCode(err: unknown): string | undefined {
  const e = err as { code?: unknown; cause?: { code?: unknown } } | null;
  const code = e?.code ?? e?.cause?.code;
  return typeof code === "string" ? code : undefined;
}

export function isUniqueViolation(err: unknown): boolean {
  return pgCode(err) === "23505";
}

/** Short code staff can quote to support; the same code is in the server log with the full error. */
export function errorRef(): string {
  return Math.random().toString(36).slice(2, 8).toUpperCase();
}

export function toActionError(err: unknown, fallback = "The operation could not be completed. Please try again."): string {
  if (err instanceof AuthError || err instanceof ValidationError) return err.message;
  const code = pgCode(err);
  if (code === "23505" || code === "23503") {
    // Shown plainly to the user, but always written to the server log (the cause was invisible before).
    const ref = errorRef();
    console.error(`[server action error] ref=${ref} code=${code}`, err);
    return code === "23505" ? `Duplicate value: a record with this value already exists. (Ref: ${ref})` : `A referenced record does not exist. (Ref: ${ref})`;
  }
  // Never show program details to the user: a short reference code, the full error only in the server log.
  const ref = errorRef();
  console.error(`[server action error] ref=${ref}`, err);
  return `${fallback} (Ref: ${ref})`;
}

/** Trims a string; returns null for empty/whitespace-only input. */
export function cleanText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const t = String(value).trim();
  return t.length > 0 ? t : null;
}

export function requireText(value: string | null | undefined, label: string): string {
  const t = cleanText(value);
  if (!t) throw new ValidationError(`${label} is required.`);
  return t;
}

/**
 * Parses an optional numeric clinical value. Empty → null (not recorded).
 * Out-of-range values are rejected rather than silently stored.
 */
export function optionalNumber(
  value: string | number | null | undefined,
  label: string,
  range: { min: number; max: number }
): string | null {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new ValidationError(`${label} must be a number.`);
  if (n < range.min || n > range.max) {
    throw new ValidationError(`${label} (${raw}) is outside the plausible range ${range.min}–${range.max}.`);
  }
  return raw;
}

/** BMI from height (cm) and weight (kg). Returns null when either is missing — never a default. */
export function calculateBmi(heightCm: string | null, weightKg: string | null): string | null {
  if (!heightCm || !weightKg) return null;
  const h = Number(heightCm) / 100;
  const w = Number(weightKg);
  if (!(h > 0) || !(w > 0)) return null;
  return (w / (h * h)).toFixed(1);
}

export const CLINICAL_RANGES = {
  heightCm: { min: 50, max: 250 },
  weightKg: { min: 10, max: 300 },
  bpSystolic: { min: 50, max: 300 },
  bpDiastolic: { min: 20, max: 200 },
  pulseBpm: { min: 20, max: 250 },
  spo2: { min: 50, max: 100 },
  age: { min: 14, max: 100 },
} as const;
