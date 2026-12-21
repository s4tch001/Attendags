import { DurableObject } from "cloudflare:workers";
import { isAccountId } from "../lib/account";
import type { AttendanceRole, AttendanceViewer } from "../lib/attendance-time";
import type { CalendarMessage, ChatResetKind, InboxReadMessage } from "../lib/realtime";
import { findSession } from "./session-record";

export class NotificationHub extends DurableObject<CloudflareEnv> {
  constructor(ctx: DurableObjectState, env: CloudflareEnv) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async fetch(request: Request) {
    const role = request.headers.get("x-role");
    const accountId = request.headers.get("x-account");
    const session = request.headers.get("x-session");
    const expiresAt = Number(request.headers.get("x-expiry"));
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket" || (role !== "boss" && role !== "employee" && role !== "supervisor")
      || !accountId || !session || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now() / 1000) {
      return new Response(null, { status: 401 });
    }

    // Serialize the final session check and registration with disconnect calls.
    return this.ctx.blockConcurrencyWhile(async () => {
      const current = await findSession(this.env.DB, session, Math.floor(Date.now() / 1000));
      if (!current || current.id !== accountId || current.role !== role || current.expires_at !== expiresAt) {
        return new Response(null, { status: 401 });
      }

      const chatRole = role === "boss" || role === "employee";
      const wasOnline = chatRole && this.isChatOnline(accountId);
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1], [role, accountId, session]);
      pair[1].serializeAttachment(expiresAt);
      if (chatRole) {
        if (!wasOnline) {
          await this.recordChatPresence(accountId, true, Date.now());
          this.notifyPeerPresence(pair[1]);
        }
        const alarm = await this.ctx.storage.getAlarm();
        if (alarm === null || alarm > expiresAt * 1000) await this.ctx.storage.setAlarm(expiresAt * 1000);
      }
      return new Response(null, { status: 101, webSocket: pair[0] });
    });
  }

  async publish(role: AttendanceRole, calendar?: CalendarMessage) {
    this.broadcast(role, "changed");
    this.broadcast("supervisor", "changed");
    if (calendar) this.sendCalendar(calendar);
  }

  async publishCalendar(change: CalendarMessage) {
    this.sendCalendar(change);
  }

  async publishActivity() {
    for (const role of ["boss", "employee", "supervisor"]) this.broadcast(role, "activity");
  }

  async publishInboxRead(accountId: string, role: AttendanceViewer, change: InboxReadMessage) {
    this.broadcast(accountId, JSON.stringify(change), role);
    await this.publishActivity();
  }

  async publishChatChange(accountIds: string[]) {
    for (const id of new Set(accountIds)) {
      this.broadcast(id, "chat", "boss");
      this.broadcast(id, "chat", "employee");
    }
  }

  async publishChatReset(kind: ChatResetKind) {
    this.broadcast("boss", `chat-reset:${kind}`);
    this.broadcast("employee", `chat-reset:${kind}`);
  }

  async publishChatRetention() {
    this.broadcast("boss", "chat");
    this.broadcast("employee", "chat");
  }

  async getChatPresence(accountIds: string[]) {
    return accountIds.filter(id => this.isChatOnline(id));
  }

  private isChatOnline(id: string, excluding?: WebSocket) {
    const now = Date.now() / 1000;
    return this.ctx.getWebSockets(id).some(socket => {
      const tags = this.ctx.getTags(socket);
      const expiry = socket.deserializeAttachment();
      return socket !== excluding && socket.readyState === WebSocket.OPEN && (tags.includes("boss") || tags.includes("employee"))
        && typeof expiry === "number" && expiry > now;
    });
  }

  private async recordChatPresence(accountId: string, online: boolean, time: number) {
    try {
      if (online) {
        await this.env.DB.prepare(`
          INSERT INTO chat_presence (account_id, last_online_at, is_connected) VALUES (?, ?, 1)
          ON CONFLICT(account_id) DO UPDATE SET last_online_at = max(last_online_at, excluded.last_online_at), is_connected = 1
        `).bind(accountId, time).run();
      } else {
        await this.env.DB.prepare(`
          INSERT INTO chat_presence (account_id, last_online_at, is_connected) VALUES (?, ?, 0)
          ON CONFLICT(account_id) DO UPDATE SET last_online_at = max(last_online_at, excluded.last_online_at), is_connected = 0
          WHERE is_connected = 1 OR last_online_at < excluded.last_online_at
        `).bind(accountId, time).run();
      }
    } catch {
      console.error("Chat presence persistence unavailable.");
    }
  }

  private notifyPeerPresence(socket: WebSocket) {
    const tags = this.ctx.getTags(socket);
    if (tags.includes("boss")) this.broadcast("employee", "chat");
    if (tags.includes("employee")) this.broadcast("boss", "chat");
  }

  private async endChatPresence(socket: WebSocket) {
    const tags = this.ctx.getTags(socket);
    const accountId = tags.find(isAccountId);
    const expiry = socket.deserializeAttachment();
    if (!accountId || (!tags.includes("boss") && !tags.includes("employee")) || typeof expiry !== "number" || expiry <= 0) return;
    // Mark this socket as handled before checking the other open tabs.
    socket.serializeAttachment(-expiry);
    if (this.isChatOnline(accountId, socket)) return;
    await this.recordChatPresence(accountId, false, Math.min(Date.now(), expiry * 1000));
    this.notifyPeerPresence(socket);
  }

  async webSocketClose(socket: WebSocket) {
    await this.ctx.blockConcurrencyWhile(() => this.endChatPresence(socket));
  }

  async webSocketError(socket: WebSocket) {
    await this.ctx.blockConcurrencyWhile(() => this.endChatPresence(socket));
    socket.close(1011, "Reconnect");
  }

  async alarm() {
    await this.ctx.blockConcurrencyWhile(async () => {
      const now = Date.now();
      let nextExpiry = Infinity;
      for (const role of ["boss", "employee"]) {
        for (const socket of this.ctx.getWebSockets(role)) {
          const expiry = socket.deserializeAttachment();
          if (typeof expiry !== "number" || expiry <= 0) continue;
          if (expiry * 1000 <= now) {
            await this.endChatPresence(socket);
            if (socket.readyState === WebSocket.OPEN) socket.close(4001, "Session expired");
          } else if (socket.readyState === WebSocket.OPEN) {
            nextExpiry = Math.min(nextExpiry, expiry * 1000);
          }
        }
      }
      if (Number.isFinite(nextExpiry)) await this.ctx.storage.setAlarm(nextExpiry);
    });
  }

  private sendCalendar(change: CalendarMessage) {
    const message = JSON.stringify(change);
    this.broadcast("boss", message);
    this.broadcast(change.employeeId, message);
    this.broadcast("supervisor", message);
  }

  private broadcast(tag: string, message: string, role?: AttendanceViewer) {
    const now = Date.now() / 1000;
    for (const socket of this.ctx.getWebSockets(tag)) {
      if (socket.readyState !== WebSocket.OPEN || (role && !this.ctx.getTags(socket).includes(role))) continue;
      try {
        const expiry = socket.deserializeAttachment();
        if (typeof expiry === "number" && expiry > now) socket.send(message);
        else socket.close(4001, "Session expired");
      } catch {
        socket.close(1011, "Reconnect");
      }
    }
  }

  async disconnect(tag: string) {
    await this.ctx.blockConcurrencyWhile(async () => {
      for (const socket of this.ctx.getWebSockets(tag)) {
        await this.endChatPresence(socket);
        if (socket.readyState === WebSocket.OPEN) socket.close(4001, "Session changed");
      }
    });
  }

  webSocketMessage(socket: WebSocket) {
    // The only accepted client message is the automatic heartbeat.
    socket.close(1008, "Unsupported message");
  }
}
