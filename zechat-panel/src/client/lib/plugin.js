// What a host page may add to the client without forking it.
//
// The client is one app (src/main.js). The Chrome side panel (zechat-chrome)
// is the same app with the page the person is looking at added: a card over
// the composer, the page as context, and tools the agent drives the tab
// with. Rather than a second copy of main.js drifting from this one, the
// panel registers a plugin before main.js loads, and main.js asks it at
// four places. With no plugin — the web client — every hook is absent and
// nothing changes.
//
// A plugin is an object with any of:
//
//   boot(api)               once, when the page starts; `api` is below
//   composer(el, api)       draw into the slot above the composer box
//   compose({ ask, sessionId, session, status })
//                           → { message, parts?, shots? } — the message to
//                             send instead of `ask`, and what to show under it
//                             (the same `{ parts, shots }` card attachments draw)
//   session(id)             → { clientTools, onClientTool } for that conversation's session
//   hints()                 → the welcome's suggestions, instead of the client's
//   stop()                  the turn on screen was stopped: drop whatever the plugin was asking
//   lend()                  → { label?, tools, onCall(name, args) } lent to every conversation
//                             of mine, whatever device it runs on, or null (lib/devices.js)
//   lentCall(tool)          another device just used one of the lent tools
//
// `api`: { bridge(), currentId(), setNote(text, isError), icon(name, size),
//          progress, input, send(), stop(), relend() — announce again after `lend()` changed }

const plugins = [];

export function register(plugin) {
  if (plugin && !plugins.includes(plugin)) plugins.push(plugin);
}

export function registered() {
  return plugins.slice();
}

/** Runs `name` on every plugin that has it; returns their results, in order. */
export function each(name, ...args) {
  return plugins.filter((p) => typeof p[name] === "function").map((p) => p[name](...args));
}

/** The session options every plugin adds for a conversation, merged: their tools together, each call to its owner. */
export function sessionOptions(id) {
  const parts = each("session", id).filter(Boolean);
  if (!parts.length) return {};
  const owner = new Map();
  const clientTools = [];
  for (const p of parts) {
    for (const t of p.clientTools || []) {
      if (owner.has(t.name)) continue;
      owner.set(t.name, p.onClientTool);
      clientTools.push(t);
    }
  }
  if (!clientTools.length) return {};
  return {
    clientTools,
    onClientTool: (name, args) => {
      const run = owner.get(name);
      if (!run) return { ok: false, error: `${name} is not a tool of this page` };
      return run(name, args);
    },
  };
}

/** Lets each plugin rewrite the outgoing message in turn; collects what they want shown under it. */
export async function compose({ ask, sessionId, session, status }) {
  let message = ask;
  const parts = [];
  const shots = [];
  for (const p of plugins) {
    if (typeof p.compose !== "function") continue;
    const out = await p.compose({ ask: message, sessionId, session, status });
    if (!out) continue;
    if (typeof out.message === "string") message = out.message;
    parts.push(...(out.parts || []));
    shots.push(...(out.shots || []));
  }
  return { message, parts, shots };
}
