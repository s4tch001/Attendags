const themeKey = "attendags-theme";
let activeThemeKey = themeKey;
const themeEvent = "attendags:theme";

type Theme = "light" | "dark";

export function themeBootstrap(accountId?: string) {
  const key = accountId ? `${themeKey}:${accountId}` : themeKey;
  return `try {
  const theme = localStorage.getItem(${JSON.stringify(key).replace(/</g, "\\u003c")});
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
} catch {}`;
}

function applyTheme(theme: string | null) {
  if (theme === "light" || theme === "dark") {
    document.documentElement.dataset.theme = theme;
  } else {
    delete document.documentElement.dataset.theme;
  }
}

export function getTheme(): Theme {
  const theme = document.documentElement.dataset.theme;
  if (theme === "light" || theme === "dark") return theme;
  return "light";
}

export function getServerTheme(): Theme {
  return "light";
}

export function subscribeToTheme(onChange: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.key === activeThemeKey || event.key === null) {
      applyTheme(event.newValue);
      onChange();
    }
  }

  window.addEventListener("storage", onStorage);
  window.addEventListener(themeEvent, onChange);

  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(themeEvent, onChange);
  };
}

export function toggleTheme() {
  const nextTheme = getTheme() === "dark" ? "light" : "dark";
  applyTheme(nextTheme);
  try {
    localStorage.setItem(activeThemeKey, nextTheme);
  } catch {
    // The theme still works for this page if browser storage is unavailable.
  }
  window.dispatchEvent(new Event(themeEvent));
}

export function setThemeAccount(accountId?: string) {
  activeThemeKey = accountId ? `${themeKey}:${accountId}` : themeKey;
  let saved: string | null = null;
  try { saved = localStorage.getItem(activeThemeKey); } catch { /* Storage is optional. */ }
  applyTheme(saved);
  window.dispatchEvent(new Event(themeEvent));
}
