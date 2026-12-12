// This page as one of my devices, to the ZeChat at the other end of the hub.
//
// Once the hub is ready, the page tells ZeChat what it is called — "iPhone ·
// Safari", "Chrome · Mac" — so every message it sends is tagged with that
// name for the agent and the transcript (ZeChat REQ-HUB-026). A plugin may
// also lend tools to *every* conversation of mine, whichever device it runs
// on (REQ-HUB-025): the Chrome panel lends reading the page it sits beside,
// so the phone can ask about it. ZeChat then calls here as
// `agent://device_call`; the answer goes back through `client_tool_respond`,
// which only this page may give.
//
// It also says what kind of device it is (ZeChat REQ-HUB-027) — `phone`,
// `tablet`, `computer`, or `panel` for a side panel beside a page — so the
// agent fits its answers to the screen they are read on. A plugin names the
// kind when it knows better than the user agent (the Chrome panel: `panel`).
//
// A plugin lends through `lend()` → `{ label?, tools, onCall(name, args) }`
// or null (nothing lent now); `api.relend()` re-announces after it changes.

/** A name a person recognises for this browser: "iPhone · Safari". */
export function deviceLabel(nav = globalThis.navigator) {
  const ua = String(nav?.userAgent || "");
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac OS X|Macintosh/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /CriOS|Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  return [os, browser].filter(Boolean).join(" · ") || "Browser";
}

/** What kind of device this browser runs on, from its user agent. */
export function deviceKind(nav = globalThis.navigator) {
  const ua = String(nav?.userAgent || "");
  if (/iPad|Tablet/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua))) return "tablet";
  if (/iPhone|iPod|Android|Mobile/.test(ua)) return "phone";
  return "computer";
}

/**
 * @param {{ invoke, listen }} bridge
 * @param {object} o
 * @param {string} [o.label]                  this device's name; deviceLabel() when absent
 * @param {() => string | null} [o.kind]      this device's kind; deviceKind() when absent or null
 * @param {() => ({ label?, tools, onCall } | null)} [o.lend]   what is lent right now
 * @param {(tool: string) => void} [o.onRemoteCall]  a call arrived from another device
 */
export function createDeviceLink(bridge, { label = deviceLabel(), kind = () => null, lend = () => null, onRemoteCall } = {}) {
  let listening = null;

  async function answer({ callId, tool, args }) {
    if (!callId) return;
    const lent = lend();
    let result;
    if (!lent || !lent.tools?.some((t) => t.name === tool)) {
      result = { ok: false, error: `this device no longer lends ${tool}` };
    } else {
      try {
        onRemoteCall?.(tool);
        result = (await lent.onCall(tool, args || {})) ?? { ok: true };
      } catch (err) {
        result = { ok: false, error: err?.message || String(err) };
      }
    }
    await bridge.invoke("client_tool_respond", { callId, result }).catch(() => {});
  }

  return {
    /** Tells ZeChat who this is and what it lends — at every (re)connection, and after a change. */
    async announce() {
      listening ??= bridge.listen("agent://device_call", (e) => answer(e?.payload || {}));
      await listening;
      const lent = lend();
      const tools = lent?.tools?.length ? lent.tools : undefined;
      try {
        await bridge.invoke("device_register", { label: lent?.label || label, kind: kind() || deviceKind(), ...(tools ? { tools } : {}) });
        return true;
      } catch {
        return false; // a ZeChat older than device_register: it just does not know this page's name
      }
    },
  };
}
