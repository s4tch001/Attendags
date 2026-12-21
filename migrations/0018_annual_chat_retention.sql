-- First cleanup: December 31, 2027, 7 PM Philippine time. Preserve
-- every message sent on the local December 31 trigger date.
UPDATE chat_messages
SET expires_at = unixepoch(
  printf('%04d-12-31 11:00:00',
    max(2027,
      cast(strftime('%Y', created_at / 1000, 'unixepoch', '+8 hours') AS INTEGER)
      + (strftime('%m-%d', created_at / 1000, 'unixepoch', '+8 hours') = '12-31')
    )
  )
) * 1000;
