-- Run once on D1 BEFORE deploying the code that reads guests.reminder_attempts.
-- Counts scheduled-reminder claims per guest, so the cron stops retrying a failing guest after 3.
ALTER TABLE guests ADD COLUMN reminder_attempts INTEGER;
