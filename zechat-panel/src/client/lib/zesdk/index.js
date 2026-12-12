// The slice of zesdk the desktop renderer (lib/zechat/chatMarkdown.js) imports.
//
// `dom.js` and `icons.js` are zesdk's own, copied by `npm run update:lib`; this
// file is the client's. The desktop's toast lives in its shell, which this
// page does not have: a toast here is an event the page draws in its note line.
export { h, raw, escapeHtml } from "./dom.js";
export { icon } from "./icons.js";

function show(kind, message) {
  globalThis.dispatchEvent?.(new CustomEvent("zechat-toast", { detail: { kind, message: String(message ?? "") } }));
}

export function toast(message, opts) { show("info", message, opts); }
toast.ok = (message, opts) => show("ok", message, opts);
toast.warn = (message, opts) => show("warn", message, opts);
toast.error = (message, opts) => show("error", message, opts);
toast.info = (message, opts) => show("info", message, opts);
