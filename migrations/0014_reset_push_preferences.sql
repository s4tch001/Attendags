-- Previous subscriptions predate explicit opt-in. Require a fresh opt-in on each device.
DROP TRIGGER activity_push_disabled;
DELETE FROM push_subscriptions;
CREATE TRIGGER activity_push_disabled AFTER DELETE ON push_subscriptions
BEGIN
  INSERT INTO activity_logs (actor_name, actor_username, actor_role, action, details, created_at)
  SELECT name, username, role, 'Removed a push notification device', '', CAST(round(unixepoch('subsec') * 1000) AS INTEGER)
  FROM accounts WHERE id = OLD.account_id AND role IN ('boss', 'employee')
  UNION ALL
  SELECT name, username, 'supervisor', 'Removed a push notification device', '', CAST(round(unixepoch('subsec') * 1000) AS INTEGER)
  FROM supervisors WHERE id = OLD.supervisor_id;
END;
