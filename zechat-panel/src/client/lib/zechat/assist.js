// modules/assist.js — the one owner of *auxiliary* model output.
//
// Auxiliary means: text the model produces **about** a conversation rather than
// **in** it — the chat title, the welcome screen, the follow-up chips. Before
// this module each of those was a hand-rolled function that re-declared the
// same snippet helper, spelled its JSON shape into a system prompt, stripped
// its own code fence, parsed, clamped every field inline and swallowed its own
// failure. Three tasks, three transports, no shared rule.
//
// So: one table. A task declares what it asks for, how the answer travels, what
// shape is acceptable and when it may run; everything else — truncation, fence
// stripping, JSON repair, clamping, caching and the rule that **a failed assist
// is silent and never blocks a turn** — happens here, once.
//
// Three transports exist and the difference is the whole cost model:
//
//   "complete"  one tool-less `agent_complete` round-trip (see agent.js).
//   "local"     no model at all; a deterministic function computes it.
//   "in-band"   the answer rides inside the reply the model is *already*
//               writing, as a card fence. Zero extra calls, zero extra turns.
//
// `next` is in-band on purpose: chips are wanted on every turn, and any
// transport that costs a round-trip per turn would make them the most expensive
// assist in the app instead of the cheapest.
//
// Adding a task is one entry in ASSIST_TASKS. Callers never invoke a model
// directly — if a new feature wants model output that is not the reply itself,
// it belongs in this table.

/** Collapse whitespace and cut to `n` characters — every task needs this. */
const snippet = (value, n) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/** Models fence their JSON about half the time. Strip it before parsing. */
const stripFence = (text) => String(text ?? "").trim().replace(/^```(?:json)?\s*|\s*```$/g, "");

