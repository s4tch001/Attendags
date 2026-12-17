import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { getPlatformProxy } from "wrangler";
import { isLoginPassword, normalizeUsername } from "../src/lib/account.ts";
import { hashPassword } from "../src/server/password.ts";

async function readPassword() {
  if (!process.stdin.isTTY) return readFileSync(0, "utf8").replace(/\r?\n$/, "");

  process.stderr.write("Master password: ");
  const mutedOutput = new Writable({ write(_chunk, _encoding, callback) { callback(); } });
  const prompt = createInterface({ input: process.stdin, output: mutedOutput, terminal: true });
  try {
    return await prompt.question("");
  } finally {
    prompt.close();
    process.stderr.write("\n");
  }
}

const username = normalizeUsername(process.argv[2]);
if (!username) throw new Error("Usage: npm run db:seed-master -- <username>");

const password = await readPassword();
if (!isLoginPassword(password)) throw new Error("Enter a password of 1 to 256 characters for the local master account.");

const { env, dispose } = await getPlatformProxy({ persist: true, remoteBindings: false });
try {
  const hash = await hashPassword(password);
  const result = await env.DB.prepare(`
    INSERT INTO accounts (id, name, username, role, password_hash, created_at)
    VALUES (?, 'Master', ?, 'master', ?, ?)
    ON CONFLICT (role) WHERE archived_at IS NULL DO NOTHING
  `).bind(randomUUID(), username, hash, Date.now()).run();
  console.log(result.meta.changes === 1 ? "Local master account created." : "Local master account already exists.");
} finally {
  await dispose();
}
