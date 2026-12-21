"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Images, LoaderCircle, X } from "lucide-react";
import type { ChatMessage, ChatPage } from "../../../lib/chat";
import { CachedChatImage, type ChatCacheScope } from "./cached-chat-image";

type PhotoDialogProps = {
  message: ChatMessage;
  cacheScope: ChatCacheScope;
  onClose: () => void;
  loadPage: (before?: number, after?: number) => Promise<ChatPage>;
  formatTime: (stamp: number) => string;
  formatTooltip: (stamp: number) => string;
};

function mergePhotos(current: ChatMessage[], incoming: ChatMessage[]) {
  return Array.from(new Map([...current, ...incoming]
    .filter((item) => item.attachment && item.expiresAt > Date.now())
    .map((item) => [item.id, item])).values()).sort((a, b) => b.id - a.id);
}

export function ChatPhotoDialog({ message, cacheScope, onClose, loadPage, formatTime, formatTooltip }: PhotoDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const selectedThumb = useRef<HTMLButtonElement>(null);
  const [photos, setPhotos] = useState<ChatMessage[]>([message]);
  const [selectedId, setSelectedId] = useState(message.id);
  const [olderMore, setOlderMore] = useState(true);
  const [newerMore, setNewerMore] = useState(true);
  const [loading, setLoading] = useState<"older" | "newer" | "initial" | null>(null);
  const [error, setError] = useState("");
  const active = useRef(true);
  const busy = useRef(false);

  useEffect(() => {
    active.current = true;
    const node = dialog.current;
    if (node && !node.open) node.showModal();
    return () => { active.current = false; };
  }, []);

  useEffect(() => {
    let canceled = false;
    const start = async () => {
      busy.current = true;
      setLoading("initial");
      try {
        const [older, newer] = await Promise.all([
          loadPage(message.id),
          loadPage(undefined, message.id),
        ]);
        if (canceled) return;
        setPhotos(mergePhotos([message], [...older.items, ...newer.items]));
        setOlderMore(older.hasMore);
        setNewerMore(newer.hasMore);
      } catch {
        if (!canceled) setError("Unable to load nearby images. Use the arrows to retry.");
      } finally {
        if (!canceled) {
          busy.current = false;
          setLoading(null);
        }
      }
    };
    const frame = requestAnimationFrame(() => { void start(); });
    return () => { canceled = true; cancelAnimationFrame(frame); };
  }, [message, loadPage]);

  const loadDirection = useCallback(async (direction: "older" | "newer", move = false) => {
    if (busy.current) return;
    const boundary = direction === "older" ? photos[photos.length - 1]?.id : photos[0]?.id;
    if (boundary === undefined || (direction === "older" ? !olderMore : !newerMore)) return;
    busy.current = true;
    setLoading(direction);
    setError("");
    try {
      const page = await (direction === "older" ? loadPage(boundary) : loadPage(undefined, boundary));
      if (!active.current) return;
      const items = page.items.filter((item) => item.attachment && item.expiresAt > Date.now());
      setPhotos((current) => mergePhotos(current, items));
      if (direction === "older") setOlderMore(page.hasMore);
      else setNewerMore(page.hasMore);
      if (move && items.length) setSelectedId(items[0].id);
    } catch {
      if (active.current) setError("Unable to load more images. Try again.");
    } finally {
      busy.current = false;
      if (active.current) setLoading(null);
    }
  }, [photos, olderMore, newerMore, loadPage]);

  const index = photos.findIndex((item) => item.id === selectedId);
  const selected = photos[index] ?? message;
  const hasNewer = index > 0 || newerMore;
  const hasOlder = index >= 0 && index < photos.length - 1 || olderMore;
  const move = useCallback((direction: "older" | "newer") => {
    if (direction === "older" ? index + 1 < photos.length : index > 0) {
      setSelectedId(photos[index + (direction === "older" ? 1 : -1)].id);
    } else void loadDirection(direction, true);
  }, [index, photos, loadDirection]);

  useEffect(() => {
    const element = selectedThumb.current;
    const container = strip.current;
    if (!element || !container) return;
    const left = element.getBoundingClientRect().left - container.getBoundingClientRect().left;
    container.scrollLeft += left + element.clientWidth / 2 - container.clientWidth / 2;
  }, [selectedId, photos]);

  return (
    <dialog ref={dialog} onClose={onClose} aria-label="Shared images viewer"
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft" && hasNewer) { event.preventDefault(); move("newer"); }
        if (event.key === "ArrowRight" && hasOlder) { event.preventDefault(); move("older"); }
      }}
      className="m-auto w-[calc(100%_-_1rem)] max-w-5xl overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] shadow-2xl backdrop:bg-black/80 sm:w-[95vw]">
      <div className="flex max-h-[96dvh] flex-col">
        <header className="flex min-h-12 items-center justify-between gap-3 border-b border-[var(--line)] px-4 py-2 sm:px-5">
          <div className="flex min-w-0 items-center gap-2">
            <Images size={20} className="shrink-0 text-[var(--accent)]" />
            <h2 className="truncate text-sm font-semibold">Shared images</h2>
          </div>
          <button type="button" onClick={() => dialog.current?.close()} autoFocus
            className="rounded-xl p-2 hover:bg-[var(--page)] focus-visible:outline-[var(--focus)]" aria-label="Close photo viewer"><X size={21}/></button>
        </header>
        <div className="relative flex min-h-0 flex-1 items-center justify-center bg-[var(--page)]">
          <div className="grid h-[min(55dvh,32rem)] w-full place-items-center overflow-hidden px-9 sm:h-[min(65dvh,42rem)] sm:px-14">
            <CachedChatImage key={selected.id} scope={cacheScope} message={selected}
              alt={`Photo shared by ${selected.senderName}`} title={formatTooltip(selected.createdAt)}
              className="max-h-full max-w-full rounded-md object-contain" />
          </div>
          <button type="button" onClick={() => move("newer")} disabled={!hasNewer || Boolean(loading)}
            className="absolute left-2 grid h-10 w-10 place-items-center rounded-full border border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] shadow-sm hover:bg-[var(--accent-soft)] disabled:opacity-30 sm:left-4"
            aria-label="Previous image (newer)" title="Newer image"><ChevronLeft size={24}/></button>
          <button type="button" onClick={() => move("older")} disabled={!hasOlder || Boolean(loading)}
            className="absolute right-2 grid h-10 w-10 place-items-center rounded-full border border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] shadow-sm hover:bg-[var(--accent-soft)] disabled:opacity-30 sm:right-4"
            aria-label="Next image (older)" title="Older image"><ChevronRight size={24}/></button>
        </div>
        <div className="flex items-center justify-between gap-2 px-4 py-3 text-xs sm:px-5 sm:text-sm">
          <p className="min-w-0 truncate"><span className="font-semibold">{selected.senderName}</span> · {formatTime(selected.createdAt)} PHT</p>
          {loading && <span role="status" className="flex shrink-0 items-center gap-1 text-[var(--ink-muted)]"><LoaderCircle size={14} className="motion-safe:animate-spin"/> Loading</span>}
        </div>
        {error && <p role="alert" className="px-4 pb-2 text-xs text-[var(--error)]">{error}</p>}
        <div ref={strip} className="relative flex min-h-0 items-center gap-2 overflow-x-auto border-t border-[var(--line)] px-3 py-3"
          aria-label="Shared image thumbnails">
          {newerMore && <button type="button" disabled={Boolean(loading)} onClick={() => void loadDirection("newer")}
            className="flex h-16 w-16 shrink-0 flex-col items-center justify-center rounded-lg border border-[var(--line)] text-xs text-[var(--accent)] disabled:opacity-50"><ChevronLeft size={16}/> Newer</button>}
          {photos.map((photo) => (
            <button key={photo.id} type="button" ref={photo.id === selected.id ? selectedThumb : undefined}
              onClick={() => setSelectedId(photo.id)} aria-pressed={selected.id === photo.id}
              aria-label={`View image by ${photo.senderName}, ${formatTime(photo.createdAt)}`}
              className={`h-16 w-16 shrink-0 overflow-hidden rounded-lg border-2 bg-[var(--page)] ${selected.id === photo.id ? "border-[var(--accent)]" : "border-transparent hover:border-[var(--line)]"}`}>
              <CachedChatImage scope={cacheScope} message={photo} alt="" className="h-full w-full object-cover" />
            </button>
          ))}
          {olderMore && <button type="button" disabled={Boolean(loading)} onClick={() => void loadDirection("older")}
            className="flex h-16 w-16 shrink-0 flex-col items-center justify-center rounded-lg border border-[var(--line)] text-xs text-[var(--accent)] disabled:opacity-50"><ChevronRight size={16}/> Older</button>}
        </div>
      </div>
    </dialog>
  );
}
