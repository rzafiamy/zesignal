// A message, shared: the reply's Markdown turned into text that reads well
// where it lands — a messenger, a mail, a note — with no asterisks, pipes or
// fences left to decode. Headings stand out, lists get bullets, links keep
// their address, a table becomes lines, a card (the renderer's fenced JSON)
// becomes its fields, and follow-up chips, which only mean something here,
// are dropped. Pure, so the wording is tested; `shareMessage` hands the text
// to the system's share sheet, or to the clipboard where there is none.

// The renderer's follow-up card and its aliases (chatMarkdown.js).
const DROPPED = new Set(["suggest", "suggestions", "next", "followup", "follow-up", "actions", "prompts"]);
const DIAGRAM = new Set(["mermaid", "graphviz", "dot", "plantuml"]);

/** `**a**`, `_b_`, `` `c` ``, `[t](u)` … as plain words. */
function inline(line) {
  return line
    // A library file is a name here; its address means nothing elsewhere.
    .replace(/!?\[([^\]]*)\]\(zechat:\/\/[^)]*\)/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_, alt) => (alt ? `[${alt}]` : ""))
    .replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, text, url) => (text === url || `${text}` === url.replace(/^https?:\/\//, "") ? url : `${text} (${url})`))
    .replace(/<(https?:\/\/[^>]+)>/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*\*([^*]+)\*\*\*/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/(^|[\s(])\*([^*\s][^*]*?)\*(?=[\s).,;:!?]|$)/g, "$1$2")
    .replace(/(^|[\s(])_([^_\s][^_]*?)_(?=[\s).,;:!?]|$)/g, "$1$2")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/\\([\\`*_{}[\]()#+\-.!|>])/g, "$1");
}

const cells = (row) => row.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => inline(c.trim()));
const isRule = (row) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(row);

function scalar(v) {
  return v == null || typeof v === "object" ? "" : String(v).trim();
}

/** A card's JSON as lines: its head fields, then one bullet per row. */
function cardText(body) {
  let data;
  try { data = JSON.parse(body); } catch { return null; }
  if (!data || typeof data !== "object") return null;
  const out = [];
  const title = scalar(data.title) || scalar(data.name) || scalar(data.subject);
  if (title) out.push(`◆ ${title}`);
  for (const [k, v] of Object.entries(data)) {
    if (["title", "name", "subject", "type", "icon"].includes(k)) continue;
    const s = scalar(v);
    if (s) out.push(`${k[0].toUpperCase()}${k.slice(1)}: ${s}`);
  }
  for (const v of Object.values(data)) {
    if (!Array.isArray(v)) continue;
    for (const item of v) {
      const s = item && typeof item === "object" ? Object.values(item).map(scalar).filter(Boolean).join(" · ") : scalar(item);
      if (s) out.push(`• ${s}`);
    }
  }
  return out.join("\n");
}

/** A reply's Markdown → text that reads well anywhere. */
export function shareableText(markdown) {
  const lines = String(markdown || "").replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^\s*(```+|~~~+)\s*([\w+-]*)/.exec(line);
    if (fence) {
      const close = fence[1];
      const lang = fence[2].toLowerCase();
      const body = [];
      while (++i < lines.length && !lines[i].trim().startsWith(close)) body.push(lines[i]);
      if (DROPPED.has(lang)) continue;
      if (DIAGRAM.has(lang)) { out.push("[diagram]"); continue; }
      const card = lang && !/^(json|jsonc|json5)$/.test(lang) ? cardText(body.join("\n")) : null;
      out.push(card ?? body.join("\n"));
      continue;
    }
    const heading = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      const text = inline(heading[2]);
      if (out.length && out.at(-1) !== "") out.push("");
      out.push(heading[1].length <= 2 ? `◆ ${text.toUpperCase()}` : `▸ ${text}`);
      continue;
    }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push("⸻"); continue; }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      // A table: its header row, then one line per row, the rule dropped.
      if (!isRule(line)) out.push(cells(line).filter(Boolean).join(" · "));
      continue;
    }
    const task = /^(\s*)[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(line);
    if (task) { out.push(`${task[1]}${task[2] === " " ? "☐" : "☑"} ${inline(task[3])}`); continue; }
    const bullet = /^(\s*)[-*+]\s+(.*)$/.exec(line);
    if (bullet) { out.push(`${bullet[1]}${bullet[1].length >= 2 ? "◦" : "•"} ${inline(bullet[2])}`); continue; }
    const quote = /^\s*>\s?(.*)$/.exec(line);
    if (quote) { out.push(`│ ${inline(quote[1])}`); continue; }
    out.push(inline(line));
  }
  return out.join("\n").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Hands the text to the system's share sheet — a phone's, Safari's, Chrome's
 * on Android and Windows — and to the clipboard where there is none.
 * @returns {Promise<"shared" | "copied" | "cancelled">}
 */
export async function shareMessage(text, { title = "ZeChat", nav = globalThis.navigator } = {}) {
  const data = { title, text };
  if (typeof nav?.share === "function" && (!nav.canShare || nav.canShare(data))) {
    try {
      await nav.share(data);
      return "shared";
    } catch (err) {
      if (err?.name === "AbortError") return "cancelled";
      // Refused (no gesture, a policy): the clipboard still works.
    }
  }
  await nav.clipboard.writeText(text);
  return "copied";
}
