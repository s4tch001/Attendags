-- Expire an entire Manila calendar day at the first midnight whose
-- three-calendar-month retention cutoff is later than that day.
WITH message_days AS (
  SELECT id, date(created_at / 1000, 'unixepoch', '+8 hours', '+1 day') AS next_day
  FROM chat_messages
), target_months AS (
  SELECT id,
    CAST(strftime('%d', next_day) AS INTEGER) AS target_day,
    date(next_day, 'start of month', '+3 months') AS target_month
  FROM message_days
), expiry AS (
  SELECT id, unixepoch(CASE
    WHEN target_day > CAST(strftime('%d', date(target_month, '+1 month', '-1 day')) AS INTEGER)
      THEN date(target_month, '+1 month')
    ELSE date(target_month, printf('+%d days', target_day - 1))
  END, '-8 hours') * 1000 AS expires_at
  FROM target_months
)
UPDATE chat_messages
SET expires_at = (SELECT expires_at FROM expiry WHERE expiry.id = chat_messages.id);
