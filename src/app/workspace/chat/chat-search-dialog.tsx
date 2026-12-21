"use client";

import { useEffect, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { CHAT_MAX_SEARCH_LENGTH, type ChatMessage, type ChatPage } from "../../../lib/chat";

type SearchResult = {
  term: string;
  revision: number;
  items: ChatMessage[];
  hasMore: boolean;
  cursor?: number;
  error?: string;
};

function Match({ text, term }: { text: string; term: string }) {
  if (!term) return text;
  const pattern = new RegExp(`(${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "giu");
  return text.split(pattern).map((part, index) => index % 2
    ? <mark key={index} className="rounded-sm bg-amber-200 text-amber-950">{part}</mark>
    : part);
}

export function ChatSearchDialog({
  close,
  searchPage,
  revision,
  now,
  loadedMessages,
  jumpTo,
  formatTime,
  formatTooltip,
}: {
  close: () => void;
  searchPage: (term: string, before?: number) => Promise<ChatPage>;
  revision: number;
  now: number;
  loadedMessages: ChatMessage[];
  jumpTo: (id: number) => void;
  formatTime: (stamp: number) => string;
  formatTooltip: (stamp: number) => string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState("");
  const [result, setResult] = useState<SearchResult | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [retry, setRetry] = useState(0);
  const request = useRef(0);
  const term = value.trim();
  const current = result?.term === term && result.revision === revision ? result : null;
  const matches = current?.items.filter((message) => message.expiresAt > now) ?? [];
  const loaded = new Set(loadedMessages.map((message) => message.id));

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    input.current?.focus();
  }, []);

  useEffect(() => {
    const id = ++request.current;
    if (!term) return;
    const timer = window.setTimeout(async () => {
      try {
        const page = await searchPage(term);
        if (id === request.current) setResult({
          term, revision, items: page.items, hasMore: page.hasMore,
          cursor: page.items.at(-1)?.id,
        });
      } catch {
        if (id === request.current) setResult({
          term, revision, items: [], hasMore: false, error: "Unable to search messages. Please try again.",
        });
      } finally {
        if (id === request.current) setLoadingMore(false);
      }
    }, 250);
    return () => {
      window.clearTimeout(timer);
      request.current = id + 1;
    };
  }, [revision, retry, searchPage, term]);

  const loadMore = async () => {
    if (!current?.cursor || loadingMore) return;
    const id = request.current;
    setLoadingMore(true);
    try {
      const page = await searchPage(term, current.cursor);
      if (id !== request.current) return;
      setResult({
        term, revision,
        items: Array.from(new Map([...current.items, ...page.items].map((message) => [message.id, message])).values()),
        cursor: page.items.at(-1)?.id,
        hasMore: page.hasMore,
      });
    } catch {
      if (id === request.current) setResult({ ...current, error: "Unable to load more matches. Please try again." });
    } finally {
      if (id === request.current) setLoadingMore(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      onClose={close}
      aria-labelledby="chat-search-title"
      className="m-auto w-[calc(100%-1rem)] max-w-xl overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] shadow-xl backdrop:bg-black/50 sm:w-full"
    >
      <div className="flex max-h-[85dvh] min-h-[280px] flex-col">
        <header className="flex items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-3 sm:px-6">
          <h2 id="chat-search-title" className="text-lg font-bold">Search messages</h2>
          <button type="button" aria-label="Close search" onClick={() => dialog.current?.close()} className="rounded-xl p-2 hover:bg-[var(--page)]">
            <X size={21} />
          </button>
        </header>
        <div className="px-4 py-4 sm:px-6">
          <div className="flex items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--page)] px-3 focus-within:ring-2 focus-within:ring-[var(--focus)]">
            <Search size={19} aria-hidden="true" className="shrink-0 text-[var(--ink-muted)]" />
            <input
              ref={input}
              type="search"
              value={value}
              onChange={(event) => setValue(event.target.value)}
              aria-label="Search conversation"
              placeholder="Search in this conversation…"
              maxLength={CHAT_MAX_SEARCH_LENGTH}
              className="min-w-0 flex-1 bg-transparent py-3 text-base outline-none sm:text-sm [&::-webkit-search-cancel-button]:hidden"
            />
            {value && <button type="button" className="rounded-lg p-2 text-[var(--ink-muted)] hover:bg-[var(--surface)]" aria-label="Clear search" onClick={() => { setValue(""); input.current?.focus(); }}><X size={18} /></button>}
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-5 sm:px-6" aria-busy={Boolean(term && (!current || loadingMore))}>
          {!term && <p className="py-9 text-center text-sm text-[var(--ink-muted)]">Enter words to find messages in this conversation.</p>}
          {term && !current && <p role="status" className="py-9 text-center text-sm text-[var(--ink-muted)]">Searching…</p>}
          {term && current && !matches.length && !current.error && <p role="status" className="py-9 text-center text-sm text-[var(--ink-muted)]">No matching messages.</p>}
          {matches.length > 0 && <ul className="space-y-2" aria-label="Search results">
            {matches.map((message) => (
              <li key={message.id} className="rounded-xl border border-[var(--line)] bg-[var(--page)] px-3 py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <p className="break-words text-sm font-semibold">{message.senderName}</p>
                  <time dateTime={new Date(message.createdAt).toISOString()} title={formatTooltip(message.createdAt)} className="text-xs text-[var(--ink-muted)]">{formatTime(message.createdAt)} PHT</time>
                </div>
                <p className="mt-2 whitespace-pre-wrap break-words text-sm"><Match text={message.text ?? ""} term={term} /></p>
                {loaded.has(message.id) && <button type="button" className="mt-2 rounded-md text-xs font-semibold text-[var(--accent)] hover:underline focus-visible:outline-[var(--focus)]" onClick={() => jumpTo(message.id)}>Jump to message</button>}
              </li>
            ))}
          </ul>}
          {current?.error && <div role="alert" className="my-3 text-center text-sm text-[var(--error)]">{current.error} {!current.hasMore && <button type="button" onClick={() => { setResult(null); setRetry((count) => count + 1); }} className="ml-1 rounded-md font-semibold text-[var(--accent)] hover:underline">Retry</button>}</div>}
          {current?.hasMore && current.cursor && <button type="button" disabled={loadingMore} onClick={() => void loadMore()} className="mt-4 w-full rounded-xl border border-[var(--line)] px-4 py-3 text-sm font-semibold text-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-40">{loadingMore ? "Loading…" : "Load more matches"}</button>}
        </div>
      </div>
    </dialog>
  );
}
