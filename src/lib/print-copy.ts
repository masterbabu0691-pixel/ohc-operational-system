// src/lib/print-copy.ts
// Owner 26-12-2026: the Print Centre prints and tracks the ORIGINAL set and the DUPLICATE set separately.
// ORIGINAL = two passes: the summary on pre-printed letterhead paper, then the other pages on plain paper (lab
// original = the lab's own colour copy). DUPLICATE = full set on plain paper with our letterhead, sign and stamp.
// report_prints.copy_type NULL = printed before this change = counted as the duplicate set.
export const COPY_TYPES = ["ORIGINAL_SUMMARY", "ORIGINAL_PAGES", "DUPLICATE"] as const;
export type CopyType = (typeof COPY_TYPES)[number];

export const cleanCopy = (c: unknown): CopyType | null => ((COPY_TYPES as readonly unknown[]).includes(c) ? (c as CopyType) : null);

/** Parts of each pass (keys of PRINT_PARTS). */
export const ORIGINAL_SUMMARY_PARTS = ["summary"];
export const ORIGINAL_PAGES_PARTS = ["pft", "audio", "xray", "ecg", "vision", "other"];
export const DUPLICATE_PARTS = ["summary", "lab", "pft", "audio", "xray", "ecg", "vision", "other"];
