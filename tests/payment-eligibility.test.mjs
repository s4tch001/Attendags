import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { isPayable } from "../src/lib/payment.ts";

test("only confirmed present and half-day dates are payable", () => {
  assert.equal(isPayable("present"), true);
  assert.equal(isPayable("half_day"), true);
  assert.equal(isPayable("pending"), false);
  assert.equal(isPayable("absent"), false);
  assert.equal(isPayable(undefined), false);
});

test("payment updates reject pending dates even in a mixed selection", context => {
  const db = new DatabaseSync(":memory:");
  context.after(() => db.close());
  db.exec(`
    CREATE TABLE accounts (id TEXT, role TEXT, archived_at INTEGER);
    CREATE TABLE sessions (token_digest TEXT, account_id TEXT, expires_at INTEGER);
    CREATE TABLE attendance (employee_id TEXT, work_date TEXT, submitted_status TEXT, reviewed_status TEXT,
      payment_paid INTEGER DEFAULT 0, payment_note TEXT, payment_at INTEGER, payment_by TEXT);
    INSERT INTO accounts VALUES ('employee', 'employee', NULL), ('boss', 'boss', NULL);
    INSERT INTO sessions VALUES ('token', 'boss', 9999999999);
    INSERT INTO attendance (employee_id, work_date, submitted_status, reviewed_status) VALUES
      ('employee', '2026-12-01', 'present', NULL),
      ('employee', '2026-12-02', 'present', 'present'),
      ('employee', '2026-12-03', 'present', 'half_day'),
      ('employee', '2026-12-04', 'absent', NULL);
  `);
  const source = readFileSync(new URL("../src/server/payments.ts", import.meta.url), "utf8");
  const sql = source.match(/\.prepare\(`([\s\S]*?)`\)/)?.[1];
  assert.ok(sql);
  const update = db.prepare(sql);
  const run = dates => update.all(JSON.stringify(dates), "employee", 1, 0, null, 1000, "boss",
    "employee", dates.length, "employee", "token", "boss", 1);
  assert.deepEqual(run(["2026-12-01", "2026-12-02"]), []);
  assert.deepEqual(run(["2026-12-04"]), []);
  assert.equal(run(["2026-12-02", "2026-12-03"]).length, 2);
  assert.equal(db.prepare("SELECT payment_paid FROM attendance WHERE work_date = '2026-12-01'").get().payment_paid, 0);
});
