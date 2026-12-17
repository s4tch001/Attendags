import { bindings } from "./cloudflare";

export async function updatePayments({ employeeId, bossId, sessionDigest, dates, paid, note, updateNote }: {
  employeeId: string;
  bossId: string;
  sessionDigest: string;
  dates: string[];
  paid: boolean;
  note: string | null;
  updateNote: boolean;
}) {
  const now = Date.now();
  const result = await bindings().DB.prepare(`
    WITH eligible AS MATERIALIZED (
      SELECT a.work_date FROM json_each(?) d
      JOIN attendance a ON a.employee_id = ? AND a.work_date = d.value
      WHERE coalesce(a.reviewed_status, a.submitted_status) <> 'absent'
    )
    UPDATE attendance SET payment_paid = ?, payment_note = CASE WHEN ? THEN ? ELSE payment_note END,
      payment_at = max(?, coalesce(payment_at, 0) + 1), payment_by = ?
    WHERE employee_id = ? AND work_date IN (SELECT work_date FROM eligible)
      AND (SELECT count(*) FROM eligible) = ?
      AND EXISTS (SELECT 1 FROM accounts WHERE id = ? AND role = 'employee' AND archived_at IS NULL)
      AND EXISTS (
        SELECT 1 FROM sessions s JOIN accounts boss ON boss.id = s.account_id
        WHERE s.token_digest = ? AND s.account_id = ? AND s.expires_at > ?
          AND boss.role = 'boss' AND boss.archived_at IS NULL
      )
    RETURNING work_date AS workDate, payment_at AS updatedAt
  `).bind(JSON.stringify(dates), employeeId, Number(paid), Number(updateNote), note, now, bossId,
    employeeId, dates.length, employeeId, sessionDigest, bossId, Math.floor(now / 1000)).all<{ workDate: string; updatedAt: number }>();
  return result.results.length === dates.length ? result.results.map(row => ({ ...row, paid })) : null;
}
