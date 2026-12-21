ALTER TABLE chat_messages ADD COLUMN client_message_id TEXT COLLATE NOCASE
  CHECK (client_message_id IS NULL OR length(client_message_id) = 36);

CREATE UNIQUE INDEX chat_messages_client_message ON chat_messages (sender_id, client_message_id)
WHERE client_message_id IS NOT NULL;
