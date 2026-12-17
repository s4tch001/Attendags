import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

const migrations = new URL("../migrations/", import.meta.url);
const independentNotifications = "0013_independent_supervisor_notifications.sql";

function migrate(db, filename) {
  db.exec(readFileSync(new URL(filename, migrations), "utf8"));
}

function attendanceDatabase(testContext, before) {
  const db = new DatabaseSync(":memory:");
  testContext.after(() => db.close());
  for (const filename of readdirSync(migrations).filter((name) => name.endsWith(".sql")).sort()) {
    if (before && filename >= before) break;
    migrate(db, filename);
  }
  db.exec(`
    INSERT INTO accounts (id, name, username, role, password_hash, created_at) VALUES
      ('boss', 'Boss', 'boss', 'boss', 'fixture', 1),
      ('employee', 'Employee', 'employee', 'employee', 'fixture', 1);
    INSERT INTO attendance (employee_id, work_date, submitted_status, submitted_at)
      VALUES ('employee', '2026-12-16', 'present', 1);
  `);
  return db;
}

test("submission, employee edit, review, and re-tag notify only the counterpart", (testContext) => {
  const db = attendanceDatabase(testContext);
  db.exec(`
    UPDATE attendance SET submitted_status = 'absent', reason = 'Fixture reason', employee_edited_at = 2, version = 2;
    UPDATE attendance SET reviewed_status = 'half_day', reviewed_at = 3, reviewer_id = 'boss', note = 'Fixture note', version = 3;
    UPDATE attendance SET reviewed_status = 'present', reviewed_at = 4, note = NULL, version = 4;
  `);

  const events = db.prepare("SELECT kind, status, actor_id, recipient_id, created_at FROM notifications ORDER BY id").all();
  assert.deepEqual(events.map((event) => Object.values(event)), [
    ["submitted", "present", "employee", "boss", 1],
    ["edited", "absent", "employee", "boss", 2],
    ["reviewed", "half_day", "boss", "employee", 3],
    ["reviewed", "present", "boss", "employee", 4],
  ]);
});

test("a rejected review notification rolls back the attendance update", (testContext) => {
  const db = attendanceDatabase(testContext);
  db.exec(`
    CREATE TRIGGER reject_test_event BEFORE INSERT ON notifications WHEN NEW.kind = 'reviewed'
    BEGIN SELECT RAISE(ABORT, 'Fixture notification failure'); END;
  `);

  assert.throws(() => db.exec(`
    UPDATE attendance SET reviewed_status = 'present', reviewed_at = 2, reviewer_id = 'boss', version = 2;
  `), /Fixture notification failure/);
  const record = db.prepare("SELECT reviewed_status, reviewed_at, version FROM attendance").get();
  assert.deepEqual(Object.values(record), [null, null, 1]);
  assert.equal(db.prepare("SELECT count(*) AS total FROM notifications").get().total, 1);
});

test("scheduling an absence creates one employee notification without a submission notification", (testContext) => {
  const db = attendanceDatabase(testContext);
  db.exec(`
    INSERT INTO attendance (employee_id, work_date, submitted_status, reason, submitted_at, reviewed_status,
      reviewed_at, reviewer_id, scheduled_by)
    VALUES ('employee', '2026-12-23', 'absent', 'Scheduled by boss', 2, 'absent', 2, 'boss', 'boss');
  `);
  const events = db.prepare(`
    SELECT kind, status, actor_id, recipient_id, created_at FROM notifications WHERE work_date = '2026-12-23'
  `).all();
  assert.deepEqual(events.map(event => Object.values(event)), [["reviewed", "absent", "boss", "employee", 2]]);
});

