// zehub-bridge.js — a Ze app's `#bridge` when the page reaches its app through
// a ZeHub relay. Generic: the app is a parameter. zesdk's bridge.js knows two
// runtimes (Tauri IPC, HTTP fallback); this is the third, with the same four
// exports — invoke, listen, convertFileSrc, getVersion — plus readAsset.
//
//   import { createHubBridge, detectHub } from "./vendor/zehub/zehub-bridge.js";
//   const hub = createHubBridge({ app: "zechat", ...detectHub() });
//   hub.start();                      // connects, pairs, reconnects; mounts the pairing overlay
//   export const invoke = hub.invoke; // etc.
//
// Identity lives in localStorage (`zehub.secret`, `zehub.peer`): one keypair
// per browser profile, enrolled once. The app peer is found through
// `hub.peers` by app name, so a page hosted by the hub needs no configuration
// at all — open the URL, enrol the key it shows, done.

import { Identity, ZehubClient, RpcError, code } from "./zehub.js";

const KEYS = { url: "zehub.url", app: "zehub.app", peer: "zehub.peer", secret: "zehub.secret" };

/** localStorage when it works, else a throwaway map — the page must still boot. */
export function safeStorage() {
  try {
    const s = globalThis.localStorage;
    s.getItem("zehub.probe");
    return s;
  } catch (_) {
    const m = new Map();
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  }
}

/**
 * Where the hub is, from the page's own situation:
 *   ?hub=wss://…&app=zechat@macmini  (remembered), else what was remembered,
 *   else — when served by the hub itself under /ui/ — the same origin.
 * Returns `{ url, appPeer }` or null when the page is not in hub mode.
 */
export function detectHub({ location = globalThis.location, storage = safeStorage() } = {}) {
  if (!location) return null;
  const q = new URLSearchParams(location.search || "");
  let url = q.get("hub");
  let appPeer = q.get("app");
  if (url) storage.setItem(KEYS.url, url);
  if (appPeer) storage.setItem(KEYS.app, appPeer);
  url = url || storage.getItem(KEYS.url);
  appPeer = appPeer || storage.getItem(KEYS.app) || null;
  if (!url && String(location.pathname || "").startsWith("/ui/")) {
    url = `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/ws`;
  }
  return url ? { url, appPeer } : null;
}

const PLACEHOLDER = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==#zehub-asset:";

/**
 * @param {object} o
 * @param {string} o.app          App name to look for on the hub ("zechat")
 * @param {string} o.url          Hub WebSocket URL
 * @param {string} [o.appPeer]    Exact peer to talk to; else discovered by app name
 * @param {object} [o.storage]    localStorage-like; default safeStorage()
 * @param {string} [o.peerPrefix] This browser's app name on the hub ("browser")
 * @param {string} [o.assetCommand] App command answering `{ path } → { mimeType, base64 }`
 * @param {number} [o.timeoutMs]  Per-call deadline (default above ZeChat's 300 s firewall ask)
 * @param {object} [o.document]   For the pairing overlay and asset patching; default globalThis.document
 */
