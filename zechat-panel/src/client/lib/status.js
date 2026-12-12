// How a message says where it stands, in one visual language.
//
// Under the person's message, the quiet way a messenger does it: a clock
// while it goes, one check once ZeChat has it, two once answered — no words.
// Words appear only when something needs a look: waiting in line (with
// Cancel), being prepared, stopped, cancelled, failed (with Retry). Each is a
// soft pill of one tone.
//
// Under a reply being written, one live pill: an animated glyph for the step
// (thinking twinkles, a tool wiggles, the pen writes, an approval pulses),
// the label, the seconds so far, and a round Stop.
//
// Pure, so every state's look is decided — and tested — here.
import { icon } from "./icons.js";

const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const clip = (t, n) => { const s = String(t ?? "").trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

/** `1` → `next`, `2` → `2nd in line` … */
function inLine(position) {
  if (!position || position <= 1) return "next";
  const suffix = position % 10 === 1 && position % 100 !== 11 ? "st" : position % 10 === 2 && position % 100 !== 12 ? "nd" : position % 10 === 3 && position % 100 !== 13 ? "rd" : "th";
  return `${position}${suffix} in line`;
}

/**
 * A row's state → what its line shows. `quiet` states are an icon alone;
 * the others a pill with words. `action` is the one control it offers.
 * @returns {{ tone: string, icon: string, label: string, title: string, quiet: boolean, action: null | "cancel" | "retry", anim: string }}
 */
export function rowStatus(row, { position = 0 } = {}) {
  const r = row || {};
  switch (r.state) {
    case "sending": return { tone: "quiet", icon: "clock", label: "Sending", title: "Sending to ZeChat…", quiet: true, action: null, anim: "spin" };
    case "running": return { tone: "quiet", icon: "check", label: "Received", title: "ZeChat has it and is answering", quiet: true, action: null, anim: "" };
    case "done": return { tone: "done", icon: "checks", label: "Answered", title: "Answered", quiet: true, action: null, anim: "" };
    case "preparing": return { tone: "busy", icon: "sparkle", label: clip(r.detail || "Preparing", 48), title: r.detail || "Preparing the attachments", quiet: false, action: null, anim: "twinkle" };
    case "held": return { tone: "wait", icon: "clock", label: "Waiting its turn", title: "Sent once the reply before it is done", quiet: false, action: "cancel", anim: "spin" };
    case "queued": return { tone: "wait", icon: "clock", label: `Queued · ${inLine(position)}`, title: "ZeChat answers the messages before it first", quiet: false, action: r.turnId != null ? "cancel" : null, anim: "spin" };
    case "stopped": return { tone: "muted", icon: "stop", label: "Stopped", title: "Stopped before the end", quiet: false, action: null, anim: "" };
    case "cancelled": return { tone: "muted", icon: "x", label: "Cancelled", title: "Taken back before it was sent", quiet: false, action: null, anim: "" };
    case "error": return { tone: "err", icon: "x", label: r.error ? `Failed · ${clip(r.error, 60)}` : "Failed", title: r.error || "The turn failed", quiet: false, action: "retry", anim: "" };
    default: return { tone: "quiet", icon: "", label: "", title: "", quiet: true, action: null, anim: "" };
  }
}

/** The line's markup; `key` ties its control to the row. */
export function rowStatusHtml(view, key) {
  if (!view.icon) return "";
  const glyph = `<span class="state__glyph${view.anim ? ` is-${view.anim}` : ""}">${icon(view.icon, 12)}</span>`;
  if (view.quiet) return `<span class="state is-quiet is-${view.tone}" title="${esc(view.title)}" role="img" aria-label="${esc(view.label)}">${glyph}</span>`;
  const act = view.action === "cancel"
    ? `<button type="button" class="state__act" data-row-cancel="${key}" title="Take it back" aria-label="Cancel this message">${icon("x", 11)}<span>Cancel</span></button>`
    : view.action === "retry"
      ? `<button type="button" class="state__act" data-row-retry="${key}" title="Send it again" aria-label="Retry">${icon("retry", 11)}<span>Retry</span></button>`
      : "";
  return `<span class="state is-${view.tone}" title="${esc(view.title)}">${glyph}<span class="state__label">${esc(view.label)}</span>${act}</span>`;
}

// The live pill's glyph and motion for each step of a turn (lib/progress.js).
const STEP_LOOK = {
  context: { icon: "doc", anim: "bob" },
  screenshot: { icon: "camera", anim: "bob" },
  queued: { icon: "clock", anim: "spin" },
  thinking: { icon: "sparkle", anim: "twinkle" },
  tool: { icon: "tool", anim: "wiggle" },
  writing: { icon: "pen", anim: "write" },
  asking: { icon: "shield", anim: "pulse" },
  done: { icon: "check", anim: "" },
  error: { icon: "x", anim: "" },
};

/** A progress step → the live pill's look: `{ icon, anim, tone }`. */
export function liveLook(step) {
  const look = STEP_LOOK[step] || STEP_LOOK.thinking;
  const tone = step === "asking" ? "wait" : step === "error" ? "err" : step === "done" ? "done" : "live";
  return { ...look, tone };
}

/** `0:07`, `1:32` — the time a turn has been at it; nothing under 3 s. */
export function elapsed(ms) {
  const s = Math.floor(Math.max(0, Number(ms) || 0) / 1000);
  if (s < 3) return "";
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
