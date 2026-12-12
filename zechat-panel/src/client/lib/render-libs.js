// The heavy renderers the desktop loads as page scripts — highlight.js for
// code, KaTeX for formulas, Mermaid for diagrams — loaded here the first time a
// message needs one, and published on `window` where chatMarkdown.js looks for
// them. A message drawn before its library arrives is drawn again after.

const NEEDS = {
  hljs: (text) => /```/.test(text),
  // chatMarkdown.js's own math tokens: $$…$$, \[…\], \(…\), and $…$ with no
  // space inside either dollar — so "$5 and $6" is prices, not a formula.
  katex: (text) => /\$\$[\s\S]+?\$\$|\\\[|\\\(|\$(?!\s)(?:\\.|[^$\n])+?(?<!\s)\$/.test(text),
  mermaid: (text) => /```\s*mermaid/i.test(text),
};

const LOADERS = {
  hljs: async () => (await import("highlight.js/lib/common")).default,
  katex: async () => {
    await import("katex/dist/katex.min.css");
    return (await import("katex")).default;
  },
  mermaid: async () => (await import("mermaid")).default,
};

const loading = new Map();

/** Whether `text` calls for a library that is not on the page yet. */
export function needsRenderLibs(text, scope = globalThis) {
  const source = String(text || "");
  return Object.keys(NEEDS).some((name) => !scope[name] && NEEDS[name](source));
}

/** Loads what `text` needs; true when something new arrived. Never rejects. */
export async function loadRenderLibs(text, scope = globalThis, loaders = LOADERS) {
  const source = String(text || "");
  const wanted = Object.keys(NEEDS).filter((name) => !scope[name] && NEEDS[name](source));
  if (!wanted.length) return false;
  const results = await Promise.all(wanted.map((name) => {
    if (!loading.has(name)) {
      loading.set(name, loaders[name]().then((lib) => { scope[name] = lib; return true; })
        .catch((err) => { loading.delete(name); console.warn(`[zechat] ${name} unavailable`, err); return false; }));
    }
    return loading.get(name);
  }));
  return results.some(Boolean);
}
