// What a turn is doing right now, as one small state the panel can draw.
//
// A turn has a handful of phases a person can recognise: the page is being
// read, the screenshot described, the model is thinking, a tool is running,
// the reply is being written. The bridge reports these as scattered events
// (a note here, `agent://tool` there, the first token); this folds them into
// one `{ step, label, mood }` so the progress strip, the mascot and the
// status line all agree on what is going on.

export const STEPS = [
  { id: "context", label: "Reading the page", icon: "doc", mood: "thinking" },
  { id: "screenshot", label: "Looking at the screen", icon: "camera", mood: "thinking" },
  { id: "queued", label: "Waiting for another turn", icon: "wifi", mood: "idle" },
  { id: "thinking", label: "Thinking", icon: "sparkle", mood: "thinking" },
  { id: "tool", label: "Using a tool", icon: "tool", mood: "thinking" },
  { id: "writing", label: "Writing", icon: "edit", mood: "talking" },
  { id: "asking", label: "Waiting for you", icon: "shield", mood: "idle" },
  { id: "done", label: "Done", icon: "check", mood: "happy" },
  { id: "error", label: "Something went wrong", icon: "x", mood: "sad" },
];

const byId = Object.fromEntries(STEPS.map((s, i) => [s.id, { ...s, index: i }]));

/** The state for a step; `detail` (a tool name, say) replaces the label. */
export function progressState(step, detail = "") {
  const s = byId[step] || byId.thinking;
  return { step: s.id, index: s.index, icon: s.icon, mood: s.mood, label: detail || s.label, busy: !["done", "error", "asking"].includes(s.id) };
}

/** The four dots under the bar, and which one is lit for a step. */
export const TRACK = ["context", "thinking", "tool", "writing"];
export function trackIndex(step) {
  if (step === "screenshot") return 0;
  if (step === "asking") return 2;
  if (step === "queued") return 1;
  if (step === "done") return TRACK.length;
  const i = TRACK.indexOf(step);
  return i < 0 ? 1 : i;
}

/**
 * A tiny observable: `set()` publishes the folded state to whoever `watch()`ed,
 * and `idle()` clears it. Kept apart from the DOM so a test can drive it.
 */
export function createProgress() {
  const watchers = new Set();
  let current = null;
  const publish = () => watchers.forEach((fn) => fn(current));
  return {
    get current() { return current; },
    set(step, detail) { current = progressState(step, detail); publish(); return current; },
    idle() { current = null; publish(); },
    watch(fn) { watchers.add(fn); fn(current); return () => watchers.delete(fn); },
  };
}

/**
 * A trace event → the step it means for the strip, or null when it is not
 * one a person would want to see. The same names the desktop narrates
 * (runActivity.js), reduced to a label: where the seconds go on a slow
 * turn — picking tools, the model call, the wait behind another turn.
 */
export function fromTrace(p) {
  if (!p || typeof p !== "object") return null;
  const m = p.metadata && typeof p.metadata === "object" ? p.metadata : {};
  if (p.eventType === "tool_call") return { step: "tool", detail: String(p.name || "tool") };
  switch (p.name) {
    case "admission_waited": {
      const s = Math.round((Number(m.waitedMs) || 0) / 1000);
      return { step: "queued", detail: `Waited ${s}s for another turn to finish`, note: true };
    }
    case "route_decision": {
      const cats = Array.isArray(m.categories) ? m.categories : [];
      return { step: "thinking", detail: `Picking tools${cats.length ? ` · ${cats.join(", ")}` : ""}` };
    }
    case "memory_injected":
      return { step: "thinking", detail: "Recalling memory" };
    case "llm_call": {
      if (p.status && p.status !== "running") return null;
      const n = Number(m.iteration) || 0;
      const model = typeof m.model === "string" ? m.model : "";
      return { step: "thinking", detail: `Thinking${n > 1 ? ` (step ${n})` : ""}${model ? ` · ${model}` : ""}` };
    }
    case "llm_call_failed":
      return { step: "error", detail: String(m.error || "the model did not answer") };
    case "stm_offload":
      return { step: "context", detail: `Stored ${Number(m.chars) || 0} characters aside`, note: true };
    default:
      return null;
  }
}
