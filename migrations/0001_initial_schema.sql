CREATE TABLE accounts (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
  username TEXT NOT NULL COLLATE NOCASE CHECK (
    length(username) BETWEEN 3 AND 32
    AND substr(username, 1, 1) GLOB '[a-zA-Z0-9]'
    AND username NOT GLOB '*[^a-zA-Z0-9._-]*'
  ),
  role TEXT NOT NULL CHECK (role IN ('master', 'boss', 'employee')),
  password_hash TEXT,
  credential_version INTEGER NOT NULL DEFAULT 1 CHECK (credential_version > 0),
  notifications_seen_through INTEGER NOT NULL DEFAULT 0 CHECK (notifications_seen_through >= 0),
  created_at INTEGER NOT NULL,
  archived_at INTEGER,
  CHECK ((archived_at IS NULL) = (password_hash IS NOT NULL)),
  CHECK (role <> 'master' OR archived_at IS NULL)
) STRICT;

CREATE UNIQUE INDEX accounts_active_username ON accounts (username) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX accounts_active_role ON accounts (role) WHERE archived_at IS NULL;

CREATE TABLE sessions (
  token_digest TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  remembered INTEGER NOT NULL CHECK (remembered IN (0, 1)),
  expires_at INTEGER NOT NULL
) STRICT;

CREATE INDEX sessions_account ON sessions (account_id);
CREATE INDEX sessions_expiry ON sessions (expires_at);

CREATE TRIGGER accounts_revoke_sessions
AFTER UPDATE OF credential_version, archived_at ON accounts
WHEN OLD.credential_version <> NEW.credential_version OR NEW.archived_at IS NOT NULL
BEGIN
  DELETE FROM sessions WHERE account_id = NEW.id;
END;

CREATE TABLE attendance (
  employee_id TEXT NOT NULL REFERENCES accounts (id),
  work_date TEXT NOT NULL CHECK (length(work_date) = 10 AND date(work_date, '+0 days') IS work_date),
  submitted_status TEXT NOT NULL CHECK (submitted_status IN ('present', 'absent')),
  reason TEXT,
  submitted_at INTEGER NOT NULL,
  employee_edited_at INTEGER,
  reviewed_status TEXT CHECK (reviewed_status IN ('present', 'absent', 'half_day')),
  reviewed_at INTEGER,
  reviewer_id TEXT REFERENCES accounts (id),
  note TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  PRIMARY KEY (employee_id, work_date),
  CHECK (
    (submitted_status = 'absent' AND reason IS NOT NULL AND length(trim(reason)) BETWEEN 1 AND 1000)
    OR (submitted_status = 'present' AND reason IS NULL)
  ),
  CHECK ((reviewed_status IS NULL) = (reviewed_at IS NULL)),
  CHECK ((reviewed_status IS NULL) = (reviewer_id IS NULL)),
  CHECK (note IS NULL OR (reviewed_status IS NOT NULL AND length(trim(note)) BETWEEN 1 AND 1000))
) STRICT, WITHOUT ROWID;

CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipient_id TEXT NOT NULL REFERENCES accounts (id),
  actor_id TEXT NOT NULL REFERENCES accounts (id),
  employee_id TEXT NOT NULL,
  work_date TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('submitted', 'edited', 'reviewed')),
  status TEXT NOT NULL CHECK (status IN ('present', 'absent', 'half_day')),
  created_at INTEGER NOT NULL,
  FOREIGN KEY (employee_id, work_date) REFERENCES attendance (employee_id, work_date)
) STRICT;

CREATE INDEX notifications_recipient_feed ON notifications (recipient_id, id);
