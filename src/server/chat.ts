import type { AccountSummary } from "../lib/account";
import { isChatRole, type ChatMessage, type ChatPage, type ChatSummary } from "../lib/chat";
import { chatExpiresAt, chatRetentionCutoff } from "../lib/chat-storage";
import { bindings } from "./cloudflare";
import { getChatPresence } from "./notification-delivery";

const pageSize = 30;
const sendRateLimit = 60;
const sendRateWindow = 60_000;
const dailySendLimit = 500;
const dailySendWindow = 86_400_000;

type ChatPeerAccount = { id: string; name: string; lastOnlineAt: number | null };
type ChatCheckpoint = Omit<ChatSummary, "peer">;
type MessageRow = Omit<ChatMessage, "attachment"> & { attachmentId: string | null; attachmentSize: number | null };

const emptyCheckpoint: ChatCheckpoint = {
  latestId: 0, seenThrough: 0, peerSeenThrough: 0, unreadCount: 0, chatGeneration: 0, mediaGeneration: 0,
};

const messageFields = `m.id, m.client_message_id AS clientMessageId, m.sender_id AS senderId, sender.name AS senderName,
  m.recipient_id AS recipientId, m.text, m.created_at AS createdAt, m.expires_at AS expiresAt,
  attachment.id AS attachmentId, attachment.byte_size AS attachmentSize`;

function messageFromRow({ attachmentId, attachmentSize, ...message }: MessageRow): ChatMessage {
  return {
    ...message,
    attachment: attachmentId && attachmentSize !== null
      ? { id: attachmentId, kind: "image", name: "Photo", contentType: "image/webp", size: attachmentSize }
      : null,
  };
}

export async function getChatPeer(account: AccountSummary, recipientId?: string) {
  if (!isChatRole(account.role)) return null;
  return bindings().DB.prepare(`
    SELECT recipient.id, recipient.name, presence.last_online_at AS lastOnlineAt
    FROM accounts sender JOIN accounts recipient
    LEFT JOIN chat_presence presence ON presence.account_id = recipient.id
    WHERE sender.id = ? AND sender.archived_at IS NULL AND recipient.archived_at IS NULL
      AND ((sender.role = 'boss' AND recipient.role = 'employee') OR
           (sender.role = 'employee' AND recipient.role = 'boss'))
      AND (? IS NULL OR recipient.id = ?)
  `).bind(account.id, recipientId ?? null, recipientId ?? null).first<ChatPeerAccount>();
}

function checkpointStatement(accountId: string, peerId: string, now: number) {
  return bindings().DB.prepare(`
    SELECT
      chat_generation AS chatGeneration, media_generation AS mediaGeneration,
      coalesce((SELECT max(id) FROM chat_messages WHERE expires_at > ? AND
       ((sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?))), 0) AS latestId,
      coalesce((SELECT seen_through FROM chat_read_state WHERE reader_id = ? AND peer_id = ?), 0) AS seenThrough,
      coalesce((SELECT seen_through FROM chat_read_state WHERE reader_id = ? AND peer_id = ?), 0) AS peerSeenThrough,
      (SELECT count(*) FROM chat_messages WHERE sender_id = ? AND recipient_id = ? AND expires_at > ?
        AND id > coalesce((SELECT seen_through FROM chat_read_state WHERE reader_id = ? AND peer_id = ?), 0)) AS unreadCount
    FROM chat_reset_state WHERE id = 1
  `).bind(now, accountId, peerId, peerId, accountId, accountId, peerId, peerId, accountId,
    peerId, accountId, now, accountId, peerId);
}

export async function chatCheckpoint(accountId: string, peerId: string) {
  return await checkpointStatement(accountId, peerId, Date.now()).first<ChatCheckpoint>() ?? emptyCheckpoint;
}

async function emptyChatSummary(): Promise<ChatSummary> {
  const reset = await bindings().DB.prepare(`
    SELECT chat_generation AS chatGeneration, media_generation AS mediaGeneration FROM chat_reset_state WHERE id = 1
  `).first<Pick<ChatSummary, "chatGeneration" | "mediaGeneration">>();
  return { peer: null, ...emptyCheckpoint, ...reset };
}

async function chatPeerWithPresence(peer: ChatPeerAccount) {
  const online = await getChatPresence([peer.id]).catch((): string[] => []);
  return { ...peer, online: online.includes(peer.id) };
}

