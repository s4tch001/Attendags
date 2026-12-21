import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { CHAT_IMAGE_MAX_BYTES, chatExpiresAt, chatRetentionCutoff, isLosslessWebP, nextChatDeletionAt, sourceChatImageType } from "../src/lib/chat-storage.ts";

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith("/src/server/chat-storage.ts") && specifier === "../lib/chat-storage") {
      return next("../lib/chat-storage.ts", context);
    }
    return next(specifier, context);
  },
});
const { readChatImage } = await import("../src/server/chat-storage.ts");
hooks.deregister();

// Two-pixel-square RGBA fixtures encoded with the app's WebP encoder.
const lossless = Buffer.from("UklGRiwAAABXRUJQVlA4TB8AAAAvAUAAEB8gEEjeHzqN+Z9/AUHRdctFwIfhBgwR/Q8BAA==", "base64");
const lossy = Buffer.from("UklGRmAAAABXRUJQVlA4WAoAAAAQAAAAAQAAAQAAQUxQSAUAAAAA//8AgABWUDggNAAAANABAJ0BKgIAAgACADQloAJ0AQ7+A8gAAP75u5k9N2+6z1qFkQCP/mwP/IP/kH392TvEAAA=", "base64");
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/mFYAAAAASUVORK5CYII=", "base64");
const gif = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

test("source images must have recognized image bytes within the 2 MB limit", () => {
  assert.equal(CHAT_IMAGE_MAX_BYTES, 2_000_000);
  assert.equal(sourceChatImageType(Buffer.from("A renamed document.pdf")), null);
  assert.equal(sourceChatImageType(Buffer.alloc(CHAT_IMAGE_MAX_BYTES + 1)), null);
  assert.equal(sourceChatImageType(png), "image/png");
  assert.equal(sourceChatImageType(gif), "image/gif");
  assert.equal(sourceChatImageType(lossless), "image/webp");
  assert.equal(sourceChatImageType(lossy), "image/webp");
  assert.equal(sourceChatImageType(lossless.subarray(0, 20)), null);
});

test("animated source containers are rejected before browser decoding", () => {
  const animationChunk = Buffer.from("000000086163544c000000020000000000000000", "hex");
  const apng = Buffer.concat([png.subarray(0, 33), animationChunk, png.subarray(33)]);
  assert.equal(sourceChatImageType(apng), null);

  const animatedWebP = Buffer.from(lossy);
  animatedWebP[20] |= 0x02;
  assert.equal(sourceChatImageType(animatedWebP), null);

  const frameStart = gif.indexOf(0x2c);
  const animatedGif = Buffer.concat([gif.subarray(0, -1), gif.subarray(frameStart, -1), gif.subarray(-1)]);
  assert.equal(sourceChatImageType(animatedGif), null);
});

test("the upload boundary enforces the real lossless WebP signature and byte cap", async () => {
  const request = (bytes, type = "image/webp", headers = {}) => new Request("https://example.test/api/chat/media", {
    method: "POST",
    headers: { "Content-Type": type, ...headers },
    body: bytes,
  });
  assert.equal(isLosslessWebP(lossless), true);
  assert.equal(isLosslessWebP(lossy), false);
  assert.equal(isLosslessWebP(lossless.subarray(0, -1)), false);
  assert.equal((await readChatImage(request(lossless))).outcome, "valid");
  assert.equal((await readChatImage(request(lossy))).outcome, "invalid");
  assert.equal((await readChatImage(request(png))).outcome, "invalid");
  assert.equal((await readChatImage(request(lossless, "application/octet-stream"))).outcome, "type");
  assert.equal((await readChatImage(request(lossless, "image/webp", { "Content-Length": "2000001" }))).outcome, "size");
  assert.equal((await readChatImage(request(new Uint8Array(CHAT_IMAGE_MAX_BYTES + 1)))).outcome, "size");
});

test("annual chat cleanup starts in 2027 and preserves the entire December 31 trigger day", () => {
  const boundary = Date.parse("2027-12-31T11:00:00Z");
  const triggerDay = Date.parse("2027-12-30T16:00:00Z");
  assert.equal(chatExpiresAt(Date.parse("2026-12-30T15:59:59Z")), boundary);
  assert.equal(chatExpiresAt(Date.parse("2026-12-30T16:00:00Z")), boundary);
  assert.equal(chatExpiresAt(triggerDay - 1), boundary);
  assert.equal(chatExpiresAt(triggerDay), Date.parse("2028-12-31T11:00:00Z"));
  assert.equal(chatExpiresAt(boundary), Date.parse("2028-12-31T11:00:00Z"));
  assert.equal(chatRetentionCutoff(boundary - 1), 0);
  assert.equal(chatRetentionCutoff(boundary), triggerDay);
  assert.equal(chatRetentionCutoff(Date.parse("2028-06-01T00:00:00Z")), triggerDay);
  assert.equal(nextChatDeletionAt(boundary - 1), boundary);
  assert.equal(nextChatDeletionAt(boundary), Date.parse("2028-12-31T11:00:00Z"));
});

test("annual migration recalculates existing expiry dates without clearing trigger-day messages", () => {
  const database = new DatabaseSync(":memory:");
  try {
    database.exec("CREATE TABLE chat_messages (created_at INTEGER, expires_at INTEGER)");
    const timestamps = [
      Date.parse("2026-12-30T15:59:59Z"),
      Date.parse("2026-12-30T16:00:00Z"),
      Date.parse("2027-12-30T15:59:59Z"),
      Date.parse("2027-12-30T16:00:00Z"),
      Date.parse("2027-12-31T11:00:00Z"),
      Date.parse("2028-01-01T00:00:00Z"),
    ];
    const add = database.prepare("INSERT INTO chat_messages VALUES (?, ?)");
    for (const createdAt of timestamps) add.run(createdAt, createdAt + 1000);
    database.exec(readFileSync(new URL("../migrations/0018_annual_chat_retention.sql", import.meta.url), "utf8"));
    for (const { created_at, expires_at } of database.prepare("SELECT * FROM chat_messages").all()) {
      assert.equal(expires_at, chatExpiresAt(created_at));
    }
  } finally {
    database.close();
  }
});
