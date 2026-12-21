import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith("/src/server/chat-storage.ts") && specifier === "../lib/chat-storage") {
      return next("../lib/chat-storage.ts", context);
    }
    return next(specifier, context);
  },
});
const { storeChatImage, cancelChatUpload, maintainChatStorage } = await import("../src/server/chat-storage.ts");
hooks.deregister();

const lossless = Buffer.from("UklGRiwAAABXRUJQVlA4TB8AAAAvAUAAEB8gEEjeHzqN+Z9/AUHRdctFwIfhBgwR/Q8BAA==", "base64");

function fixture(context) {
  const sqlite = new DatabaseSync(":memory:");
  const migrations = new URL("../migrations/", import.meta.url);
  for (const name of readdirSync(migrations).filter((name) => name.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(new URL(name, migrations), "utf8"));
  }
  sqlite.exec(`
    INSERT INTO accounts (id, name, username, role, password_hash, created_at) VALUES
      ('boss', 'Boss', 'boss', 'boss', 'fixture', 1),
      ('employee', 'Employee', 'employee', 'employee', 'fixture', 1);
    INSERT INTO sessions (token_digest, account_id, remembered, expires_at) VALUES
      ('boss-session', 'boss', 0, 9999999999), ('employee-session', 'employee', 0, 9999999999);
  `);
  context.after(() => sqlite.close());
  const db = {
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      return {
        bind(...parameters) {
          return {
            async first() { return statement.get(...parameters) ?? null; },
            async all() { return { results: statement.all(...parameters) }; },
            async run() { return { meta: { changes: statement.run(...parameters).changes } }; },
          };
        },
      };
    },
  };
  const objects = new Map();
  const bucket = {
    writes: 0,
    failDelete: false,
    failPut: false,
    async put(key, bytes, options) {
      this.writes++;
      if (this.failPut && bytes.length) throw new Error("write failed");
      if (options.onlyIf.etagDoesNotMatch === "*" && objects.has(key)) return null;
      if (options.onlyIf.etagMatches && objects.get(key)?.etag !== options.onlyIf.etagMatches) return null;
      const stored = { size: bytes.length, etag: createHash("sha256").update(bytes).digest("hex") };
      objects.set(key, stored);
      return stored;
    },
    async delete(key) {
      if (this.failDelete) throw new Error("delete failed");
      for (const item of Array.isArray(key) ? key : [key]) objects.delete(item);
    },
  };
  const input = { senderId: "boss", recipientId: "employee", sessionDigest: "boss-session", bytes: lossless };
  const quota = () => sqlite.prepare("SELECT bytes FROM chat_media_quota").get().bytes;
  return { sqlite, db, objects, bucket, input, quota };
}

test("upload retries return the same server-generated object without consuming additional quota", async (context) => {
  const { db, objects, bucket, input, quota } = fixture(context);
  const payload = { ...input, uploadKey: crypto.randomUUID() };
  const initial = await storeChatImage(db, bucket, payload);
  assert.equal(initial.outcome, "stored");
  assert.notEqual(initial.attachmentId, payload.uploadKey);
  assert.deepEqual(await storeChatImage(db, bucket, payload), initial);
  assert.equal(bucket.writes, 2);
  assert.equal(objects.size, 1);
  assert.equal(quota(), lossless.length);
});

test("only an unsent upload can be canceled by its sender, and failed deletion retains quota", async (context) => {
  const { sqlite, db, objects, bucket, input, quota } = fixture(context);
  const sentKey = crypto.randomUUID();
  const stored = await storeChatImage(db, bucket, { ...input, uploadKey: sentKey });
  sqlite.prepare(`
    INSERT INTO chat_messages (sender_id, recipient_id, attachment_id, created_at, expires_at)
    VALUES ('boss', 'employee', ?, ?, ?)
  `).run(stored.attachmentId, Date.now(), Date.now() + 100_000);
  await cancelChatUpload(db, bucket, { uploadKey: sentKey, senderId: "boss", sessionDigest: "boss-session" });
  assert.equal(objects.size, 1);
  assert.equal(quota(), lossless.length);

  const pendingKey = crypto.randomUUID();
  await storeChatImage(db, bucket, { ...input, uploadKey: pendingKey });
  await cancelChatUpload(db, bucket, { uploadKey: pendingKey, senderId: "employee", sessionDigest: "employee-session" });
  assert.equal(objects.size, 2);
  bucket.failDelete = true;
  await cancelChatUpload(db, bucket, { uploadKey: pendingKey, senderId: "boss", sessionDigest: "boss-session" });
  assert.equal(quota(), lossless.length * 2);
  bucket.failDelete = false;
  await cancelChatUpload(db, bucket, { uploadKey: pendingKey, senderId: "boss", sessionDigest: "boss-session" });
  assert.equal(objects.size, 1);
  assert.equal(quota(), lossless.length);
});

test("an interrupted upload can be canceled before retrying under a new key", async (context) => {
  const { db, objects, bucket, input, quota } = fixture(context);
  const uploadKey = crypto.randomUUID();
  bucket.failPut = true;
  assert.equal((await storeChatImage(db, bucket, { ...input, uploadKey })).outcome, "failed");
  assert.equal((await storeChatImage(db, bucket, { ...input, uploadKey })).outcome, "pending");
  await cancelChatUpload(db, bucket, { uploadKey, senderId: "boss", sessionDigest: "boss-session" });
  assert.equal(objects.size, 0);
  assert.equal(quota(), 0);
  bucket.failPut = false;
  assert.equal((await storeChatImage(db, bucket, { ...input, uploadKey: crypto.randomUUID() })).outcome, "stored");
});

test("scheduled cleanup removes expired chat images and retries failed R2 deletions", async (context) => {
  const { sqlite, db, objects, bucket, input, quota } = fixture(context);
  const boundary = Date.now() + 1000;
  const expired = await storeChatImage(db, bucket, { ...input, uploadKey: crypto.randomUUID() });
  const retained = await storeChatImage(db, bucket, { ...input, uploadKey: crypto.randomUUID() });
  const addMessage = sqlite.prepare(`
    INSERT INTO chat_messages (sender_id, recipient_id, attachment_id, text, created_at, expires_at)
    VALUES ('boss', 'employee', ?, ?, ?, ?)
  `);
  addMessage.run(expired.attachmentId, null, boundary - 10000, boundary);
  addMessage.run(retained.attachmentId, null, boundary - 10000, boundary + 86400000);
  addMessage.run(null, "expired text", boundary - 10000, boundary);
  bucket.failDelete = true;
  await maintainChatStorage(db, bucket, boundary, true);
  assert.equal(sqlite.prepare("SELECT count(*) AS count FROM chat_messages WHERE text IS NOT NULL").get().count, 0);
  assert.equal(objects.size, 2);
  assert.equal(quota(), lossless.length * 2);
  bucket.failDelete = false;
  await maintainChatStorage(db, bucket, boundary + 3600000, false);
  assert.equal(objects.size, 1);
  assert.equal(quota(), lossless.length);
  assert.deepEqual(sqlite.prepare("SELECT attachment_id FROM chat_messages").all().map(row => row.attachment_id), [retained.attachmentId]);
});
