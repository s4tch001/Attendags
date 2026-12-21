CREATE VIRTUAL TABLE chat_search USING fts5(text, content='', tokenize='trigram');

INSERT INTO chat_search(rowid, text) SELECT id, text FROM chat_messages WHERE text IS NOT NULL;

CREATE TRIGGER chat_search_insert AFTER INSERT ON chat_messages WHEN NEW.text IS NOT NULL
BEGIN
  INSERT INTO chat_search(rowid, text) VALUES (NEW.id, NEW.text);
END;

CREATE TRIGGER chat_search_delete AFTER DELETE ON chat_messages WHEN OLD.text IS NOT NULL
BEGIN
  INSERT INTO chat_search(chat_search, rowid, text) VALUES ('delete', OLD.id, OLD.text);
END;

CREATE TRIGGER chat_search_update AFTER UPDATE OF text ON chat_messages
WHEN OLD.text IS NOT NEW.text
BEGIN
  INSERT INTO chat_search(chat_search, rowid, text) SELECT 'delete', OLD.id, OLD.text WHERE OLD.text IS NOT NULL;
  INSERT INTO chat_search(rowid, text) SELECT NEW.id, NEW.text WHERE NEW.text IS NOT NULL;
END;
