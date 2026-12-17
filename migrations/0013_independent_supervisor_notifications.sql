ALTER TABLE supervisors ADD COLUMN notifications_seen_through INTEGER NOT NULL DEFAULT 0 CHECK (notifications_seen_through >= 0);

DROP TRIGGER attendance_employee_submitted;
DROP TRIGGER attendance_employee_edited;
DROP TRIGGER attendance_boss_reviewed;
DROP TRIGGER attendance_boss_scheduled;
DROP TRIGGER attendance_boss_marked;
DROP TRIGGER attendance_remove_notifications;

CREATE TABLE notifications_next (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipient_id TEXT REFERENCES accounts(id),
  supervisor_id TEXT REFERENCES supervisors(id),
  actor_id TEXT NOT NULL REFERENCES accounts(id),
  employee_id TEXT NOT NULL,
  work_date TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('submitted', 'edited', 'reviewed')),
  status TEXT NOT NULL CHECK (status IN ('present', 'absent', 'half_day')),
  created_at INTEGER NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0 CHECK (is_read IN (0, 1)),
  event_key TEXT NOT NULL,
  CHECK ((recipient_id IS NULL) <> (supervisor_id IS NULL)),
  FOREIGN KEY (employee_id, work_date) REFERENCES attendance(employee_id, work_date)
) STRICT;

INSERT INTO notifications_next (id, recipient_id, actor_id, employee_id, work_date, kind, status, created_at, is_read, event_key)
SELECT id, recipient_id, actor_id, employee_id, work_date, kind, status, created_at, is_read, CAST(id AS TEXT)
FROM notifications;

-- Preserve the high-water mark even when the newest notifications were deleted.
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT seq FROM sqlite_sequence WHERE name = 'notifications'), 0))
WHERE name = 'notifications_next';

DROP TABLE notifications;
ALTER TABLE notifications_next RENAME TO notifications;
CREATE INDEX notifications_recipient_feed ON notifications(recipient_id, id);
CREATE INDEX notifications_supervisor_feed ON notifications(supervisor_id, id);
CREATE INDEX notifications_attendance ON notifications(employee_id, work_date);
CREATE INDEX notifications_event ON notifications(event_key);

INSERT INTO notifications (supervisor_id, actor_id, employee_id, work_date, kind, status, created_at, event_key)
SELECT s.id, n.actor_id, n.employee_id, n.work_date, n.kind, n.status, n.created_at, n.event_key
FROM notifications n CROSS JOIN supervisors s
WHERE n.recipient_id IS NOT NULL AND s.archived_at IS NULL
ORDER BY n.id, s.id;

CREATE TRIGGER supervisor_notification_history AFTER INSERT ON supervisors
WHEN NEW.archived_at IS NULL
BEGIN
  INSERT INTO notifications (supervisor_id, actor_id, employee_id, work_date, kind, status, created_at, event_key)
  SELECT NEW.id, actor_id, employee_id, work_date, kind, status, created_at, event_key
  FROM notifications
  GROUP BY event_key ORDER BY min(id);
END;

CREATE TRIGGER attendance_employee_submitted AFTER INSERT ON attendance
WHEN NEW.reviewed_status IS NULL
BEGIN
  INSERT INTO notifications (recipient_id, supervisor_id, actor_id, employee_id, work_date, kind, status, created_at, event_key)
  SELECT recipient_id, supervisor_id, NEW.employee_id, NEW.employee_id, NEW.work_date, 'submitted', NEW.submitted_status,
    NEW.submitted_at, (SELECT hex(randomblob(16)))
  FROM (
    SELECT id AS recipient_id, NULL AS supervisor_id FROM accounts WHERE role = 'boss' AND archived_at IS NULL
    UNION ALL SELECT NULL, id FROM supervisors WHERE archived_at IS NULL
  );
END;

