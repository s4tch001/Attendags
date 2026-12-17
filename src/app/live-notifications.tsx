"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { formatCalendarDate } from "../lib/attendance-calendar";
import { statusLabels } from "../lib/attendance";
import { notificationStatus, type NotificationEvent, type NotificationPage } from "../lib/notifications";
import { inboxRead, type InboxReadMessage } from "../lib/realtime";
import { DualTimestamp } from "./workspace/dual-timestamp";
import { useNotificationStream } from "./use-notification-stream";

const loadError = "Unable to load notifications. Try again.";

function mergeItems(previous: NotificationEvent[], incoming: NotificationEvent[]) {
  if (!incoming.length) return previous;
  const items = new Map(previous.map((item) => [item.id, item]));
  for (const item of incoming) {
    const previousItem = items.get(item.id);
    items.set(item.id, previousItem?.isRead ? { ...item, isRead: 1 } : item);
  }
  return [...items.values()].sort((a, b) => b.id - a.id);
}

type LiveFeed = {
  items: NotificationEvent[];
  latestId: number;
  seenThrough: number;
  hasUnread: boolean;
  liveEvent: NotificationEvent | null;
  loading: boolean;
  marking: boolean;
  historyLoaded: boolean;
  hasOlder: boolean;
  error: string;
  loadHistory: (older?: boolean) => Promise<void>;
  markRead: () => Promise<void>;
  markOneRead: (id: number) => Promise<void>;
};

const LiveNotificationsContext = createContext<LiveFeed | null>(null);

export function LiveNotifications({ initialLatestId, initialSeenThrough, initialHasUnread, children }: {
  initialLatestId: number;
  initialSeenThrough: number;
  initialHasUnread: boolean;
  children: ReactNode;
}) {
  const [items, setItems] = useState<NotificationEvent[]>([]);
  const [seenThrough, setSeenThrough] = useState(initialSeenThrough);
  const [hasUnread, setHasUnread] = useState(initialHasUnread);
  const [latestId, setLatestId] = useState(initialLatestId);
  const [liveEvent, setLiveEvent] = useState<NotificationEvent | null>(null);
  const [loading, setLoading] = useState(false);
  const [marking, setMarking] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [olderCursor, setOlderCursor] = useState<number | null>(null);
  const [error, setError] = useState("");
  const cursor = useRef(initialLatestId);
  const syncState = useRef<{ signal: AbortSignal; requested: boolean } | null>(null);
  const loadingHistory = useRef(false);

  const observe = useCallback((page: NotificationPage) => {
    setSeenThrough((previous) => Math.max(previous, page.seenThrough));
    setHasUnread(page.hasUnread);
    setLatestId((previous) => Math.max(previous, ...page.items.map(({ id }) => id)));
    setItems((previous) => mergeItems(previous, page.items));
  }, []);

  const sync = useCallback(async (signal: AbortSignal) => {
    const previous = syncState.current;
    if (previous && !previous.signal.aborted) {
      previous.requested = true;
      return true;
    }

    const state = { signal, requested: false };
    syncState.current = state;
    try {
      let hasMore: boolean;
      do {
        state.requested = false;
        const response = await fetch(`/api/notifications?after=${cursor.current}`, { signal });
        if (response.status === 401) return false;
        if (!response.ok) throw new Error(loadError);
        const page = await response.json() as NotificationPage;
        if (signal.aborted) return true;
        observe(page);
        const newest = page.items.at(-1);
        if (newest) {
          cursor.current = newest.id;
          setLiveEvent(newest);
        }
        hasMore = page.hasMore;
      } while ((hasMore || state.requested) && !signal.aborted);
      return true;
    } finally {
      if (syncState.current === state) syncState.current = null;
    }
  }, [observe]);

  useNotificationStream(sync);

  useEffect(() => {
    function receiveRead(event: Event) {
      const { id, seenThrough, latestId, hasUnread } = (event as CustomEvent<InboxReadMessage>).detail;
      if (id !== undefined) setItems(previous => previous.map(item => item.id === id ? { ...item, isRead: 1 } : item));
      if (seenThrough !== undefined) setSeenThrough(previous => Math.max(previous, seenThrough));
      if (latestId >= cursor.current) setHasUnread(hasUnread);
    }
    window.addEventListener(inboxRead, receiveRead);
    return () => window.removeEventListener(inboxRead, receiveRead);
  }, []);

  async function loadHistory(older = false) {
    if (loadingHistory.current || (older ? olderCursor === null : historyLoaded)) return;
    loadingHistory.current = true;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(older ? `/api/notifications?before=${olderCursor}` : "/api/notifications");
      if (!response.ok) throw new Error(loadError);
      const page = await response.json() as NotificationPage;
      observe(page);
      setOlderCursor(page.hasMore ? (page.items.at(-1)?.id ?? null) : null);
      setHistoryLoaded(true);
    } catch {
      setError(loadError);
    } finally {
      setLoading(false);
      loadingHistory.current = false;
    }
  }

  async function markRead() {
    if (!hasUnread || marking) return;
    setMarking(true);
    setError("");
    try {
      const response = await fetch("/api/notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ through: latestId }),
      });
      if (!response.ok) throw new Error("Unable to mark notifications as read.");
      const result = await response.json() as { seenThrough: number; hasUnread: boolean };
      setSeenThrough((previous) => Math.max(previous, result.seenThrough));
      setHasUnread(result.hasUnread);
    } catch {
      setError("Unable to mark notifications as read. Try again.");
    } finally {
      setMarking(false);
    }
  }

  async function markOneRead(id: number) {
    try {
      const response = await fetch("/api/notifications", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }),
      });
      if (!response.ok) throw new Error("Unable to mark notification as read.");
      const result = await response.json() as { hasUnread: boolean };
      setItems((previous) => previous.map((item) => item.id === id ? { ...item, isRead: 1 } : item));
      setHasUnread(result.hasUnread);
    } catch {
      setError("Unable to mark notification as read. Try again.");
    }
  }

  return <LiveNotificationsContext.Provider value={{ items, seenThrough, hasUnread, latestId, liveEvent, loading, marking,
    historyLoaded, hasOlder: olderCursor !== null, error, loadHistory, markRead, markOneRead }}>{children}</LiveNotificationsContext.Provider>;
}

