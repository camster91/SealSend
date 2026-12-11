-- Run once on D1 BEFORE deploying the code that reads platform_settings.
-- Until it runs, the Worker treats the table as empty and the settings page is hidden.
ALTER TABLE admin_users ADD COLUMN is_platform_owner INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS platform_settings (
  key TEXT PRIMARY KEY,
  value_encrypted TEXT NOT NULL,
  updated_by TEXT,
  updated_at TIMESTAMP_TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Then give the operator's own account access (by hand, with their address):
-- UPDATE admin_users SET is_platform_owner = 1 WHERE email = '<owner email>';
