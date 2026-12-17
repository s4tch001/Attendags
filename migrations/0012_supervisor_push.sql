CREATE TABLE push_subscriptions_next (
  endpoint TEXT PRIMARY KEY NOT NULL,
  account_id TEXT REFERENCES accounts(id) ON DELETE CASCADE,
  supervisor_id TEXT REFERENCES supervisors(id) ON DELETE CASCADE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK ((account_id IS NULL) <> (supervisor_id IS NULL))
) STRICT;

INSERT INTO push_subscriptions_next (endpoint, account_id, p256dh, auth, updated_at)
SELECT endpoint, account_id, p256dh, auth, updated_at FROM push_subscriptions;

DROP TABLE push_subscriptions;
ALTER TABLE push_subscriptions_next RENAME TO push_subscriptions;
CREATE INDEX push_subscriptions_account ON push_subscriptions(account_id) WHERE account_id IS NOT NULL;
CREATE INDEX push_subscriptions_supervisor ON push_subscriptions(supervisor_id) WHERE supervisor_id IS NOT NULL;

CREATE TRIGGER activity_push_enabled AFTER INSERT ON push_subscriptions
BEGIN
  INSERT INTO activity_logs (actor_name, actor_username, actor_role, action, details, created_at)
  SELECT name, username, role, 'Enabled push notifications on a device', '', NEW.updated_at
  FROM accounts WHERE id = NEW.account_id AND role IN ('boss', 'employee')
  UNION ALL
  SELECT name, username, 'supervisor', 'Enabled push notifications on a device', '', NEW.updated_at
  FROM supervisors WHERE id = NEW.supervisor_id;
END;

CREATE TRIGGER activity_push_disabled AFTER DELETE ON push_subscriptions
BEGIN
  INSERT INTO activity_logs (actor_name, actor_username, actor_role, action, details, created_at)
  SELECT name, username, role, 'Removed a push notification device', '', CAST(round(unixepoch('subsec') * 1000) AS INTEGER)
  FROM accounts WHERE id = OLD.account_id AND role IN ('boss', 'employee')
  UNION ALL
  SELECT name, username, 'supervisor', 'Removed a push notification device', '', CAST(round(unixepoch('subsec') * 1000) AS INTEGER)
  FROM supervisors WHERE id = OLD.supervisor_id;
END;

CREATE TRIGGER activity_push_owner_changed AFTER UPDATE OF account_id, supervisor_id ON push_subscriptions
WHEN NEW.account_id IS NOT OLD.account_id OR NEW.supervisor_id IS NOT OLD.supervisor_id
BEGIN
  INSERT INTO activity_logs (actor_name, actor_username, actor_role, action, details, created_at)
  SELECT name, username, role, 'Enabled push notifications on a device', '', NEW.updated_at
  FROM accounts WHERE id = NEW.account_id AND role IN ('boss', 'employee')
  UNION ALL
  SELECT name, username, 'supervisor', 'Enabled push notifications on a device', '', NEW.updated_at
  FROM supervisors WHERE id = NEW.supervisor_id;
END;
