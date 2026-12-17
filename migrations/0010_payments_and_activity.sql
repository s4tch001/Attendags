ALTER TABLE attendance ADD COLUMN payment_paid INTEGER NOT NULL DEFAULT 0 CHECK (payment_paid IN (0, 1));
ALTER TABLE attendance ADD COLUMN payment_note TEXT CHECK (payment_note IS NULL OR length(trim(payment_note)) BETWEEN 1 AND 1000);
ALTER TABLE attendance ADD COLUMN payment_at INTEGER;
ALTER TABLE attendance ADD COLUMN payment_by TEXT REFERENCES accounts(id);

CREATE TABLE activity_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_name TEXT NOT NULL,
  actor_username TEXT NOT NULL,
  actor_role TEXT NOT NULL CHECK (actor_role IN ('boss', 'employee', 'supervisor')),
  action TEXT NOT NULL,
  details TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  search_text TEXT AS (
    actor_name || ' @' || actor_username || ' ' || actor_role || ' ' || action || ' ' || details || ' '
    || strftime('%Y-%m-%d %H:%M:%S', created_at / 1000, 'unixepoch') || ' '
    || strftime('%Y-%m-%d %H:%M:%S', created_at / 1000, 'unixepoch', '+8 hours')
  ) VIRTUAL
) STRICT;

CREATE INDEX activity_logs_newest ON activity_logs (created_at DESC, id DESC);
CREATE VIRTUAL TABLE activity_search USING fts5(text, content='', tokenize='trigram');

CREATE TRIGGER activity_index_insert AFTER INSERT ON activity_logs
BEGIN
  INSERT INTO activity_search(rowid, text) VALUES (NEW.id, NEW.search_text);
END;

-- Import surviving attendance events. Only the latest saved reason or note can be recovered.
INSERT INTO activity_logs (actor_name, actor_username, actor_role, action, details, created_at)
SELECT actor.name, actor.username, actor.role,
  CASE n.kind WHEN 'submitted' THEN 'Submitted attendance' WHEN 'edited' THEN 'Edited attendance' ELSE 'Marked attendance' END,
  'Employee: ' || employee.name || char(10) || 'Attendance date: ' || n.work_date || char(10)
    || 'Status: ' || CASE n.status WHEN 'half_day' THEN 'Half day' WHEN 'present' THEN 'Present' ELSE 'Absent' END
    || CASE WHEN n.kind = 'reviewed' AND n.created_at = a.reviewed_at AND a.note IS NOT NULL
        THEN char(10) || 'Note: ' || a.note
      WHEN a.reason IS NOT NULL AND a.marked_by IS NULL AND a.scheduled_by IS NULL AND n.status = 'absent'
        AND n.kind IN ('submitted', 'edited') THEN char(10) || 'Reason: ' || a.reason ELSE '' END,
  n.created_at
FROM notifications n
JOIN accounts actor ON actor.id = n.actor_id AND actor.role IN ('boss', 'employee')
JOIN accounts employee ON employee.id = n.employee_id
JOIN attendance a ON a.employee_id = n.employee_id AND a.work_date = n.work_date
ORDER BY n.id;

-- An employee can submit when no boss account exists, so there may be no notification to import.
INSERT INTO activity_logs (actor_name, actor_username, actor_role, action, details, created_at)
SELECT employee.name, employee.username, employee.role, 'Submitted attendance',
  'Employee: ' || employee.name || char(10) || 'Attendance date: ' || a.work_date || char(10)
    || 'Status: ' || CASE WHEN a.employee_edited_at IS NOT NULL OR a.submitted_status = 'present' THEN 'Present' ELSE 'Absent' END
    || CASE WHEN a.reason IS NOT NULL AND a.employee_edited_at IS NULL THEN char(10) || 'Reason: ' || a.reason ELSE '' END,
  a.submitted_at
FROM attendance a JOIN accounts employee ON employee.id = a.employee_id AND employee.role = 'employee'
WHERE a.marked_by IS NULL AND a.scheduled_by IS NULL
  AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.employee_id = a.employee_id AND n.work_date = a.work_date AND n.kind = 'submitted');

INSERT INTO activity_logs (actor_name, actor_username, actor_role, action, details, created_at)
SELECT employee.name, employee.username, employee.role, 'Edited attendance',
  'Employee: ' || employee.name || char(10) || 'Attendance date: ' || a.work_date || char(10)
    || 'Status: Present → Absent' || coalesce(char(10) || 'Reason: ' || a.reason, ''),
  a.employee_edited_at