test("each boss-created status notifies the employee without an employee submission event", (testContext) => {
  const db = attendanceDatabase(testContext);
  const mark = db.prepare(`
    INSERT INTO attendance (employee_id, work_date, submitted_status, reason, submitted_at, reviewed_status,
      reviewed_at, reviewer_id, marked_by)
    VALUES ('employee', ?, ?, ?, 2, ?, 2, 'boss', 'boss')
  `);
  mark.run("2026-12-15", "present", null, "present");
  mark.run("2026-12-17", "absent", "Marked absent by boss", "absent");
  mark.run("2026-12-25", "present", null, "half_day");

  const events = db.prepare(`
    SELECT kind, status, actor_id, recipient_id FROM notifications WHERE work_date <> '2026-12-16' ORDER BY id
  `).all();
  assert.deepEqual(events.map(event => Object.values(event)), [
    ["reviewed", "present", "boss", "employee"],
    ["reviewed", "absent", "boss", "employee"],
    ["reviewed", "half_day", "boss", "employee"],
  ]);
});

test("individual reads preserve other unread notifications and the earlier read checkpoint", (testContext) => {
  const db = attendanceDatabase(testContext);
  db.exec(`
    UPDATE attendance SET submitted_status = 'absent', reason = 'Fixture reason', employee_edited_at = 2, version = 2;
    UPDATE attendance SET reviewed_status = 'present', reviewed_at = 3, reviewer_id = 'boss', version = 3;
    UPDATE accounts SET notifications_seen_through = 1 WHERE id = 'boss';
    UPDATE notifications SET is_read = 1 WHERE id = 2 AND recipient_id = 'boss';
  `);
  const rows = db.prepare(`
    SELECT id, is_read, id <= (SELECT notifications_seen_through FROM accounts WHERE id = 'boss') AS was_seen
    FROM notifications WHERE recipient_id = 'boss' ORDER BY id
  `).all();
  assert.deepEqual(rows.map((row) => [row.id, row.is_read, row.was_seen]), [[1, 0, 1], [2, 1, 0]]);
  assert.equal(db.prepare("SELECT is_read FROM notifications WHERE recipient_id = 'employee'").get().is_read, 0);
});

test("supervisor accounts receive independent history and live attendance copies", (testContext) => {
  const db = attendanceDatabase(testContext, independentNotifications);
  db.exec(`
    INSERT INTO supervisors (id, name, username, password_hash, created_at) VALUES
      ('first', 'First', 'first', 'fixture', 1), ('second', 'Second', 'second', 'fixture', 1);
    UPDATE notifications SET is_read = 1 WHERE id = 1;
    UPDATE accounts SET notifications_seen_through = 1 WHERE id = 'boss';
  `);
  migrate(db, independentNotifications);
  db.exec(`
    UPDATE attendance SET submitted_status = 'absent', reason = 'Fixture reason', employee_edited_at = 2, version = 2;
    UPDATE attendance SET reviewed_status = 'present', reviewed_at = 3, reviewer_id = 'boss', version = 3;
    INSERT INTO attendance (employee_id, work_date, submitted_status, reason, submitted_at, reviewed_status,
      reviewed_at, reviewer_id, scheduled_by)
    VALUES ('employee', '2026-12-23', 'absent', 'Scheduled by boss', 4, 'absent', 4, 'boss', 'boss');
    UPDATE accounts SET password_hash = NULL, archived_at = 5 WHERE id = 'boss';
    INSERT INTO attendance (employee_id, work_date, submitted_status, submitted_at)
    VALUES ('employee', '2026-12-17', 'present', 5);
    INSERT INTO supervisors (id, name, username, password_hash, created_at)
    VALUES ('new', 'New', 'new', 'fixture', 6);
  `);

  const feed = db.prepare("SELECT id, kind, status, is_read, event_key FROM notifications WHERE supervisor_id = ? ORDER BY id");
  const [first, second, added] = ["first", "second", "new"].map((id) => feed.all(id));
  const eventValues = (rows) => rows.map(({ kind, status, is_read, event_key }) => [kind, status, is_read, event_key]);
  assert.deepEqual(eventValues(second), eventValues(first));
  assert.deepEqual(eventValues(added), eventValues(first));
  assert.equal(new Set([...first, ...second, ...added].map(({ id }) => id)).size, 15);
  assert.deepEqual(first.map(({ kind, status, is_read }) => [kind, status, is_read]), [
    ["submitted", "present", 0], ["edited", "absent", 0], ["reviewed", "present", 0],
    ["reviewed", "absent", 0], ["submitted", "present", 0],
  ]);

  const read = db.prepare("UPDATE notifications SET is_read = 1 WHERE id = ? AND supervisor_id = ?");
  assert.equal(read.run(second[0].id, "first").changes, 0);
  read.run(first[0].id, "first");
  read.run(first[0].id, "first");
  db.prepare("UPDATE supervisors SET notifications_seen_through = ? WHERE id = ?").run(first.at(-1).id, "first");
  assert.equal(feed.all("first")[0].is_read, 1);
  assert.deepEqual(feed.all("second"), second);
  assert.deepEqual(feed.all("new"), added);
  assert.equal(db.prepare("SELECT notifications_seen_through FROM supervisors WHERE id = 'second'").get().notifications_seen_through, 0);
  assert.equal(db.prepare("SELECT notifications_seen_through FROM accounts WHERE id = 'boss'").get().notifications_seen_through, 1);
  assert.deepEqual(db.prepare("SELECT action, actor_username FROM activity_logs WHERE actor_role = 'supervisor' ORDER BY id").all()
    .map((row) => Object.values(row)), [["Read a notification", "first"], ["Marked all notifications as read", "first"]]);

  db.exec("DELETE FROM attendance WHERE work_date = '2026-12-16'");
  assert.equal(db.prepare("SELECT count(*) AS total FROM notifications WHERE work_date = '2026-12-16'").get().total, 0);
});

