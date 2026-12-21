import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

// Connect the real chat service to in-memory SQLite without starting Cloudflare.
const databaseKey = Symbol.for("attendags-chat-test-database");
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith("/src/server/chat.ts")) {
      if (specifier === "./cloudflare") return {
        url: `data:text/javascript,${encodeURIComponent('export const bindings = () => ({ DB: globalThis[Symbol.for("attendags-chat-test-database")] });')}`,
        shortCircuit: true,
      };
      if (specifier === "./notification-delivery") return {
        url: "data:text/javascript,export const getChatPresence = async () => [];",
        shortCircuit: true,
      };
      if (specifier.startsWith("../lib/")) return next(`${specifier}.ts`, context);
    }
    return next(specifier, context);
  },
});
const { getChatPeer, sendChatMessage, readChat, markChatRead } = await import("../src/server/chat.ts");
hooks.deregister();

const boss = { id: "boss", name: "Boss", role: "boss" };
const employee = { id: "employee", name: "Employee", role: "employee" };
const migrations = new URL("../migrations/", import.meta.url);

function chatDatabase(context, includeSearchMigration = true) {
  const db = new DatabaseSync(":memory:");
  for (const migration of readdirSync(migrations).filter(name => name.endsWith(".sql")).sort()) {
    if (!includeSearchMigration && migration === "0016_chat_search.sql") continue;
    db.exec(readFileSync(new URL(migration, migrations), "utf8"));
  }
  db.exec(`
    INSERT INTO accounts (id, name, username, role, password_hash, created_at) VALUES
      ('boss', 'Boss', 'boss', 'boss', 'fixture', 1),
      ('employee', 'Employee', 'employee', 'employee', 'fixture', 1),
      ('master', 'Master', 'master', 'master', 'fixture', 1);
    INSERT INTO sessions (token_digest, account_id, remembered, expires_at) VALUES
      ('boss-session', 'boss', 0, 9999999999), ('employee-session', 'employee', 0, 9999999999);
  `);
  globalThis[databaseKey] = {
    prepare(sql) {
      const statement = db.prepare(sql);
      return {
        async first() { return statement.get() ?? null; },
        bind(...parameters) {
          return {
            async first() { return statement.get(...parameters) ?? null; },
            async all() { return { results: statement.all(...parameters) }; },
          };
        },
      };
    },
    async batch(statements) { return Promise.all(statements.map(statement => statement.all())); },
  };
  context.after(() => { delete globalThis[databaseKey]; db.close(); });
  return db;
}

test("chat peers and read checkpoints are scoped to the active participants", async context => {
  const db = chatDatabase(context);
  assert.equal((await getChatPeer(boss)).id, employee.id);
  assert.equal((await readChat(boss, Number.MAX_SAFE_INTEGER, false)).peer.lastOnlineAt, null);
  const lastOnlineAt = Date.now();
  db.prepare("INSERT INTO chat_presence (account_id, last_online_at, is_connected) VALUES (?, ?, 0)").run(employee.id, lastOnlineAt);
  assert.equal((await readChat(boss, Number.MAX_SAFE_INTEGER, false)).peer.lastOnlineAt, lastOnlineAt);
  assert.equal((await readChat(boss, Number.MAX_SAFE_INTEGER, false)).peer.online, false);
  assert.equal(await getChatPeer({ id: "master", role: "master" }), null);
  assert.equal(await sendChatMessage(boss, "employee-session", employee.id, "Unauthorized", null), null);
  const original = await sendChatMessage(boss, "boss-session", employee.id, "Private", null);
  assert.equal((await readChat(employee, Number.MAX_SAFE_INTEGER, false)).unreadCount, 1);
  assert.equal((await markChatRead(employee, "employee-session", boss.id, original.id)).seenThrough, original.id);
  const seenAt = db.prepare("SELECT seen_at FROM chat_read_state WHERE reader_id = ?").get(employee.id).seen_at;
  assert.ok(seenAt > 0);
  assert.equal(await markChatRead(employee, "employee-session", boss.id, original.id), null);
  assert.equal(db.prepare("SELECT seen_at FROM chat_read_state WHERE reader_id = ?").get(employee.id).seen_at, seenAt);
  assert.equal((await readChat(boss, Number.MAX_SAFE_INTEGER, false)).peerSeenThrough, original.id);

  db.exec(`
    UPDATE accounts SET archived_at = 2, password_hash = NULL WHERE id = 'employee';
    INSERT INTO accounts (id, name, username, role, password_hash, created_at)
      VALUES ('replacement', 'Replacement', 'replacement', 'employee', 'fixture', 3);
    INSERT INTO sessions VALUES ('replacement-session', 'replacement', 0, 9999999999);
  `);
  const replacement = { id: "replacement", name: "Replacement", role: "employee" };
  assert.equal((await getChatPeer(boss)).id, replacement.id);
  assert.equal(await getChatPeer(employee), null);
  assert.equal(await sendChatMessage(boss, "boss-session", employee.id, "Stale draft", null), null);
  assert.equal(await markChatRead(replacement, "replacement-session", boss.id, original.id), null);
  assert.deepEqual((await readChat(boss, Number.MAX_SAFE_INTEGER, false)).items, []);
  assert.deepEqual((await readChat(replacement, Number.MAX_SAFE_INTEGER, false)).items, []);
});

