// src/lib/shifts.ts – shared names for the shift monitoring view (0027).
export type ShiftStatus = "NOT_ATTENDED" | "IN_PROGRESS" | "DONE" | "ABSCONDED" | "OTHER_SITE";
export const NO_SHIFT = "No shift set";
export const SHIFT_STATUS_LABEL: Record<ShiftStatus, string> = {
  NOT_ATTENDED: "Not attended",
  IN_PROGRESS: "In progress (desks pending)",
  DONE: "Done",
  ABSCONDED: "Absconded (left with desks pending)",
  OTHER_SITE: "Attended at another site",
};
