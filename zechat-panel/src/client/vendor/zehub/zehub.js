// zehub.js — ZeHub client for browsers and Node (≥ 22: WebSocket + WebCrypto
// Ed25519 are globals in both). No dependencies. Mirrors crates/zehub-client.

export const VERSION = 1;
export const HUB = "hub";

export const code = {
  PARSE_ERROR: -32700, INVALID_REQUEST: -32600, METHOD_NOT_FOUND: -32601, INVALID_PARAMS: -32602, INTERNAL: -32603,
  PEER_OFFLINE: -32001, FORBIDDEN: -32002, UNAUTHENTICATED: -32003, TIMEOUT: -32004, REPLACED: -32005,
  BAD_PEER_NAME: -32006, AUTH_FAILED: -32007,
};

export class RpcError extends Error {
  constructor(code, message, data) {
    super(message);
    this.name = "RpcError";
    this.code = code;
    this.data = data;
  }
}

/* ---- base64 / bytes ------------------------------------------------------ */

const enc = new TextEncoder();
export function toBase64(bytes) {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s);
}
export function fromBase64(text) {
  const s = atob(text.trim());
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
const b64url = (bytes) => toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/* ---- identity ------------------------------------------------------------ */

// PKCS#8 wrapper for a raw Ed25519 seed (RFC 8410): a fixed 16-byte prefix.
const PKCS8_PREFIX = fromBase64("MC4CAQAwBQYDK2VwBCIEIA==");

/** Ed25519 keypair usable with `ZehubClient`. */
export class Identity {
  constructor(privateKey, publicKeyBytes) {
    this.privateKey = privateKey;
    this.publicKeyBytes = publicKeyBytes;
  }
  /** Base64 public key — what `zehub enrol` takes. */
  get publicKey() {
    return toBase64(this.publicKeyBytes);
  }
  static async generate() {
    const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
    const pub = await crypto.subtle.exportKey("raw", pair.publicKey);
    return new Identity(pair.privateKey, new Uint8Array(pub));
  }
  /** Load the base64 32-byte secret `zehub keygen` writes (same format as the Rust client). */
  static async fromSecret(secretB64) {
    const seed = fromBase64(secretB64);
    if (seed.length !== 32) throw new Error(`bad secret length: ${seed.length}`);
    const pkcs8 = new Uint8Array(PKCS8_PREFIX.length + 32);
    pkcs8.set(PKCS8_PREFIX);
    pkcs8.set(seed, PKCS8_PREFIX.length);
    const priv = await crypto.subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, true, ["sign"]);
    // The public half is derivable only by round-tripping through JWK.
    const jwk = await crypto.subtle.exportKey("jwk", priv);
    const pub = fromBase64(jwk.x.replace(/-/g, "+").replace(/_/g, "/") + "==".slice(0, (4 - (jwk.x.length % 4)) % 4));
    return new Identity(priv, pub);
  }
  /** Base64 32-byte secret, when the key is extractable. */
  async secret() {
    const jwk = await crypto.subtle.exportKey("jwk", this.privateKey);
    return toBase64(fromBase64(jwk.d.replace(/-/g, "+").replace(/_/g, "/") + "==".slice(0, (4 - (jwk.d.length % 4)) % 4)));
  }
  async signChallenge(hub, nonce, peer) {
    const msg = enc.encode(`zehub/1\n${hub}\n${nonce}\n${peer}`);
    return toBase64(await crypto.subtle.sign({ name: "Ed25519" }, this.privateKey, msg));
  }
}
void b64url;

/* ---- client -------------------------------------------------------------- */

/**
 * new ZehubClient({ url, peer, identity, onRequest?, onNotification?, onEvent? })
 *   onRequest(from, method, params) → result | Promise<result>; throw RpcError to fail
 *   onNotification(from, method, params)
 *   onEvent({ topic, payload, from })
 */
