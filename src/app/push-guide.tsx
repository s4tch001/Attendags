"use client";

import { useEffect, useRef, type RefObject } from "react";
import type { AccountRole } from "../lib/account";

export function PushGuide({ accountId, role, dialogRef }: {
  accountId: string;
  role: AccountRole;
  dialogRef: RefObject<HTMLDialogElement | null>;
}) {
  const key = `attendags-push-guide-seen-v1:${accountId}`;
  const shown = useRef(false);

  useEffect(() => {
    if (role === "master" || shown.current) return;
    let seen = false;
    try { seen = localStorage.getItem(key) === "yes"; } catch { /* Storage unavailable. */ }
    if (!seen) {
      shown.current = true;
      dialogRef.current?.showModal();
    }
  }, [key, role, dialogRef]);

  if (role === "master") return null;
  const alerts = role === "employee"
    ? "Your boss marks or updates your attendance."
    : role === "boss"
      ? "An employee submits or edits attendance, including an absence reason."
      : "An employee submits or edits attendance, or the boss marks or updates attendance.";

  return (
    <dialog ref={dialogRef} className="account-editor" aria-labelledby="push-guide-title" onClose={() => {
      try { localStorage.setItem(key, "yes"); } catch { /* Storage unavailable. */ }
    }}>
      <div className="grid gap-4">
        <h2 id="push-guide-title" className="text-xl font-semibold">Push notifications guide</h2>
        <p className="text-sm">Get attendance alerts on this device when notifications are enabled.</p>
        <ol className="list-decimal space-y-2 pl-5 text-sm">
          <li>Open the hamburger menu in the header.</li>
          <li>Check Push notifications and allow the browser permission prompt.</li>
          <li>Uncheck it anytime to stop alerts on this device.</li>
        </ol>
        <p className="text-sm"><strong>What you receive</strong> · {alerts}</p>
        <p className="text-sm text-(--ink-muted)">Browser permission is required. If blocked, change the permission in your browser settings. On iPhone, add Attendags to the Home Screen first.</p>
        <button type="button" className="primary-button justify-self-end" onClick={() => dialogRef.current?.close()}>Got it</button>
      </div>
    </dialog>
  );
}
