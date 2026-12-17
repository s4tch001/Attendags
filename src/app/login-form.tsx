"use client";

import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import type { FormEvent } from "react";

const rememberKey = "attendags-remember-me";
const genericError = "Unable to sign in. Check your details and try again.";

function subscribeRememberPreference(onChange: () => void) {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

function getRememberPreference() {
  try {
    return localStorage.getItem(rememberKey) === "true";
  } catch {
    return false;
  }
}

function initialPreference() {
  return false;
}

export function LoginForm() {
  const router = useRouter();
  const savedPreference = useSyncExternalStore(subscribeRememberPreference, getRememberPreference, initialPreference);
  const [remembered, setRemembered] = useState<boolean | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const fields = new FormData(event.currentTarget);
    const remember = remembered ?? savedPreference;
    setPending(true);
    setError("");

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: fields.get("username"), password: fields.get("password"), remembered: remember }),
      });
      if (response.ok) {
        const successfulLogin = await response.json() as { next?: string; push?: boolean; accountId?: string };
        try { localStorage.setItem(rememberKey, String(remember)); } catch { /* Storage is optional. */ }
        router.replace(successfulLogin.next === "/admin" ? "/admin" : "/workspace");
        return;
      }
    } catch {
      // The same message is used for all sign-in failures.
    }

    setError(genericError);
    setPending(false);
  }

  return (
    <form className="mt-6 grid gap-4" action="/api/auth/login" method="post" onSubmit={signIn}>
      <label className="form-field">
        <span>Username</span>
        <input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={32} required />
      </label>
      <label className="form-field">
        <span>Password</span>
        <input type="password" name="password" autoComplete="current-password" maxLength={256} required />
      </label>
      <label className="flex items-center gap-2.5 text-sm">
        <input type="checkbox" className="size-4 accent-(--accent)" checked={remembered ?? savedPreference}
          onChange={(event) => setRemembered(event.target.checked)} />
        Remember me
      </label>
      {error && <p role="alert" className="text-sm text-(--error)">{error}</p>}
      <button type="submit" className="primary-button" disabled={pending}>{pending ? "Signing in…" : "Sign in"}</button>
    </form>
  );
}
