import { CHAT_IMAGE_MAX_BYTES, CHAT_STORAGE_MAX_BYTES, isLosslessWebP } from "../lib/chat-storage";

const orphanLifetime = 24 * 60 * 60 * 1000;
const retryDelay = 30 * 60 * 1000;
const cleanupBatchSize = 500;
const cleanupBatchCount = 5;
const dailyUploadLimit = 1000;
const dailyDownloadLimit = 10000;

function objectKey(id: string) {
  return `chat/${id}.webp`;
}

async function claimMediaOperation(db: D1Database, operation: "upload" | "download", now: number) {
  const uploads = operation === "upload" ? 1 : 0;
  const downloads = operation === "download" ? 1 : 0;
  const date = new Date(now).toISOString().slice(0, 10);
  const result = await db.prepare(`
    INSERT INTO chat_media_operations (day, uploads, downloads) VALUES (?, ?, ?)
    ON CONFLICT(day) DO UPDATE SET uploads = uploads + excluded.uploads, downloads = downloads + excluded.downloads
    WHERE uploads + excluded.uploads <= ? AND downloads + excluded.downloads <= ?
  `).bind(date, uploads, downloads, dailyUploadLimit, dailyDownloadLimit).run();
  return result.meta.changes === 1;
}

export async function readChatImage(request: Request) {
  if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "image/webp") {
    return { outcome: "type" } as const;
  }
  if (Number(request.headers.get("Content-Length")) > CHAT_IMAGE_MAX_BYTES) return { outcome: "size" } as const;
  if (!request.body) return { outcome: "invalid" } as const;

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > CHAT_IMAGE_MAX_BYTES) {
        await reader.cancel();
        return { outcome: "size" } as const;
      }
      chunks.push(chunk.value);
    }
  } catch {
    return { outcome: "invalid" } as const;
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return isLosslessWebP(bytes) ? { outcome: "valid", bytes } as const : { outcome: "invalid" } as const;
}

export async function storeChatImage(
  db: D1Database,
  bucket: R2Bucket,
  input: { senderId: string; recipientId: string; sessionDigest: string; bytes: Uint8Array; uploadKey?: string | null },
) {
  const { senderId, recipientId, sessionDigest, bytes, uploadKey = null } = input;
  const id = crypto.randomUUID();
  const now = Date.now();
  const findExisting = async () => {
    if (!uploadKey) return null;
    return db.prepare(`
      SELECT a.id, a.state, a.byte_size FROM chat_attachments a
      JOIN sessions s ON s.account_id = a.sender_id
      JOIN accounts sender ON sender.id = a.sender_id
      JOIN accounts recipient ON recipient.id = a.recipient_id
      WHERE a.upload_key = ? AND a.sender_id = ? AND a.recipient_id = ?
        AND s.token_digest = ? AND s.expires_at > ?
        AND sender.archived_at IS NULL AND recipient.archived_at IS NULL
        AND ((sender.role = 'boss' AND recipient.role = 'employee')
          OR (sender.role = 'employee' AND recipient.role = 'boss'))
    `).bind(uploadKey, senderId, recipientId, sessionDigest, Math.floor(Date.now() / 1000))
      .first<{ id: string; state: string; byte_size: number }>();
  };
  const existing = await findExisting();
  if (existing?.state === "ready" && existing.byte_size === bytes.byteLength) return { outcome: "stored", attachmentId: existing.id } as const;
  if (existing) return { outcome: "pending" } as const;
  if (!await claimMediaOperation(db, "upload", now)) return { outcome: "limit" } as const;
  // Reserve quota before touching R2. The quota trigger accounts for pending,
  // ready and deleting rows alike, including uploads interrupted mid-write.
  const reservation = await db.prepare(`
    INSERT INTO chat_attachments (id, sender_id, recipient_id, byte_size, created_at, state, lease_until, upload_key)
    SELECT ?, sender.id, recipient.id, ?, ?, 'pending', ?, ? FROM sessions s
    JOIN accounts sender ON sender.id = s.account_id
    JOIN accounts recipient ON recipient.id = ?
    WHERE s.token_digest = ? AND s.expires_at > ? AND sender.id = ?
      AND sender.archived_at IS NULL AND recipient.archived_at IS NULL
      AND ((sender.role = 'boss' AND recipient.role = 'employee')
        OR (sender.role = 'employee' AND recipient.role = 'boss'))
      AND EXISTS (SELECT 1 FROM chat_media_quota WHERE id = 1 AND bytes <= ?)
    ON CONFLICT DO NOTHING
    RETURNING id
  `).bind(id, bytes.byteLength, now, now + orphanLifetime, uploadKey, recipientId,
    sessionDigest, Math.floor(now / 1000), senderId, CHAT_STORAGE_MAX_BYTES - bytes.byteLength).first<{ id: string }>();
  if (!reservation) {
    const concurrent = await findExisting();
    if (concurrent?.state === "ready" && concurrent.byte_size === bytes.byteLength) return { outcome: "stored", attachmentId: concurrent.id } as const;
    return { outcome: concurrent ? "pending" : "unavailable" } as const;
  }

  try {
    const key = objectKey(id);
    // The placeholder fences a delayed write against a concurrent cleanup or
    // master clear. If cleanup deletes the placeholder, the conditional write
    // cannot recreate an object after its reservation has been released.
    const placeholder = await bucket.put(key, new Uint8Array(0), {
      onlyIf: { etagDoesNotMatch: "*" },
    });
    if (!placeholder) return { outcome: "failed" } as const;
    const pending = await db.prepare("SELECT 1 FROM chat_attachments WHERE id = ? AND state = 'pending' AND lease_until > ?")
      .bind(id, Date.now()).first();
    if (!pending) {
      await bucket.delete(key);
      return { outcome: "failed" } as const;
    }
    const stored = await bucket.put(key, bytes, {
      onlyIf: { etagMatches: placeholder.etag },
      httpMetadata: { contentType: "image/webp", cacheControl: "private, no-store" },
    });
    if (stored?.size !== bytes.byteLength) return { outcome: "failed" } as const;
    const ready = await db.prepare(`
      UPDATE chat_attachments SET state = 'ready', lease_until = 0
      WHERE id = ? AND state = 'pending' AND lease_until > ?
    `).bind(id, Date.now()).run();
    if (ready.meta.changes === 1) return { outcome: "stored", attachmentId: id } as const;
    // An expired reservation must never become usable.
    await bucket.delete(key);
  } catch {
    // A failed write may still have created an R2 object. Keep the reservation
    // until a later cleanup confirms deletion, including if that cleanup fails.
  }
  return { outcome: "failed" } as const;
}

