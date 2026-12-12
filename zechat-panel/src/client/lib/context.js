// How full the conversation's context window is, as the desktop's usage ring
// shows it. ZeChat measures the window once per turn — the `context_window`
// trace (zeagentrs), journaled in `events/<id>.jsonl` — and says what it is
// made of: the system prompt, the scratchpad, the turns kept. Their sum over
// the window's size is the share in use. Pure, so the arithmetic is tested.

/** A `context_window` measure → `{ used, max, pct }`, or null when it says nothing usable. */
export function contextUsage(m) {
  if (!m || typeof m !== "object") return null;
  const max = Number(m.maxTokens) || 0;
  if (max <= 0) return null;
  const parts = (Number(m.systemPromptTokens) || 0) + (Number(m.scratchpadTokens) || 0) + (Number(m.turnTokens) || 0);
  // `totalTokens` is the window's own count of its turns; the larger of the two
  // readings is the honest one when an older engine reports only one.
  const used = Math.max(parts, Number(m.totalTokens) || 0);
  return { used, max, pct: Math.min(100, Math.round((used / max) * 100)) };
}

/** A live `agent://trace` payload → its usage, when it is the context measure (its `output`). */
export function usageFromTrace(p) {
  if (p?.name !== "context_window") return null;
  return contextUsage(p.output) || contextUsage(p.metadata);
}

/** The last measure in a conversation's journal (`event_journal_load`), or null. */
export function usageFromJournal(lines) {
  if (!Array.isArray(lines)) return null;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i]?.name !== "context_window") continue;
    const usage = contextUsage(lines[i].data || lines[i].metadata);
    if (usage) return usage;
  }
  return null;
}

/** `12.3k` — a token count at a glance. */
export function compactTokens(n) {
  const v = Number(n) || 0;
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(v >= 10_000_000 ? 0 : 1)}M`;
  if (v >= 1000) return `${(v / 1000).toFixed(v >= 10_000 ? 0 : 1)}k`;
  return String(Math.round(v));
}

/** `ok` under 75 %, `warn` to 90 %, `full` beyond — the desktop ring's thresholds. */
export function usageLevel(pct) {
  return pct >= 90 ? "full" : pct >= 75 ? "warn" : "ok";
}