test("only a ready, owned attachment can be sent once, and clearing it releases reserved bytes", async context => {
  const db = chatDatabase(context);
  db.prepare(`INSERT INTO chat_attachments (id, sender_id, recipient_id, byte_size, created_at, state, lease_until) VALUES (?, ?, ?, ?, ?, ?, ?)`).run("photo", boss.id, employee.id, 500, Date.now(), "pending", 0);
  assert.equal(await sendChatMessage(boss, "boss-session", employee.id, null, "photo"), null);
  db.exec("UPDATE chat_attachments SET state = 'ready' WHERE id = 'photo'");
  assert.equal(await sendChatMessage(employee, "employee-session", boss.id, null, "photo"), null);
  const sent = await sendChatMessage(boss, "boss-session", employee.id, null, "photo");
  assert.equal(sent.attachment.size, 500);
  assert.equal((await sendChatMessage(boss, "boss-session", employee.id, null, "photo")).id, sent.id);
  assert.equal(await sendChatMessage(boss, "boss-session", employee.id, "Different caption", "photo"), null);
  await sendChatMessage(boss, "boss-session", employee.id, "Text", null);
  const media = await readChat(employee, Number.MAX_SAFE_INTEGER, true);
  assert.equal(media.items.length, 1);
  assert.equal(media.items[0].id, sent.id);
  assert.equal(db.prepare("SELECT bytes FROM chat_media_quota").get().bytes, 500);
  db.exec("DELETE FROM chat_attachments WHERE id = 'photo'");
  assert.equal(db.prepare("SELECT bytes FROM chat_media_quota").get().bytes, 0);
  assert.equal((await readChat(employee, Number.MAX_SAFE_INTEGER, false)).items.length, 1);
});

test("chat search is literal, paginated, and scoped to unexpired messages in the active conversation", async context => {
  const db = chatDatabase(context);
  const now = Date.now();
  const add = db.prepare("INSERT INTO chat_messages (sender_id, recipient_id, text, created_at, expires_at) VALUES (?, ?, ?, ?, ?)");
  for (let index = 0; index < 32; index++) {
    add.run(index % 2 ? boss.id : employee.id, index % 2 ? employee.id : boss.id, `Hello ${index} 100%_ "yes"`, now, now + 60000);
  }
  add.run(boss.id, employee.id, "Hello expired", now - 60000, now);
  add.run(employee.id, boss.id, "Unrelated", now, now + 60000);

  const first = await readChat(employee, Number.MAX_SAFE_INTEGER, false, "hELLo");
  assert.equal(first.items.length, 30);
  assert.equal(first.hasMore, true);
  const second = await readChat(employee, first.items.at(-1).id, false, "hELLo");
  assert.equal(second.items.length, 2);
  assert.equal(second.hasMore, false);
  assert.equal(new Set([...first.items, ...second.items].map(item => item.id)).size, 32);
  assert.equal((await readChat(boss, Number.MAX_SAFE_INTEGER, false, '%_ "yes"')).items.length, 30);
  assert.equal((await readChat(boss, Number.MAX_SAFE_INTEGER, false, "%_")).items.length, 30);
  assert.equal((await readChat(boss, Number.MAX_SAFE_INTEGER, false, '" OR *')).items.length, 0);
  assert.equal((await readChat({ id: "master", role: "master" }, Number.MAX_SAFE_INTEGER, false, "hello")).items.length, 0);

  db.exec("UPDATE chat_messages SET text = 'Updated' WHERE id = 1");
  assert.equal((await readChat(boss, Number.MAX_SAFE_INTEGER, false, "Updated")).items[0].id, 1);
  assert.equal((await readChat(boss, 2, false, "hello")).items.length, 0);
  db.exec("UPDATE accounts SET archived_at = 2, password_hash = NULL WHERE id = 'employee'");
  db.exec("INSERT INTO accounts (id, name, username, role, password_hash, created_at) VALUES ('replacement', 'Replacement', 'replacement', 'employee', 'fixture', 3)");
  assert.equal((await readChat(boss, Number.MAX_SAFE_INTEGER, false, "hello")).items.length, 0);
  assert.equal((await readChat(employee, Number.MAX_SAFE_INTEGER, false, "hello")).items.length, 0);
  db.exec("DELETE FROM chat_messages; UPDATE chat_reset_state SET chat_generation = chat_generation + 1");
  assert.equal(db.prepare("SELECT count(*) AS count FROM chat_search WHERE chat_search MATCH 'hello'").get().count, 0);
  assert.equal(db.prepare("SELECT count(*) AS count FROM chat_search WHERE chat_search MATCH 'Updated'").get().count, 0);
  assert.equal((await readChat(boss, Number.MAX_SAFE_INTEGER, false, "hello")).chatGeneration, 1);
});

