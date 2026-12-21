"use client";

import { useEffect, useState } from "react";
import { activityChanged, calendarChanged, chatReset, chatUpdated, inboxRead, realtimeReconnected, type CalendarMessage, type InboxReadMessage } from "../lib/realtime";

export const notificationSessionChanged = "attendags:session-changed";

export function useNotificationStream(sync: (signal: AbortSignal) => Promise<boolean>) {
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    function restart() { setGeneration((current) => current + 1); }
    window.addEventListener(notificationSessionChanged, restart);
    return () => window.removeEventListener(notificationSessionChanged, restart);
  }, []);

  useEffect(() => {
    const lifetime = new AbortController();
    let socket: WebSocket | null = null;
    let retry: number | undefined;
    let heartbeat: number | undefined;
    let lastMessage = 0;
    let failures = 0;
    let connected = false;

    function stop() {
      lifetime.abort();
      window.clearTimeout(retry);
      window.clearInterval(heartbeat);
      socket?.close();
    }

    async function catchUp() {
      try {
        if (!(await sync(lifetime.signal))) stop();
      } catch {
        if (socket?.readyState === WebSocket.OPEN) socket.close(4002, "Retry sync");
      }
    }

    function connect() {
      if (lifetime.signal.aborted || !navigator.onLine || socket) return;
      window.clearTimeout(retry);
      const url = new URL("/api/notifications/socket", window.location.href);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      const connection = new WebSocket(url);
      socket = connection;

      connection.onopen = () => {
        lastMessage = Date.now();
        if (connected) window.dispatchEvent(new Event(realtimeReconnected));
        connected = true;
        window.dispatchEvent(new Event(chatUpdated));
        void catchUp();
        heartbeat = window.setInterval(() => {
          if (connection.readyState !== WebSocket.OPEN) return;
          if (Date.now() - lastMessage > 65_000) connection.close(4002, "Heartbeat timed out");
          else connection.send("ping");
        }, 30_000);
      };
      connection.onmessage = (event) => {
        lastMessage = Date.now();
        failures = 0;
        if (event.data === "changed") void catchUp();
        if (event.data === "activity") window.dispatchEvent(new Event(activityChanged));
        if (event.data === "chat") window.dispatchEvent(new Event(chatUpdated));
        if (event.data === "chat-reset:all" || event.data === "chat-reset:media") {
          window.dispatchEvent(new CustomEvent(chatReset, { detail: event.data === "chat-reset:all" ? "all" : "media" }));
          window.dispatchEvent(new Event(chatUpdated));
        }
        if (typeof event.data === "string" && event.data.startsWith("{")) {
          try {
            const message = JSON.parse(event.data) as CalendarMessage | InboxReadMessage;
            if (message.type === "payment" || message.type === "attendance") {
              window.dispatchEvent(new CustomEvent(calendarChanged, { detail: message }));
              window.dispatchEvent(new Event(activityChanged));
            }
            if (message.type === "inbox-read") window.dispatchEvent(new CustomEvent(inboxRead, { detail: message }));
          } catch { /* Ignore an unsupported message. */ }
        }
      };
      connection.onclose = (event) => {
        socket = null;
        window.clearInterval(heartbeat);
        if (lifetime.signal.aborted) return;
        if (event.code === 4001) {
          window.dispatchEvent(new CustomEvent(chatReset, { detail: "all" }));
          void catchUp();
        }
        const delay = Math.min(1000 * 2 ** failures, 30_000);
        failures = Math.min(failures + 1, 5);
        retry = window.setTimeout(connect, delay + Math.random() * 250);
      };
    }

    function resume() {
      if (document.hidden || lifetime.signal.aborted) return;
      if (!socket) connect();
      else if (socket.readyState === WebSocket.OPEN) {
        void catchUp();
        window.dispatchEvent(new Event(chatUpdated));
      }
    }

    connect();
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      stop();
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [sync, generation]);
}
