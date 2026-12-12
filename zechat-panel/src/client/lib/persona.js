// Who ZeChat looks like on this device: the kawaii mascot in one of five
// colours, each a member of ZeChat's Lemurian team. Maki, Hai Hai and Sifa
// are the desktop's own (zechat src/modules/personas.js, and the voices its
// default system prompt describes in src-tauri/src/prompt.rs) — same ids,
// names and characters; Hai Hai, an aye-aye, wears its night-grey here. Tsiky
// (a mouse lemur, the pink mascot people know) and Vari (a ruffed lemur)
// complete the five colours. The colour tints the mascot and the page's
// kawaii highlight (`--pink`: selection, focus of a reply, the scrollbar);
// the brand's violet stays. One table is the only source: the CSS is
// generated from it (`personaCss`), so adding a persona is adding a row.
//
// `prompt` is where each persona's voice will live: a few lines meant for
// ZeChat's system prompt, so the agent speaks the way its mascot looks. Not
// sent yet — the desktop has to learn to take it first (`personaPrompt`).

export const PERSONAS = [
  {
    id: "tsiky", name: "Tsiky", species: "Mouse lemur", character: "Sweet and warm",
    prompt: "You are Tsiky, of ZeChat's Lemurian team: warm, gentle and encouraging. Kind words and a light touch of joy, never syrupy; always factual.",
    light: { mascot: "#ff9dc4", hi: "#ffd6e6", cheek: "rgba(255, 110, 150, .55)", pink: "#ff7eb3", soft: "#ffe1ec" },
    dark: { mascot: "#ff8fc0", hi: "#ffc6dd", cheek: "rgba(255, 120, 170, .5)", pink: "#ff8fc0", soft: "#46283a" },
  },
  {
    id: "maki", name: "Maki", species: "Ring-tailed lemur", character: "The calm guide",
    prompt: "You are Maki, of ZeChat's Lemurian team: calm, kind and direct. Turn everyday questions into simple, useful answers; always factual.",
    light: { mascot: "#8ec5ff", hi: "#d9ecff", cheek: "rgba(255, 130, 170, .45)", pink: "#48a7f4", soft: "#dcecff" },
    dark: { mascot: "#7fb8ff", hi: "#c4e0ff", cheek: "rgba(255, 140, 180, .4)", pink: "#7fb8ff", soft: "#1f3350" },
  },
  {
    id: "hai", name: "Hai Hai", species: "Aye-aye", character: "The curious explorer",
    prompt: "You are Hai Hai, of ZeChat's Lemurian team: curious, observant and precise. Dig into a lead, connect the details, share the discovery clearly; always factual.",
    light: { mascot: "#bcc2cc", hi: "#eef0f3", cheek: "rgba(255, 130, 160, .38)", pink: "#7d8697", soft: "#eceef2" },
    dark: { mascot: "#a9afbb", hi: "#dde0e6", cheek: "rgba(255, 140, 170, .35)", pink: "#b3b9c4", soft: "#2f323a" },
  },
  {
    id: "sifa", name: "Sifa", species: "Sifaka", character: "The bright organiser",
    prompt: "You are Sifa, of ZeChat's Lemurian team: warm, encouraging and well structured. Give rhythm to ideas, messages and action lists; always factual.",
    light: { mascot: "#8fdcb0", hi: "#dcf6e6", cheek: "rgba(255, 130, 160, .42)", pink: "#42b996", soft: "#dcf5e8" },
    dark: { mascot: "#7fd6a6", hi: "#c6efd8", cheek: "rgba(255, 140, 170, .38)", pink: "#7fd6a6", soft: "#1f3b2d" },
  },
  {
    id: "vari", name: "Vari", species: "Ruffed lemur", character: "Bright and upbeat",
    prompt: "You are Vari, of ZeChat's Lemurian team: energetic and upbeat. Positive, lively and motivating, and still to the point; always factual.",
    light: { mascot: "#ffb877", hi: "#ffe6cc", cheek: "rgba(255, 110, 120, .45)", pink: "#ff9437", soft: "#ffe8d4" },
    dark: { mascot: "#ffb36b", hi: "#ffdcb8", cheek: "rgba(255, 120, 130, .42)", pink: "#ffb36b", soft: "#47301c" },
  },
];

// The pink mascot people already know.
export const DEFAULT_PERSONA = "tsiky";
const KEY = "zechat.persona";

/** The persona of that id, or the default one. */
export function personaOf(id) {
  return PERSONAS.find((p) => p.id === id) || PERSONAS.find((p) => p.id === DEFAULT_PERSONA);
}

export function loadPersona(storage) {
  try { return personaOf(storage?.getItem(KEY)).id; } catch { return DEFAULT_PERSONA; }
}

export function savePersona(id, storage) {
  const persona = personaOf(id);
  try { storage?.setItem(KEY, persona.id); } catch { /* kept for this visit only */ }
  return persona.id;
}

/** Puts the persona on the page: every mascot and highlight follows. */
export function applyPersona(id, root = globalThis.document?.documentElement) {
  const persona = personaOf(id);
  root?.setAttribute("data-persona", persona.id);
  return persona.id;
}

/** The lines for ZeChat's system prompt that give the agent this persona's voice. */
export function personaPrompt(id) {
  return personaOf(id).prompt;
}

const vars = (c) => `--mascot: ${c.mascot}; --mascot-hi: ${c.hi}; --mascot-cheek: ${c.cheek}; --pink: ${c.pink}; --pink-soft: ${c.soft};`;

/**
 * The stylesheet: each persona's colours on the page (`:root[data-persona]`)
 * and on a swatch of its own (`.persona-swatch[data-persona]`), light, then
 * dark — chosen, or the system's when the theme follows it. Specific enough
 * to win over the theme's own `:root` rules, which name the default colours.
 */
export function personaCss() {
  const out = [];
  for (const p of PERSONAS) {
    const sel = `[data-persona="${p.id}"]`;
    out.push(`:root${sel}, .persona-swatch${sel} { ${vars(p.light)} }`);
    out.push(`:root[data-theme="dark"]${sel}, :root[data-theme="dark"] .persona-swatch${sel} { ${vars(p.dark)} }`);
    out.push(`@media (prefers-color-scheme: dark) { :root:not([data-theme="light"])${sel}, :root:not([data-theme="light"]) .persona-swatch${sel} { ${vars(p.dark)} } }`);
  }
  return out.join("\n");
}

/** Adds the generated stylesheet to the page, once. */
export function installPersonaStyles(doc = globalThis.document) {
  if (!doc || doc.getElementById("persona-css")) return;
  const style = doc.createElement("style");
  style.id = "persona-css";
  style.textContent = personaCss();
  doc.head.appendChild(style);
}
