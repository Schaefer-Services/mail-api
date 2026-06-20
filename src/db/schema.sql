-- SQLite schema for AI-Mail-API
-- Path on VPS: /root/2026-06_ai-mail/api/data/state.db

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- The single current lock. Only one row exists at a time.
CREATE TABLE IF NOT EXISTS current_lock (
  id           INTEGER PRIMARY KEY CHECK (id = 1),  -- always row 1
  uid          INTEGER NOT NULL,
  uidvalidity  INTEGER NOT NULL,
  folder       TEXT    NOT NULL,
  subject      TEXT,
  from_addr    TEXT,
  locked_at    INTEGER NOT NULL,    -- epoch seconds
  expires_at   INTEGER NOT NULL     -- epoch seconds, locked_at + LOCK_TIMEOUT_MIN
);

-- Mails that the agent explicitly skipped and which are held until admin release.
CREATE TABLE IF NOT EXISTS blocked_mails (
  uid           INTEGER NOT NULL,
  uidvalidity   INTEGER NOT NULL,
  folder        TEXT    NOT NULL,
  subject       TEXT,
  from_addr     TEXT,
  reason        TEXT    NOT NULL,
  category      TEXT    NOT NULL,    -- uncertain_security | private_sensitive | needs_human | spam_suspect | other
  confidence    REAL,
  blocked_at    INTEGER NOT NULL,
  released_at   INTEGER,             -- NULL while still blocked
  released_by   TEXT,                -- 'admin' | null
  resolution    TEXT,                -- 'released' | 'archived' | 'deleted' | NULL
  PRIMARY KEY (uidvalidity, uid)
);
CREATE INDEX IF NOT EXISTS idx_blocked_active ON blocked_mails(blocked_at) WHERE released_at IS NULL;

-- Restructure requests submitted by the agent, awaiting admin decision.
CREATE TABLE IF NOT EXISTS restructure_requests (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  action        TEXT    NOT NULL,    -- 'rename' | 'merge' | 'delete'
  from_folder   TEXT,
  to_folder     TEXT,
  reason        TEXT    NOT NULL,
  status        TEXT    NOT NULL DEFAULT 'pending',   -- pending | approved | rejected | expired
  created_at    INTEGER NOT NULL,
  decided_at    INTEGER,
  decided_by    TEXT
);
CREATE INDEX IF NOT EXISTS idx_restructure_status ON restructure_requests(status);

-- Pending questions: when the agent is uncertain about a mail, it can post
-- a question here. The mail is blocked (like skip) until the user answers.
-- After answering, the mail is released and delivered again via /next,
-- this time with the user_answer attached.
CREATE TABLE IF NOT EXISTS pending_questions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id   TEXT    NOT NULL UNIQUE,    -- UUID token for the answer URL
  uid           INTEGER NOT NULL,
  uidvalidity   INTEGER NOT NULL,
  folder        TEXT    NOT NULL,
  subject       TEXT,
  from_addr     TEXT,
  question      TEXT    NOT NULL,           -- the agent's question
  status        TEXT    NOT NULL DEFAULT 'pending',  -- pending | answered | expired
  answer        TEXT,                         -- user's free-text answer (null until answered)
  created_at    INTEGER NOT NULL,
  answered_at   INTEGER
);
CREATE INDEX IF NOT EXISTS idx_pq_status ON pending_questions(status);
CREATE INDEX IF NOT EXISTS idx_pq_uid ON pending_questions(uidvalidity, uid);

-- Audit log (append-only).
CREATE TABLE IF NOT EXISTS audit_log (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  ts            INTEGER NOT NULL,
  action        TEXT    NOT NULL,    -- read | move | skip | folder_create | restructure_request | lock_auto_release
  uid           INTEGER,
  folder        TEXT,
  target_folder TEXT,
  reason        TEXT,
  client_ip     TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_log(ts);

-- Key/value settings table (overridable from .env defaults).
CREATE TABLE IF NOT EXISTS settings (
  key           TEXT PRIMARY KEY,
  value         TEXT NOT NULL,
  updated_at    INTEGER NOT NULL
);

-- Default settings (only inserted if missing)
INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES
  ('MIN_AGE_HOURS',     '10',  strftime('%s','now')),
  ('MAX_SUBFOLDERS',    '30',  strftime('%s','now')),
  ('LOCK_TIMEOUT_MIN',  '5',   strftime('%s','now'));