export function createHubBridge({
  app,
  url,
  appPeer = null,
  storage = safeStorage(),
  peerPrefix = "browser",
  assetCommand = "asset_read",
  timeoutMs = 330_000,
  document = globalThis.document,
  WebSocketImpl,
} = {}) {
  if (!app || !url) throw new Error("createHubBridge needs { app, url }");

  let client = null;
  let target = appPeer;
  let identity = null;
  let peer = storage.getItem(KEYS.peer);
  if (!peer) {
    const rand = Array.from(crypto.getRandomValues(new Uint8Array(3)), (b) => b.toString(16).padStart(2, "0")).join("");
    peer = `${peerPrefix}@${rand}`;
    storage.setItem(KEYS.peer, peer);
  }

  const listeners = new Map(); // event → Set<fn>
  const statusFns = new Set();
  let status = { state: "idle", peer, app, publicKey: null, target: null, error: null, enrolCommand: null, apps: [] };
  // The peers of `app` online now, with what each says of itself (`meta`),
  // kept current from the hub's presence events (REQ-UIH-008).
  let apps = [];
  let wake = null; // cuts the offline wait short when an app arrives
  let readyResolve;
  let ready = new Promise((r) => (readyResolve = r));
  let retryResolve = null;
  let started = false;
  let stopped = false;

  function setStatus(patch) {
    status = { ...status, ...patch };
    if (status.publicKey && !status.target) {
      status.enrolCommand = `zehub enrol ${status.peer} ${status.publicKey} --allow '${app}@*:*'`;
    }
    for (const fn of statusFns) {
      try { fn(status); } catch (_) {}
    }
  }

  async function loadIdentity() {
    const secret = storage.getItem(KEYS.secret);
    if (secret) {
      try { return await Identity.fromSecret(secret); } catch (_) { /* regenerate below */ }
    }
    const id = await Identity.generate();
    storage.setItem(KEYS.secret, await id.secret());
    return id;
  }

  function setApps(list) {
    apps = list;
    setStatus({ apps: apps.map((p) => ({ peer: p.peer, device: p.device, meta: p.meta ?? null })) });
  }

  async function discover(c) {
    const peers = await c.peers();
    setApps(peers.filter((p) => p.app === app));
    if (target && peers.some((p) => p.peer === target)) return target;
    const remembered = storage.getItem(KEYS.app);
    const candidates = peers.filter((p) => p.app === app);
    const pick = candidates.find((p) => p.peer === remembered) || candidates[0];
    return pick ? pick.peer : null;
  }

  // Presence, from the hub itself: who of `app` came, went, or changed.
  function onEvent({ topic, payload, from }) {
    if (from !== "hub" || payload?.app !== app) return;
    const c = client;
    if (topic === "hub.peer.offline") {
      setApps(apps.filter((p) => p.peer !== payload.peer));
      if (payload.peer === target && c) refind(c);
    } else if (topic === "hub.peer.online") {
      if (!apps.some((p) => p.peer === payload.peer)) setApps([...apps, { ...payload, meta: null }]);
      wake?.();
    } else if (topic === "hub.peer.updated") {
      setApps(apps.some((p) => p.peer === payload.peer) ? apps.map((p) => (p.peer === payload.peer ? { ...p, meta: payload.meta ?? null } : p)) : [...apps, payload]);
      wake?.();
    }
  }

  function onNotification(from, method, params) {
    if (from !== target) return;
    const fns = listeners.get(method);
    if (fns) for (const fn of [...fns]) fn({ event: method, payload: params });
  }

  /** `c` is up: `found` becomes the app everything goes to. */
  function useApp(found) {
    target = found;
    storage.setItem(KEYS.app, target);
    setStatus({ state: "ready", target, error: null, enrolCommand: null });
    readyResolve();
  }

  /**
   * Find the app, and while there is none, say so and keep looking — staying
   * connected, so it is picked up the moment it appears. `false` when the
   * connection itself went first (the loop below then reconnects).
   */
  async function findApp(c) {
    for (;;) {
      const found = await discover(c).catch(() => null);
      if (found) {
        useApp(found);
        return true;
      }
      setStatus({ state: "offline", target: null, error: `no ${app} is connected to the hub` });
      // Polling is the fallback for a hub too old to announce presence.
      await new Promise((r) => {
        const t = setTimeout(r, 2000);
        wake = () => { clearTimeout(t); wake = null; r(); };
      });
      if (stopped || c.replaced || c.ws?.readyState !== 1) return false;
    }
  }

  // The app went away under a live connection (REQ-UIH-007): one search at a
  // time, shared by every call that noticed, with calls held until it ends.
  let refinding = null;
  function refind(c) {
    if (!refinding) {
      ready = new Promise((r) => (readyResolve = r));
      refinding = findApp(c).finally(() => (refinding = null));
    }
    return refinding;
  }

  async function connectOnce() {
    identity = identity || (await loadIdentity());
    setStatus({ state: "connecting", publicKey: identity.publicKey, error: null });
    const c = new ZehubClient({ url, peer, identity, onNotification, onEvent, WebSocketImpl });
    await c.connect();
    client = c;
    await c.subscribe(["hub.peer.*"]).catch(() => {}); // an older hub announces nothing: polling covers it
    if (!(await findApp(c))) throw new Error("connection lost");
    await c.closed();
    if (c.replaced) throw Object.assign(new Error("another browser logged in with this device's key"), { fatal: true });
    if (c.revoked) throw Object.assign(new Error("this device was removed from the hub"), { fatal: true });
  }

  async function loop() {
    let backoff = 1000;
    while (!stopped) {
      try {
        await connectOnce();
        backoff = 1000;
        ready = new Promise((r) => (readyResolve = r));
        setStatus({ state: "connecting", error: "connection lost, reconnecting" });
      } catch (e) {
        client = null;
        ready = new Promise((r) => (readyResolve = r));
        if (e instanceof RpcError && e.code === code.AUTH_FAILED) {
          setStatus({ state: "pairing", target: null, error: null });
          await new Promise((r) => (retryResolve = r)); // a person enrols, then taps Retry
          continue;
        }
        if (e?.fatal) {
          setStatus({ state: "closed", error: e.message });
          return;
        }
        setStatus({ state: "connecting", error: e?.message || String(e) });
        await new Promise((r) => setTimeout(r, backoff));
        backoff = Math.min(backoff * 2, 30_000);
      }
    }
  }

  /* ---- assets: a path on the app's machine, rendered here ---------------- */

  const assetUrls = new Map(); // path → blob: URL
  const assetPending = new Map(); // path → Promise<blob: URL>

  async function fetchAsset(path) {
    if (assetUrls.has(path)) return assetUrls.get(path);
    if (!assetPending.has(path)) {
      assetPending.set(
        path,
        invoke(assetCommand, { path }).then(({ mimeType, base64 }) => {
          const bytes = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
          const blobUrl = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
          assetUrls.set(path, blobUrl);
          assetPending.delete(path);
          return blobUrl;
        }),
      );
    }
    return assetPending.get(path);
  }

  function patchAssets(root) {
    if (!root?.querySelectorAll) return;
    for (const el of root.querySelectorAll("img,source,audio,video")) {
      const src = el.getAttribute("src") || "";
      if (!src.startsWith(PLACEHOLDER)) continue;
      const path = decodeURIComponent(src.slice(PLACEHOLDER.length));
      fetchAsset(path).then((blobUrl) => el.setAttribute("src", blobUrl)).catch(() => {});
    }
  }

  if (document?.body && typeof MutationObserver === "function") {
    new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === "attributes") patchAssets(r.target.parentNode || r.target);
        for (const n of r.addedNodes) if (n.nodeType === 1) patchAssets(n.parentNode || n);
      }
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["src"] });
  }

  /* ---- the bridge surface --------------------------------------------- */

  async function invoke(cmd, args = {}) {
    if (!started) start();
    await ready;
    const c = client;
    try {
      return await c.request(target, cmd, args, { timeoutMs });
    } catch (e) {
      // Our connection is fine but the app is not there: look again — the
      // same peer back, or another of the same app — and retry once on it.
      if (e instanceof RpcError && e.code === code.PEER_OFFLINE && c.ws?.readyState === 1) {
        const found = await discover(c).catch(() => null);
        if (found) {
          if (found !== target) useApp(found);
          try {
            return await c.request(target, cmd, args, { timeoutMs });
          } catch (again) {
            throw again instanceof RpcError ? again.message : again;
          }
        }
        refind(c); // none: offline, and picked up when one appears
      }
      // Tauri rejects with the command's error string; keep that contract.
      throw e instanceof RpcError ? e.message : e;
    }
  }

  async function listen(event, handler) {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event).add(handler);
    return () => listeners.get(event)?.delete(handler);
  }

  function convertFileSrc(absPath) {
    const path = String(absPath);
    if (assetUrls.has(path)) return assetUrls.get(path);
    fetchAsset(path).catch(() => {});
    return PLACEHOLDER + encodeURIComponent(path);
  }

  async function readAsset(urlOrPath) {
    let path = String(urlOrPath);
    if (path.startsWith(PLACEHOLDER)) path = decodeURIComponent(path.slice(PLACEHOLDER.length));
    if (path.startsWith("blob:")) {
      const res = await fetch(path);
      return res.arrayBuffer();
    }
    const { base64 } = await invoke(assetCommand, { path });
    return Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0)).buffer;
  }

  function start() {
    if (started) return;
    started = true;
    loop();
    if (document?.body) mountOverlay(bridge, document);
  }

  const bridge = {
    start,
    stop() { stopped = true; client?.close(); },
    retry() { retryResolve?.(); retryResolve = null; },
    invoke,
    listen,
    /** The peers of this app online now: `[{ peer, device, meta }]` (also in `status.apps`). */
    apps: () => status.apps,
    /**
     * Talk to this peer of the app from now on — remembered, so the next
     * page load starts there too. Refused for a peer that is not online.
     */
    useApp(name) {
      if (!client || !apps.some((p) => p.peer === name)) throw new Error(`${name} is not online`);
      useApp(name);
    },
    convertFileSrc,
    readAsset,
    getVersion: async () => "hub",
    ready: () => ready,
    get status() { return status; },
    onStatus(fn) { statusFns.add(fn); fn(status); return () => statusFns.delete(fn); },
    /** Forget this browser's key and name — the next start pairs afresh. */
    forget() { storage.removeItem(KEYS.secret); storage.removeItem(KEYS.peer); },
  };
  return bridge;
}