FROM attendance a JOIN accounts employee ON employee.id = a.employee_id AND employee.role = 'employee'
WHERE a.employee_edited_at IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.employee_id = a.employee_id AND n.work_date = a.work_date AND n.kind = 'edited');

INSERT INTO activity_logs (actor_name, actor_username, actor_role, action, details, created_at)
SELECT actor.name, actor.username, actor.role, 'Marked attendance',
  'Employee: ' || employee.name || char(10) || 'Attendance date: ' || a.work_date || char(10)
    || 'Status: ' || CASE a.reviewed_status WHEN 'half_day' THEN 'Half day' WHEN 'present' THEN 'Present' ELSE 'Absent' END
    || coalesce(char(10) || 'Note: ' || a.note, ''),
  a.reviewed_at
FROM attendance a
JOIN accounts actor ON actor.id = a.reviewer_id AND actor.role = 'boss'
JOIN accounts employee ON employee.id = a.employee_id
WHERE NOT EXISTS (SELECT 1 FROM notifications n WHERE n.employee_id = a.employee_id AND n.work_date = a.work_date
  AND n.kind = 'reviewed' AND n.created_at = a.reviewed_at AND n.status = a.reviewed_status);

CREATE TRIGGER activity_attendance_insert AFTER INSERT ON attendance
BEGIN
  INSERT INTO activity_logs (actor_name, actor_username, actor_role, action, details, created_at)
  SELECT actor.name, actor.username, actor.role,
    CASE WHEN actor.role = 'boss' THEN 'Marked attendance' ELSE 'Submitted attendance' END,
    'Employee: ' || employee.name || char(10) || 'Attendance date: ' || NEW.work_date || char(10)
      || 'Status: ' || CASE coalesce(NEW.reviewed_status, NEW.submitted_status)
        WHEN 'half_day' THEN 'Half day' WHEN 'present' THEN 'Present' ELSE 'Absent' END
      || CASE WHEN actor.role = 'employee' AND NEW.reason IS NOT NULL THEN char(10) || 'Reason: ' || NEW.reason ELSE '' END
      || coalesce(char(10) || 'Note: ' || NEW.note, ''),
    NEW.submitted_at
  FROM accounts actor JOIN accounts employee ON employee.id = NEW.employee_id
  WHERE actor.id = coalesce(NEW.marked_by, NEW.scheduled_by, NEW.employee_id) AND actor.role IN ('boss', 'employee');
END;

CREATE TRIGGER activity_attendance_edit AFTER UPDATE OF employee_edited_at ON attendance
WHEN NEW.version > OLD.version AND NEW.reviewed_status IS NULL AND NEW.employee_edited_at IS NOT NULL
BEGIN
  INSERT INTO activity_logs (actor_name, actor_username, actor_role, action, details, created_at)
  SELECT name, username, role, 'Edited attendance',
    'Employee: ' || name || char(10) || 'Attendance date: ' || NEW.work_date || char(10)
      || 'Status: Present → Absent' || coalesce(char(10) || 'Reason: ' || NEW.reason, ''),
    NEW.employee_edited_at
  FROM accounts WHERE id = NEW.employee_id AND role = 'employee';
END;

CREATE TRIGGER activity_attendance_review AFTER UPDATE OF reviewed_at ON attendance
WHEN NEW.version > OLD.version AND NEW.reviewed_status IS NOT NULL
BEGIN
  INSERT INTO activity_logs (actor_name, actor_username, actor_role, action, details, created_at)
  SELECT actor.name, actor.username, actor.role,
    CASE WHEN OLD.reviewed_status IS NULL AND OLD.submitted_status = 'present' THEN 'Reviewed attendance' ELSE 'Updated attendance' END,
    'Employee: ' || employee.name || char(10) || 'Attendance date: ' || NEW.work_date || char(10)
      || 'Previous status: ' || CASE coalesce(OLD.reviewed_status, OLD.submitted_status)
        WHEN 'half_day' THEN 'Half day' WHEN 'absent' THEN 'Absent'
        ELSE CASE WHEN OLD.reviewed_status IS NULL THEN 'Present (for approval)' ELSE 'Present' END END
      || char(10) || 'Status: ' || CASE NEW.reviewed_status WHEN 'half_day' THEN 'Half day' WHEN 'present' THEN 'Present' ELSE 'Absent' END
      || coalesce(char(10) || 'Reason: ' || CASE WHEN NEW.marked_by IS NULL AND NEW.scheduled_by IS NULL THEN NEW.reason END, '')
      || CASE WHEN OLD.note IS NOT NEW.note AND OLD.note IS NOT NULL THEN char(10) || 'Previous note: ' || OLD.note ELSE '' END
      || coalesce(char(10) || 'Note: ' || NEW.note, CASE WHEN OLD.note IS NOT NULL THEN char(10) || 'Note removed' ELSE '' END),
    NEW.reviewed_at
  FROM accounts actor JOIN accounts employee ON employee.id = NEW.employee_id
  WHERE actor.id = NEW.reviewer_id AND actor.role = 'boss';
