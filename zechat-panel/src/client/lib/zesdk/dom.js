// zesdk/dom.js — the small helpers every Ze-app was re-declaring.

/** document.getElementById — the house idiom. */
export const $ = (id) => document.getElementById(id);

/**
 * Create an element.
 *   h("button", { class: "zui-btn", onclick: fn }, icon("plus"), " New")
 * - keys starting with "on" are added as listeners
 * - `dataset` and `style` accept objects
 * - string children containing markup must be pre-escaped by the caller;
 *   use `raw(html)` to mark a string as trusted HTML.
 */
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null) continue;
      if (k.startsWith("on") && typeof v === "function") {
        el.addEventListener(k.slice(2).toLowerCase(), v);
      } else if (k === "dataset") {
        Object.assign(el.dataset, v);
      } else if (k === "style" && typeof v === "object") {
        Object.assign(el.style, v);
      } else if (k === "class") {
        el.className = v;
      } else if (typeof v === "boolean") {
        if (k in el) el[k] = v;
        if (v) el.setAttribute(k, "");
        else el.removeAttribute(k);
      } else {
        el.setAttribute(k, v);
      }
    }
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    if (child instanceof Node) el.appendChild(child);
    else if (child && child.__zuiRaw) el.insertAdjacentHTML("beforeend", child.html);
    else el.appendChild(document.createTextNode(String(child)));
  }
  return el;
}

/** Mark a string as trusted HTML for use as an `h()` child (e.g. icon svgs). */
export const raw = (html) => ({ __zuiRaw: true, html });

/** Escape a string for safe interpolation into innerHTML. */
export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

/** Escape a string for use inside a RegExp (search highlighting). */
export function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Trailing debounce — the 180 ms search pattern. */
export function debounce(fn, ms = 180) {
  let timer = null;
  const wrapped = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
  wrapped.cancel = () => clearTimeout(timer);
  return wrapped;
}

/** Locale-aware date for statusbars: "5 Jul 2026, 14:03". */
export function fmtDate(ts) {
  const d = ts instanceof Date ? ts : new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, {
    day: "numeric", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  });
}

/** Human-readable size: 1024 → "1.0 KB". */
export function fmtBytes(n) {
  if (!Number.isFinite(n) || n < 0) return "";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${i === 0 ? n : n.toFixed(1)} ${units[i]}`;
}
