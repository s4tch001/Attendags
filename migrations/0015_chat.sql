CREATE TABLE chat_media_quota (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  bytes INTEGER NOT NULL CHECK (bytes BETWEEN 0 AND 9000000000)
) STRICT;
INSERT INTO chat_media_quota (id, bytes) VALUES (1, 0);

CREATE TABLE chat_reset_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  chat_generation INTEGER NOT NULL DEFAULT 0 CHECK (chat_generation >= 0),
  media_generation INTEGER NOT NULL DEFAULT 0 CHECK (media_generation >= 0)
) STRICT;
INSERT INTO chat_reset_state (id) VALUES (1);

CREATE TABLE chat_media_operations (
  day TEXT PRIMARY KEY NOT NULL,
  uploads INTEGER NOT NULL DEFAULT 0 CHECK (uploads BETWEEN 0 AND 1000),
  downloads INTEGER NOT NULL DEFAULT 0 CHECK (downloads BETWEEN 0 AND 10000)
) STRICT;

CREATE TABLE chat_attachments (
  id TEXT PRIMARY KEY NOT NULL,
  sender_id TEXT NOT NULL REFERENCES accounts(id),
  recipient_id TEXT NOT NULL REFERENCES accounts(id),
  byte_size INTEGER NOT NULL CHECK (byte_size > 0),
  created_at INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending', 'ready', 'deleting')),
  lease_until INTEGER NOT NULL DEFAULT 0,
  CHECK (sender_id <> recipient_id),
  UNIQUE (id, sender_id, recipient_id)
) STRICT;

CREATE INDEX chat_attachments_state ON chat_attachments (state, lease_until);
CREATE INDEX chat_attachments_created ON chat_attachments (created_at);

CREATE TRIGGER chat_attachment_reserved AFTER INSERT ON chat_attachments
BEGIN
  UPDATE chat_media_quota SET bytes = bytes + NEW.byte_size WHERE id = 1;
END;

CREATE TRIGGER chat_attachment_released AFTER DELETE ON chat_attachments
BEGIN
  UPDATE chat_media_quota SET bytes = bytes - OLD.byte_size WHERE id = 1;
END;

CREATE TRIGGER chat_attachment_size_immutable BEFORE UPDATE OF byte_size ON chat_attachments
WHEN NEW.byte_size <> OLD.byte_size
BEGIN
  SELECT RAISE(ABORT, 'Attachment size is immutable');
END;

CREATE TABLE chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sender_id TEXT NOT NULL REFERENCES accounts(id),
  recipient_id TEXT NOT NULL REFERENCES accounts(id),
  text TEXT CHECK (text IS NULL OR length(trim(text)) BETWEEN 1 AND 4000),
  attachment_id TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK (expires_at > created_at),
  CHECK (sender_id <> recipient_id),
  CHECK (text IS NOT NULL OR attachment_id IS NOT NULL),
  FOREIGN KEY (attachment_id, sender_id, recipient_id)
    REFERENCES chat_attachments(id, sender_id, recipient_id) ON DELETE CASCADE
) STRICT;

CREATE INDEX chat_messages_sent ON chat_messages (sender_id, recipient_id, id);
CREATE INDEX chat_messages_received ON chat_messages (recipient_id, sender_id, id);
CREATE INDEX chat_messages_expiry ON chat_messages (expires_at, id);
CREATE INDEX chat_messages_send_rate ON chat_messages (sender_id, created_at);
CREATE INDEX chat_messages_sent_media ON chat_messages (sender_id, recipient_id, id) WHERE attachment_id IS NOT NULL;
CREATE INDEX chat_messages_received_media ON chat_messages (recipient_id, sender_id, id) WHERE attachment_id IS NOT NULL;

CREATE TRIGGER chat_message_participants BEFORE INSERT ON chat_messages
WHEN NOT EXISTS (
  SELECT 1 FROM accounts sender JOIN accounts recipient
  WHERE sender.id = NEW.sender_id AND recipient.id = NEW.recipient_id
    AND sender.archived_at IS NULL AND recipient.archived_at IS NULL
    AND ((sender.role = 'boss' AND recipient.role = 'employee') OR
         (sender.role = 'employee' AND recipient.role = 'boss'))
)
BEGIN
  SELECT RAISE(ABORT, 'Invalid chat participants');
END;

CREATE TRIGGER chat_message_attachment_ready BEFORE INSERT ON chat_messages
WHEN NEW.attachment_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM chat_attachments WHERE id = NEW.attachment_id AND state = 'ready' AND lease_until = 0
)
BEGIN
  SELECT RAISE(ABORT, 'Attachment is unavailable');
END;

CREATE TABLE chat_read_state (
  reader_id TEXT NOT NULL REFERENCES accounts(id),
  peer_id TEXT NOT NULL REFERENCES accounts(id),
  seen_through INTEGER NOT NULL CHECK (seen_through > 0),
  CHECK (reader_id <> peer_id),
  PRIMARY KEY (reader_id, peer_id)
) STRICT, WITHOUT ROWID;
