CREATE TABLE IF NOT EXISTS call_logs (
  id TEXT PRIMARY KEY REFERENCES activities(id),
  prospect_id TEXT NOT NULL REFERENCES prospects(id),
  actor TEXT NOT NULL, day TEXT NOT NULL, outcome TEXT NOT NULL,
  contact TEXT NOT NULL, direct TEXT NOT NULL, email TEXT NOT NULL,
  notes TEXT NOT NULL, next_date TEXT NOT NULL,
  created INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS calls_today ON call_logs(actor,day);
CREATE INDEX IF NOT EXISTS calls_history ON call_logs(prospect_id,created);
CREATE TABLE IF NOT EXISTS call_drafts (
  prospect_id TEXT PRIMARY KEY REFERENCES prospects(id),
  actor TEXT NOT NULL, body TEXT NOT NULL, stamp TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS call_sessions (
  actor TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, expires INTEGER NOT NULL,
  current_id TEXT, current_revision INTEGER
);