/* ---- pairing overlay ----------------------------------------------------- */

const OVERLAY_CSS = `
.zehub-overlay{position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;
background:rgba(20,22,28,.72);backdrop-filter:blur(4px);font:14px/1.5 system-ui,sans-serif;color:#e8eaf0;padding:16px}
.zehub-overlay[hidden]{display:none}
.zehub-card{background:#1d2027;border:1px solid #343945;border-radius:12px;max-width:520px;width:100%;padding:20px 22px;box-shadow:0 20px 60px rgba(0,0,0,.4)}
.zehub-card h2{margin:0 0 6px;font-size:16px}.zehub-card p{margin:6px 0;color:#b8bcc8}
.zehub-card code{display:block;background:#12141a;border-radius:8px;padding:10px;margin:10px 0;white-space:pre-wrap;word-break:break-all;font:12px/1.5 ui-monospace,monospace;color:#e8eaf0;user-select:all}
.zehub-card button{background:#3b82f6;color:#fff;border:0;border-radius:8px;padding:8px 14px;font:inherit;cursor:pointer;margin-right:8px}
.zehub-card button.ghost{background:transparent;border:1px solid #343945;color:#b8bcc8}
.zehub-spin{display:inline-block;width:12px;height:12px;border:2px solid #b8bcc8;border-top-color:transparent;border-radius:50%;animation:zehub-spin 1s linear infinite;vertical-align:-2px;margin-right:6px}
@keyframes zehub-spin{to{transform:rotate(360deg)}}`;

