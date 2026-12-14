-- Keeps events made during the free beta at 100 guests after BETA_MODE is turned off.
-- 1. Run this file once on D1 BEFORE deploying the code that reads events.beta_guest_limit.
ALTER TABLE events ADD COLUMN beta_guest_limit INTEGER;

-- 2. Run this line again right before the deploy that sets BETA_MODE = false,
--    so events created after step 1 are covered too. Safe to run more than once.
UPDATE events SET beta_guest_limit = 100 WHERE beta_guest_limit IS NULL;
