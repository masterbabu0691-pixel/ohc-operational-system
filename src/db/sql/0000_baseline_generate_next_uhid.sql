-- Baseline: this function already exists in the live Neon database but was
-- never versioned in the repository. Captured verbatim (read-only, via
-- pg_get_functiondef) on 23-11-2026. Do NOT re-run against production unless
-- restoring; it is here so new environments / branches can be rebuilt.
--
-- Depends on table: uhid_sequence(year integer PK, current_val integer)

CREATE OR REPLACE FUNCTION public.generate_next_uhid()
 RETURNS text
 LANGUAGE plpgsql
AS $function$
DECLARE
    current_year INT := EXTRACT(YEAR FROM CURRENT_DATE);
    next_val INT;
    formatted_uhid TEXT;
BEGIN
    INSERT INTO uhid_sequence (year, current_val)
    VALUES (current_year, 1)
    ON CONFLICT (year)
    DO UPDATE SET current_val = uhid_sequence.current_val + 1
    RETURNING current_val INTO next_val;

    formatted_uhid := 'UHID-' || current_year || '-' || LPAD(next_val::TEXT, 6, '0');
    RETURN formatted_uhid;
END;
$function$;
