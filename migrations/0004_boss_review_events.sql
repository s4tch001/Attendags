CREATE TRIGGER attendance_boss_reviewed
AFTER UPDATE OF reviewed_at ON attendance
WHEN NEW.version > OLD.version AND NEW.reviewed_status IS NOT NULL
BEGIN
  INSERT INTO notifications (recipient_id, actor_id, employee_id, work_date, kind, status, created_at)
  VALUES (NEW.employee_id, NEW.reviewer_id, NEW.employee_id, NEW.work_date, 'reviewed', NEW.reviewed_status, NEW.reviewed_at);
END;
