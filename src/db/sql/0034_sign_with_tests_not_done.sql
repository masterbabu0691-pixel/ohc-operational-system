-- 0034 – owner 17-12-2026. Additive only.
-- Per client: the office doctor may sign the final report although a test was NOT DONE at the camp (absent / left
-- early); the summary shows a blank for that test. Reports not attached, lab incomplete and specialist sign-off
-- still block.
ALTER TABLE clients ADD COLUMN IF NOT EXISTS sign_with_tests_not_done boolean DEFAULT false NOT NULL;
