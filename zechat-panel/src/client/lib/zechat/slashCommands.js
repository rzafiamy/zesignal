// Slash commands: explicit control over what the agent would otherwise infer.
//
// Every command here exists because some automatic decision is occasionally
// wrong and the user can tell sooner than the model can. `/use-skill` overrides
// the router's guess, `/compact` reclaims context before a message that would
// overflow rather than after, and `/create-skill` turns a thing the user just
// explained into something they will not have to explain again.
//
// Parsing lives apart from execution, and this file holds only the parsing. A
// command is recognised by shape alone, with no knowledge of sessions, vaults or
// the DOM — which is what lets the ambiguity rules below be tested directly,
// rather than inferred from a UI that happened to behave.

/**
 * The command table. `args` describes what follows the name:
 *   "none"     — the command takes nothing; trailing text is a mistake
 *   "required" — the command is meaningless without an argument
 *   "optional" — the argument refines it
 */
export const SLASH_COMMANDS = [
  {
    name: "help",
    args: "none",
    summary: "List the available commands",
    usage: "/help"
  },
  // Turn commands (`turn: true`): what follows is sent as an ordinary turn,
  // and ZeChat's backend tells the agent how to read it (src-tauri/src/slash.rs)
  // on the message, never in the system prompt — so they work the same from
  // every face, and the prompt's cached head never changes for them.
  {
    name: "remember",
    args: "required",
    turn: true,
    summary: "Keep something in long-term memory",
    usage: "/remember <what to keep>"
  },
  {
    name: "schedule",
    args: "required",
    turn: true,
    summary: "Schedule a background task, in your own words",
    usage: "/schedule <what, and when>"
  },
  {
    name: "ask",
    args: "required",
    turn: true,
    summary: "A plain answer, without tools, skills or cards",
    usage: "/ask <question>"
  },
  {
    name: "compact",
    args: "none",
    summary: "Compress the conversation now, freeing context before you need it",
    usage: "/compact"
  },
  {
    name: "use-skill",
    args: "required",
    // The argument is a name out of a catalogue nobody has memorised, so the
    // command is unusable without completion — see `completeCommand`.
    completes: "skill",
    summary: "Load a skill for this turn, whatever the router would have chosen",
    usage: "/use-skill <name>"
  },
  {
    name: "create-skill",
    args: "required",
    turn: true,
    summary: "Have the agent write and save a new skill from your description",
    usage: "/create-skill <what the skill should do>"
  },
  {
    name: "update-skill",
    args: "required",
    turn: true,
    // Same catalogue as `/use-skill`, and for the same reason — but the
    // argument continues after the name, so completion leaves the cursor
    // past it rather than at the end of a finished command.
    completes: "skill",
    argTail: true,
    summary: "Have the agent rewrite an existing skill",
    usage: "/update-skill <name> <what to change>"
  }
];

const BY_NAME = new Map(SLASH_COMMANDS.map((c) => [c.name, c]));

/**
 * Reads a composer message as a possible slash command.
 *
 * Returns `null` for anything that is not one — that is the common case and it
 * must stay cheap and unambiguous, because a false positive silently refuses to
 * send a message the user meant literally.
 *
 * Recognised only when the slash is the very first character of the message.
 * Text that merely *contains* a slash-word ("use /compact to save room", a code
 * block, a file path) is prose. A message opening with a path — `/usr/bin/env`,
 * `/etc/hosts` — parses as an unknown command rather than being sent; that is
 * deliberate, since the error names the mistake and `//` escapes it.
 *
 * Shapes returned:
 *   { kind: "command", name, arg, spec }  — a valid invocation
 *   { kind: "unknown", name }             — leading slash, unrecognised name
 *   { kind: "error", name, spec, message }— known command, wrong arguments
 *   null                                  — ordinary prose
 */
