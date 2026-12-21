ALTER TABLE chat_attachments ADD COLUMN upload_key TEXT;
CREATE UNIQUE INDEX chat_attachments_upload_key
  ON chat_attachments(sender_id, upload_key) WHERE upload_key IS NOT NULL;
