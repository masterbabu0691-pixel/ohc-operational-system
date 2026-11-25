-- Phase 2 (owner-approved 25-11-2026): new UHIDs use the VYOHC prefix,
-- e.g. VYOHC-2026-000016. Numbering continues from the existing per-year counter, so
-- new IDs never collide with already-issued "UHID-…" IDs, which are NEVER changed.
-- Run as ONE statement (it contains a function body). Rollback: re-run
-- 0000_baseline_generate_next_uhid.sql to restore the previous prefix.

CREATE OR REPLACE FUNCTION public.generate_next_uhid()
 RETURNS text
 LANGUAGE plpgsql
AS $function$
DECLARE
    current_year INT := EXTRACT(YEAR FROM CURRENT_DATE);
    next_val INT;
BEGIN
    INSERT INTO uhid_sequence (year, current_val)
    VALUES (current_year, 1)
    ON CONFLICT (year)
    DO UPDATE SET current_val = uhid_sequence.current_val + 1
    RETURNING current_val INTO next_val;

    RETURN 'VYOHC-' || current_year || '-' || LPAD(next_val::TEXT, 6, '0');
END;
$function$;
