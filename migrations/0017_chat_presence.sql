CREATE TABLE chat_presence (
  account_id TEXT PRIMARY KEY NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  last_online_at INTEGER NOT NULL CHECK (last_online_at > 0),
  is_connected INTEGER NOT NULL CHECK (is_connected IN (0, 1))
) STRICT;

ALTER TABLE chat_read_state ADD COLUMN seen_at INTEGER CHECK (seen_at IS NULL OR seen_at > 0);