END;

CREATE TRIGGER activity_payment_update AFTER UPDATE OF payment_paid, payment_note ON attendance
WHEN NEW.payment_at IS NOT NULL
BEGIN
  INSERT INTO activity_logs (actor_name, actor_username, actor_role, action, details, created_at)
  SELECT actor.name, actor.username, actor.role, 'Updated payment',
    'Employee: ' || employee.name || char(10) || 'Attendance date: ' || NEW.work_date || char(10)
      || 'Previous payment status: ' || CASE OLD.payment_paid WHEN 1 THEN 'Paid' ELSE 'Unpaid' END
      || char(10) || 'Payment status: ' || CASE NEW.payment_paid WHEN 1 THEN 'Paid' ELSE 'Unpaid' END
      || CASE WHEN OLD.payment_note IS NOT NEW.payment_note AND OLD.payment_note IS NOT NULL
        THEN char(10) || 'Previous payment note: ' || OLD.payment_note ELSE '' END
      || coalesce(char(10) || 'Payment note: ' || NEW.payment_note, ''),
    NEW.payment_at
  FROM accounts actor JOIN accounts employee ON employee.id = NEW.employee_id
  WHERE actor.id = NEW.payment_by AND actor.role = 'boss';
END;

CREATE TRIGGER activity_notification_read AFTER UPDATE OF is_read ON notifications
WHEN NEW.is_read = 1 AND OLD.is_read = 0
BEGIN
  INSERT INTO activity_logs (actor_name, actor_username, actor_role, action, details, created_at)
  SELECT name, username, role, 'Read a notification',
    'Attendance date: ' || NEW.work_date || char(10) || 'Notification: '
      || CASE NEW.kind WHEN 'reviewed' THEN 'Attendance marked' WHEN 'edited' THEN 'Attendance edited' ELSE 'Attendance submitted' END
      || char(10) || 'Status: ' || CASE NEW.status WHEN 'half_day' THEN 'Half day' WHEN 'present' THEN 'Present' ELSE 'Absent' END,
    CAST(round(unixepoch('subsec') * 1000) AS INTEGER)
  FROM accounts WHERE id = NEW.recipient_id AND role IN ('boss', 'employee');
END;

CREATE TRIGGER activity_inbox_read AFTER UPDATE OF notifications_seen_through ON accounts
WHEN NEW.notifications_seen_through > OLD.notifications_seen_through AND NEW.role IN ('boss', 'employee')
BEGIN
  INSERT INTO activity_logs (actor_name, actor_username, actor_role, action, details, created_at)
  VALUES (NEW.name, NEW.username, NEW.role, 'Marked all notifications as read', '', CAST(round(unixepoch('subsec') * 1000) AS INTEGER));
END;

CREATE TRIGGER activity_push_enabled AFTER INSERT ON push_subscriptions
BEGIN
  INSERT INTO activity_logs (actor_name, actor_username, actor_role, action, details, created_at)
  SELECT name, username, role, 'Enabled push notifications on a device', '', NEW.updated_at
  FROM accounts WHERE id = NEW.account_id AND role IN ('boss', 'employee');
END;

CREATE TRIGGER activity_push_disabled AFTER DELETE ON push_subscriptions
BEGIN
  INSERT INTO activity_logs (actor_name, actor_username, actor_role, action, details, created_at)
  SELECT name, username, role, 'Removed a push notification device', '', CAST(round(unixepoch('subsec') * 1000) AS INTEGER)
  FROM accounts WHERE id = OLD.account_id AND role IN ('boss', 'employee');
END;
