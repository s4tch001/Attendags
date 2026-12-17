ALTER TABLE accounts ADD COLUMN revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0);

CREATE INDEX accounts_archived_employees ON accounts (archived_at DESC, id)
WHERE role = 'employee' AND archived_at IS NOT NULL;
