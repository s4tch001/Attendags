import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith("/src/server/notification-hub.ts")) {
      if (specifier === "cloudflare:workers") return {
        url: "data:text/javascript,export class DurableObject { constructor(ctx,env) { this.ctx=ctx; this.env=env; } }",
        shortCircuit: true,
      };
      if (specifier === "./session-record") return {
        url: "data:text/javascript,export const findSession = async () => null;",
        shortCircuit: true,
      };
      if (specifier.startsWith("../lib/")) return next(`${specifier}.ts`, context);
    }
    return next(specifier, context);
  },
});
const { NotificationHub } = await import("../src/server/notification-hub.ts");
hooks.deregister();

test("notification hub records last online only on final tab close or session expiry", async context => {
  const previousPair = globalThis.WebSocketRequestResponsePair;
  globalThis.WebSocketRequestResponsePair = class {};
  context.after(() => { globalThis.WebSocketRequestResponsePair = previousPair; });

  const accountId = "00000000-0000-0000-0000-000000000001";
  const future = Math.floor(Date.now() / 1000) + 600;
  const first = socket(future);
  const second = socket(future);
  const sockets = [first, second];
  const writes = [];
  const alarms = [];

  function socket(expiry) {
    return {
      expiry, readyState: WebSocket.OPEN,
      serializeAttachment(value) { this.expiry = value; },
      deserializeAttachment() { return this.expiry; },
      close() { this.readyState = WebSocket.CLOSED; },
      send() {},
    };
  }

  const hub = new NotificationHub({
    setWebSocketAutoResponse() {},
    blockConcurrencyWhile(operation) { return operation(); },
    getWebSockets(tag) { return ["boss", accountId].includes(tag) ? sockets : []; },
    getTags() { return ["boss", accountId, "session"]; },
    storage: { async setAlarm(value) { alarms.push(value); } },
  }, {
    DB: { prepare(sql) { return { bind(...parameters) { return { async run() { writes.push({ sql, parameters }); } }; } }; } },
  });

  assert.deepEqual(await hub.getChatPresence([accountId]), [accountId]);
  first.close();
  await hub.webSocketClose(first);
  assert.equal(writes.length, 0);
  assert.deepEqual(await hub.getChatPresence([accountId]), [accountId]);
  second.close();
  await hub.webSocketClose(second);
  await hub.webSocketClose(second);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].parameters[0], accountId);
  assert.deepEqual(await hub.getChatPresence([accountId]), []);

  const expired = Math.floor(Date.now() / 1000) - 20;
  const stale = socket(expired);
  sockets.push(stale);
  await hub.alarm();
  assert.equal(writes.length, 2);
  assert.equal(writes[1].parameters[1], expired * 1000);
  assert.equal(stale.readyState, WebSocket.CLOSED);
  assert.deepEqual(alarms, []);
});