/** How often the JS client checks the hub is still there, and how long it waits. */
export const KEEPALIVE = { everyMs: 20_000, timeoutMs: 10_000 };

export class ZehubClient {
  constructor({ url, peer, identity, onRequest, onNotification, onEvent, WebSocketImpl, keepalive = KEEPALIVE }) {
    if (!/^[A-Za-z0-9_.-]+@[A-Za-z0-9_.-]+$/.test(peer)) throw new RpcError(code.BAD_PEER_NAME, `peer must be app@device: ${peer}`);
    this.url = url;
    this.peer = peer;
    this.identity = identity;
    this.onRequest = onRequest;
    this.onNotification = onNotification;
    this.onEvent = onEvent;
    this.WebSocketImpl = WebSocketImpl || globalThis.WebSocket;
    this.keepalive = keepalive;
    this.keepaliveTimer = null;
    this.finished = false;
    this.pending = new Map();
    this.nextId = 1;
    this.hello = null;
    this.replaced = false;
    this.revoked = false;
    this.ws = null;
    this.closedPromise = new Promise((r) => (this._resolveClosed = r));
  }

  /** Dial, answer the challenge, resolve once `hub.hello` is accepted. */
  connect() {
    return new Promise((resolve, reject) => {
      const ws = new this.WebSocketImpl(this.url);
      this.ws = ws;
      let phase = "challenge";
      ws.onmessage = async (msg) => {
        let env;
        try { env = JSON.parse(typeof msg.data === "string" ? msg.data : await msg.data.text()); } catch (_) { return; }
        if (phase === "challenge") {
          if (env.method !== "hub.challenge") return;
          const { nonce, hub, protocol } = env.params || {};
          if (protocol !== VERSION) return reject(new Error(`hub speaks protocol ${protocol}, client ${VERSION}`));
          const signature = await this.identity.signChallenge(hub, nonce, this.peer);
          phase = "hello";
          ws.send(JSON.stringify({ jsonrpc: "2.0", id: 0, method: "hub.hello", params: { peer: this.peer, signature, protocol: VERSION } }));
          return;
        }
        if (phase === "hello") {
          if (env.id !== 0) return;
          if (env.error) return reject(new RpcError(env.error.code, env.error.message, env.error.data));
          phase = "open";
          this.hello = env.result;
          this._startKeepalive();
          return resolve(this.hello);
        }
        this._dispatch(env);
      };
      ws.onerror = () => { if (phase !== "open") reject(new Error(`cannot connect to ${this.url}`)); };
      ws.onclose = () => {
        if (phase !== "open") reject(new Error("closed before hello"));
        this._finish();
      };
    });
  }

  /** Resolves when the connection is gone; check `replaced` afterwards. */
  closed() {
    return this.closedPromise;
  }

  close() {
    this.ws?.close();
  }

  // A browser cannot send a WebSocket ping, and sees none, so a hub that
  // went silent (a laptop asleep, a proxy that dropped us) would look
  // connected until TCP gave up — minutes. A `hub.ping` every `everyMs`,
  // unanswered within `timeoutMs`, ends the connection instead, and the
  // caller's reconnect path runs (REQ-CLT-005). The traffic also keeps a
  // Chrome extension's service worker awake while it holds the socket.
  _startKeepalive() {
    if (!this.keepalive) return;
    const { everyMs, timeoutMs } = this.keepalive;
    this.keepaliveTimer = setInterval(() => {
      this.request(HUB, "hub.ping", null, { timeoutMs }).catch((e) => {
        if (e?.code === code.TIMEOUT) {
          try { this.ws?.close(); } catch (_) {}
          this._finish(); // a dead socket may take long to report its close
        }
      });
    }, everyMs);
    this.keepaliveTimer.unref?.(); // never what keeps a Node process alive
  }

