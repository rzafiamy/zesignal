// The hub, as the client sees it: one URL to remember, one bridge to stand
// up. Everything else — the Ed25519 key, the `browser@…` name, pairing,
// finding `zechat@<host>` on the hub, reconnecting — is the generic
// zehub-bridge, shared with the browser extension and every other Ze app.
//
// Where the URL comes from, in order: `?hub=wss://…` in the address (kept),
// what was kept last time, or — when the hub serves this page itself under
// `/ui/` — the page's own origin. So a phone opens one link and is set.
import { createHubBridge, detectHub, safeStorage } from "../vendor/zehub/zehub-bridge.js";

export const APP = "zechat";
const URL_KEY = "zehub.url";

/** The endpoint every ZeHub listens on. */
export const WS_PATH = "/ws";

/**
 * What a person typed → the URL the socket is opened on. Same rules as
 * ZeChat's `normalize_hub_url`: ws:// or wss:// only, `/ws` added when no
 * path was given, http(s) named as the mistake it is.
 */
export function normalizeHubUrl(input) {
  const url = String(input ?? "").trim();
  if (!url) throw new Error("no hub URL");
  if (/^https?:\/\//i.test(url)) throw new Error("that is an http URL — the hub takes ws://host:port/ws (wss:// only behind a TLS proxy)");
  const m = /^(wss?):\/\/([^/]+)(\/.*)?$/i.exec(url);
  if (!m) throw new Error("must start with ws:// or wss://");
  const [, scheme, host, path] = m;
  return `${scheme.toLowerCase()}://${host}${!path || path === "/" ? WS_PATH : path}`;
}

/** The URL to dial, from the address bar, storage or the page's own origin. */
export function loadHubUrl(storage = safeStorage()) {
  return detectHub({ storage })?.url || storage.getItem(URL_KEY) || "";
}

export function saveHubUrl(url, storage = safeStorage()) {
  const clean = normalizeHubUrl(url);
  storage.setItem(URL_KEY, clean);
  return clean;
}

/** Forget the key and the name; the next connection pairs afresh. */
export function forgetIdentity(storage = safeStorage()) {
  storage.removeItem("zehub.secret");
  storage.removeItem("zehub.peer");
}

/**
 * Stand up the bridge. `document: null` keeps the generic pairing overlay
 * out: the client draws its own, in its own colours.
 */
export function openHub({ url = loadHubUrl(), storage = safeStorage() } = {}) {
  if (!url) return null;
  const bridge = createHubBridge({ app: APP, url, storage, document: null });
  bridge.start();
  return bridge;
}

/** One line for the status pill, from the bridge's status. */
export function describeHubState(status) {
  const s = status || { state: "idle" };
  switch (s.state) {
    case "ready": return { label: "Connected", cls: "ok", detail: s.target || "" };
    case "connecting": return { label: "Connecting…", cls: "", detail: s.error || "" };
    case "pairing": return { label: "Not enrolled", cls: "warn", detail: "run the enrol line on the hub, then Retry" };
    case "offline": return { label: "ZeChat is offline", cls: "warn", detail: s.error || "no zechat is connected to the hub" };
    case "closed": return { label: "Stopped", cls: "err", detail: s.error || "" };
    default: return { label: "No hub", cls: "", detail: "set the hub URL in settings" };
  }
}

/**
 * The ZeChats online on the hub, as the picker shows them — only worth
 * showing when there is a choice. Each says its device, its model and
 * whether it is busy, from the `meta` it registers (ZeChat REQ-HUB-023).
 */
export function describeApps(status) {
  const apps = Array.isArray(status?.apps) ? status.apps : [];
  return apps
    .map((a) => {
      const m = a.meta || {};
      const load = m.running ? `busy${m.queued ? ` · ${m.queued} waiting` : ""}` : m.queued ? `${m.queued} waiting` : "idle";
      return {
        peer: a.peer,
        label: a.device || a.peer,
        // No meta: a ZeChat too old to say; nothing is claimed about it.
        detail: a.meta ? [m.model, load].filter(Boolean).join(" · ") : "",
        current: a.peer === status?.target,
      };
    })
    .sort((x, y) => x.label.localeCompare(y.label));
}