export async function cancelChatUpload(
  db: D1Database,
  bucket: R2Bucket,
  input: { uploadKey: string; senderId: string; sessionDigest: string },
) {
  const { uploadKey, senderId, sessionDigest } = input;
  const now = Date.now();
  // An atomic state transition prevents a concurrent send from attaching the
  // image. Sent images never match the selection, including on replay.
  const claimed = await db.prepare(`
    UPDATE chat_attachments SET state = 'deleting', lease_until = ?
    WHERE upload_key = ? AND sender_id = ?
      AND EXISTS (SELECT 1 FROM sessions s JOIN accounts a ON a.id = s.account_id
        WHERE s.token_digest = ? AND s.expires_at > ? AND a.id = chat_attachments.sender_id
          AND a.archived_at IS NULL AND a.role IN ('boss', 'employee'))
      AND NOT EXISTS (SELECT 1 FROM chat_messages WHERE attachment_id = chat_attachments.id)
    RETURNING id
  `).bind(now + retryDelay, uploadKey, senderId, sessionDigest, Math.floor(now / 1000)).first<{ id: string }>();
  if (!claimed) return;
  try {
    await bucket.delete(objectKey(claimed.id));
    await db.prepare("DELETE FROM chat_attachments WHERE id = ? AND state = 'deleting'")
      .bind(claimed.id).run();
  } catch {
    // A scheduled retry will release the reservation after confirmed deletion.
  }
}

export async function readChatImageObject(
  db: D1Database,
  bucket: R2Bucket,
  input: { id: string; accountId: string; peerId: string; sessionDigest: string },
) {
  const { id, accountId, peerId, sessionDigest } = input;
  const now = Date.now();
  const attachment = await db.prepare(`
    SELECT a.byte_size FROM chat_attachments a
    JOIN chat_messages m ON m.attachment_id = a.id
    JOIN sessions s ON s.account_id = ?
    JOIN accounts viewer ON viewer.id = s.account_id
    JOIN accounts peer ON peer.id = ?
    WHERE a.id = ? AND a.state = 'ready' AND m.expires_at > ?
      AND s.token_digest = ? AND s.expires_at > ?
      AND viewer.archived_at IS NULL AND peer.archived_at IS NULL
      AND ((viewer.role = 'boss' AND peer.role = 'employee') OR (viewer.role = 'employee' AND peer.role = 'boss'))
      AND ((m.sender_id = viewer.id AND m.recipient_id = peer.id)
        OR (m.sender_id = peer.id AND m.recipient_id = viewer.id))
  `).bind(accountId, peerId, id, now, sessionDigest, Math.floor(now / 1000)).first<{ byte_size: number }>();
  if (!attachment) return { outcome: "missing" } as const;
  if (!await claimMediaOperation(db, "download", now)) return { outcome: "limit" } as const;
  const object = await bucket.get(objectKey(id));
  return object?.size === attachment.byte_size
    ? { outcome: "ready", object } as const : { outcome: "missing" } as const;
}

