-- 0023_uhid_blocks.sql (30-11-2026). ONE statement: apply with apply-sql "whole".
-- generate_next_uhid(): returned numbers first (uhid_spare_ranges), camp server stops at its block end
-- (uhid_sequence.max_val) and never issues numbers for another year. Rollback: re-run 0003.
CREATE OR REPLACE FUNCTION public.generate_next_uhid()
 RETURNS text
 LANGUAGE plpgsql
AS $function$
DECLARE
    current_year INT := EXTRACT(YEAR FROM CURRENT_DATE);
    next_val INT;
    spare RECORD;
BEGIN
    -- Camp server: its UHID block belongs to one year; never invent numbers for another year.
    IF EXISTS (SELECT 1 FROM uhid_sequence WHERE max_val IS NOT NULL AND year <> current_year) THEN
        RAISE EXCEPTION 'This camp server''s UHID block is for another year. Send the camp data and download it again.';
    END IF;

    -- Numbers returned by finished camp servers are issued first (never wasted, never repeated).
    SELECT id, from_val, to_val INTO spare FROM uhid_spare_ranges
     WHERE year = current_year ORDER BY from_val LIMIT 1 FOR UPDATE SKIP LOCKED;
    IF FOUND THEN
        next_val := spare.from_val;
        IF spare.from_val >= spare.to_val THEN
            DELETE FROM uhid_spare_ranges WHERE id = spare.id;
        ELSE
            UPDATE uhid_spare_ranges SET from_val = from_val + 1 WHERE id = spare.id;
        END IF;
        RETURN 'VYOHC-' || current_year || '-' || LPAD(next_val::TEXT, 6, '0');
    END IF;

    INSERT INTO uhid_sequence (year, current_val)
    VALUES (current_year, 1)
    ON CONFLICT (year)
    DO UPDATE SET current_val = uhid_sequence.current_val + 1
    RETURNING current_val INTO next_val;

    -- Camp server: stop at the end of its reserved block (the counter rolls back with this error).
    IF EXISTS (SELECT 1 FROM uhid_sequence WHERE year = current_year AND max_val IS NOT NULL AND next_val > max_val) THEN
        RAISE EXCEPTION 'The UHID block of this camp server is used up. Connect to the internet and send the camp data, or ask the coordinator for a bigger block.';
    END IF;

    RETURN 'VYOHC-' || current_year || '-' || LPAD(next_val::TEXT, 6, '0');
END;
$function$;
