CREATE TABLE supervisors (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  username TEXT NOT NULL COLLATE NOCASE,
  password_hash TEXT,
  credential_version INTEGER NOT NULL DEFAULT 1,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  archived_at INTEGER,
  CHECK ((archived_at IS NULL) = (password_hash IS NOT NULL))
) STRICT;

CREATE UNIQUE INDEX supervisors_active_username ON supervisors(username) WHERE archived_at IS NULL;
CREATE INDEX supervisors_active_page ON supervisors(created_at DESC, id DESC) WHERE archived_at IS NULL;

CREATE TABLE supervisor_sessions (
  token_digest TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES supervisors(id) ON DELETE CASCADE,
  remembered INTEGER NOT NULL CHECK (remembered IN (0, 1)),
  expires_at INTEGER NOT NULL
) STRICT;

CREATE INDEX supervisor_sessions_account ON supervisor_sessions(account_id);
CREATE INDEX supervisor_sessions_expiry ON supervisor_sessions(expires_at);
CREATE TRIGGER supervisors_revoke_sessions AFTER UPDATE OF credential_version, archived_at ON supervisors
WHEN OLD.credential_version <> NEW.credential_version OR NEW.archived_at IS NOT NULL
BEGIN
  DELETE FROM supervisor_sessions WHERE account_id = NEW.id;
END;
