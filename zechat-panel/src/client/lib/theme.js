// Light, dark, or whatever the system says. One key in this origin's
// localStorage, shared by the panel and the options page; the choice is a
// `data-theme` attribute on <html> so the stylesheet needs no script.

export const THEMES = ["auto", "light", "dark"];
const KEY = "zechat.theme";

export function loadTheme(storage = safe()) {
  const v = storage.getItem(KEY);
  return THEMES.includes(v) ? v : "auto";
}

export function saveTheme(mode, storage = safe()) {
  const clean = THEMES.includes(mode) ? mode : "auto";
  storage.setItem(KEY, clean);
  return clean;
}

/** The mode after this one, in the order the toggle cycles. */
export function nextTheme(mode) {
  return THEMES[(THEMES.indexOf(mode) + 1) % THEMES.length] || "auto";
}

/** The mode a page actually paints in, given the system preference. */
export function effectiveTheme(mode, systemDark) {
  if (mode === "light" || mode === "dark") return mode;
  return systemDark ? "dark" : "light";
}

export function applyTheme(mode, root = document.documentElement) {
  if (mode === "auto") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", mode);
  return mode;
}

/** The icon and title the toggle shows for a mode. */
export function themeLabel(mode) {
  return { auto: { icon: "auto", title: "Theme: system" }, light: { icon: "sun", title: "Theme: light" }, dark: { icon: "moon", title: "Theme: dark" } }[mode] || { icon: "auto", title: "Theme" };
}

function safe() {
  try {
    return globalThis.localStorage;
  } catch {
    const m = new Map();
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  }
}