test("notification migration preserves deleted ID checkpoints", (testContext) => {
  const db = attendanceDatabase(testContext, independentNotifications);
  db.exec(`
    UPDATE accounts SET notifications_seen_through = 1 WHERE id = 'boss';
    DELETE FROM notifications;
  `);
  migrate(db, independentNotifications);
  db.exec("INSERT INTO attendance (employee_id, work_date, submitted_status, submitted_at) VALUES ('employee', '2026-12-17', 'present', 2)");
  assert.equal(db.prepare("SELECT id FROM notifications").get().id, 2);
});

test("migration retracts only exact push-enabled activity from the log and search", (testContext) => {
  const db = attendanceDatabase(testContext, independentNotifications);
  db.exec(`
    INSERT INTO push_subscriptions (endpoint, account_id, p256dh, auth, updated_at)
    VALUES ('endpoint', 'boss', 'fixture', 'fixture', 1);
    INSERT INTO activity_logs (actor_name, actor_username, actor_role, action, details, created_at)
    VALUES ('Boss', 'boss', 'boss', 'Enabled push notifications on a device manually', '', 2);
  `);
  const matches = db.prepare("SELECT rowid FROM activity_search WHERE activity_search MATCH ? ORDER BY rowid");
  assert.equal(matches.all('"Enabled push notifications on a device"').length, 2);
  migrate(db, independentNotifications);
  db.exec(`
    UPDATE push_subscriptions SET account_id = 'employee' WHERE endpoint = 'endpoint';
    DELETE FROM push_subscriptions WHERE endpoint = 'endpoint';
    INSERT INTO push_subscriptions (endpoint, account_id, p256dh, auth, updated_at)
    VALUES ('new-endpoint', 'boss', 'fixture', 'fixture', 3);
  `);
  assert.deepEqual(db.prepare("SELECT action FROM activity_logs ORDER BY id").all().map(({ action }) => action), [
    "Submitted attendance", "Enabled push notifications on a device manually", "Removed a push notification device",
  ]);
  assert.equal(matches.all('"Enabled push notifications on a device"').length, 1);
  assert.equal(matches.all('"Removed a push notification device"').length, 1);
  db.exec("DELETE FROM activity_logs WHERE action = 'Enabled push notifications on a device manually'");
  assert.equal(matches.all('"Enabled push notifications on a device"').length, 0);
});
