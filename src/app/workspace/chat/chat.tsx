"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import {
  ArrowLeft,
  Clock3,
  ImagePlus,
  Images,
  LoaderCircle,
  Search,
  X,
} from "lucide-react";
import type { ChatMessage, ChatPage, ChatPeer } from "../../../lib/chat";
import { formatChatImageAttribution, formatChatTimestamp, formatChatTooltip, type ChatRole } from "../../../lib/chat-time";
import { ChatComposer, type ChatComposerHandle, type PendingChatMessage } from "./chat-composer";
import { ChatPhotoDialog } from "./chat-photo-dialog";
import { ChatSearchDialog } from "./chat-search-dialog";
import { CachedChatImage, type ChatCacheScope } from "./cached-chat-image";
import { notificationSessionChanged } from "../../use-notification-stream";

const merge = (old: ChatMessage[], incoming: ChatMessage[]) =>
  Array.from(
    new Map([...old, ...incoming].map((item) => [item.id, item])).values(),
  ).sort((a, b) => a.id - b.id);

function presenceStatus(peer: ChatPeer, now: number) {
  if (peer.online) return "Online";
  if (!peer.lastOnlineAt) return "Offline";
  const minutes = Math.max(0, Math.floor((now - peer.lastOnlineAt) / 60_000));
  if (minutes === 0) return "Last online just now";
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  const months = Math.floor(days / 30);
  const years = Math.floor(days / 365);
  if (days === 1) return "Last online yesterday";
  const [count, unit] = years ? [years, "year"] : months ? [months, "month"] :
    days ? [days, "day"] : hours ? [hours, "hour"] : [minutes, "minute"];
  return `Last online ${count} ${unit}${count === 1 ? "" : "s"} ago`;
}

