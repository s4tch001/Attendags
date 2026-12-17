import { DurableObject } from "cloudflare:workers";
import type { AttendanceRole, AttendanceViewer } from "../lib/attendance-time";
import type { CalendarMessage, InboxReadMessage } from "../lib/realtime";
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

      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1], [role, accountId, session]);
      pair[1].serializeAttachment(expiresAt);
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
    for (const socket of this.ctx.getWebSockets(tag)) {
      if (socket.readyState === WebSocket.OPEN) socket.close(4001, "Session changed");
    }
  }

  webSocketMessage(socket: WebSocket) {
    // The only accepted client message is the automatic heartbeat.
    socket.close(1008, "Unsupported message");
  }
}
