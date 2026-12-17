ALTER TABLE attendance ADD COLUMN scheduled_by TEXT REFERENCES accounts(id)
  CHECK (scheduled_by IS NULL OR (submitted_status = 'absent' AND reviewed_status IS NOT NULL AND employee_edited_at IS NULL));

CREATE TRIGGER attendance_boss_scheduled
AFTER INSERT ON attendance
WHEN NEW.scheduled_by IS NOT NULL
BEGIN
  INSERT INTO notifications (recipient_id, actor_id, employee_id, work_date, kind, status, created_at)
  VALUES (NEW.employee_id, NEW.scheduled_by, NEW.employee_id, NEW.work_date, 'reviewed', 'absent', NEW.submitted_at);
END;