CREATE TRIGGER attendance_employee_edited AFTER UPDATE OF employee_edited_at ON attendance
WHEN NEW.version > OLD.version AND NEW.reviewed_status IS NULL
BEGIN
  INSERT INTO notifications (recipient_id, supervisor_id, actor_id, employee_id, work_date, kind, status, created_at, event_key)
  SELECT recipient_id, supervisor_id, NEW.employee_id, NEW.employee_id, NEW.work_date, 'edited', NEW.submitted_status,
    NEW.employee_edited_at, (SELECT hex(randomblob(16)))
  FROM (
    SELECT id AS recipient_id, NULL AS supervisor_id FROM accounts WHERE role = 'boss' AND archived_at IS NULL
    UNION ALL SELECT NULL, id FROM supervisors WHERE archived_at IS NULL
  );
END;

CREATE TRIGGER attendance_boss_reviewed AFTER UPDATE OF reviewed_at ON attendance
WHEN NEW.version > OLD.version AND NEW.reviewed_status IS NOT NULL
BEGIN
  INSERT INTO notifications (recipient_id, supervisor_id, actor_id, employee_id, work_date, kind, status, created_at, event_key)
  SELECT recipient_id, supervisor_id, NEW.reviewer_id, NEW.employee_id, NEW.work_date, 'reviewed', NEW.reviewed_status,
    NEW.reviewed_at, (SELECT hex(randomblob(16)))
  FROM (
    SELECT NEW.employee_id AS recipient_id, NULL AS supervisor_id
    UNION ALL SELECT NULL, id FROM supervisors WHERE archived_at IS NULL
  );
END;

CREATE TRIGGER attendance_boss_scheduled AFTER INSERT ON attendance
WHEN NEW.scheduled_by IS NOT NULL
BEGIN
  INSERT INTO notifications (recipient_id, supervisor_id, actor_id, employee_id, work_date, kind, status, created_at, event_key)
  SELECT recipient_id, supervisor_id, NEW.scheduled_by, NEW.employee_id, NEW.work_date, 'reviewed', 'absent',
    NEW.submitted_at, (SELECT hex(randomblob(16)))
  FROM (
    SELECT NEW.employee_id AS recipient_id, NULL AS supervisor_id
    UNION ALL SELECT NULL, id FROM supervisors WHERE archived_at IS NULL
  );
END;

CREATE TRIGGER attendance_boss_marked AFTER INSERT ON attendance
WHEN NEW.marked_by IS NOT NULL
BEGIN
  INSERT INTO notifications (recipient_id, supervisor_id, actor_id, employee_id, work_date, kind, status, created_at, event_key)
  SELECT recipient_id, supervisor_id, NEW.marked_by, NEW.employee_id, NEW.work_date, 'reviewed', NEW.reviewed_status,
    NEW.submitted_at, (SELECT hex(randomblob(16)))
  FROM (
    SELECT NEW.employee_id AS recipient_id, NULL AS supervisor_id
    UNION ALL SELECT NULL, id FROM supervisors WHERE archived_at IS NULL
  );
END;

CREATE TRIGGER attendance_remove_notifications BEFORE DELETE ON attendance
BEGIN
  DELETE FROM notifications WHERE employee_id = OLD.employee_id AND work_date = OLD.work_date;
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
  FROM (
    SELECT name, username, role FROM accounts WHERE id = NEW.recipient_id AND role IN ('boss', 'employee')
    UNION ALL SELECT name, username, 'supervisor' FROM supervisors WHERE id = NEW.supervisor_id
  );
END;

CREATE TRIGGER activity_supervisor_inbox_read AFTER UPDATE OF notifications_seen_through ON supervisors
WHEN NEW.notifications_seen_through > OLD.notifications_seen_through
BEGIN
  INSERT INTO activity_logs (actor_name, actor_username, actor_role, action, details, created_at)
  VALUES (NEW.name, NEW.username, 'supervisor', 'Marked all notifications as read', '', CAST(round(unixepoch('subsec') * 1000) AS INTEGER));
END;

DROP TRIGGER activity_push_enabled;
DROP TRIGGER activity_push_owner_changed;

CREATE TRIGGER activity_index_delete AFTER DELETE ON activity_logs
BEGIN
  INSERT INTO activity_search(activity_search, rowid, text) VALUES ('delete', OLD.id, OLD.search_text);
END;

DELETE FROM activity_logs WHERE action = 'Enabled push notifications on a device';