test("the chat search migration backfills captions and its index follows attachment deletion", async context => {
  const db = chatDatabase(context, false);
  const now = Date.now();
  db.prepare("INSERT INTO chat_attachments (id, sender_id, recipient_id, byte_size, created_at, state, lease_until) VALUES (?, ?, ?, ?, ?, ?, ?)").run("photo", boss.id, employee.id, 500, now, "ready", 0);
  const caption = await sendChatMessage(boss, "boss-session", employee.id, "Preexisting caption", "photo");
  db.exec(readFileSync(new URL("0016_chat_search.sql", migrations), "utf8"));
  assert.equal((await readChat(employee, Number.MAX_SAFE_INTEGER, false, "caption")).items[0].id, caption.id);
  db.exec("DELETE FROM chat_attachments WHERE id = 'photo'");
  assert.equal((await readChat(employee, Number.MAX_SAFE_INTEGER, false, "caption")).items.length, 0);
  assert.equal(db.prepare("SELECT count(*) AS count FROM chat_search WHERE chat_search MATCH 'caption'").get().count, 0);
});

test("media pages after a cursor start with the nearest newer photo", async context => {
  const db = chatDatabase(context);
  const now = Date.now();
  const messages = [];
  for (let index = 0; index < 32; index++) {
    const photo = `photo-${index}`;
    db.prepare("INSERT INTO chat_attachments (id, sender_id, recipient_id, byte_size, created_at, state, lease_until) VALUES (?, ?, ?, ?, ?, ?, ?)").run(photo, boss.id, employee.id, 500, now, "ready", 0);
    messages.push(await sendChatMessage(boss, "boss-session", employee.id, null, photo));
  }
  const page = await readChat(employee, Number.MAX_SAFE_INTEGER, true, undefined, messages[0].id);
  assert.deepEqual(page.items.map(item => item.id), messages.slice(1, 31).map(item => item.id));
  assert.equal(page.hasMore, true);
  const last = await readChat(employee, Number.MAX_SAFE_INTEGER, true, undefined, page.items.at(-1).id);
  assert.deepEqual(last.items.map(item => item.id), [messages.at(-1).id]);
  assert.equal(last.hasMore, false);
});

test("client message IDs make ambiguous text and image sends idempotent without bypassing permissions or limits", async context => {
  const db = chatDatabase(context);
  const key = "00000000-aaaa-0000-0000-000000000001";
  const imageKey = "00000000-0000-0000-0000-000000000002";
  const first = await sendChatMessage(boss, "boss-session", employee.id, "Retry me", null, key);
  assert.ok(first);
  assert.equal(first.clientMessageId, key);
  const retried = await sendChatMessage(boss, "boss-session", employee.id, "Retry me", null, key.toUpperCase());
  assert.equal(retried.id, first.id);
  assert.equal(retried.clientMessageId, key);
  const history = await readChat(boss, Number.MAX_SAFE_INTEGER, false);
  assert.equal(history.items[0].clientMessageId, key);
  assert.equal(await sendChatMessage(boss, "boss-session", employee.id, "Different text", null, key), null);
  assert.equal(await sendChatMessage(boss, "employee-session", employee.id, "Retry me", null, key), null);
  assert.notEqual((await sendChatMessage(employee, "employee-session", boss.id, "Retry me", null, key)).id, first.id);

  db.prepare("INSERT INTO chat_attachments (id, sender_id, recipient_id, byte_size, created_at, state, lease_until) VALUES (?, ?, ?, ?, ?, ?, ?)").run("photo", boss.id, employee.id, 500, Date.now(), "ready", 0);
  const image = await sendChatMessage(boss, "boss-session", employee.id, "Caption", "photo", imageKey);
  assert.ok(image);
  assert.equal((await sendChatMessage(boss, "boss-session", employee.id, "Caption", "photo", imageKey)).id, image.id);
  assert.equal(await sendChatMessage(boss, "boss-session", employee.id, "Caption", "photo", key), null);
  assert.equal(await sendChatMessage(boss, "boss-session", employee.id, "Caption", null, imageKey), null);
  for (let index = 0; index < 58; index++) {
    assert.ok(await sendChatMessage(boss, "boss-session", employee.id, "Legacy message", null));
  }
  assert.equal(await sendChatMessage(boss, "boss-session", employee.id, "Over limit", null, "00000000-0000-0000-0000-000000000003"), null);
  assert.equal((await sendChatMessage(boss, "boss-session", employee.id, "Retry me", null, key)).id, first.id);
  assert.equal(db.prepare("SELECT count(*) AS count FROM chat_messages WHERE sender_id = ?").get(boss.id).count, 60);
});
