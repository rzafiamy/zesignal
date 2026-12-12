// What the composer does with a message that starts with a slash (ZeChat
// REQ-CMD-017). The table and the parser are the desktop's
// (lib/zechat/slashCommands.js, synced by `npm run update:lib`), so a command
// reads the same here as in the window.
//
// Turn commands — /remember, /schedule, /ask, /create-skill, /update-skill —
// go out as typed: ZeChat reads them where every message arrives and tells
// the agent what they mean. The other commands are this page's to run.
import { parseSlashCommand, unescapeLeadingSlash, helpText, completeCommand } from "./zechat/slashCommands.js";

/**
 * `text` → what to do with it:
 *   { kind: "send", text }        an ordinary message, or a turn command as typed
 *   { kind: "help" }              the table, shown here
 *   { kind: "compact" }
 *   { kind: "use-skill", name }
 *   { kind: "error", message }    left in the composer, with why
 */
export function readComposer(text) {
  const parsed = parseSlashCommand(text);
  if (!parsed) return { kind: "send", text: unescapeLeadingSlash(String(text ?? "").trim()) };
  if (parsed.kind === "unknown") return { kind: "error", message: `Unknown command /${parsed.name}. Type /help to see what exists.` };
  if (parsed.kind === "error") return { kind: "error", message: parsed.message };
  if (parsed.spec.turn) return { kind: "send", text: `/${parsed.name} ${parsed.arg}` };
  if (parsed.name === "help") return { kind: "help" };
  if (parsed.name === "compact") return { kind: "compact" };
  if (parsed.name === "use-skill") return { kind: "use-skill", name: parsed.arg };
  return { kind: "error", message: `/${parsed.name} is not available here.` };
}

/** The `/help` note. */
export function commandHelp() {
  return helpText();
}

/** What `/compact` freed, in one line. */
export function compactSummary(report) {
  if (!report) return "Nothing to compact yet — the conversation is still short.";
  const freed = Math.max(0, (report.tokensBefore || 0) - (report.tokensAfter || 0));
  return `Compacted: ${report.turnsBefore} → ${report.turnsAfter} turns, ~${freed.toLocaleString()} tokens freed.`;
}

/** Completions for the composer: the command names while one is being typed. */
export function commandSuggestions(text) {
  return completeCommand(String(text ?? ""));
}
