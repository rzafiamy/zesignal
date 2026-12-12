// One conversation with the ZeChat at the other end of the hub.
//
// A port of ZeChat's own src/modules/agent.js down to what a side panel
// needs: create the session, stream a turn token by token, answer the
// firewall's `ask`, read the history back (or hand it in). Shared byte for
// byte with the web client (zechat-client, `npm run update:lib`). The agent, the tools, the prompt
// and the firewall all run in ZeChat; nothing here decides anything.
//
// The session is opened with `origin: "system"`: the panel has no chat view
// of its own writing a transcript, so ZeChat writes one — the conversation
// then shows up in the desktop app's sidebar like any other.
//
// A turn is ZeChat's, not the page's (REQ-HUB-017). Stopping it is one thing
// (`signal`, `stop()`); no longer watching it is another (`detach`): the page
// can go, come back, and `resume()` the turn from where it stands — the text
// so far, then the tokens numbered after it, with a gap in what reached the
// page repaired from ZeChat's own snapshot.
//
// A message sent while the session is busy is not refused and does not race
// the turn in flight: ZeChat queues it (REQ-HUB-019), announces it `queued`,
// then `running` once its turn comes. Each message carries a `clientRef` of
// the page's making, echoed on those events, so a page that sent three in a
// row follows each reply to its own message; `cancelQueued` takes one back
// before it runs.

/** ZeChat denies an unanswered ask after this long; the panel counts down against it. */
export const ASK_TIMEOUT_MS = 300_000;

/** How often a followed turn is checked against ZeChat's snapshot, for what the events missed. */
export const POLL_MS = 15_000;