  /** The connection is over: fail what waits on it, once. */
  _finish() {
    if (this.finished) return;
    this.finished = true;
    clearInterval(this.keepaliveTimer);
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new RpcError(code.PEER_OFFLINE, "connection closed"));
    }
    this.pending.clear();
    this._resolveClosed();
  }

  _send(frame) {
    if (!this.ws || this.ws.readyState !== 1) throw new RpcError(code.PEER_OFFLINE, "connection closed");
    this.ws.send(JSON.stringify({ jsonrpc: "2.0", ...frame }));
  }

  /** Call `method` on `to` (a peer name, or "hub"). */
  request(to, method, params = null, { timeoutMs = 300_000 } = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new RpcError(code.TIMEOUT, `no answer from ${to} within ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try { this._send({ id, method, params, to }); } catch (e) { clearTimeout(timer); this.pending.delete(id); reject(e); }
    });
  }

  notify(to, method, params = null) {
    this._send({ method, params, to });
  }

  hub(method, params = null) {
    return this.request(HUB, method, params, { timeoutMs: 10_000 });
  }
  register({ methods = [], tools = [], meta } = {}) { return this.hub("hub.register", { methods, tools, ...(meta === undefined ? {} : { meta }) }); }
  async peers() { return (await this.hub("hub.peers")).peers; }
  subscribe(topics) { return this.hub("hub.subscribe", { topics }); }
  unsubscribe(topics) { return this.hub("hub.unsubscribe", { topics }); }
  async publish(topic, payload = null) { return (await this.hub("hub.publish", { topic, payload })).delivered; }
  ping() { return this.hub("hub.ping"); }

  async _dispatch(env) {
    const isResponse = env.method === undefined && ("result" in env || "error" in env);
    if (isResponse) {
      const p = this.pending.get(env.id);
      if (!p) return;
      this.pending.delete(env.id);
      clearTimeout(p.timer);
      if (env.error) p.reject(new RpcError(env.error.code, env.error.message, env.error.data));
      else p.resolve(env.result);
      return;
    }
    const from = env.from ?? HUB;
    const params = env.params ?? null;
    if (env.id === undefined) {
      if (env.method === "hub.event") this.onEvent?.(params);
      else if (env.method === "hub.replaced") this.replaced = true;
      else if (env.method === "hub.revoked") this.revoked = true;
      else this.onNotification?.(from, env.method, params);
      return;
    }
    // A request from another peer: answer it, addressed back.
    let reply;
    try {
      if (!this.onRequest) throw new RpcError(code.METHOD_NOT_FOUND, `unknown method: ${env.method}`);
      reply = { id: env.id, result: (await this.onRequest(from, env.method, params)) ?? null, to: from };
    } catch (e) {
      const err = e instanceof RpcError ? e : new RpcError(code.INTERNAL, String(e?.message ?? e));
      reply = { id: env.id, error: { code: err.code, message: err.message, ...(err.data !== undefined ? { data: err.data } : {}) }, to: from };
    }
    try { this._send(reply); } catch (_) { /* gone */ }
  }
}

/* ---- zesdk bridge adapter ------------------------------------------------ */

/**
 * `{ invoke, listen }` in the shape zesdk's bridge.js exposes, backed by one
 * app peer over the hub: `invoke(cmd, args)` calls `cmd` on `appPeer`;
 * `listen(event, fn)` receives the notifications that peer addresses to this
 * client with `method === event` (the convention an app's `connect` face
 * follows for its UI events, e.g. `agent://token`).
 */
export function hubBridge(client, appPeer) {
  const listeners = new Map();
  const previous = client.onNotification;
  client.onNotification = (from, method, params) => {
    if (from === appPeer) for (const fn of listeners.get(method) ?? []) fn({ event: method, payload: params });
    previous?.(from, method, params);
  };
  return {
    invoke: (cmd, args = {}) => client.request(appPeer, cmd, args),
    listen: async (event, fn) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(fn);
      return () => listeners.get(event)?.delete(fn);
    },
  };
}