export async function readChatSummary(account: AccountSummary): Promise<ChatSummary> {
  const peer = await getChatPeer(account);
  if (!peer) return emptyChatSummary();
  const [checkpoint, peerWithPresence] = await Promise.all([
    chatCheckpoint(account.id, peer.id), chatPeerWithPresence(peer),
  ]);
  return { ...checkpoint, peer: peerWithPresence };
}

export async function readChat(account: AccountSummary, before: number, mediaOnly: boolean, search?: string, after?: number): Promise<ChatPage> {
  const peer = await getChatPeer(account);
  if (!peer) return { ...await emptyChatSummary(), items: [], hasMore: false };

  const db = bindings().DB;
  const now = Date.now();
  const indexedSearch = search !== undefined && Array.from(search).length >= 3;
  const mediaFilter = mediaOnly ? "AND m.attachment_id IS NOT NULL AND attachment.id IS NOT NULL" : "";
  const activeParticipants = `AND sender.archived_at IS NULL AND EXISTS (
    SELECT 1 FROM accounts recipient WHERE recipient.id = m.recipient_id AND recipient.archived_at IS NULL
  )`;
  const messagesFrom = `SELECT ${messageFields} FROM ${indexedSearch ? "chat_search CROSS JOIN chat_messages m ON m.id = chat_search.rowid" : "chat_messages m"}
      JOIN accounts sender ON sender.id = m.sender_id
      LEFT JOIN chat_attachments attachment ON attachment.id = m.attachment_id AND attachment.state = 'ready'`;

  // A short term cannot use the trigram index. Scan each direction in ID order,
  // stopping at a page of matches, and merge the two bounded sets.
  const shortSearch = `${messagesFrom}
      WHERE m.sender_id = ? AND m.recipient_id = ? AND m.id < ? AND m.expires_at > ?
      AND instr(lower(m.text), lower(?)) > 0 ${activeParticipants} ${mediaFilter}
      ORDER BY m.id DESC LIMIT ?`;
  const messageStatement = search !== undefined && !indexedSearch
    ? db.prepare(`WITH sent AS (${shortSearch}), received AS (${shortSearch})
        SELECT * FROM sent UNION ALL SELECT * FROM received ORDER BY id DESC LIMIT ?`)
      .bind(account.id, peer.id, before, now, search, pageSize + 1,
        peer.id, account.id, before, now, search, pageSize + 1, pageSize + 1)
    : db.prepare(`${messagesFrom}
      WHERE ${indexedSearch ? "chat_search.rowid" : "m.id"} ${after === undefined ? "<" : ">"} ? AND m.expires_at > ?
        AND ((m.sender_id = ? AND m.recipient_id = ?) OR (m.sender_id = ? AND m.recipient_id = ?))
        ${indexedSearch ? `AND chat_search MATCH ? ${activeParticipants}` : ""}
        ${mediaFilter}
      ORDER BY ${indexedSearch ? "chat_search.rowid" : "m.id"} ${after === undefined ? "DESC" : "ASC"} LIMIT ?`)
      .bind(after ?? before, now, account.id, peer.id, peer.id, account.id,
        ...(indexedSearch ? [`"${search!.replaceAll('"', '""')}"`] : []), pageSize + 1);
  const statements = [
    messageStatement,
    checkpointStatement(account.id, peer.id, now),
  ];
  const [[messages, state], peerWithPresence] = await Promise.all([db.batch(statements), chatPeerWithPresence(peer)]);
  const rows = messages.results as MessageRow[];
  const checkpoint = state.results[0] as ChatCheckpoint | undefined;
  return {
    ...(checkpoint ?? emptyCheckpoint),
    peer: peerWithPresence,
    items: rows.slice(0, pageSize).map(messageFromRow),
    hasMore: rows.length > pageSize,
  };
}

