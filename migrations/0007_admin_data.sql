CREATE INDEX attendance_admin_page ON attendance (work_date DESC, employee_id DESC);
CREATE INDEX notifications_attendance ON notifications (employee_id, work_date);

CREATE TRIGGER attendance_remove_notifications
BEFORE DELETE ON attendance
BEGIN
  DELETE FROM notifications WHERE employee_id = OLD.employee_id AND work_date = OLD.work_date;
END;