export function Chat({ accountId, role }: { accountId: string; role: ChatRole }) {
  const queryClient = useQueryClient();
  const [now, setNow] = useState(() => Date.now());
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pendingMessages, setPendingMessages] = useState<PendingChatMessage[]>([]);
  const [expandedTimes, setExpandedTimes] = useState<Set<number | string>>(() => new Set());
  const [peer, setPeer] = useState<ChatPeer | null>(null);
  const [peerSeen, setPeerSeen] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [draftEpoch, setDraftEpoch] = useState(0);
  const [gallery, setGallery] = useState(false);
  const galleryOpen = useRef(false);
  const [selected, setSelected] = useState<ChatMessage | null>(null);
  const [media, setMedia] = useState<ChatMessage[]>([]);
  const [mediaMore, setMediaMore] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [returnToSearch, setReturnToSearch] = useState(false);
  const [highlightedId, setHighlightedId] = useState<number | null>(null);
  const searchJumpAttempt = useRef(0);
  const [searchRevision, setSearchRevision] = useState(0);
  const [cacheScope, setCacheScope] = useState<ChatCacheScope>([
    "chat", accountId, "conversation", null, null, null,
  ]);
  const [jumpToId, setJumpToId] = useState<number | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const composer = useRef<ChatComposerHandle>(null);
  const initial = useRef(true);
  const loading = useRef(false);
  const oldest = useRef<number | null>(null);
  const newest = useRef<number | null>(null);
  const peerId = useRef<string | null>(null);
  const generation = useRef(0);
  const hasPeerSnapshot = useRef(false);
  const resetEpoch = useRef(0);
  const resetVersion = useRef<{ chat: number; media: number } | null>(null);

  const time = (stamp: number) => formatChatTimestamp(stamp, role);
  const tooltipTime = (stamp: number) => formatChatTooltip(stamp, role);
  const galleryMonth = (stamp: number) => new Intl.DateTimeFormat(role === "boss" ? "en-US" : "en-PH", {
    timeZone: role === "boss" ? "America/Los_Angeles" : "Asia/Manila",
    month: "long",
    year: "numeric",
  }).format(new Date(stamp));
  const resetSearch = useCallback(() => {
    searchJumpAttempt.current++;
    setSearchOpen(false);
    setReturnToSearch(false);
    setHighlightedId(null);
    setJumpToId(null);
  }, []);
  const toggleTime = (id: number | string) => {
    setExpandedTimes((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const fetchPage = useCallback(async (before?: number, onlyMedia = false, search?: string, fresh = false, after?: number) => {
    const queryKey = [
      "chat", accountId, "conversation", peerId.current,
      resetVersion.current?.chat ?? null, resetVersion.current?.media ?? null,
      search ? "search" : onlyMedia ? "media" : "history", after ? -after : before ?? null, search ?? "",
    ];
    if (fresh) await queryClient.cancelQueries({ queryKey, exact: true });
    const page = await queryClient.fetchQuery({
      queryKey,
      staleTime: fresh ? 0 : 30_000,
      gcTime: 60_000,
      queryFn: async ({ signal }): Promise<ChatPage> => {
        const params = new URLSearchParams();
        if (before) params.set("before", String(before));
        if (after) params.set("after", String(after));
        if (onlyMedia) params.set("media", "1");
        if (search) params.set("search", search);
        const response = await fetch(`/api/chat?${params}`, { cache: "no-store", signal });
        if (!response.ok) throw new Error("Unable to load the conversation.");
        return (await response.json()) as ChatPage;
      },
    });
    return { ...page, items: page.items.filter((item) => item.expiresAt > Date.now()) };
  }, [accountId, queryClient]);
  const refresh = useCallback(async () => {
    const requestGeneration = ++generation.current;
    try {
      const page = await fetchPage(undefined, false, undefined, true);
      if (requestGeneration !== generation.current) return;
      const previousVersion = resetVersion.current;
      const clearedAll =
        previousVersion !== null &&
        page.chatGeneration !== previousVersion.chat;
      const clearedMedia =
        previousVersion !== null &&
        page.mediaGeneration !== previousVersion.media;
      resetVersion.current = {
        chat: page.chatGeneration,
        media: page.mediaGeneration,
      };
      if (clearedAll || clearedMedia) {
        resetEpoch.current++;
        setDraftEpoch((current) => current + 1);
        setSelected(null);
        setMedia([]);
        setMediaMore(false);
        resetSearch();
        setPendingMessages([]);
        setExpandedTimes(new Set());
        if (clearedAll) {
          setMessages([]);
          oldest.current = null;
          newest.current = null;
        } else
          setMessages((current) =>
            current.flatMap((m) =>
              m.attachment ? (m.text ? [{ ...m, attachment: null }] : []) : [m],
            ),
          );
      }
      const changedPeer =
        hasPeerSnapshot.current && peerId.current !== (page.peer?.id ?? null);
      hasPeerSnapshot.current = true;
      peerId.current = page.peer?.id ?? null;
      if (changedPeer) {
        resetEpoch.current++;
        setDraftEpoch((current) => current + 1);
        setMessages([]);
        setMedia([]);
        setMediaMore(false);
        setSelected(null);
        resetSearch();
        setPendingMessages([]);
        setExpandedTimes(new Set());
        oldest.current = null;
        newest.current = null;
      }
      const scope: ChatCacheScope = [
        "chat", accountId, "conversation", page.peer?.id ?? null,
        page.chatGeneration, page.mediaGeneration,
      ];
      // Only cached pages belonging to the freshly verified peer and generations may be reused.
      queryClient.removeQueries({
        queryKey: ["chat", accountId, "conversation"],
        predicate: ({ queryKey }) => scope.some((value, i) => queryKey[i] !== value),
      });
      setCacheScope((current) => scope.every((value, i) => current[i] === value) ? current : scope);
      queryClient.setQueryData([...scope, "history", null, ""], page);
      setPeer(page.peer);
      setPeerSeen(page.peerSeenThrough ?? 0);
      let incoming = page.items;
      let cursorPage = page;
      while (
        !changedPeer &&
        !clearedAll &&
        newest.current &&
        cursorPage.hasMore &&
        cursorPage.items.length &&
        cursorPage.items[cursorPage.items.length - 1].id > newest.current
      ) {
        cursorPage = await fetchPage(
          cursorPage.items[cursorPage.items.length - 1].id,
        );
        if (
          requestGeneration !== generation.current ||
          (cursorPage.peer?.id ?? null) !== peerId.current ||
          cursorPage.chatGeneration !== page.chatGeneration ||
          cursorPage.mediaGeneration !== page.mediaGeneration
        )
          return;
        incoming = [...incoming, ...cursorPage.items];
      }
      if (requestGeneration !== generation.current) return;
      if (galleryOpen.current) {
        const galleryPage = await fetchPage(undefined, true, undefined, true);
        if (
          requestGeneration !== generation.current ||
          (galleryPage.peer?.id ?? null) !== peerId.current ||
          galleryPage.chatGeneration !== page.chatGeneration ||
          galleryPage.mediaGeneration !== page.mediaGeneration
        )
          return;
        setMedia((current) =>
          changedPeer || clearedAll || clearedMedia
            ? galleryPage.items
            : merge(
                current.filter((m) => m.expiresAt > Date.now()),
                galleryPage.items,
              ).reverse(),
        );
        setMediaMore(galleryPage.hasMore);
      }
      const el = scroll.current;
      const nearBottom = el
        ? el.scrollHeight - el.scrollTop - el.clientHeight < 100
        : false;
      setMessages((current) =>
        merge(
          changedPeer || clearedAll
            ? []
            : current.filter((m) => m.expiresAt > Date.now()),
          incoming,
        ),
      );
      const sentIds = new Set(incoming.filter((message) => message.senderId === accountId).map((message) => message.clientMessageId));
      setPendingMessages((current) => current.filter((message) => !sentIds.has(message.clientMessageId)));
      if (changedPeer || clearedAll) setHasMore(page.hasMore);
      if (nearBottom)
        requestAnimationFrame(() => {
          if (el) el.scrollTop = el.scrollHeight;
        });
      if (initial.current) {
        setHasMore(page.hasMore);
        initial.current = false;
        requestAnimationFrame(() => {
          if (scroll.current)
            scroll.current.scrollTop = scroll.current.scrollHeight;
        });
      }
      const latest = page.items[0];
      if (latest && page.unreadCount > 0) {
        await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "read", through: latest.id }),
        });
      }
    } catch {
      if (requestGeneration === generation.current)
        setError("Unable to load the conversation. Please try again.");
    } finally {
      if (requestGeneration === generation.current) setInitialLoading(false);
    }
  }, [accountId, fetchPage, queryClient, resetSearch]);
  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 0);
    const invalidate = () => { generation.current++; };
    const updated = () => {
      queryClient.removeQueries({
        queryKey: ["chat", accountId, "conversation"],
        predicate: ({ queryKey }) => queryKey[6] === "search",
      });
      setSearchRevision((current) => current + 1);
      void refresh();
    };
    window.addEventListener("chat:updated", updated);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("chat:updated", updated);
      invalidate();
    };
  }, [accountId, queryClient, refresh]);
  useEffect(() => {
    const sessionChanged = () => {
      generation.current++;
      resetEpoch.current++;
      setDraftEpoch((current) => current + 1);
      queryClient.removeQueries({ queryKey: ["chat", accountId, "conversation"] });
      resetSearch();
      setPendingMessages([]);
      setExpandedTimes(new Set());
      setSelected(null);
      setMessages([]);
      setMedia([]);
      setMediaMore(false);
      setHasMore(false);
      setPeer(null);
      setInitialLoading(true);
      setPeerSeen(0);
      peerId.current = null;
      hasPeerSnapshot.current = false;
      resetVersion.current = null;
      oldest.current = null;
      newest.current = null;
      initial.current = true;
      void refresh();
    };
    window.addEventListener(notificationSessionChanged, sessionChanged);
    return () => window.removeEventListener(notificationSessionChanged, sessionChanged);
  }, [accountId, queryClient, refresh, resetSearch]);
  useEffect(() => {
    const reset = (event: Event) => {
      const kind = (event as CustomEvent<"all" | "media">).detail;
      if (kind !== "all" && kind !== "media") return;
      generation.current++;
      resetEpoch.current++;
      setDraftEpoch((current) => current + 1);
      queryClient.removeQueries({ queryKey: ["chat", accountId, "conversation"] });
      resetSearch();
      setPendingMessages([]);
      setExpandedTimes(new Set());
      setSelected(null);
      setMedia([]);
      setMediaMore(false);
      setPeer(null);
      setPeerSeen(0);
      setInitialLoading(true);
      if (kind === "all") {
        setMessages([]);
        setHasMore(false);
        oldest.current = null;
        newest.current = null;
        initial.current = true;
      } else {
        setMessages((current) =>
          current.flatMap((m) =>
            m.attachment ? (m.text ? [{ ...m, attachment: null }] : []) : [m],
          ),
        );
      }
      void refresh();
    };
    window.addEventListener("chat:reset", reset);
    return () => window.removeEventListener("chat:reset", reset);
  }, [accountId, queryClient, refresh, resetSearch]);
  useEffect(() => {
    const preventFileNavigation = (event: DragEvent) => {
      if (Array.from(event.dataTransfer?.types ?? []).includes("Files"))
        event.preventDefault();
    };
    window.addEventListener("dragover", preventFileNavigation);
    window.addEventListener("drop", preventFileNavigation);
    return () => {
      window.removeEventListener("dragover", preventFileNavigation);
      window.removeEventListener("drop", preventFileNavigation);
    };
  }, []);
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now();
      setNow(now);
      setMessages((current) => current.filter((m) => m.expiresAt > now));
      setMedia((current) => current.filter((m) => m.expiresAt > now));
      setSelected((current) => current && current.expiresAt > now ? current : null);
      queryClient.removeQueries({
        queryKey: ["chat", accountId, "conversation"],
        predicate: ({ queryKey, state }) => queryKey[6] === "image"
          ? ((state.data as { expiresAt: number } | undefined)?.expiresAt ?? Infinity) <= now
          : (state.data as ChatPage | undefined)?.items.some((item) => item.expiresAt <= now) ?? false,
      });
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [accountId, queryClient]);
  useEffect(() => {
    if (gallery || jumpToId === null) return;
    const frame = requestAnimationFrame(() => {
      const target = document.getElementById(`chat-message-${jumpToId}`);
      target?.scrollIntoView({ block: "center" });
      target?.focus({ preventScroll: true });
      setJumpToId(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [gallery, jumpToId]);
  const searchPage = useCallback(async (term: string, before?: number) => {
    const epoch = resetEpoch.current;
    const page = await fetchPage(before, false, term);
    if (epoch !== resetEpoch.current) throw new Error("Conversation changed.");
    if ((page.peer?.id ?? null) !== peerId.current || page.chatGeneration !== resetVersion.current?.chat || page.mediaGeneration !== resetVersion.current?.media) {
      void refresh();
      throw new Error("Conversation changed.");
    }
    return page;
  }, [fetchPage, refresh]);
  useEffect(() => {
    oldest.current = messages[0]?.id ?? null;
    newest.current = messages[messages.length - 1]?.id ?? null;
  }, [messages]);
  const loadOlder = async () => {
    if (!hasMore || loading.current || !oldest.current) return;
    loading.current = true;
    const requestGeneration = generation.current;
    setLoadingOlder(true);
    const el = scroll.current;
    const height = el?.scrollHeight ?? 0;
    try {
      const page = await fetchPage(oldest.current);
      if (requestGeneration !== generation.current) return;
      if (
        (page.peer?.id ?? null) !== peerId.current ||
        page.chatGeneration !== resetVersion.current?.chat ||
        page.mediaGeneration !== resetVersion.current?.media
      ) {
        void refresh();
        return;
      }
      setMessages((current) => merge(current, page.items));
      setHasMore(page.hasMore);
      requestAnimationFrame(() => {
        if (el) el.scrollTop = el.scrollHeight - height;
      });
    } catch {
      setError("Unable to load older messages.");
    } finally {
      loading.current = false;
      setLoadingOlder(false);
    }
  };
  const showGallery = async (before?: number) => {
    galleryOpen.current = true;
    setGallery(true);
    setMediaLoading(true);
    const requestGeneration = generation.current;
    try {
      const page = await fetchPage(before, true);
      if (requestGeneration !== generation.current) return;
      if (
        (page.peer?.id ?? null) !== peerId.current ||
        page.chatGeneration !== resetVersion.current?.chat ||
        page.mediaGeneration !== resetVersion.current?.media
      ) {
        void refresh();
        return;
      }
      setMedia((current) =>
        before ? merge(current, page.items).reverse() : page.items,
      );
      setMediaMore(page.hasMore);
    } catch {
      setError("Unable to load shared images.");
    } finally {
      setMediaLoading(false);
    }
  };
  const closeGallery = () => {
    galleryOpen.current = false;
    setGallery(false);
  };
  const jumpToMessage = async (id: number) => {
    const attempt = ++searchJumpAttempt.current;
    const epoch = resetEpoch.current;
    if (!messages.some((message) => message.id === id && message.expiresAt > Date.now())) {
      let before = oldest.current !== null && id < oldest.current ? oldest.current : undefined;
      const incoming: ChatMessage[] = [];
      let found = false;
      let more = false;
      do {
        const page = await fetchPage(before);
        if (attempt !== searchJumpAttempt.current || epoch !== resetEpoch.current) return;
        if ((page.peer?.id ?? null) !== peerId.current || page.chatGeneration !== resetVersion.current?.chat || page.mediaGeneration !== resetVersion.current?.media) {
          void refresh();
          throw new Error("Conversation changed.");
        }
        incoming.push(...page.items);
        found = page.items.some((message) => message.id === id);
        const next = page.items.at(-1)?.id;
        more = page.hasMore;
        if (found || !more || next === undefined || next <= id) break;
        before = next;
      } while (more);
      if (!found) throw new Error("This message is no longer available.");
      setMessages((current) => merge(current, incoming));
      const oldestIncoming = incoming.at(-1)?.id;
      if (oldestIncoming !== undefined && (oldest.current === null || oldestIncoming < oldest.current)) setHasMore(more);
    }
    setSearchOpen(false);
    setReturnToSearch(true);
    closeGallery();
    setHighlightedId(id);
    setJumpToId(id);
  };
  const loadPhotoPage = useCallback(async (before?: number, after?: number) => {
    const epoch = resetEpoch.current;
    const page = await fetchPage(before, true, undefined, false, after);
    if (epoch !== resetEpoch.current ||
      (page.peer?.id ?? null) !== peerId.current ||
      page.chatGeneration !== resetVersion.current?.chat ||
      page.mediaGeneration !== resetVersion.current?.media) {
      void refresh();
      throw new Error("Conversation changed.");
    }
    return page;
  }, [fetchPage, refresh]);

  const onSent = (message: ChatMessage) => {
    if (draftEpoch !== resetEpoch.current || message.recipientId !== peerId.current || message.senderId !== accountId) return;
    setMessages((current) => merge(current, [message]));
    setPendingMessages((current) => current.filter((item) => item.clientMessageId !== message.clientMessageId));
    void queryClient.invalidateQueries({
      queryKey: ["chat", accountId, "conversation"],
      predicate: ({ queryKey }) => queryKey[6] === "search" ||
        (queryKey[6] === "media" && (queryKey[7] === null || Number(queryKey[7]) < 0)),
      refetchType: "none",
    });
    setSearchRevision((current) => current + 1);
    requestAnimationFrame(() => {
      if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
    });
  };
  const onPending = (message: PendingChatMessage) => {
    if (draftEpoch !== resetEpoch.current || message.recipientId !== peerId.current) return;
    if (messages.some((item) => item.senderId === accountId && item.clientMessageId === message.clientMessageId)) return;
    setPendingMessages((current) => [
      ...current.filter((item) => item.clientMessageId !== message.clientMessageId),
      message,
    ]);
    if (message.status === "sending") {
      requestAnimationFrame(() => {
        if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
      });
    }
  };
  const sentIds = new Set(messages.filter((item) => item.senderId === accountId).map((item) => item.clientMessageId));
  const visiblePending = pendingMessages.filter((message) => !sentIds.has(message.clientMessageId));
  const messageRows = [...messages, ...visiblePending].sort((a, b) => a.createdAt - b.createdAt);
  return (
    <div
      onDragEnter={(event) => {
        if (!Array.from(event.dataTransfer.types).includes("Files")) return;
        event.preventDefault();
        dragDepth.current++;
        setDragging(true);
      }}
      onDragOver={(event) => {
        if (Array.from(event.dataTransfer.types).includes("Files"))
          event.preventDefault();
      }}
      onDragLeave={(event) => {
        if (!Array.from(event.dataTransfer.types).includes("Files")) return;
        event.preventDefault();
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (!dragDepth.current) setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        if (!peer) {
          setError("No contact is available.");
          return;
        }
        if (galleryOpen.current) closeGallery();
        composer.current?.stageFiles(Array.from(event.dataTransfer.files));
      }}
      className="relative mx-auto flex h-[calc(100dvh-var(--app-header-height))] w-full max-w-7xl flex-col overflow-hidden bg-[var(--surface)] sm:my-4 sm:h-[calc(100dvh-var(--app-header-height)-2rem)] sm:w-[calc(100%-2rem)] sm:rounded-2xl sm:border sm:border-[var(--line)] sm:shadow-sm [@media(max-height:500px)]:my-0 [@media(max-height:500px)]:h-[calc(100dvh-var(--app-header-height))]"
    >
      {dragging && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-2 z-40 grid place-items-center rounded-2xl border-2 border-dashed border-[var(--accent)] bg-[var(--surface)]/95 p-4 text-center"
        >
          <div>
            <ImagePlus
              className="mx-auto mb-3 text-[var(--accent)]"
              size={36}
            />
            <p className="font-bold">Drop images to attach</p>
            <p className="mt-1 text-sm text-[var(--ink-muted)]">
              Select multiple images · 2 MB maximum per image
            </p>
          </div>
        </div>
      )}
      <header className="flex shrink-0 items-center gap-2 border-b border-[var(--line)] px-3 py-2 sm:gap-3 sm:px-6 sm:py-3 [@media(max-height:500px)]:py-1">
        <Link href="/workspace" prefetch={false} aria-label="Back to calendar" title="Back to calendar"
          className="flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl px-2 text-sm font-semibold text-[var(--accent)] hover:bg-[var(--accent-soft)] focus-visible:outline-[var(--focus)]">
          <ArrowLeft size={20} aria-hidden="true" />
          <span className="hidden md:inline">Calendar</span>
        </Link>
        <div className="relative grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] font-bold text-[var(--accent)]">
          {peer?.name?.slice(0, 1).toUpperCase() ?? "?"}
          <span
            className={`absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full border-2 border-[var(--surface)] ${peer?.online ? "bg-emerald-500" : "bg-gray-300"}`}
          />
        </div>
        <div className="min-w-0 flex-1 sm:flex sm:flex-wrap sm:items-baseline sm:gap-x-3">
          <h1 className="truncate text-base font-bold">
            {peer?.name ?? "Conversation"}
          </h1>
          <p className="truncate text-xs text-[var(--ink-muted)]" title={peer?.lastOnlineAt ? tooltipTime(peer.lastOnlineAt) : undefined}>
            {peer ? presenceStatus(peer, now) : initialLoading ? "Loading contact…" : "No contact available"}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setHighlightedId(null);
            setSearchOpen(true);
          }}
          disabled={!peer}
          className="rounded-xl p-2.5 text-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-40"
          aria-label="Search messages"
          title="Search messages"
        >
          <Search size={20} />
        </button>
        <button
          type="button"
          onClick={() => void showGallery()}
          disabled={!peer}
          className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold text-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-40"
          aria-label="Open shared images"
        >
          <Images size={19} />
          <span className="hidden sm:inline">Shared images</span>
        </button>
      </header>
      <div className="shrink-0 bg-[var(--accent-soft)] px-3 py-1.5 text-center text-xs text-[var(--ink-muted)]">
        Chat messages and images are kept for 3 months.
      </div>
      {returnToSearch && !searchOpen && (
        <div className="shrink-0 border-b border-[var(--line)] px-4 py-2">
          <button type="button" onClick={() => { setHighlightedId(null); setSearchOpen(true); }} className="flex items-center gap-1.5 rounded-md text-sm font-semibold text-[var(--accent)] hover:underline focus-visible:outline-[var(--focus)]">
            <ArrowLeft size={17} aria-hidden="true" /> Back to search results
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="px-4 py-2 text-sm text-[var(--error)]">
          {error}
        </p>
      )}
      {gallery ? (
        <section className="flex min-h-0 flex-1 flex-col p-3 sm:p-5 [@media(max-height:500px)]:p-2">
          <div className="mb-5 flex items-center justify-between">
            <div>
              <button
                type="button"
                onClick={closeGallery}
                className="mb-2 flex items-center gap-1 text-sm text-[var(--accent)]"
              >
                <ArrowLeft size={16} /> Back to chat
              </button>
              <h2 className="text-xl font-bold">Shared images</h2>
              <p className="text-sm text-[var(--ink-muted)]">
                Images shared in this conversation · {role === "boss" ? "Los Angeles time" : "Philippine time"}
              </p>
            </div>
            <button
              aria-label="Close shared images"
              onClick={closeGallery}
            >
              <X size={20} />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {Array.from(
              new Set(
                media.map((m) => galleryMonth(m.createdAt)),
              ),
            ).map((month) => (
              <div key={month}>
                <h3 className="mb-3 mt-5 font-semibold">{month}</h3>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                  {media
                    .filter(
                      (m) => galleryMonth(m.createdAt) === month,
                    )
                    .map(
                      (m) =>
                        m.attachment && (
                          <button
                            type="button"
                            key={m.id}
                            onClick={() => setSelected(m)}
                            title={tooltipTime(m.createdAt)}
                            className="overflow-hidden rounded-xl border border-[var(--line)] text-left"
                          >
                            <CachedChatImage
                              scope={cacheScope}
                              message={m}
                              alt={`Shared by ${m.senderName}`}
                              className="aspect-square w-full object-cover"
                            />
                            <span className="block p-2 text-xs text-[var(--ink-muted)]">
                              {formatChatImageAttribution(m.senderName, m.createdAt, role)}
                            </span>
                          </button>
                        ),
                    )}
                </div>
              </div>
            ))}
            {mediaLoading && <p role="status" className="flex items-center justify-center gap-2 py-5 text-sm text-[var(--ink-muted)]"><LoaderCircle size={18} className="motion-safe:animate-spin" /> Loading shared images…</p>}
            {!media.length && !mediaLoading && (
              <p className="py-12 text-center text-sm text-[var(--ink-muted)]">
                No shared images yet.
              </p>
            )}
            {mediaMore && !mediaLoading && (
              <button
                className="my-4 text-sm font-semibold text-[var(--accent)]"
                onClick={() =>
                  void showGallery(Math.min(...media.map((m) => m.id)))
                }
              >
                Load more
              </button>
            )}
          </div>
        </section>
      ) : (
        <>
          <div
            ref={scroll}
            onScroll={(e) => {
              if (e.currentTarget.scrollTop < 80) void loadOlder();
            }}
            className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-5 sm:px-8"
            aria-label="Messages"
          >
            {loadingOlder && (
              <p role="status" className="flex items-center justify-center gap-2 text-xs text-[var(--ink-muted)]"><LoaderCircle size={15} className="motion-safe:animate-spin" /> Loading older messages…</p>
            )}
            {initialLoading && !messages.length && <div role="status" className="grid h-full place-content-center text-center text-sm text-[var(--ink-muted)]"><LoaderCircle size={24} className="mx-auto mb-2 motion-safe:animate-spin text-[var(--accent)]" /> Loading conversation…</div>}
            {!initialLoading && !error && !messages.length && (
              <div className="grid h-full place-content-center text-center">
                <p className="font-semibold">Start the conversation</p>
                <p className="mt-1 text-sm text-[var(--ink-muted)]">
                  Send a message or share an image.
                </p>
              </div>
            )}
            {messageRows.map((m) => {
              if (!("id" in m)) {
                const expanded = expandedTimes.has(m.clientMessageId);
                return (
                  <div key={m.clientMessageId} className="flex justify-end">
                    <div className="flex min-w-0 max-w-[85%] flex-col items-end sm:max-w-[72%] lg:max-w-[65%]">
                      <button type="button" onClick={() => toggleTime(m.clientMessageId)} aria-expanded={expanded} aria-controls={`chat-time-${m.clientMessageId}`} title={tooltipTime(m.createdAt)} className="max-w-full whitespace-pre-wrap break-words rounded-2xl bg-[var(--accent)] px-4 py-2.5 text-left text-sm text-[var(--primary-ink)] focus-visible:outline-[var(--focus)]">
                        {m.text.trimEnd()}
                      </button>
                      <p className="mt-1 text-right text-xs text-[var(--ink-muted)]">
                        <time id={`chat-time-${m.clientMessageId}`} hidden={!expanded} dateTime={new Date(m.createdAt).toISOString()} title={tooltipTime(m.createdAt)}>{time(m.createdAt)} · </time>
                        {m.status === "sending" ? "Sending…" : <span className="text-[var(--error)]" title={m.error}><button type="button" onClick={() => composer.current?.retryText(m)} className="font-semibold underline">Retry</button> · Message failed</span>}
                      </p>
                    </div>
                  </div>
                );
              }
              const own = m.senderId === accountId;
              const expanded = expandedTimes.has(m.id);
              const timeId = `chat-time-${m.id}`;
              return (
                <div
                  key={m.id}
                  id={`chat-message-${m.id}`}
                  tabIndex={-1}
                  className={`flex ${own ? "justify-end" : "justify-start"}`}
                >
                  <div className={`flex min-w-0 max-w-[85%] flex-col sm:max-w-[72%] lg:max-w-[65%] ${own ? "items-end" : "items-start"}`}>
                    <div
                      title={tooltipTime(m.createdAt)}
                      className={`relative w-fit max-w-full overflow-hidden rounded-2xl ${m.attachment ? "px-4 py-2.5" : ""} ${highlightedId === m.id ? "bg-amber-200 text-amber-950 ring-2 ring-amber-400 ring-offset-2 ring-offset-[var(--surface)]" : own ? "bg-[var(--accent)] text-[var(--primary-ink)]" : "bg-[var(--page)]"}`}
                    >
                      {m.attachment ? (
                        <>
                          <button type="button" onClick={() => toggleTime(m.id)} aria-expanded={expanded} aria-controls={timeId} aria-label={expanded ? "Hide message date and time" : "Show message date and time"} className="absolute right-1 top-1 z-10 grid h-8 w-8 place-items-center rounded-full border border-[var(--line)] bg-[var(--surface)] text-[var(--accent)] shadow-sm focus-visible:outline-2 focus-visible:outline-[var(--focus)]">
                            <Clock3 size={15} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelected(m)}
                            aria-label="Open shared image"
                            title={tooltipTime(m.createdAt)}
                            className="relative block max-w-full rounded-lg focus-visible:outline-[var(--focus)]"
                          >
                            <CachedChatImage
                              scope={cacheScope}
                              message={m}
                              alt="Shared image"
                              className="my-1 max-h-[min(16rem,40dvh)] w-auto max-w-full rounded-lg object-contain"
                            />
                          </button>
                          {m.text && <p className="pointer-events-none relative whitespace-pre-wrap break-words text-sm">{m.text.trimEnd()}</p>}
                        </>
                      ) : (
                        <button type="button" onClick={() => toggleTime(m.id)} aria-expanded={expanded} aria-controls={timeId} className="block max-w-full whitespace-pre-wrap break-words px-4 py-2.5 text-left text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--focus)]">
                          {m.text?.trimEnd()}
                        </button>
                      )}
                    </div>
                    <p
                      hidden={!expanded && !own}
                      className={`mt-1 text-xs text-[var(--ink-muted)] ${own ? "text-right" : ""}`}
                    >
                      <time id={timeId} hidden={!expanded} dateTime={new Date(m.createdAt).toISOString()} title={tooltipTime(m.createdAt)}>{time(m.createdAt)}{own ? " · " : ""}</time>
                      {own ? (m.id <= peerSeen ? "Seen" : "Sent") : ""}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
      <div hidden={gallery} className="max-h-[55%] shrink-0 overflow-y-auto">
        <ChatComposer ref={composer} recipientId={peer?.id ?? null} resetKey={`${cacheScope.join(":")}:${draftEpoch}`} onSent={onSent} onPending={onPending} onError={setError} />
      </div>
      {selected && (
        <ChatPhotoDialog key={selected.id} message={selected} cacheScope={cacheScope} onClose={() => setSelected(null)} loadPage={loadPhotoPage} role={role} now={now} />
      )}
      {(searchOpen || returnToSearch) && (
        <ChatSearchDialog
          open={searchOpen}
          searchPage={searchPage}
          close={resetSearch}
          revision={searchRevision}
          now={now}
          formatTime={time}
          formatTooltip={tooltipTime}
          jumpTo={jumpToMessage}
        />
      )}
    </div>
  );
}
