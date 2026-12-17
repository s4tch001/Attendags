"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { roleLabels, type ManagedAccount, type ManagedRole } from "../../lib/account";

type Editor = { action: "create"; role: ManagedRole }
  | { action: "edit" | "delete"; role: ManagedRole; account: ManagedAccount };

const roles: ManagedRole[] = ["boss", "employee"];

const messages = {
  create: { button: "Create account", success: "created", method: "POST" },
  edit: { button: "Save changes", success: "updated", method: "PATCH" },
  delete: { button: "Delete account", success: "deleted", method: "DELETE" },
} as const;

type SupervisorsPage = { accounts: ManagedAccount[]; next: string | null };

export function AccountsPanel({ initialAccounts, initialSupervisors }: {
  initialAccounts: ManagedAccount[];
  initialSupervisors: SupervisorsPage;
}) {
  const [accounts, setAccounts] = useState(initialAccounts);
  const [supervisors, setSupervisors] = useState(initialSupervisors);
  const [history, setHistory] = useState<(string | null)[]>([null]);
  const [loadingSupervisors, setLoadingSupervisors] = useState(false);
  const [supervisorError, setSupervisorError] = useState("");
  const [editor, setEditor] = useState<Editor | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const fields = useRef<HTMLInputElement>(null);
  const roleActions = useRef<Partial<Record<ManagedRole, HTMLButtonElement | null>>>({});
  const completedRole = useRef<ManagedRole | null>(null);

  useEffect(() => {
    if (editor) {
      dialog.current?.showModal();
      fields.current?.focus();
    } else if (completedRole.current) {
      roleActions.current[completedRole.current]?.focus();
      completedRole.current = null;
    }
  }, [editor]);

  function openEditor(next: Editor) {
    setError("");
    setNotice("");
    setEditor(next);
  }

  async function loadSupervisors(nextHistory: (string | null)[]) {
    const cursor = nextHistory.at(-1);
    setLoadingSupervisors(true);
    setSupervisorError("");
    try {
      const response = await fetch(`/api/admin/accounts${cursor ? `?after=${encodeURIComponent(cursor)}` : ""}`);
      if (!response.ok) throw new Error();
      setSupervisors(await response.json() as SupervisorsPage);
      setHistory(nextHistory);
    } catch {
      setSupervisorError("Unable to refresh supervisors. Try loading the list again.");
    } finally {
      setLoadingSupervisors(false);
    }
  }

  async function saveAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || pending) return;

    const form = new FormData(event.currentTarget);
    const body = editor.action === "delete"
      ? { id: editor.account.id, revision: editor.account.revision, role: editor.role }
      : { name: form.get("name"), username: form.get("username"), password: form.get("password"),
        ...(editor.action === "create" ? { role: editor.role } : { id: editor.account.id, revision: editor.account.revision, role: editor.role }) };
    setPending(true);
    setError("");

    try {
      const response = await fetch("/api/admin/accounts", {
        method: messages[editor.action].method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const result = await response.json() as { account?: ManagedAccount; error?: string };
      if (!response.ok) {
        setError(result.error ?? "Unable to save changes.");
        return;
      }

      const updated = result.account;
      if (editor.role === "supervisor") {
        await loadSupervisors(editor.action === "create" ? [null] : history);
      } else setAccounts((previous) => {
        const others = previous.filter((account) => account.role !== editor.role);
        return updated ? [...others, updated] : others;
      });
      setNotice(`${roleLabels[editor.role]} account ${messages[editor.action].success}.`);
      completedRole.current = editor.role;
      dialog.current?.close();
    } catch {
      setError("Unable to save changes. Try again.");
    } finally {
      setPending(false);
    }
  }

  const current = editor && "account" in editor ? editor.account : null;

  return (
    <>
      <div className="mb-3 min-h-5 text-sm text-(--accent)" role="status">{notice}</div>
      <div className="grid gap-5 sm:grid-cols-2">
        {roles.map((role) => {
          const account = accounts.find((entry) => entry.role === role);
          return (
            <section className="account-card" key={role} aria-labelledby={`${role}-account-heading`}>
              <h2 id={`${role}-account-heading`} className="text-xl font-semibold tracking-tight">{roleLabels[role]}</h2>
              {account ? (
                <>
                  <p className="mt-3 font-semibold wrap-anywhere">{account.name}</p>
                  <p className="mt-1 text-sm text-(--ink-muted)">@{account.username}</p>
                  <div className="mt-5 flex flex-wrap gap-2">
                    <button type="button" className="outline-button" ref={(node) => { roleActions.current[role] = node; }}
                      onClick={() => openEditor({ action: "edit", role, account })}
                      aria-label={`Edit ${role} account`}>Edit</button>
                    <button type="button" className="outline-button" onClick={() => openEditor({ action: "delete", role, account })}
                      aria-label={`Delete ${role} account`}>Delete</button>
                  </div>
                </>
              ) : (
                <>
                  <p className="mt-3 text-sm text-(--ink-muted)">No active {role} account.</p>
                  <button type="button" className="primary-button mt-5" ref={(node) => { roleActions.current[role] = node; }}
                    onClick={() => openEditor({ action: "create", role })}>
                    {`Create ${role} account`}
                  </button>
                </>
              )}
            </section>
          );
        })}
      </div>

      <section className="account-card mt-5" aria-labelledby="supervisors-title" aria-busy={loadingSupervisors}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="supervisors-title" className="text-xl font-semibold tracking-tight">Supervisors</h2>
          <button type="button" className="primary-button" ref={node => { roleActions.current.supervisor = node; }}
            onClick={() => openEditor({ action: "create", role: "supervisor" })}>Create supervisor account</button>
        </div>
        <p className="mt-3 text-sm text-(--ink-muted)">Supervisors can view attendance, payments, notifications, and activity.</p>
        {supervisorError && <p className="mt-3 text-sm text-(--error)" role="alert">{supervisorError}
          <button type="button" className="ml-2 underline" onClick={() => void loadSupervisors(history)}>Retry</button>
        </p>}
        {supervisors.accounts.length ? (
          <ul className="mt-3 divide-y divide-(--line)">
            {supervisors.accounts.map(account => (
              <li key={account.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div className="min-w-0 wrap-anywhere">
                  <p className="font-semibold">{account.name}</p>
                  <p className="text-sm text-(--ink-muted)">@{account.username}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="outline-button" onClick={() => openEditor({ action: "edit", role: "supervisor", account })}
                    aria-label={`Edit ${account.name}`}>Edit</button>
                  <button type="button" className="outline-button" onClick={() => openEditor({ action: "delete", role: "supervisor", account })}
                    aria-label={`Delete ${account.name}`}>Delete</button>
                </div>
              </li>
            ))}
          </ul>
        ) : <p className="mt-3 text-sm text-(--ink-muted)">No supervisors on this page.</p>}
        {(history.length > 1 || supervisors.next) && (
          <nav aria-label="Supervisor pages" className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <button type="button" className="outline-button" disabled={loadingSupervisors || history.length === 1}
              onClick={() => void loadSupervisors(history.slice(0, -1))}>Previous</button>
            <span className="text-sm text-(--ink-muted)">Page {history.length}</span>
            <button type="button" className="outline-button" disabled={loadingSupervisors || !supervisors.next}
              onClick={() => { if (supervisors.next) void loadSupervisors([...history, supervisors.next]); }}>Next</button>
          </nav>
        )}
      </section>

      <dialog className="account-editor" ref={dialog} aria-labelledby="account-editor-title"
        onClose={() => setEditor(null)} onCancel={(event) => { if (pending) event.preventDefault(); }}>
        {editor && (
          <form className="grid gap-4" method="post" onSubmit={saveAccount}>
            <h2 id="account-editor-title" className="text-2xl font-semibold tracking-tight">
              {editor.action[0].toUpperCase() + editor.action.slice(1)} {editor.role} account
            </h2>
            {editor.action === "delete" ? (
              <p className="wrap-anywhere text-(--ink-muted)">
                {current?.name} will lose access immediately. Existing attendance records will be kept.
              </p>
            ) : (
              <>
                <label className="form-field">
                  <span>Name</span>
                  <input ref={fields} name="name" defaultValue={current?.name} maxLength={80} required />
                </label>
                <label className="form-field">
                  <span>Username</span>
                  <input name="username" defaultValue={current?.username} autoCapitalize="none" spellCheck={false}
                    pattern="[A-Za-z0-9][A-Za-z0-9._\x2D]{2,31}" minLength={3} maxLength={32} required />
                  <span className="text-xs font-normal text-(--ink-muted)">
                    Use 3–32 letters, numbers, dots, underscores, or hyphens. Start with a letter or number.
                  </span>
                </label>
                <label className="form-field">
                  <span>{editor.action === "edit" ? "New password (optional)" : "Password"}</span>
                  <input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={256}
                    required={editor.action === "create"} />
                  <span className="text-xs font-normal text-(--ink-muted)">Minimum 12 characters.</span>
                </label>
              </>
            )}
            {error && <p role="alert" className="text-sm text-(--error)">{error}</p>}
            <div className="mt-2 flex flex-wrap justify-end gap-2">
              <button type="button" className="outline-button" disabled={pending} onClick={() => dialog.current?.close()}>Cancel</button>
              <button type="submit" className={editor.action === "delete" ? "danger-button" : "primary-button"} disabled={pending}>
                {pending ? "Saving…" : messages[editor.action].button}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </>
  );
}
