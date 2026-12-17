import { useRef, useState } from "react";
import type { FormEvent, RefObject } from "react";
import { isNewPassword, maxPasswordLength, minNewPasswordLength } from "../lib/account";

const saveError = "Unable to save your password. Try again.";

export function ChangePasswordDialog({ dialogRef, onChanged }: {
  dialogRef: RefObject<HTMLDialogElement | null>;
  onChanged: () => void;
}) {
  const form = useRef<HTMLFormElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function savePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const fields = new FormData(event.currentTarget);
    const currentPassword = fields.get("currentPassword");
    const newPassword = fields.get("newPassword");
    const confirmPassword = fields.get("confirmPassword");
    if (!isNewPassword(newPassword)) {
      setError(`Enter a new password with at least ${minNewPasswordLength} characters.`);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("The new password and confirmation must match.");
      return;
    }

    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/auth/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
      });
      if (!response.ok) {
        const result = await response.json() as { error?: string };
        setError(result.error ?? saveError);
        return;
      }

      dialogRef.current?.close();
      onChanged();
    } catch {
      setError(saveError);
    } finally {
      setPending(false);
    }
  }

  return (
    <dialog id="change-password-dialog" ref={dialogRef} className="account-editor" aria-labelledby="change-password-title"
      onCancel={(event) => { if (pending) event.preventDefault(); }}
      onClose={() => { form.current?.reset(); setError(""); }}>
      <form ref={form} className="grid gap-4" action="/api/auth/password" method="post" onSubmit={savePassword}>
        <h2 id="change-password-title" className="text-2xl font-semibold tracking-tight">Change password</h2>
        <div className="form-field">
          <label htmlFor="current-password">Current password</label>
          <input id="current-password" name="currentPassword" type="password" autoComplete="current-password"
            maxLength={maxPasswordLength} required readOnly={pending} />
        </div>
        <div className="form-field">
          <label htmlFor="new-password">New password</label>
          <input id="new-password" name="newPassword" type="password" autoComplete="new-password"
            minLength={minNewPasswordLength} maxLength={maxPasswordLength} required readOnly={pending}
            aria-describedby="new-password-help" />
          <p id="new-password-help" className="text-xs font-normal text-(--ink-muted)">Minimum {minNewPasswordLength} characters.</p>
        </div>
        <div className="form-field">
          <label htmlFor="confirm-password">Confirm password</label>
          <input id="confirm-password" name="confirmPassword" type="password" autoComplete="new-password"
            maxLength={maxPasswordLength} required readOnly={pending} />
        </div>
        {error && <p role="alert" className="text-sm text-(--error)">{error}</p>}
        <div className="mt-2 flex flex-wrap justify-end gap-2">
          <button type="button" className="outline-button" disabled={pending} onClick={() => dialogRef.current?.close()}>Cancel</button>
          <button type="submit" className="primary-button" disabled={pending}>{pending ? "Saving…" : "Save password"}</button>
        </div>
      </form>
    </dialog>
  );
}