export function parseSlashCommand(text) {
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  if (!trimmed.startsWith("/")) return null;

  // `//` is the escape: a message that genuinely has to begin with a slash.
  // Unescaping is the caller's job — see `unescapeLeadingSlash`.
  if (trimmed.startsWith("//")) return null;

  // One line only. A slash command followed by a paragraph is someone pasting
  // prose that happens to start with a slash, not a command with a long body —
  // except for the commands whose argument *is* prose, handled below.
  const match = /^\/([a-zA-Z][\w-]*)\s*([\s\S]*)$/.exec(trimmed);
  if (!match) return { kind: "unknown", name: trimmed.slice(1).split(/\s/)[0] || "" };

  const [, rawName, rest] = match;
  const name = rawName.toLowerCase();
  const spec = BY_NAME.get(name);
  if (!spec) return { kind: "unknown", name };

  const arg = rest.trim();

  if (spec.args === "none" && arg) {
    return {
      kind: "error",
      name,
      spec,
      message: `${spec.usage} takes no argument — got "${clip(arg)}".`
    };
  }
  if (spec.args === "required" && !arg) {
    return {
      kind: "error",
      name,
      spec,
      message: `${spec.usage} needs an argument.`
    };
  }

  return { kind: "command", name, arg, spec };
}

/**
 * Turns a `//`-escaped message back into what the user meant to send.
 *
 * Without this the escape would be a trick that leaks: the message would arrive
 * at the model still carrying the second slash.
 */
export function unescapeLeadingSlash(text) {
  if (typeof text !== "string") return text;
  return text.startsWith("//") ? text.slice(1) : text;
}

/** The `/help` body, built from the table so it cannot drift from it. */
export function helpText() {
  const rows = SLASH_COMMANDS.map((c) => `| \`${c.usage}\` | ${c.summary} |`).join("\n");
  return [
    "**Slash commands**",
    "",
    "| Command | What it does |",
    "|---|---|",
    rows,
    "",
    "Start a message with `//` to send text that really does begin with a slash."
  ].join("\n");
}

/**
 * Suggestions for what is currently in the composer.
 *
 * Completes two different things depending on where the cursor has got to: the
 * command name while it is still being typed, and then the *argument* for
 * commands whose argument comes from a catalogue. `/use-skill` is unusable
 * without the second — it asks for a name out of a set the user has never seen,
 * and "type the exact name of a thing I will not show you" is not an interface.
 *
 * Callers pass the catalogue in (`skills`) rather than this module reading it,
 * so the rules stay testable without a vault.
 *
 * Every suggestion has the same shape, so the UI renders one kind of row:
 *   { kind, value, label, detail, replacement }
 * where `replacement` is the complete composer text once accepted.
 */
export function completeCommand(text, { skills = [] } = {}) {
  if (typeof text !== "string" || !text.startsWith("/") || text.startsWith("//")) return [];
  const trimmed = text.trimStart();

  // Still typing the name: no space yet.
  const naming = /^\/([a-zA-Z][\w-]*)?$/.exec(trimmed.trimEnd());
  if (naming && !/\s$/.test(trimmed)) {
    const prefix = (naming[1] || "").toLowerCase();
    return SLASH_COMMANDS.filter((c) => c.name.startsWith(prefix)).map((c) => ({
      kind: "command",
      value: c.name,
      label: c.usage,
      detail: c.summary,
      // Commands taking an argument keep the trailing space, so accepting one
      // lands the cursor where the argument goes — and, for `/use-skill`,
      // immediately offers the catalogue.
      replacement: c.args === "none" ? `/${c.name}` : `/${c.name} `
    }));
  }

  // Past the name: complete the argument, if this command has a catalogue.
  const invoking = /^\/([a-zA-Z][\w-]*)\s+([\s\S]*)$/.exec(trimmed);
  if (!invoking) return [];
  const spec = BY_NAME.get(invoking[1].toLowerCase());
  if (spec?.completes !== "skill") return [];

  // Matched on name *and* description, because the user knows what they want
  // the skill to do far more often than they remember what it was called.
  //
  // Every word must match, but their order does not: a raw substring test makes
  // "markdown table" find the formatter while "table markdown" finds nothing,
  // which is a distinction no one typing into a search box intends. Underscores
  // split too, so "release notes" reaches `release_notes`.
  const terms = invoking[2].toLowerCase().split(/\s+/).filter(Boolean);
  return (skills || [])
    .filter((s) => s && s.name)
    .filter((s) => {
      if (!terms.length) return true;
      const haystack = `${s.name} ${s.description || ""}`.toLowerCase().replace(/_/g, " ");
      return terms.every((term) => haystack.includes(term));
    })
    .map((s) => ({
      kind: "argument",
      value: s.name,
      label: s.name,
      detail: s.description || "",
      // `argTail` commands take more text after the name, so the completion
      // hands the cursor over rather than ending the command.
      replacement: `/${spec.name} ${s.name}${spec.argTail ? " " : ""}`
    }));
}

function clip(s, max = 40) {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}