/** Parse or give up. A malformed assist answer is a no-op, never an error. */
function parseJson(text) {
  try {
    const value = JSON.parse(stripFence(text));
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

/**
 * The follow-up chips a reply may end with.
 *
 * Exported on its own because the renderer applies it to an in-band `suggest`
 * card, and chatMarkdown.js must stay importable without the IPC bridge. The
 * clamp lives here rather than there so the shape rule has one home whatever
 * transport a future version of this task uses.
 */
export function normalizeNext(raw) {
  const rows = Array.isArray(raw) ? raw : (Array.isArray(raw?.items) ? raw.items : []);
  return rows
    .map((row) => (typeof row === "string"
      ? { title: snippet(row, 40), prompt: String(row) }
      : { title: snippet(row?.title || row?.label, 40), prompt: String(row?.prompt || row?.title || "") }))
    // A chip with no prompt has nothing to put in the composer, and a chip with
    // no title has nothing to read: both are dropped rather than rendered blank.
    .filter((row) => row.title && row.prompt.trim())
    .map((row) => ({ title: row.title, prompt: row.prompt.trim().slice(0, 400) }))
    // Three is a suggestion; more is a menu the user has to read instead of
    // answering. The cap is here and not in the prompt because a prompt is a
    // request and this is a guarantee.
    .slice(0, 3);
}

const WELCOME_ICONS = ["calendar", "message", "image", "ask", "search", "phone", "weather", "sparkle"];

export const ASSIST_TASKS = {
  /** The conversation's name, written once from its opening exchange. */
  title: {
    transport: "complete",
    when: "once-per-conversation",
    budget: 20,
    temperature: 0.3,
    system:
      "Generate a concise chat title (3-6 words, Title Case) summarizing the topic. " +
      "Reply with ONLY the title — no quotes, no punctuation at the end, no preamble.",
    user: ({ userText, assistantText }) =>
      `User: ${snippet(userText, 400)}` +
      (assistantText ? `\nAssistant: ${snippet(assistantText, 400)}` : ""),
    normalize: (content) => snippet(String(content ?? "")
      .replace(/^["'`]+|["'`]+$/g, "")
      .replace(/[.\s]+$/, ""), 60) || null
  },

  /**
   * The empty-conversation greeting.
   *
   * Cached: this fires on every render of an empty conversation, and the
   * answer is a function of the profile, the day and the recent titles — none
   * of which change between two renders a second apart. Uncached it was the
   * most-called assist in the app while being the least time-sensitive.
   */
  welcome: {
    transport: "complete",
    when: "empty-conversation",
    budget: 320,
    temperature: 0.6,
    cacheKey: ({ profileId, recentChats = [], memories = [] }) => [
      profileId || "-",
      new Date().toDateString(),
      partOfDay(),
      recentChats.length,
      memories.length
    ].join("|"),
    system:
      "You write the welcome screen of a personal AI assistant app. Using the " +
      "user profile, known facts, recent topics and time of day, produce a warm, " +
      "specific greeting and a few useful starter suggestions. Address the user by " +
      "name when known. Respect their language and tone preferences.\n\n" +
      "Reply with ONLY minified JSON, no markdown, in this exact shape:\n" +
      '{"greeting":"<=8 word headline","subtitle":"one short sentence",' +
      '"suggestions":[{"title":"2-4 words","desc":"<=4 words","prompt":"a ready-to-send message",' +
      `"icon":"one of: ${WELCOME_ICONS.join(", ")}"}]}\n` +
      "Provide exactly 3 suggestions. Prompts must be complete, sendable messages.",
    user: ({ settings, memories = [], recentChats = [] }) => {
      const profile = [
        `Name: ${snippet(settings?.personaUserName, 40) || "User"}`,
        `City: ${snippet(settings?.personaCity, 60) || "unknown"}`,
        `Preferences: ${snippet(settings?.personaPrefs, 200) || "helpful, concise"}`,
        `Local time: ${partOfDay()}`
      ].join("\n");
      return `## User profile\n${profile}\n\n`
        + `## Known facts about the user\n${memories.slice(0, 5).map((m) => `- ${snippet(m, 160)}`).join("\n") || "(none yet)"}\n\n`
        + `## Recent conversation topics\n${recentChats.slice(0, 5).map((c) => `- ${snippet(c.title, 60)}`).join("\n") || "(none yet)"}`;
    },
    normalize: (content) => {
      const parsed = parseJson(content);
      if (!parsed || typeof parsed.greeting !== "string") return null;
      const suggestions = (Array.isArray(parsed.suggestions) ? parsed.suggestions : [])
        .filter((s) => s && typeof s.prompt === "string" && s.prompt.trim())
        .slice(0, 3)
        .map((s) => ({
          title: snippet(s.title, 40) || "Ask anything",
          desc: snippet(s.desc, 40),
          prompt: String(s.prompt).slice(0, 400),
          icon: WELCOME_ICONS.includes(s.icon) ? s.icon : "sparkle"
        }));
      return { greeting: snippet(parsed.greeting, 80), subtitle: snippet(parsed.subtitle, 140), suggestions };
    }
  },

  /**
   * The follow-up chips under a finished reply.
   *
   * In-band: the model appends a `suggest` card to the answer it is already
   * writing, so this task never dispatches anything. The registry's job here is
   * the shape — and the fact that a truncated reply simply carries no card,
   * which is why an interrupted answer degrades to no chips instead of to a
   * broken one.
   */
  next: {
    transport: "in-band",
    when: "end-of-turn",
    budget: 0,
    normalize: normalizeNext
  }
};

function partOfDay() {
  const hour = new Date().getHours();
  return hour < 5 ? "late night" : hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";
}

/** In-session memo for tasks that declare a `cacheKey`. */
const cache = new Map();

/** Drops memoised assist answers — call when the profile or its data changes. */
export function clearAssistCache() {
  cache.clear();
}

/**
 * Runs one auxiliary task and returns its normalized value, or `null`.
 *
 * Never throws and never rejects: an assist is by definition something the app
 * works without. Callers render the fallback they already have.
 */
export async function runAssist(id, context = {}) {
  const task = ASSIST_TASKS[id];
  if (!task) return null;
  // An in-band task has no dispatch: its answer arrives inside the reply and
  // reaches `normalize` through the renderer.
  if (task.transport !== "complete") return null;

  const key = task.cacheKey ? `${id}:${task.cacheKey(context)}` : "";
  if (key && cache.has(key)) return cache.get(key);

  // Imported here, not at module scope: the renderer imports this file for
  // `normalizeNext`, and must not drag the IPC bridge into a Markdown test.
  const { complete } = await import("./agent.js");
  const content = await complete({
    system: task.system,
    user: task.user(context),
    maxTokens: task.budget,
    temperature: task.temperature
  }).catch(() => null);
  if (content == null) return null;

  let value = null;
  try {
    value = task.normalize(content);
  } catch {
    value = null;
  }
  if (key && value) cache.set(key, value);
  return value;
}
