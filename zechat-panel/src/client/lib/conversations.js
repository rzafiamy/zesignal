// The conversations ZeChat keeps, read the way the desktop app reads them:
// one Markdown file each under `sessions/`, front matter on top, a readable
// transcript, and the exact turns in a closing ```json fence. Only the front
// matter and the fence are trusted (the transcript is a view of the fence).
//
// A conversation this client opens is a ZeChat session with the same id:
// the backend restores its checkpoint, and when there is none the turns from
// the file are handed back with `agent_load_history`.

/** A session id shaped like the desktop's, so the file sits with the others. */
export function newConversationId() {
  const uuid = globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `c_${uuid}`;
}

/** One file's text → `{ id, title, profile, turns, createdAt, updatedAt }`, or null. */
export function parseConversation(text) {
  const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text || "");
  if (!match) return null;
  const [, meta, body] = match;
  const raw = {};
  for (const line of meta.split("\n")) {
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    if (key === "createdAt" || key === "updatedAt") raw[key] = Number(value) || 0;
    else if (key === "id" || key === "title" || key === "profile") raw[key] = value;
    else if (key === "tags") raw.tags = value.split(",").map((t) => t.trim()).filter(Boolean);
  }
  if (!raw.id) return null;

  let turns = [];
  const fenceStart = body.lastIndexOf("\n```json\n");
  if (fenceStart !== -1) {
    const jsonStart = fenceStart + "\n```json\n".length;
    const fenceEnd = body.indexOf("\n```", jsonStart);
    if (fenceEnd !== -1) {
      try {
        const parsed = JSON.parse(body.slice(jsonStart, fenceEnd));
        if (Array.isArray(parsed)) turns = parsed.filter((t) => t && t.role !== "system");
      } catch { /* a broken block keeps the title, loses the turns */ }
    }
  }
  return {
    id: raw.id,
    title: raw.title || "New chat",
    profile: raw.profile || "",
    tags: raw.tags || [],
    turns,
    createdAt: raw.createdAt || 0,
    updatedAt: raw.updatedAt || raw.createdAt || 0,
  };
}

/** The list the sidebar draws: parsed, newest first. */
export function parseConversations(texts) {
  return (Array.isArray(texts) ? texts : [])
    .map(parseConversation)
    .filter(Boolean)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/** A turn's content, whatever shape the file kept it in, as text. */
export function textOf(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((p) => (typeof p === "string" ? p : p?.text || "")).join("");
  if (content && typeof content === "object") return content.text || "";
  return "";
}

// The tag ZeChat puts at the head of a message a device sent (ZeChat
// REQ-HUB-026) — the agent reads it, a person reads the device's name. Same
// shape as zechat's src/modules/deviceTag.js.
const DEVICE_HEAD = /^\[from device: (.*) \(([^()\n]*)\)\]\n/;
const DEVICE_ROSTER = /^\[in this conversation: [^\n]*\]\n/;
// Where the answer is read (REQ-HUB-027), what a slash command means to the
// agent (REQ-CMD-015) and the host's French gloss of a Malagasy message
// (REQ-TLS-105): lines for the agent, never for the person.
const INTERACTION = /^\[interaction: [^\n]*\]\n/;
const COMMAND = /^\[command: [^\n]*\]\n/;
const GLOSS = /^\[Malagasy message — reply in French; its French translation: [^\n]*\]\n/;
const unlined = (s) => s.replace(INTERACTION, "").replace(COMMAND, "").replace(GLOSS, "");

/** `{ device: { label, peer } | null, text }` — a message without its device tag. */
export function untagDevice(text) {
  const s = String(text ?? "");
  const m = DEVICE_HEAD.exec(s);
  if (!m) return { device: null, text: unlined(s) };
  return { device: { label: m[1], peer: m[2] }, text: unlined(s.slice(m[0].length).replace(DEVICE_ROSTER, "")) };
}

/** The turns a chat view shows: what was said, not what a tool returned — and, for a device's message, which device. */
export function visibleTurns(turns) {
  return (turns || [])
    .filter((t) => t.role === "user" || t.role === "assistant")
    .map((t) => {
      const { device, text } = t.role === "user" ? untagDevice(textOf(t.content)) : { device: null, text: textOf(t.content) };
      return { role: t.role, text: text.trim(), device };
    })
    .filter((t) => t.text);
}

/** "Today", "Yesterday", a weekday, or a date — for the list's group headers. */
export function dayLabel(ts, now = Date.now()) {
  if (!ts) return "Earlier";
  const d = new Date(ts);
  const today = new Date(now);
  const startOf = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOf(today) - startOf(d)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return d.toLocaleDateString(undefined, { weekday: "long" });
  if (d.getFullYear() === today.getFullYear()) return d.toLocaleDateString(undefined, { month: "long" });
  return String(d.getFullYear());
}

/** Groups a sorted list by `dayLabel`, keeping order. */
export function groupByDay(list, now = Date.now()) {
  const groups = [];
  for (const c of list) {
    const label = dayLabel(c.updatedAt, now);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(c);
    else groups.push({ label, items: [c] });
  }
  return groups;
}

/** Case-insensitive filter on the title and the first turns. */
export function filterConversations(list, query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return list;
  return list.filter((c) => c.title.toLowerCase().includes(q) || visibleTurns(c.turns).slice(0, 4).some((t) => t.text.toLowerCase().includes(q)));
}
