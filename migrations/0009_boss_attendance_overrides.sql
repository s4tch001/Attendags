ALTER TABLE attendance ADD COLUMN marked_by TEXT REFERENCES accounts(id)
  CHECK (marked_by IS NULL OR (scheduled_by IS NULL AND reviewed_status IS NOT NULL AND employee_edited_at IS NULL));

CREATE TRIGGER attendance_boss_marked
AFTER INSERT ON attendance
WHEN NEW.marked_by IS NOT NULL
BEGIN
  INSERT INTO notifications (recipient_id, actor_id, employee_id, work_date, kind, status, created_at)
  VALUES (NEW.employee_id, NEW.marked_by, NEW.employee_id, NEW.work_date, 'reviewed', NEW.reviewed_status, NEW.submitted_at);
END;