export async function sendChatMessage(account: AccountSummary, digest: string, recipientId: string, text: string | null, attachmentId: string | null, clientMessageId: string | null = null) {
  if (!isChatRole(account.role)) return null;
  const now = Date.now();
  const message = await bindings().DB.prepare(`
    INSERT INTO chat_messages (sender_id, recipient_id, text, attachment_id, created_at, expires_at, client_message_id)
    SELECT sender.id, recipient.id, ?, ?, ?, ?, ?
    FROM accounts sender JOIN accounts recipient
    WHERE sender.id = ? AND recipient.id = ? AND sender.archived_at IS NULL AND recipient.archived_at IS NULL
      AND ((sender.role = 'boss' AND recipient.role = 'employee') OR
           (sender.role = 'employee' AND recipient.role = 'boss'))
      AND EXISTS (SELECT 1 FROM sessions WHERE token_digest = ? AND account_id = sender.id AND expires_at > unixepoch())
      AND (SELECT count(*) FROM chat_messages WHERE sender_id = sender.id AND created_at > ?) < ?
      AND (SELECT count(*) FROM chat_messages WHERE sender_id = sender.id AND created_at > ?) < ?
      AND (? IS NULL OR EXISTS (
        SELECT 1 FROM chat_attachments WHERE id = ? AND sender_id = sender.id AND recipient_id = recipient.id
          AND state = 'ready' AND lease_until = 0 AND created_at >= ?
      ))
    ON CONFLICT DO NOTHING
    RETURNING id, client_message_id AS clientMessageId, sender_id AS senderId, recipient_id AS recipientId,
      (SELECT name FROM accounts WHERE id = sender_id) AS senderName,
      text, created_at AS createdAt, expires_at AS expiresAt, attachment_id AS attachmentId,
      (SELECT byte_size FROM chat_attachments WHERE id = attachment_id) AS attachmentSize
  `).bind(text, attachmentId, now, chatExpiresAt(now), clientMessageId, account.id, recipientId, digest,
    now - sendRateWindow, sendRateLimit, now - dailySendWindow, dailySendLimit,
    attachmentId, attachmentId, chatRetentionCutoff(now)).first<MessageRow>();
  if (message) return messageFromRow(message);
  if (!attachmentId && !clientMessageId) return null;

  // A response can be lost after a message is committed. Return the
  // already-created message only for the same authenticated owner and payload.
  const previous = await bindings().DB.prepare(`
    SELECT ${messageFields} FROM chat_messages m
    JOIN accounts sender ON sender.id = m.sender_id AND sender.archived_at IS NULL
    JOIN accounts recipient ON recipient.id = m.recipient_id AND recipient.archived_at IS NULL
    LEFT JOIN chat_attachments attachment ON attachment.id = m.attachment_id AND attachment.state = 'ready'
    WHERE m.sender_id = ? AND m.recipient_id = ? AND m.attachment_id IS ? AND m.text IS ? AND m.expires_at > ?
      AND ${clientMessageId ? "m.client_message_id = ?" : "m.attachment_id = ?"}
      AND (m.attachment_id IS NULL OR attachment.id IS NOT NULL)
      AND ((sender.role = 'boss' AND recipient.role = 'employee') OR (sender.role = 'employee' AND recipient.role = 'boss'))
      AND EXISTS (SELECT 1 FROM sessions WHERE token_digest = ? AND account_id = sender.id AND expires_at > unixepoch())
  `).bind(account.id, recipientId, attachmentId, text, now, clientMessageId ?? attachmentId, digest).first<MessageRow>();
  return previous ? messageFromRow(previous) : null;
}

export async function chatSendRateLimited(accountId: string) {
  const now = Date.now();
  const recent = await bindings().DB.prepare(`
    SELECT count(*) AS daily, count(CASE WHEN created_at > ? THEN 1 END) AS recent
    FROM chat_messages WHERE sender_id = ? AND created_at > ?
  `).bind(now - sendRateWindow, accountId, now - dailySendWindow).first<{ daily: number; recent: number }>();
  return (recent?.recent ?? 0) >= sendRateLimit || (recent?.daily ?? 0) >= dailySendLimit;
}

export async function markChatRead(account: AccountSummary, digest: string, peerId: string, through: number) {
  if (!isChatRole(account.role)) return null;
  const now = Date.now();
  return bindings().DB.prepare(`
    INSERT INTO chat_read_state (reader_id, peer_id, seen_through, seen_at)
    SELECT reader.id, peer.id, ?, ?
    FROM accounts reader JOIN accounts peer
    WHERE reader.id = ? AND peer.id = ? AND reader.archived_at IS NULL AND peer.archived_at IS NULL
      AND ((reader.role = 'boss' AND peer.role = 'employee') OR
           (reader.role = 'employee' AND peer.role = 'boss'))
      AND EXISTS (SELECT 1 FROM sessions WHERE token_digest = ? AND account_id = reader.id AND expires_at > unixepoch())
      AND EXISTS (SELECT 1 FROM chat_messages WHERE id = ? AND expires_at > ? AND
        ((sender_id = reader.id AND recipient_id = peer.id) OR (sender_id = peer.id AND recipient_id = reader.id)))
    ON CONFLICT(reader_id, peer_id) DO UPDATE SET seen_through = excluded.seen_through, seen_at = excluded.seen_at
      WHERE seen_through < excluded.seen_through
    RETURNING seen_through AS seenThrough
  `).bind(through, now, account.id, peerId, digest, through, now).first<{ seenThrough: number }>();
}
