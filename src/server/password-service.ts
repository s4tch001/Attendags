import { DurableObject } from "cloudflare:workers";
import type { AccountRole } from "../lib/account";
import { hashPassword, matchesPassword } from "./password";

type AccountCredential = { id: string; role: AccountRole; password_hash: string; credential_version: number };
type FailedAttempts = { count: number; until: number };

const attemptKey = "failed-attempts";
const lockoutMs = 10 * 60 * 1000;
const maxFailures = 5;

export class PasswordService extends DurableObject<CloudflareEnv> {
  async authenticate(username: string, password: string) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const attempts = await this.ctx.storage.get<FailedAttempts>(attemptKey);
      const failures = attempts && attempts.until > Date.now() ? attempts.count : 0;
      if (failures >= maxFailures) return null;

      const account = await this.env.DB.prepare(`
        SELECT id, role, password_hash, credential_version
        FROM accounts WHERE username = ? AND archived_at IS NULL
        UNION ALL
        SELECT id, 'supervisor', password_hash, credential_version
        FROM supervisors WHERE username = ? AND archived_at IS NULL
        LIMIT 1
      `).bind(username, username).first<AccountCredential>();

      const matches = await matchesPassword(password, account?.password_hash ?? null);
      if (account && matches) {
        if (attempts) await this.clearAttempts();
        return { id: account.id, role: account.role, credentialVersion: account.credential_version };
      }

      const until = Date.now() + lockoutMs;
      await this.ctx.storage.transaction(async (transaction) => {
        await transaction.put(attemptKey, { count: failures + 1, until });
        await transaction.setAlarm(until);
      });
      return null;
    });
  }

  async hash(password: string) {
    return hashPassword(password);
  }

  async alarm() {
    await this.ctx.storage.transaction(async (transaction) => {
      const attempts = await transaction.get<FailedAttempts>(attemptKey);
      if (!attempts) return;
      if (attempts.until <= Date.now()) await transaction.delete(attemptKey);
      else await transaction.setAlarm(attempts.until);
    });
  }

  private async clearAttempts() {
    await this.ctx.storage.transaction(async (transaction) => {
      await transaction.delete(attemptKey);
      await transaction.deleteAlarm();
    });
  }
}
