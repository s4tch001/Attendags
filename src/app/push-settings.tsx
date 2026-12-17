"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

const preference = "attendags-push-enabled-v2";
const preferenceChanged = "attendags-push-preference-changed";
const fallbackPreferences = new Map<string, boolean>();

function enabled(accountId: string) {
  try { return localStorage.getItem(`${preference}:${accountId}`) === "on"; } catch { return fallbackPreferences.get(accountId) ?? false; }
}

function watchPreference(accountId: string, update: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.key === `${preference}:${accountId}` || event.key === null) update();
  }
  window.addEventListener("storage", onStorage);
  window.addEventListener(preferenceChanged, update);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(preferenceChanged, update);
  };
}

const enabledByDefault = () => false;

async function registration() {
  return navigator.serviceWorker.register("/push-sw.js");
}

async function subscribe(prompt: boolean) {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return "Unsupported on this device. On iPhone, add Attendags to Home Screen first.";
  const permission = Notification.permission === "default" && prompt ? await Notification.requestPermission() : Notification.permission;
  if (permission !== "granted") return permission === "denied" ? "Notifications are blocked in browser settings." : "Enable notifications to grant permission.";
  const response = await fetch("/api/push");
  if (!response.ok) throw new Error("Unable to configure push.");
  const { publicKey } = await response.json() as { publicKey: string };
  const bytes = Uint8Array.from(atob(publicKey.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
  const reg = await registration();
  await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription() ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
  const saved = await fetch("/api/push", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sub) });
  if (!saved.ok) throw new Error("Unable to register this device.");
  return "Notifications enabled on this device.";
}

export async function removeDevicePush() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
  const reg = await navigator.serviceWorker.getRegistration("/push-sw.js");
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  const response = await fetch("/api/push", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sub) });
  if (!response.ok) throw new Error("Unable to remove device.");
  await sub.unsubscribe();
}

export function PushSettings({ accountId, onGuide }: { accountId: string; onGuide: () => void }) {
  const on = useSyncExternalStore(update => watchPreference(accountId, update), () => enabled(accountId), enabledByDefault);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (enabled(accountId)) void subscribe(false).then(setNotice).catch(() => setNotice("Toggle notifications off and on to retry."));
    else void removeDevicePush().catch(() => setNotice("Unable to remove device notifications."));
  }, [accountId]);

  async function change(value: boolean) {
    fallbackPreferences.set(accountId, value);
    try { localStorage.setItem(`${preference}:${accountId}`, value ? "on" : "off"); } catch { /* Storage unavailable */ }
    window.dispatchEvent(new Event(preferenceChanged));
    setBusy(true);
    try {
      if (value) {
        const message = await subscribe(true);
        setNotice(message);
        if (message !== "Notifications enabled on this device.") {
          fallbackPreferences.set(accountId, false);
          try { localStorage.setItem(`${preference}:${accountId}`, "off"); } catch { /* Storage unavailable */ }
          window.dispatchEvent(new Event(preferenceChanged));
        }
      }
      else {
        await removeDevicePush();
        setNotice("Notifications disabled on this device.");
      }
    } catch { setNotice("Unable to update notifications. Please try again."); }
    finally { setBusy(false); }
  }

  return <div className="mb-4">
    <div className="flex flex-wrap items-center gap-x-3">
    <label className="flex min-h-11 items-center gap-3 text-sm font-semibold">
      <input type="checkbox" checked={on} disabled={busy} onChange={e => void change(e.target.checked)} />
      Push notifications
    </label>
    <button type="button" className="min-h-11 text-sm text-(--accent) underline" onClick={onGuide} aria-haspopup="dialog">
      Guide
    </button>
    </div>
    <p role="status" className="text-xs text-(--ink-muted)">{notice}</p>
  </div>;
}
