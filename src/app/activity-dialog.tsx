"use client";

import { Search, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { roleLabels } from "../lib/account";
import type { ActivityDelta, ActivityPage } from "../lib/activity";
import { activityChanged, realtimeReconnected } from "../lib/realtime";
import { DualTimestamp } from "./workspace/dual-timestamp";
import "./activity-dialog.css";

export function ActivityDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const request = useRef<AbortController | null>(null);
  const latestId = useRef<number | null>(null);
  const synced = useRef(0);
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [pages, setPages] = useState<ActivityPage[]>([]);
  const [selected, setSelected] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const next = pages.at(-1)?.next ?? null;

  const load = useCallback(async (search: string, before: string | null, target?: number) => {
    if (before !== null && request.current) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    if (before === null) {
      latestId.current = null;
      setPages([]);
      setSelected(0);
    }
    try {
      const parameters = new URLSearchParams({ q: search });
      if (before !== null) parameters.set("before", before);
      const response = await fetch(`/api/activity?${parameters}`, { signal: controller.signal });
      if (!response.ok) throw new Error("Unable to load activity.");
      const page = await response.json() as ActivityPage;
      if (controller.signal.aborted) return;
      if (before === null) latestId.current = page.latestId ?? 0;
      setPages(previous => before === null ? [page] : [...previous, page]);
      if (target !== undefined) {
        setSelected(target);
        requestAnimationFrame(() => scroll.current?.querySelector(`[data-log-page="${target}"]`)?.scrollIntoView({ block: "start" }));
      }
    } catch {
      if (!controller.signal.aborted) setError("Unable to load activity. Try again.");
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }, []);

  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
    const frame = requestAnimationFrame(() => void load("", null));
    return () => {
      cancelAnimationFrame(frame);
      request.current?.abort();
      request.current = null;
    };
  }, [load]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    function schedule() {
      clearTimeout(timer);
      timer = setTimeout(() => setRevision(version => version + 1), 120);
    }
    window.addEventListener(activityChanged, schedule);
    window.addEventListener(realtimeReconnected, schedule);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(activityChanged, schedule);
      window.removeEventListener(realtimeReconnected, schedule);
    };
  }, []);

  useEffect(() => {
    if (busy || latestId.current === null || synced.current === revision) return;
    const controller = new AbortController();
    let after = latestId.current;
    async function sync() {
      try {
        let more: boolean;
        do {
          const parameters = new URLSearchParams({ q: query, after: String(after) });
          const response = await fetch(`/api/activity?${parameters}`, { signal: controller.signal });
          if (!response.ok) throw new Error();
          const delta = await response.json() as ActivityDelta;
          if (controller.signal.aborted) return;
          if (delta.entries.length) setPages(previous => {
            if (!previous.length) return previous;
            const existing = new Set(previous.flatMap(page => page.entries.map(entry => entry.id)));
            const fresh = delta.entries.filter(entry => !existing.has(entry.id));
            return fresh.length ? [{ ...previous[0], entries: [...fresh.reverse(), ...previous[0].entries] }, ...previous.slice(1)] : previous;
          });
          after = delta.after;
          latestId.current = after;
          more = delta.hasMore;
        } while (more && !controller.signal.aborted);
        synced.current = revision;
      } catch { /* Retry after the next change or reconnect. */ }
    }
    void sync();
    return () => controller.abort();
  }, [busy, query, revision]);

  useEffect(() => {
    if (!next || busy || error || !scroll.current || !sentinel.current) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) void load(query, next);
    }, { root: scroll.current, rootMargin: "100px" });
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, [next, busy, error, query, load]);

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = input.trim();
    setQuery(value);
    scroll.current?.scrollTo({ top: 0 });
    void load(value, null);
  }

  function goTo(index: number) {
    if (index < pages.length) {
      setSelected(index);
      scroll.current?.querySelector(`[data-log-page="${index}"]`)?.scrollIntoView({ block: "start" });
    } else if (next) void load(query, next, index);
  }

  return (
    <dialog ref={dialog} className="account-editor activity-dialog" id="activity-dialog" onClose={onClose}
      aria-labelledby="activity-title">
      <div className="activity-header">
        <h2 id="activity-title" className="text-xl font-semibold">Activity log</h2>
        <button type="button" className="icon-button" aria-label="Close activity log" onClick={() => dialog.current?.close()}>
          <X aria-hidden="true" size={20} />
        </button>
      </div>
      <form onSubmit={search} className="activity-search">
        <label className="form-field">
          <span className="sr-only">Search activity</span>
          <input type="search" maxLength={200} placeholder="Search people, dates, notes, or actions" value={input}
            onChange={event => setInput(event.target.value)} />
        </label>
        <button className="outline-button"><Search aria-hidden="true" size={16} /> Search</button>
      </form>
      <div className="activity-scroll" ref={scroll} aria-label="Activity entries" tabIndex={0}
        onScroll={event => {
          const area = event.currentTarget;
          const height = area.scrollTop + 12;
          let current = 0;
          for (const section of area.querySelectorAll<HTMLElement>("[data-log-page]")) {
            if (section.offsetTop > height) break;
            current = Number(section.dataset.logPage);
          }
          setSelected(current);
        }}>
        {pages.map((page, index) => page.entries.length > 0 && (
          <section data-log-page={index} key={page.entries[0].id}>
            <h3 className="activity-page-title">Page {index + 1}</h3>
            <ol className="activity-list">
              {page.entries.map(entry => (
                <li key={entry.id}>
                  <p className="font-semibold">{entry.action}</p>
                  <p className="text-sm text-(--ink-muted)">{entry.actorName} · @{entry.actorUsername} · {roleLabels[entry.actorRole]}</p>
                  {entry.details && <p className="my-2 whitespace-pre-wrap text-sm">{entry.details}</p>}
                  <DualTimestamp label="Event time" instant={entry.createdAt} />
                </li>
              ))}
            </ol>
          </section>
        ))}
        {pages.length > 0 && !pages[0].entries.length && <p className="text-sm text-(--ink-muted)">No activity found.</p>}
        {busy && <p role="status" className="text-sm text-(--ink-muted)">Loading activity…</p>}
        {error && <p role="alert" className="text-sm text-(--error)">{error}</p>}
        <div ref={sentinel} aria-hidden="true" />
      </div>
      <nav aria-label="Activity pages" className="activity-pagination">
        <button type="button" className="outline-button" disabled={selected === 0 || busy} onClick={() => goTo(selected - 1)}>Previous</button>
        <span className="text-sm text-(--ink-muted)">Page {selected + 1}</span>
        <button type="button" className="outline-button" disabled={busy || (!next && selected + 1 >= pages.length)}
          onClick={() => goTo(selected + 1)}>Next</button>
        {error && <button type="button" className="outline-button" onClick={() => void load(query, next)}>Retry</button>}
      </nav>
    </dialog>
  );
}