function mountOverlay(bridge, document) {
  if (document.querySelector(".zehub-overlay")) return;
  const style = document.createElement("style");
  style.textContent = OVERLAY_CSS;
  document.head.appendChild(style);
  const root = document.createElement("div");
  root.className = "zehub-overlay";
  root.setAttribute("role", "dialog");
  document.body.appendChild(root);

  const render = (s) => {
    root.hidden = s.state === "ready";
    if (root.hidden) return;
    const card = document.createElement("div");
    card.className = "zehub-card";
    const h2 = document.createElement("h2");
    const p = document.createElement("p");
    card.append(h2, p);
    if (s.state === "pairing") {
      h2.textContent = "Pair this device";
      p.textContent = `The hub does not know this browser yet. On the hub's machine, enrol its key as ${s.peer}, then retry:`;
      const cmd = document.createElement("code");
      cmd.textContent = s.enrolCommand || "";
      const retry = document.createElement("button");
      retry.textContent = "Retry";
      retry.onclick = () => bridge.retry();
      const forget = document.createElement("button");
      forget.className = "ghost";
      forget.textContent = "New key";
      forget.onclick = () => { bridge.forget(); location.reload(); };
      card.append(cmd, retry, forget);
    } else if (s.state === "offline") {
      h2.textContent = `${s.app} is not connected`;
      p.textContent = `Run \`${s.app} connect <hub-url>\` on the machine that holds your data. This page will pick it up.`;
    } else if (s.state === "closed") {
      h2.textContent = "Disconnected";
      p.textContent = s.error || "";
      const reload = document.createElement("button");
      reload.textContent = "Reload";
      reload.onclick = () => location.reload();
      card.append(reload);
    } else {
      h2.innerHTML = '<span class="zehub-spin"></span>Connecting to the hub…';
      p.textContent = s.error || "";
    }
    root.replaceChildren(card);
  };
  bridge.onStatus(render);
}
