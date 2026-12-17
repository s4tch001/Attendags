import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

const keyLength = 32;
const saltLength = 16;
const options = { N: 1 << 14, r: 8, p: 5, maxmem: 32 * 1024 * 1024 };

function derivePassword(password: string, salt: NodeJS.ArrayBufferView) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, keyLength, options, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export async function hashPassword(password: string) {
  const salt = randomBytes(saltLength);
  const key = await derivePassword(password, salt);
  return `scrypt-v1$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

export async function matchesPassword(password: string, digest: string | null) {
  const parts = /^scrypt-v1\$([\w-]{22})\$([\w-]{43})$/.exec(digest ?? "");
  const salt = parts ? Buffer.from(parts[1], "base64url") : Buffer.alloc(saltLength);
  const expected = parts ? Buffer.from(parts[2], "base64url") : Buffer.alloc(keyLength);
  const actual = await derivePassword(password, salt);
  return timingSafeEqual(expected, actual) && parts !== null;
}