export async function maintainChatStorage(db: D1Database, bucket: R2Bucket, now = Date.now(), dailyCleanup = true) {
  if (dailyCleanup) {
    await db.prepare("DELETE FROM chat_media_operations WHERE day < ?")
      .bind(new Date(now - 2 * orphanLifetime).toISOString().slice(0, 10)).run();
  }
  // Expired text-only messages are independent of R2; photo messages disappear
  // from reads at their expiry and are deleted together with their attachments.
  await db.prepare(`
    DELETE FROM chat_messages WHERE id IN (
      SELECT id FROM chat_messages WHERE attachment_id IS NULL AND expires_at <= ? ORDER BY expires_at LIMIT 5000
    )
  `).bind(now).run();

  await drainChatAttachments(db, bucket, now, cleanupBatchCount, dailyCleanup);
}

async function drainChatAttachments(db: D1Database, bucket: R2Bucket, now: number, batches: number, includeReadyOrphans = true) {
  for (let batch = 0; batch < batches; batch++) {
    // Atomically claim a bounded batch. A concurrent send can use only ready
    // attachments, so a claimed orphan cannot turn into an attached image.
    const { results } = await db.prepare(`
      UPDATE chat_attachments SET state = 'deleting', lease_until = ?
      WHERE id IN (
        SELECT id FROM (
          SELECT id, created_at FROM chat_attachments
          WHERE state IN ('deleting', 'pending') AND lease_until <= ?
          UNION ALL
          SELECT a.id, a.created_at FROM chat_messages m
          JOIN chat_attachments a ON a.id = m.attachment_id
          WHERE m.expires_at <= ? AND a.state = 'ready'
          ${includeReadyOrphans ? `
          UNION ALL
          SELECT a.id, a.created_at FROM chat_attachments a
          WHERE a.state = 'ready' AND a.created_at <= ?
            AND NOT EXISTS (SELECT 1 FROM chat_messages WHERE attachment_id = a.id)
          ` : ""}
        ) ORDER BY created_at LIMIT ?
      ) RETURNING id
    `).bind(now + retryDelay, now, now, ...(includeReadyOrphans ? [now - orphanLifetime] : []), cleanupBatchSize).all<{ id: string }>();
    if (results.length === 0) break;
    try {
      await bucket.delete(results.map(({ id }) => objectKey(id)));
    } catch {
      // Retry on the next scheduled invocation. Keep all reservations until
      // R2 deletion succeeds, so failures cannot create quota headroom.
      continue;
    }
    await db.prepare(`
      DELETE FROM chat_attachments WHERE state = 'deleting' AND id IN (SELECT value FROM json_each(?))
    `).bind(JSON.stringify(results.map(({ id }) => id))).run();
  }
}

export async function clearChatStorage(db: D1Database, bucket: R2Bucket, mode: "all" | "media") {
  // Invalidate both attached and in-flight images in the same transaction as
  // the chat changes. Reservations remain charged until their R2 deletes succeed.
  await db.batch([
    db.prepare("UPDATE chat_attachments SET state = 'deleting', lease_until = 0"),
    ...(mode === "all"
      ? [
        db.prepare("DELETE FROM chat_messages"),
        db.prepare("DELETE FROM chat_read_state"),
        db.prepare("UPDATE chat_reset_state SET chat_generation = chat_generation + 1, media_generation = media_generation + 1 WHERE id = 1"),
      ]
      : [
        db.prepare("DELETE FROM chat_messages WHERE attachment_id IS NOT NULL AND text IS NULL"),
        db.prepare("UPDATE chat_messages SET attachment_id = NULL WHERE attachment_id IS NOT NULL"),
        db.prepare("UPDATE chat_reset_state SET media_generation = media_generation + 1 WHERE id = 1"),
      ]),
  ]);
  // Keep the originating Worker request bounded even when there are many
  // images. The scheduled cleanup continues any remaining work.
  try {
    await drainChatAttachments(db, bucket, Date.now(), 10);
  } catch {
    // The transactional clear already committed. If D1 can still report the
    // queue, return its pending workload and let scheduled cleanup retry.
  }
  const pending = await db.prepare("SELECT count(*) AS count FROM chat_attachments WHERE state = 'deleting'").first<number>("count");
  return { pending: pending ?? 0 };
}
