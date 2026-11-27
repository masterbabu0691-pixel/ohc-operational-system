// src/lib/desk-store.ts
// Server-side: desk settings (system_settings["desks.config.v1"]) and station-code checks.
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { stationTypeEnum, systemSettings } from "@/db/schema";
import { DESKS_CONFIG_KEY, findDesk, isCustomStation, normalizeDesksConfig, type CustomDesk, type DesksConfig } from "@/lib/desks";
import { ValidationError } from "@/lib/action-errors";
import type { Station } from "@/lib/policy";

export async function loadDesksConfig(): Promise<DesksConfig> {
  const row = await db.select({ value: systemSettings.value }).from(systemSettings).where(eq(systemSettings.key, DESKS_CONFIG_KEY)).limit(1);
  return normalizeDesksConfig(row[0]?.value);
}

export async function loadDesk(station: string): Promise<CustomDesk | undefined> {
  if (!isCustomStation(station)) return undefined;
  return findDesk(await loadDesksConfig(), station);
}

export function isBuiltInStation(station: string): boolean {
  return (stationTypeEnum.enumValues as readonly string[]).includes(station);
}

/**
 * A station code from a request: a built-in desk, or a desk added in settings.
 * `allowInactive` keeps old records of a switched-off desk readable.
 */
export async function assertKnownStation(station: string, opts: { allowInactive?: boolean } = {}): Promise<Station> {
  if (isBuiltInStation(station)) return station as Station;
  const desk = await loadDesk(station);
  if (desk && (desk.active || opts.allowInactive)) return station as Station;
  throw new ValidationError(desk ? "This desk has been switched off in settings." : "Invalid station.");
}
