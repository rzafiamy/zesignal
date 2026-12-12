// A link never takes the app's place. Installed on a phone, the app has one
// window: a page that navigates it away is the app gone — the conversation,
// the hub connection, the reply being written — and on iOS there is no Back
// to return. So every web link, wherever it is drawn (a reply, a card, a
// task's results), opens outside: Safari's sheet over the app on iOS, a
// Custom Tab on Android, the browser beside an installed desktop app.

/** Whether a link's address must open outside the app: any web page. */
export function opensOutside(href) {
  return /^https?:\/\//i.test(String(href || "").trim());
}

/**
 * Opens `href` in a new browsing context, never this one. The new page gets
 * no handle on the app: `opener` is cut right away. Not with the
 * `noopener` feature — iOS home-screen apps are known to load such a call
 * in their own window, which is the very thing to avoid.
 * @returns {boolean} whether a window was opened
 */
export function openOutside(href, win = globalThis.window) {
  const opened = win.open(href, "_blank");
  if (!opened) return false;
  try { opened.opener = null; } catch { /* already cross-origin */ }
  return true;
}

/**
 * One listener for the whole page, in the capture phase so it runs before
 * anything else sees the click: a web link opens outside, whatever drew it.
 * Left alone: a modified click (the browser's own new tab), a download, a
 * `zechat://` file, `mailto:` and `tel:`, and a link inside a follow-up chip.
 */
export function installLinkGuard(doc = globalThis.document, win = globalThis.window) {
  doc.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target?.closest?.("a[href]");
    if (!a || a.hasAttribute("download") || a.closest("[data-prompt]")) return;
    const href = a.href || a.getAttribute("href");
    if (!opensOutside(href)) return;
    e.preventDefault();
    openOutside(href, win);
  }, true);
}
