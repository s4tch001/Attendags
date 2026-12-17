"use client";

import { useSyncExternalStore } from "react";

const minute = 60_000;

function currentMinute() {
  return Math.floor(Date.now() / minute) * minute;
}

function subscribeToClock(onChange: () => void) {
  let timer: ReturnType<typeof setTimeout>;

  function schedule() {
    clearTimeout(timer);
    if (document.hidden) return;

    timer = setTimeout(() => {
      onChange();
      schedule();
    }, minute - Date.now() % minute);
  }

  function onVisibilityChange() {
    if (!document.hidden) onChange();
    schedule();
  }

  schedule();
  document.addEventListener("visibilitychange", onVisibilityChange);
  return () => {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", onVisibilityChange);
  };
}

export function useWorkspaceTime(initialTime: number) {
  return useSyncExternalStore(subscribeToClock, currentMinute, () => Math.floor(initialTime / minute) * minute);
}
