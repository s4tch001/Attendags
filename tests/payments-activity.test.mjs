import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { mergePaymentStates } from "../src/lib/payment.ts";

const migrations = new URL("../migrations/", import.meta.url);
const apply = (db, filename) => db.exec(readFileSync(new URL(filename, migrations), "utf8"));

function priorDatabase(context) {
  const db = new DatabaseSync(":memory:");
  context.after(() => db.close());
  for (const filename of readdirSync(migrations).sort()) {
    if (filename.endsWith(".sql") && filename < "0010") apply(db, filename);
  }
  db.exec(`
    INSERT INTO accounts (id, name, username, role, password_hash, created_at) VALUES
      ('boss', 'Test Boss', 'testboss', 'boss', 'fixture', 1),
      ('employee', 'Test Employee', 'testemployee', 'employee', 'fixture', 1);
    INSERT INTO attendance (employee_id, work_date, submitted_status, reason, submitted_at)
      VALUES ('employee', '2026-12-01', 'present', NULL, 1),
             ('employee', '2026-12-02', 'absent', 'Medical appointment', 2);
    UPDATE attendance SET reviewed_status = 'present', reviewed_at = 3, reviewer_id = 'boss',
      note = 'Signed timesheet received', version = 2 WHERE work_date = '2026-12-01';
  `);
  return db;
}

function activities(db, query) {
  return db.prepare(`
    SELECT actor_role, action, details FROM activity_logs JOIN activity_search ON activity_search.rowid = activity_logs.id
    WHERE activity_search MATCH ? ORDER BY id
  `).all(`"${query}"`);
}

test("existing attendance and notification events populate searchable history", context => {
  const db = priorDatabase(context);
  apply(db, "0010_payments_and_activity.sql");
  assert.equal(db.prepare("SELECT count(*) AS count FROM activity_logs").get().count, 3);
  assert.equal(activities(db, "medical appointment")[0].actor_role, "employee");
  assert.equal(activities(db, "signed timesheet")[0].actor_role, "boss");
});

test("payment changes are searchable and retain prior status and note", context => {
  const db = priorDatabase(context);
  apply(db, "0010_payments_and_activity.sql");
  assert.equal(db.prepare("SELECT payment_paid FROM attendance LIMIT 1").get().payment_paid, 0);
  db.exec(`
    UPDATE attendance SET payment_paid = 1, payment_note = 'Bank transfer REF83', payment_at = 10, payment_by = 'boss'
      WHERE work_date = '2026-12-01';
    UPDATE attendance SET payment_paid = 0, payment_note = NULL, payment_at = 11, payment_by = 'boss'
      WHERE work_date = '2026-12-01';
  `);
  const [first, second] = activities(db, "REF83");
  assert.equal(first.action, "Updated payment");
  assert.match(first.details, /Payment status: Paid/);
  assert.match(second.details, /Payment status: Unpaid/);
  assert.match(second.details, /Previous payment note: Bank transfer REF83/);

  for (const filename of readdirSync(migrations).sort()) {
    if (filename.endsWith(".sql") && filename > "0010_payments_and_activity.sql") apply(db, filename);
  }
  const [renamedFirst, renamedSecond] = activities(db, "REF83");
  assert.deepEqual({ ...renamedFirst }, {
    actor_role: "boss", action: "Updated status",
    details: "Employee: Test Employee\nAttendance date: 2026-12-01\nPrevious status: U\nStatus: P\nStatus note: Bank transfer REF83",
  });
  assert.match(renamedSecond.details, /Previous status: P\nStatus: U\nPrevious status note: Bank transfer REF83$/);
  assert.equal(activities(db, "Updated payment").length, 0);
  assert.equal(activities(db, "Updated status").length, 2);

  db.exec(`
    UPDATE attendance SET payment_paid = 1, payment_note = 'Paid by transfer', payment_at = 12, payment_by = 'boss'
      WHERE work_date = '2026-12-01';
  `);
  const [latest] = activities(db, "Paid by transfer");
  assert.equal(latest.action, "Updated status");
  assert.match(latest.details, /Previous status: U\nStatus: P\nStatus note: Paid by transfer$/);
});

test("an older payment update leaves the newest paid state intact", () => {
  const date = "2026-12-01";
  const current = { [date]: { paid: true, updatedAt: 30 } };
  assert.deepEqual(mergePaymentStates(current, [{ workDate: date, paid: false, updatedAt: 29 }]), current);
  assert.deepEqual(mergePaymentStates(current, [{ workDate: date, paid: false, updatedAt: 31 }]),
    { [date]: { paid: false, updatedAt: 31 } });
});
