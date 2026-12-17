CREATE TRIGGER attendance_employee_submitted
AFTER INSERT ON attendance
WHEN NEW.reviewed_status IS NULL
BEGIN
  INSERT INTO notifications (recipient_id, actor_id, employee_id, work_date, kind, status, created_at)
  SELECT id, NEW.employee_id, NEW.employee_id, NEW.work_date, 'submitted', NEW.submitted_status, NEW.submitted_at
  FROM accounts WHERE role = 'boss' AND archived_at IS NULL;
END;

CREATE TRIGGER attendance_employee_edited
AFTER UPDATE OF employee_edited_at ON attendance
WHEN NEW.version > OLD.version AND NEW.reviewed_status IS NULL
BEGIN
  INSERT INTO notifications (recipient_id, actor_id, employee_id, work_date, kind, status, created_at)
  SELECT id, NEW.employee_id, NEW.employee_id, NEW.work_date, 'edited', NEW.submitted_status, NEW.employee_edited_at
  FROM accounts WHERE role = 'boss' AND archived_at IS NULL;
END;