export function useLiveNotifications() {
  return useContext(LiveNotificationsContext);
}

export function NotificationList({ feed, onNavigate }: { feed: LiveFeed; onNavigate: () => void }) {
  const router = useRouter();
  const sentinel = useRef<HTMLDivElement>(null);
  const loadOlder = useRef(feed.loadHistory);

  useEffect(() => { loadOlder.current = feed.loadHistory; }, [feed.loadHistory]);
  useEffect(() => {
    const target = sentinel.current;
    if (!target || !feed.hasOlder || feed.loading || feed.error) return;
    const root = target.closest(".notification-feed");
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) void loadOlder.current(true);
    }, { root, rootMargin: "160px 0px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [feed.hasOlder, feed.loading, feed.error, feed.items.length]);

  return (
    <div className="drawer-body notification-feed">
      {feed.hasUnread && (
        <button type="button" className="outline-button mb-3 w-full" disabled={feed.marking} onClick={() => void feed.markRead()}>
          Mark all as read
        </button>
      )}
      {feed.error && <p role="alert" className="mb-3 text-sm text-(--error)">{feed.error}</p>}
      {feed.items.length ? (
        <ul className="notification-list">
          {feed.items.map((event) => (
            <li key={event.id} data-unread={(event.id > feed.seenThrough && !event.isRead) || undefined}>
              <Link href={{ pathname: "/workspace", query: { date: event.workDate, employee: event.employeeId } }}
                prefetch={false} onClick={async (click) => {
                  if (click.button !== 0 || click.metaKey || click.ctrlKey || click.shiftKey || click.altKey) return;
                  click.preventDefault();
                  if (event.id > feed.seenThrough && !event.isRead) await feed.markOneRead(event.id);
                  onNavigate();
                  const query = new URLSearchParams({ date: event.workDate, employee: event.employeeId, view: crypto.randomUUID() });
                  router.push(`/workspace?${query}`);
                }}>
                <span className="notification-title">
                  <span aria-hidden="true" className="attendance-dot" data-status={notificationStatus(event)} />
                  {event.kind === "reviewed" ? `Marked ${statusLabels[event.status].toLowerCase()}`
                    : event.status === "absent" ? "Absence reported"
                      : event.kind === "edited" ? "Attendance updated" : "Attendance submitted"}
                </span>
                {event.actorName && <span className="text-xs font-medium text-(--ink-muted)">By {event.actorName}</span>}
                {event.kind !== "reviewed" && (
                  <span className="text-xs font-medium text-(--ink-muted)">
                    {event.status === "absent" ? "Confirmed automatically" : statusLabels[notificationStatus(event)]}
                  </span>
                )}
                <time dateTime={event.workDate} className="text-sm text-(--ink-muted)">{formatCalendarDate(event.workDate)}</time>
                {event.id > feed.seenThrough && !event.isRead && <span className="sr-only">Unread</span>}
              </Link>
              <DualTimestamp label="Event time" instant={event.createdAt} />
            </li>
          ))}
        </ul>
      ) : feed.historyLoaded ? <p className="text-sm text-(--ink-muted)">No notifications yet.</p> : null}
      {feed.loading && <p role="status" className="mt-3 text-sm text-(--ink-muted)">Loading notifications…</p>}
      {feed.hasOlder && <div ref={sentinel} aria-hidden="true" className="h-px" />}
      {!feed.loading && feed.error && (
        <button type="button" className="outline-button" onClick={() => void feed.loadHistory(feed.historyLoaded)}>Try again</button>
      )}
    </div>
  );
}