/** A page's own name for a message it sends, echoed back on its turn's events. */
export function newClientRef() {
  return globalThis.crypto?.randomUUID?.() || `r_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function newSessionId() {
  return `ext_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

/** The turns running in sessions this device may reach: `[{ sessionId, turnId, message, startedAtMs, waitingOnAsk }]`. */
export async function runningTurns(bridge) {
  try {
    const list = await bridge.invoke("agent_running_turns");
    return Array.isArray(list) ? list : [];
  } catch {
    return []; // a ZeChat older than the command: nothing is known to run
  }
}

/**
 * @param {{ invoke, listen }} bridge   the hub bridge
 * @param {object} o
 * @param {string} [o.sessionId]         resume this session, else a fresh one
 * @param {boolean} [o.attach]           join the session if ZeChat has it open, rather than rebuild it (which stops its turn)
 * @param {(label: string) => void} [o.onToolStatus]
 * @param {(payload: object) => void} [o.onTrace]   every `agent://trace` event of this session
 * @param {(toolName: string, args: string, ask: { askId: string, expiresAt: number }) => Promise<boolean>} [o.onAsk]  resolve true to allow
 * @param {(payload: object) => void} [o.onTurn]    every `agent://turn` of this session: `{ turnId, state, message?, answer?, error?, clientRef? }` — `state` is `queued`, `running`, `done`, `stopped` or `error`
 * @param {Array<{name: string, description: string, parameters: object, category?: string}>} [o.clientTools]
 *   tools this page runs itself (the extension's page actions): declared to ZeChat when
 *   the session opens, offered to the agent, and called back here (REQ-HUB-020)
 * @param {(toolName: string, args: object) => Promise<object>} [o.onClientTool]  runs one; what it returns is the tool's result
 * @param {number} [o.pollMs]
 */
export function createSession(bridge, { sessionId = newSessionId(), attach = false, onToolStatus, onTrace, onAsk, onTurn, clientTools = [], onClientTool, pollMs = POLL_MS } = {}) {
  let ready = null;
  const ensureCreated = () =>
    (ready ??= bridge.invoke("agent_create_session", {
      sessionId,
      profileId: null,
      origin: "system",
      ...(attach ? { attach: true } : {}),
      ...(clientTools.length ? { clientTools } : {}),
    }).catch((err) => {
      ready = null; // the next call tries again rather than inheriting the failure
      throw err;
    }));

  // One ask is offered once, whether it arrived as an event or was found in
  // a snapshot on the way back — and answered once, whichever comes first.
  const offered = new Set();
  async function answerAsk({ askId, toolName, args, expiresAtMs }) {
    if (!askId || offered.has(askId)) return;
    offered.add(askId);
    let allow = false;
    try {
      allow = Boolean(await onAsk?.(toolName, args, { askId, expiresAt: expiresAtMs || Date.now() + ASK_TIMEOUT_MS }));
    } catch {
      allow = false; // a prompt that fails must not approve
    }
    await bridge.invoke("firewall_respond", { askId, allow }).catch(() => {});
  }

  // A call of one of this page's own tools: run here, answered once. A
  // tool that throws answers with the error, so the agent reads why rather
  // than waiting out ZeChat's deadline.
  async function runClientTool({ callId, toolName, args }) {
    if (!callId || offered.has(callId)) return;
    offered.add(callId);
    let result;
    try {
      result = onClientTool ? await onClientTool(toolName, args || {}) : { ok: false, error: `${toolName} is not available on this page` };
    } catch (err) {
      result = { ok: false, error: err?.message || String(err) };
    }
    await bridge.invoke("client_tool_respond", { callId, result: result ?? { ok: true } }).catch(() => {});
  }

  // Whoever is following a turn right now; the events are the session's.
  const followers = new Set();
  const feed = (e) => {
    for (const f of followers) f.push(e);
  };

  const mine = (fn) => (event) => {
    if (event?.payload?.sessionId === sessionId) fn(event.payload);
  };
  const unlisteners = [];
  const subscribed = (async () => {
    unlisteners.push(await bridge.listen("agent://tool", mine((p) => onToolStatus?.(p.label))));
    if (onTrace) unlisteners.push(await bridge.listen("agent://trace", mine((p) => onTrace(p))));
    unlisteners.push(await bridge.listen("agent://ask", mine((p) => answerAsk(p))));
    if (clientTools.length) unlisteners.push(await bridge.listen("agent://client_tool", mine((p) => runClientTool(p))));
    unlisteners.push(await bridge.listen("agent://token", mine((p) => feed({ kind: "token", token: p.token, turnId: p.turnId, seq: p.seq, count: p.count ?? 1 }))));
    unlisteners.push(
      await bridge.listen(
        "agent://turn",
        mine((p) => {
          feed({ kind: "turn", ...p });
          onTurn?.(p);
        }),
      ),
    );
  })();

  function openFollower() {
    const events = [];
    let wake = null;
    const f = {
      events,
      push(e) {
        events.push(e);
        wake?.();
      },
      next: () =>
        events.length
          ? Promise.resolve()
          : new Promise((resolve) => {
              wake = () => {
                wake = null;
                resolve();
              };
            }),
      close: () => followers.delete(f),
    };
    followers.add(f);
    return f;
  }

  const turnState = async () => {
    try {
      return await bridge.invoke("agent_turn_state", { sessionId });
    } catch {
      return undefined; // unknown: not the same thing as "nothing running"
    }
  };

  /**
   * Yields one turn's text as it comes. `turnId` null means "the turn the
   * call in `start` begins": the one announced with its `ref` — or, from a
   * ZeChat that echoes none, the first `running` announced after it.
   */
  async function* follow(f, { turnId = null, acc = "", expected = 0, signal, detach, start = null, ref = null }) {
    let done = false;
    let answer = null;
    let failure = null;
    const kick = () => f.push({ kind: "kick" });
    const onStop = () => {
      bridge.invoke("agent_stop", { sessionId }).catch(() => {});
      kick(); // the person is done waiting, whatever the run still does
    };
    signal?.addEventListener("abort", onStop, { once: true });
    detach?.addEventListener("abort", kick, { once: true });
    start?.then(
      (result) => f.push({ kind: "result", answer: result }),
      (err) => f.push({ kind: "failed", err }),
    );
    const timer = setInterval(() => f.push({ kind: "poll" }), pollMs);

    // ZeChat's snapshot: fills a gap, and ends a turn whose end event was lost.
    async function* catchUp() {
      const s = await turnState();
      if (s === undefined || turnId == null) return;
      if (!s) {
        done = true; // closed: nothing left to wait for
        return;
      }
      if (s.turnId !== turnId) {
        if (Array.isArray(s.queue) && s.queue.some((q) => q.turnId === turnId)) return; // still waiting its turn
        done = true; // a later turn took the session: this one is over
        return;
      }
      if (s.state === "queued") return;
      if (s.seq > expected && s.partial.startsWith(acc)) {
        const more = s.partial.slice(acc.length);
        acc = s.partial;
        expected = s.seq;
        if (more) yield more;
      }
      if (s.state !== "running") {
        done = true;
        answer = s.partial;
        if (s.state === "error") failure = new Error(s.error || "the turn failed");
      }
    }

    try {
      while (!done) {
        if (signal?.aborted || detach?.aborted) return;
        await f.next();
        while (f.events.length && !done) {
          const e = f.events.shift();
          if (e.kind === "token") {
            if (e.turnId == null) {
              acc += e.token; // a ZeChat that does not number its tokens
              yield e.token;
            } else if (e.turnId !== turnId) {
              continue;
            } else if (e.seq === expected) {
              // Over the hub, one frame may carry several tokens (REQ-HUB-021).
              acc += e.token;
              expected += e.count;
              yield e.token;
            } else if (e.seq + e.count > expected) {
              // A gap, or a frame straddling what the snapshot held: the
              // text cannot be cut by token count, so the snapshot decides.
              yield* catchUp();
            } // else: already held entirely
          } else if (e.kind === "turn") {
            if (e.state === "queued" || e.state === "running") {
              const mine = e.clientRef != null ? e.clientRef === ref : e.state === "running";
              if (turnId == null && start && mine) turnId = e.turnId;
            } else if (e.turnId === turnId) {
              done = true;
              answer = e.answer ?? acc;
              if (e.state === "error") failure = new Error(e.error || "the turn failed");
            }
          } else if (e.kind === "result") {
            done = true;
            answer = e.answer;
          } else if (e.kind === "failed") {
            // The call can fail while the turn goes on — the bridge's own
            // deadline, a socket that dropped. Once the turn is known, its
            // end is what ends the wait; before, the failure is the answer.
            if (turnId == null) throw e.err;
          } else if (e.kind === "poll") {
            yield* catchUp();
          }
        }
      }
      if (failure) throw failure;
      // The end carries the whole answer: anything that did not arrive as a
      // token arrives here, so what the page shows is what ZeChat said.
      if (typeof answer === "string" && answer.length > acc.length && answer.startsWith(acc)) yield answer.slice(acc.length);
    } finally {
      clearInterval(timer);
      f.close();
      signal?.removeEventListener("abort", onStop);
      detach?.removeEventListener("abort", kick);
    }
  }

  // The last turn's promise. It settles when ZeChat's run really ends —
  // after Stop that is when the provider call in flight returns, which can
  // be a while; until then the slot ZeChat runs one turn in at a time is
  // still taken, and the next turn queues behind it.
  let lastTurn = null;

  return {
    sessionId,

    /** The previous turn, still draining after a Stop; null once it settled. */
    get draining() {
      return lastTurn;
    },

    /**
     * Streams one turn; yields text as it arrives. Aborting `signal` stops
     * the turn and returns at once; aborting `detach` only stops watching —
     * the turn goes on in ZeChat, and `resume()` finds it again. Sent while
     * the session is busy, it waits its turn in ZeChat and yields nothing
     * until then; `clientRef` is what its `agent://turn` events carry.
     */
    async *stream(message, { signal, detach, clientRef = newClientRef() } = {}) {
      await subscribed;
      await ensureCreated();
      const f = openFollower(); // before the call, so its first event is seen
      const turn = bridge.invoke("agent_stream", { sessionId, message, clientRef }).finally(() => {
        if (lastTurn === turn) lastTurn = null;
      });
      lastTurn = turn;
      turn.catch(() => {}); // observed by `follow`; never unhandled
      yield* follow(f, { signal, detach, start: turn, ref: clientRef });
    },

    /** `/compact`: what the context lost, or `null` when it is too short to compact. */
    async compact() {
      await ensureCreated();
      return bridge.invoke("agent_compact", { sessionId });
    },

    /** `/use-skill`: loads the skill for this session; rejects on a name ZeChat does not have. */
    async forceSkill(name) {
      await ensureCreated();
      return bridge.invoke("agent_force_skill", { sessionId, name });
    },

    /**
     * Where this session's turn stands, and a way to follow it: `null` when
     * ZeChat has no turn for it, else `{ state, tokens }` — `state` is the
     * snapshot (`state.partial` is the text so far, `state.queue` the
     * messages waiting behind it), `tokens` yields what comes after it and is
     * null when the turn has already ended. A first message still waiting is
     * `state: "queued"`, followed like a running one. An ask the turn is
     * blocked on is offered through `onAsk` with the time it has left.
     */
    async resume({ signal, detach } = {}) {
      await subscribed;
      await ensureCreated();
      const f = openFollower(); // before the snapshot, so nothing falls between
      const state = await turnState();
      if (!state) {
        f.close();
        return null;
      }
      if (state.state !== "running" && state.state !== "queued") {
        f.close();
        return { state, tokens: null };
      }
      if (state.tool) onToolStatus?.(state.tool);
      if (state.ask) answerAsk(state.ask);
      return { state, tokens: follow(f, { turnId: state.turnId, acc: state.partial, expected: state.seq, signal, detach }) };
    },

    /** ZeChat's snapshot of this session's turn, or null. */
    turnState: async () => (await turnState()) ?? null,

    stop() {
      return bridge.invoke("agent_stop", { sessionId }).catch(() => {});
    },

    /**
     * Takes a message back before it runs: one by its turn id, or every one
     * waiting in the session. Resolves with the ids taken — `[]` when it had
     * already started, or from a ZeChat without a queue.
     */
    async cancelQueued(turnId = null) {
      try {
        const taken = await bridge.invoke("agent_cancel_queued", { sessionId, turnId });
        return Array.isArray(taken) ? taken : [];
      } catch {
        return [];
      }
    },

    /**
     * Hands oversized text to ZeChat's short-term memory instead of the
     * turn: the same road a big attachment takes in the desktop app. Within
     * budget it answers `{ offloaded: false }` and the text stays inline;
     * beyond it, `{ offloaded, ref, chars, preview, note }` — the stub the
     * message carries so the agent knows where the full text is and how to
     * read it.
     */
    async offloadText({ text, source, fileName = null }) {
      await ensureCreated();
      return bridge.invoke("agent_offload_text", { sessionId, text, source, fileName, maxTokens: null });
    },

    async history() {
      await ensureCreated();
      return bridge.invoke("agent_get_history", { sessionId });
    },

    /**
     * Hands ZeChat the turns of a conversation it has no checkpoint for —
     * the desktop's `loadHistory`, reduced: only role and content cross the
     * wire, the backend recomputes the rest. Awaited before the next turn.
     */
    async loadHistory(turns) {
      await ensureCreated();
      const payload = (turns || []).map((t) => ({
        role: t.role,
        content: typeof t.content === "string" ? t.content : JSON.stringify(t.content ?? ""),
      }));
      return bridge.invoke("agent_load_history", { sessionId, turns: payload });
    },

    /** Stops listening, and forgets that ZeChat was asked to open it: the next call opens (or joins) it again. */
    release() {
      for (const un of unlisteners.splice(0)) un?.();
      ready = null;
    },

    async close() {
      const wasOpen = ready;
      this.release();
      if (wasOpen) await bridge.invoke("agent_close_session", { sessionId }).catch(() => {});
    },
  };
}
