"use client";

import { useRef, useState } from "react";
import type { FormEvent } from "react";
import {
  deleteAllConfirmation,
  type AdminDataKind,
  type AdminDataPage,
} from "../../../lib/admin-data";
import { statusLabels } from "../../../lib/attendance";

type DeleteAction = { all: true } | { all: false; keys: string[] };

const labels = { attendance: "Attendance", notifications: "Notifications", activity: "Activity logs" };

async function fetchPage(kind: AdminDataKind, cursor: string | null) {
  const query = new URLSearchParams({ kind });
  if (cursor !== null) query.set("cursor", cursor);
  const response = await fetch(`/api/admin/data?${query}`);
  if (!response.ok) throw new Error("Unable to load records. Try again.");
  return await response.json() as AdminDataPage;
}

export function DataPanel({ initial }: { initial: AdminDataPage }) {
  const [kind, setKind] = useState<AdminDataKind>("attendance");
  const [page, setPage] = useState(initial);
  const [history, setHistory] = useState<(string | null)[]>([null]);
  const [selected, setSelected] = useState<string[]>([]);
  const [action, setAction] = useState<DeleteAction | null>(null);
  const [phrase, setPhrase] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const dialogTitle = useRef<HTMLHeadingElement>(null);
  const allSelected = page.rows.length > 0 && selected.length === page.rows.length;

  function replacePage(nextKind: AdminDataKind, nextHistory: (string | null)[], nextPage: AdminDataPage) {
    setKind(nextKind);
    setHistory(nextHistory);
    setPage(nextPage);
    setSelected([]);
  }

  async function navigate(nextKind: AdminDataKind, nextHistory: (string | null)[]) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      replacePage(nextKind, nextHistory, await fetchPage(nextKind, nextHistory.at(-1) ?? null));
    } catch {
      setError("Unable to load records. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function confirm(next: DeleteAction) {
    setAction(next);
    setError("");
    setNotice("");
    setPhrase("");
    dialog.current?.showModal();
    dialogTitle.current?.focus();
  }

  async function deleteRecords(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !action || (action.all && phrase !== deleteAllConfirmation)) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/data", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action.all ? { kind: "all", confirmation: phrase } : { kind, keys: action.keys }),
      });
      if (!response.ok) throw new Error("Delete request failed.");
      const result = await response.json() as { deleted?: number };
      dialog.current?.close();
      setSelected([]);
      setNotice(action.all ? "All attendance, payment, notification, and activity records deleted."
        : result.deleted ? `Deleted ${result.deleted} ${result.deleted === 1 ? "record" : "records"}.` : "Those records were already removed.");
      if (action.all) {
        replacePage(kind, [null], { rows: [], next: null });
        return;
      }
      setPage(current => ({ ...current, rows: current.rows.filter(row => !action.keys.includes(row.key)) }));
      try {
        const refreshed = await fetchPage(kind, history.at(-1) ?? null);
        if (refreshed.rows.length || history.length === 1) {
          replacePage(kind, history, refreshed);
        } else {
          replacePage(kind, [null], await fetchPage(kind, null));
        }
      } catch {
        setError("Deletion completed, but the page could not refresh.");
      }
    } catch {
      setError("Unable to delete records. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="account-card grid gap-4" aria-label="Data management" aria-busy={busy}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Data type">
          {(Object.keys(labels) as AdminDataKind[]).map(entry => (
            <button key={entry} type="button" className={entry === kind ? "primary-button" : "outline-button"}
              aria-pressed={entry === kind} disabled={busy} onClick={() => { if (entry !== kind) void navigate(entry, [null]); }}>
              {labels[entry]}
            </button>
          ))}
        </div>
        <button type="button" className="danger-button" disabled={busy} onClick={() => confirm({ all: true })}>Delete all data</button>
      </div>
      <p className="text-sm text-(--ink-muted)">Manage attendance and payment records, notifications, and activity logs. User accounts are preserved.</p>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-(--line) pb-3">
        <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
          <input type="checkbox" className="size-4 accent-(--accent)" checked={allSelected} disabled={busy || !page.rows.length}
            ref={input => { if (input) input.indeterminate = selected.length > 0 && !allSelected; }}
            onChange={event => setSelected(event.target.checked ? page.rows.map(row => row.key) : [])} />
          Select this page
        </label>
        <button type="button" className="outline-button text-(--error)" disabled={busy || !selected.length}
          onClick={() => confirm({ all: false, keys: selected })}>Delete selected{selected.length > 0 && ` (${selected.length})`}</button>
      </div>
      {page.rows.length ? (
        <ul className="divide-y divide-(--line)" aria-label={labels[kind]}>
          {page.rows.map(row => (
            <li key={row.key} className="flex items-center gap-3 py-3">
              <input type="checkbox" className="size-4 shrink-0 accent-(--accent)"
                aria-label={`Select ${row.person}, ${row.workDate}, ${row.detail}, ${row.status ? statusLabels[row.status] : ""}`}
                checked={selected.includes(row.key)} disabled={busy}
                onChange={event => {
                  const checked = event.target.checked;
                  setSelected(current => checked ? [...current, row.key] : current.filter(key => key !== row.key));
                }} />
              <div className="min-w-0 flex-1 wrap-anywhere">
                <p className="font-semibold">{row.person} <span className="text-sm font-normal text-(--ink-muted)">· {row.workDate}</span></p>
                <p className="text-sm text-(--ink-muted)">{row.detail}{row.status && ` · ${statusLabels[row.status]}`}</p>
              </div>
              <button type="button" className="outline-button text-(--error)" disabled={busy}
                aria-label={`Delete ${row.person}, ${row.workDate}, ${row.detail}, ${row.status ? statusLabels[row.status] : ""}`}
                onClick={() => confirm({ all: false, keys: [row.key] })}>Delete</button>
            </li>
          ))}
        </ul>
      ) : <p className="py-5 text-center text-sm text-(--ink-muted)">No {kind === "attendance" ? "attendance records" : "notifications"} found.</p>}
      <nav className="flex flex-wrap items-center justify-between gap-2 border-t border-(--line) pt-3" aria-label="Pagination">
        <button type="button" className="outline-button" disabled={busy || history.length <= 1}
          onClick={() => void navigate(kind, history.slice(0, -1))}>Previous</button>
        <span className="text-sm text-(--ink-muted)" aria-live="polite">Page {history.length}</span>
        <button type="button" className="outline-button" disabled={busy || page.next === null}
          onClick={() => { if (page.next) void navigate(kind, [...history, page.next]); }}>Next</button>
      </nav>
      {notice && <p className="text-sm text-(--ink-muted)" role="status">{notice}</p>}
      {error && action === null && <p className="text-sm text-(--error)" role="alert">{error}</p>}

      <dialog ref={dialog} className="account-editor" aria-labelledby="data-delete-title"
        onClose={() => setAction(null)} onCancel={event => { if (busy) event.preventDefault(); }}>
        <form className="grid gap-4" onSubmit={deleteRecords}>
          <h2 id="data-delete-title" ref={dialogTitle} tabIndex={-1} className="text-xl font-semibold">
            {action?.all ? "Delete all data?" : "Delete selected records?"}
          </h2>
          <p className="text-sm text-(--ink-muted)">
            {action?.all
              ? "This permanently deletes all attendance and payment records, notifications, and activity logs. Accounts are preserved."
              : `This permanently deletes ${action?.keys.length ?? 0} selected ${(action?.keys.length ?? 0) === 1 ? "record" : "records"}.${kind === "attendance" ? " Linked notifications will also be deleted." : ""}`}
          </p>
          {action?.all && <label className="form-field">
            <span>Type {deleteAllConfirmation} to confirm</span>
            <input value={phrase} onChange={event => setPhrase(event.target.value)} autoComplete="off" spellCheck={false} required />
          </label>}
          {error && <p className="text-sm text-(--error)" role="alert">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="outline-button" disabled={busy} onClick={() => dialog.current?.close()}>Cancel</button>
            <button type="submit" className="danger-button" disabled={busy || (action?.all === true && phrase !== deleteAllConfirmation)}>
              {busy ? "Deleting…" : action?.all ? "Delete all data" : "Delete records"}
            </button>
          </div>
        </form>
      </dialog>
    </section>
  );
}
