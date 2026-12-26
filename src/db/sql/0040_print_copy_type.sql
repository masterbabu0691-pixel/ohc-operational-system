-- 0040 – owner 26-12-2026. Additive only.
-- Print Centre: ORIGINAL set and DUPLICATE set are printed and tracked separately. The original is printed in two
-- passes (summary on pre-printed letterhead paper, the other pages on plain paper). NULL = printed before this change
-- (counted as the duplicate set).
ALTER TABLE report_prints ADD COLUMN IF NOT EXISTS copy_type text;
ALTER TABLE report_print_attempts ADD COLUMN IF NOT EXISTS copy_type text;
