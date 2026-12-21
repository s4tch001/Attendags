-- Keep historical activity searchable under the new labels.
CREATE TRIGGER activity_index_update AFTER UPDATE OF action, details ON activity_logs
BEGIN
  INSERT INTO activity_search(activity_search, rowid, text) VALUES ('delete', OLD.id, OLD.search_text);
  INSERT INTO activity_search(rowid, text) VALUES (NEW.id, NEW.search_text);
END;

WITH legacy AS (
  SELECT id, details, instr(details, char(10) || 'Previous payment status: ') AS previous_position
  FROM activity_logs WHERE action = 'Updated payment'
), previous_parts AS (
  SELECT id, substr(details, 1, previous_position - 1) AS heading,
    substr(details, previous_position + length(char(10) || 'Previous payment status: ')) AS body
  FROM legacy WHERE previous_position > 0
), current_parts AS (
  SELECT id, heading, substr(body, 1, 1) AS previous_status,
    substr(body, instr(body, char(10)) + length(char(10) || 'Payment status: ')) AS body
  FROM previous_parts
), note_parts AS (
  SELECT id, heading, previous_status, substr(body, 1, 1) AS current_status,
    CASE WHEN instr(body, char(10)) > 0 THEN substr(body, instr(body, char(10))) ELSE '' END AS notes
  FROM current_parts
), previous_note_labels AS (
  SELECT id, heading, previous_status, current_status,
    CASE WHEN instr(notes, char(10) || 'Previous payment note: ') = 1
      THEN char(10) || 'Previous status note: ' || substr(notes, length(char(10) || 'Previous payment note: ') + 1)
      ELSE notes END AS notes
  FROM note_parts
), note_positions AS (
  SELECT *, instr(notes, char(10) || 'Payment note: ') AS note_position
  FROM previous_note_labels
), renamed AS (
  SELECT id, heading || char(10) || 'Previous status: ' || previous_status
    || char(10) || 'Status: ' || current_status
    || CASE WHEN note_position > 0 THEN substr(notes, 1, note_position - 1)
      || char(10) || 'Status note: ' || substr(notes, note_position + length(char(10) || 'Payment note: '))
      ELSE notes END AS details
  FROM note_positions
)
UPDATE activity_logs
SET action = 'Updated status', details = (SELECT details FROM renamed WHERE renamed.id = activity_logs.id)
WHERE id IN (SELECT id FROM renamed);

DROP TRIGGER activity_payment_update;

CREATE TRIGGER activity_payment_update AFTER UPDATE OF payment_paid, payment_note ON attendance
WHEN NEW.payment_at IS NOT NULL
BEGIN
  INSERT INTO activity_logs (actor_name, actor_username, actor_role, action, details, created_at)
  SELECT actor.name, actor.username, actor.role, 'Updated status',
    'Employee: ' || employee.name || char(10) || 'Attendance date: ' || NEW.work_date || char(10)
      || 'Previous status: ' || CASE OLD.payment_paid WHEN 1 THEN 'P' ELSE 'U' END
      || char(10) || 'Status: ' || CASE NEW.payment_paid WHEN 1 THEN 'P' ELSE 'U' END
      || CASE WHEN OLD.payment_note IS NOT NEW.payment_note AND OLD.payment_note IS NOT NULL
        THEN char(10) || 'Previous status note: ' || OLD.payment_note ELSE '' END
      || coalesce(char(10) || 'Status note: ' || NEW.payment_note, ''),
    NEW.payment_at
  FROM accounts actor JOIN accounts employee ON employee.id = NEW.employee_id
  WHERE actor.id = NEW.payment_by AND actor.role = 'boss';
END;
