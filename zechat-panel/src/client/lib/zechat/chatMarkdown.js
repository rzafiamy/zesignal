// ChatMarkdown — rich, safe and extensible Markdown rendering for chat bubbles.
// Parsing stays synchronous for streaming; expensive enhancements (Mermaid,
// media players, lightboxes) are applied only when a turn is finalized.
import { h, escapeHtml, toast, raw, icon } from "zesdk";
import { marked } from "marked";
import DOMPurify from "dompurify";
// The follow-up chips are one row of the auxiliary-output registry, so their
// shape rule lives there with the others rather than being re-invented here.
import { normalizeNext } from "./assist.js";
import { getIntlLocale, t } from "./i18n.js";
// Every card type, alias and field label comes from the catalog; the engine
// interprets its declarative entries (see docs/CARDS.md).
import {
  CARD_TYPES, CARD_TYPE_ALIASES, CARD_FIELD_LABELS, DECLARED_FIELDS, accentStyle, labelText, linkButtons,
  mapCard, rowList, safeCardUrl, sectionList, videoPlayer, videoProvider, YOUTUBE_ID
} from "./cards/engine.js";

const enhancementPlugins = [];
let richBlockId = 0;
let markdownRenderId = 0;
let mermaidThemeSignature = "";
let mermaidThemeObserverInstalled = false;
let activeFootnoteContext = null;

/**
 * Sanitizes model-authored HTML before it reaches the DOM.
 *
 * Fails **closed**: everything passed here is untrusted output, so a missing or
 * broken purifier must not silently downgrade the app to raw insertion. Better
 * an empty bubble the user can report than a working prompt-injection vector —
 * with `withGlobalTauri` on, an injected script reaches the whole IPC surface.
 */
function sanitize(html, options) {
  // The browser build exports an initialized purifier. The function fallback
  // keeps parser-only Node tests usable without weakening the browser path.
  const purifier = typeof DOMPurify?.sanitize === "function"
    ? DOMPurify
    : (typeof DOMPurify === "function" ? DOMPurify(window) : null);
  if (typeof purifier?.sanitize !== "function") {
    console.error("[chatMarkdown] DOMPurify unavailable — refusing to render unsanitized HTML.");
    return "";
  }
  return purifier.sanitize(html, options);
}

// --- remote images -------------------------------------------------------------
//
// The webview's CSP lets images load only from the bundle, `data:` and
// YouTube's thumbnail hosts. Any other picture a reply shows — an image-search
// tile, a Markdown `![](https://…)` — is fetched by the backend and comes back
// as a `data:` URL. The loader is injected at boot rather than imported, so
// this module stays importable without the IPC bridge; with no loader (tests,
// a plain browser) an image keeps its own URL.

/** Hosts the CSP already allows directly (tauri.conf.json `img-src`). */
const DIRECT_IMAGE_HOSTS = new Set(["i.ytimg.com", "img.youtube.com"]);
/** Previews kept per session; a re-render of the same reply reuses them. */
const REMOTE_IMAGE_CACHE = 200;
let remoteImageLoader = null;
const remoteImages = new Map();

/** `loader(url)` must resolve to a `data:image/…` URL. Pass null to load directly again. */
export function setRemoteImageLoader(loader) {
  remoteImageLoader = typeof loader === "function" ? loader : null;
  remoteImages.clear();
}

function viaLoader(url) {
  if (!remoteImageLoader) return false;
  try {
    const parsed = new URL(url);
    return /^https?:$/.test(parsed.protocol) && !DIRECT_IMAGE_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
}

function loadRemoteImage(url) {
  let pending = remoteImages.get(url);
  if (pending) return pending;
  pending = Promise.resolve()
    .then(() => remoteImageLoader(url))
    .then((src) => {
      if (typeof src !== "string" || !src.startsWith("data:image/")) throw new Error("no preview");
      return src;
    });
  // A failure is not remembered: the site may answer next time.
  pending.catch(() => remoteImages.delete(url));
  if (remoteImages.size >= REMOTE_IMAGE_CACHE) remoteImages.delete(remoteImages.keys().next().value);
  remoteImages.set(url, pending);
  return pending;
}

/** Points `img` at `url`: directly where the CSP allows it, through the backend otherwise. */
function showRemoteImage(img, url) {
  if (!viaLoader(url)) {
    img.setAttribute("src", url);
    return;
  }
  img.removeAttribute("src");
  img.dataset.remoteSrc = url;
  img.classList.add("is-loading");
  loadRemoteImage(url).then((src) => {
    img.setAttribute("src", src);
    img.classList.remove("is-loading");
  }, () => {
    img.classList.remove("is-loading");
    img.classList.add("is-unavailable");
    img.closest(".zc-card__tile")?.classList.add("is-unavailable");
  });
}

/** Public extension point for future Markdown syntaxes and DOM components. */
export function registerChatMarkdownPlugin({ markedExtension, enhance } = {}) {
  if (markedExtension) marked.use(markedExtension);
  if (typeof enhance === "function") enhancementPlugins.push(enhance);
}

function renderFormula(source, displayMode) {
  try {
    if (!window.katex) throw new Error("KaTeX unavailable");
    return window.katex.renderToString(source, {
      displayMode,
      throwOnError: false,
      strict: "warn",
      trust: false,
      output: "htmlAndMathml"
    });
  } catch {
    return `<code class="zc-math-source">${escapeHtml(source)}</code>`;
  }
}

function footnoteSlug(value) {
  return String(value || "note")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "note";
}

function collectFootnotes(source) {
  const definitions = new Map();
  const pattern = /^\[\^([^\]\n]+)\]:[ \t]*(.*(?:\n(?: {2,}|\t).*)*)/gm;
  for (const match of source.matchAll(pattern)) {
    const body = match[2]
      .split("\n")
      .map((line, index) => index === 0 ? line : line.replace(/^(?: {2,}|\t)/, ""))
      .join("\n")
      .trim();
    definitions.set(match[1].trim().toLowerCase(), body);
  }
  return {
    prefix: `zc-fn-${++markdownRenderId}`,
    definitions,
    order: [],
    references: new Map()
  };
}

function renderFootnotes(context) {
  if (!context.order.length) return "";
  const items = context.order.map((id, index) => {
    const number = index + 1;
    const slug = footnoteSlug(id);
    const definition = marked.parseInline(context.definitions.get(id) || "");
    const referenceCount = context.references.get(id) || 1;
    const backrefs = Array.from({ length: referenceCount }, (_, refIndex) => {
      const suffix = refIndex ? `-${refIndex + 1}` : "";
      const label = referenceCount > 1 ? `Retour à l’appel ${refIndex + 1}` : "Retour au texte";
      return `<a class="zc-footnote__backref" href="#${context.prefix}-ref-${slug}${suffix}" aria-label="${label}">↩</a>`;
    }).join(" ");
    return `<li id="${context.prefix}-note-${slug}"><span class="zc-footnote__number">${number}.</span><div class="zc-footnote__content">${definition} ${backrefs}</div></li>`;
  }).join("");
  return `<section class="zc-footnotes" aria-label="Notes de bas de page"><ol>${items}</ol></section>`;
}

registerChatMarkdownPlugin({
  markedExtension: {
    extensions: [
      {
        name: "footnoteDefinition",
        level: "block",
        start(src) { return src.search(/^\[\^[^\]\n]+\]:/m); },
        tokenizer(src) {
          const match = /^\[\^([^\]\n]+)\]:[ \t]*(.*(?:\n(?: {2,}|\t).*)*)(?:\n|$)/.exec(src);
          if (match) return { type: "footnoteDefinition", raw: match[0] };
        },
        renderer() { return ""; }
      },
      {
        name: "footnoteReference",
        level: "inline",
        start(src) { return src.indexOf("[^"); },
        tokenizer(src) {
          const match = /^\[\^([^\]\n]+)\]/.exec(src);
          if (!match) return;
          const id = match[1].trim().toLowerCase();
          if (!activeFootnoteContext?.definitions.has(id)) return;
          return { type: "footnoteReference", raw: match[0], id };
        },
        renderer(token) {
          const context = activeFootnoteContext;
          if (!context) return escapeHtml(token.raw);
          if (!context.order.includes(token.id)) context.order.push(token.id);
          const number = context.order.indexOf(token.id) + 1;
          const count = (context.references.get(token.id) || 0) + 1;
          context.references.set(token.id, count);
          const slug = footnoteSlug(token.id);
          const suffix = count > 1 ? `-${count}` : "";
          return `<sup class="zc-footnote-ref" id="${context.prefix}-ref-${slug}${suffix}"><a href="#${context.prefix}-note-${slug}" aria-label="Note ${number}">${number}</a></sup>`;
        }
      },
      {
        name: "artifactMention",
        level: "inline",
        start(src) {
          return [src.indexOf("@[artifact]"), src.indexOf("[[artifact:"), src.indexOf("zechat://library/")]
            .filter((index) => index >= 0)
            .sort((a, b) => a - b)[0];
        },
        tokenizer(src) {
          const explicit = /^@\[artifact\]\(([^)\n]+)\)/i.exec(src);
          const wiki = /^\[\[artifact:([^\]\n]+)\]\]/i.exec(src);
          const portable = /^(zechat:\/\/library\/[^\s)\]<>]+)/i.exec(src);
          const match = explicit || wiki || portable;
          if (!match) return;
          const rawName = portable ? match[1].slice("zechat://library/".length) : match[1];
          let name = rawName.trim();
          try { name = decodeURIComponent(name); } catch {}
          return { type: "artifactMention", raw: match[0], name };
        },
        renderer(token) {
          const href = `zechat://library/${encodeURIComponent(token.name)}`;
          return `<a class="zc-artifact-chip" href="${escapeHtml(href)}" title="Ouvrir ${escapeHtml(token.name)}"><span class="zc-artifact-chip__icon" aria-hidden="true">◈</span><span>${escapeHtml(token.name)}</span></a>`;
        }
      },
      {
        name: "mathBlock",
        level: "block",
        start(src) {
          const dollar = src.indexOf("$$");
          const bracket = src.indexOf("\\[");
          return [dollar, bracket].filter((index) => index >= 0).sort((a, b) => a - b)[0];
        },
        tokenizer(src) {
          const dollars = /^\$\$\s*([\s\S]+?)\s*\$\$(?:\n|$)/.exec(src);
          if (dollars) return { type: "mathBlock", raw: dollars[0], text: dollars[1] };
          const brackets = /^\\\[\s*([\s\S]+?)\s*\\\](?:\n|$)/.exec(src);
          if (brackets) return { type: "mathBlock", raw: brackets[0], text: brackets[1] };
        },
        renderer(token) {
          return `<div class="zc-math zc-math--block">${renderFormula(token.text, true)}</div>`;
        }
      },
      {
        name: "mathInline",
        level: "inline",
        start(src) {
          const dollar = src.indexOf("$");
          const paren = src.indexOf("\\(");
          return [dollar, paren].filter((index) => index >= 0).sort((a, b) => a - b)[0];
        },
        tokenizer(src) {
          const dollars = /^\$(?!\s)((?:\\.|[^$\n])+?)(?<!\s)\$/.exec(src);
          if (dollars) return { type: "mathInline", raw: dollars[0], text: dollars[1] };
          const parens = /^\\\(((?:\\.|[^\n])+?)\\\)/.exec(src);
          if (parens) return { type: "mathInline", raw: parens[0], text: parens[1] };
        },
        renderer(token) {
          return `<span class="zc-math zc-math--inline">${renderFormula(token.text, false)}</span>`;
        }
      },
      {
        name: "videoEmbed",
        level: "inline",
        start(src) { return src.indexOf("@[video]"); },
        tokenizer(src) {
          const match = /^@\[video\]\((https?:\/\/[^\s)]+)(?:\s+["']([^"']+)["'])?\)/i.exec(src);
          if (!match) return;
          return { type: "videoEmbed", raw: match[0], href: match[1], title: match[2] || "Vidéo" };
        },
        renderer(token) {
          return `<span class="zc-video-embed" data-video-url="${escapeHtml(token.href)}" data-video-title="${escapeHtml(token.title)}"></span>`;
        }
      }
    ]
  }
});

marked.use({
  gfm: true,
  breaks: false,
  renderer: {
    link({ href, title, text }) {
      const safeHref = escapeHtml(href || "");
      const safeTitle = title ? ` title="${escapeHtml(title)}"` : "";
      return `<a href="${safeHref}"${safeTitle} target="_blank" rel="noopener noreferrer">${text}</a>`;
    },
    code({ text, lang }) {
      const language = String(lang || "").trim().split(/\s+/)[0].toLowerCase();
      const languageAttr = language ? ` data-language="${escapeHtml(language)}"` : "";
      const languageClass = language ? ` class="language-${escapeHtml(language)}"` : "";
      return `<pre${languageAttr}><code${languageClass}>${escapeHtml(String(text || "").replace(/\n$/, ""))}</code></pre>`;
    }
  }
});

export function renderChatMarkdown(text) {
  const source = String(text || "");
  const context = collectFootnotes(source);
  activeFootnoteContext = context;
  let rendered;
  try {
    rendered = marked.parse(source) + renderFootnotes(context);
  } finally {
    activeFootnoteContext = null;
  }
  return sanitize(rendered, {
    ADD_ATTR: ["target", "loading"],
    // DOMPurify's default scheme list plus `zechat:` for artifact refs, and
    // deliberately *without* `data:`/`blob:`. A model-authored
    // `data:text/html,<script>` link is a one-click same-origin script vector,
    // and the model has no legitimate reason to emit one. Inline images are
    // unaffected: DOMPurify allows `data:` on img/audio/video/source/track
    // whatever this pattern says. Blob URLs are only ever built in JS (TTS
    // playback), so they never travel through here.
    ALLOWED_URI_REGEXP: /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|zechat):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i
  });
}

function copyRichBlockText(button, text) {
  navigator.clipboard.writeText(text).then(() => {
    button.classList.add("is-copied");
    button.querySelector("span:last-child").textContent = "Copié";
    setTimeout(() => {
      button.classList.remove("is-copied");
      const label = button.dataset.defaultLabel;
      if (label) button.querySelector("span:last-child").textContent = label;
    }, 1400);
  }).catch(() => toast.error(t("Impossible de copier ce contenu.")));
}

function richBlockButton(label, iconName, onclick, title = label) {
  label = t(label);
  title = t(title);
  return h("button", {
    type: "button",
    class: "zc-rich-block__button",
    title,
    "data-default-label": label,
    onclick
  }, raw(icon(iconName, 13)), h("span", {}, label));
}

// Cards: content the model composes for somewhere *else*.
//
// A reply is prose to be read; `create_document` writes a file to be opened.
// Between them sits the thing this app had no shape for — text that leaves by
// the clipboard. A mail, an SMS, a post, a poem. Rendered as prose it arrives
// tangled with the commentary around it, and copying it drags the markdown
// asterisks along; rendered as a code block it comes out monospaced, which
// makes an email look like a config file.
//
// So: a small registry of use-case cards, and the body kept as **plain text**
// with its line breaks intact. Plain text is not a shortcut — it is the feature.
// A poem is its line breaks, and a copy that pastes clean is the whole point.
//
// The registry is data: src/modules/cards/catalog.js. Adding a type is one
// entry there — renderer and system prompt both read it — and `enhanceCode`
// skips these fences by asking the registry rather than naming them.

/**
 * Card text arrives from a model, not from a document. Two things reliably go
 * wrong with it and both are display bugs, not content:
 *
 * - the line breaks come through as the two characters `\n` (a JSON body
 *   pasted into a plain fence, or a double-escaped payload), which turns a
 *   structured e-mail into one unreadable paragraph;
 * - the em dash used as a separator (` — `) reads as noise in a message the
 *   user is about to paste elsewhere, so it becomes a comma.
 */
function normalizeCardText(value) {
  return String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/\\r\\n|\\n|\\r/g, "\n")
    // Only spaces around it, never a line break: a dash opening a line is a
    // bullet, and merging that line into the previous one would lose the list.
    // A dash between two numbers is a range ("18 – 32 °C"), not a separator.
    .replace(/(?<=\S)(?:[ \t]*[—–][ \t]+|[ \t]+[—–][ \t]*)/g,
      (match, offset, text) => (/\d[ \t]*$/.test(text.slice(0, offset)) && /^[ \t]*\d/.test(text.slice(offset + match.length))
        ? match
        : ", "));
}

/**
 * Splits a card fence into its head and its body.
 *
 * The head is optional `key: value` lines closed by a `---` rule. No head at
 * all is the common case and must work: ```` ```message ```` with nothing but
 * text in it is a valid card. Exported for the tests, which is also why it is
 * pure — every rendering decision below is a function of what this returns.
 */
export function parseCardSource(text) {
  const source = normalizeCardText(text).replace(/\n+$/, "");
  const head = {};
  const separator = source.indexOf("\n---");
  // A `---` that is not on its own line is content, not a rule.
  const closes = separator >= 0 && /^\n---[ \t]*(\n|$)/.test(source.slice(separator));
  if (!closes) return { head, body: source };

  const headText = source.slice(0, separator);
  // A head is only a head if every line of it is `key: value`. Anything else
  // means the `---` was the author's own divider and the whole fence is body.
  const lines = headText.split("\n").filter((line) => line.trim());
  const pairs = lines.map((line) => /^([A-Za-z][\w-]*)\s*:\s*(.*)$/.exec(line.trim()));
  if (!lines.length || pairs.some((match) => !match)) return { head, body: source };

  pairs.forEach((match) => { head[match[1].toLowerCase()] = match[2].trim(); });
  return { head, body: source.slice(separator).replace(/^\n---[ \t]*\n?/, "") };
}

/** The type entry and channel entry a fence resolves to, both always defined. */
function resolveCard(type, head) {
  const spec = CARD_TYPES[type];
  if (!spec) return null;
  if (!spec.channels) {
    return { spec, channel: spec, channelName: type };
  }
  const names = Object.keys(spec.channels);
  const requested = String(head.channel || "").trim().toLowerCase();
  const channel = spec.channels[requested] || spec.channels[names[0]];
  return { spec, channel, channelName: spec.channels[requested] ? requested : names[0] };
}

// `chatbot-ai` emits its cards as a JSON object inside a generic `card` fence
// (or `card:email`). Accept that wire format as well as Zechat's lighter
// header/body format, otherwise an otherwise-valid action card looks like a
// code sample here.

/** Every head key a JSON payload may carry: the fields entries declare plus the few read directly. */
const HEAD_KEYS = [...new Set([...DECLARED_FIELDS, "time", "place", "url", "icon", "high", "low", "humidity", "wind"])];

function knownCardType(value) {
  const type = String(value || "").trim().toLowerCase();
  const resolved = CARD_TYPE_ALIASES[type] || type;
  return CARD_TYPES[resolved] ? resolved : "";
}

function cardLanguage(code) {
  return [...code.classList]
    .find((name) => name.startsWith("language-"))
    ?.slice("language-".length).toLowerCase() || "";
}

/** `2026-06-13T20:21:41Z` reads as a date, not as a timestamp, in a row. */
function shortDate(value) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return text;
  return date.toLocaleDateString(getIntlLocale(), { day: "numeric", month: "short" });
}

function formatTemperature(value) {
  const number = Number(value);
  return Number.isFinite(number) ? `${Math.round(number)} °C` : String(value ?? "").trim();
}

/** `pop` arrives 0–1 from the weather tools and 0–100 from a few others. */
function formatChance(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return String(value ?? "").trim();
  return `${Math.round(number <= 1 ? number * 100 : number)} %`;
}

/** Open-Meteo's numeric weather codes show up in several MCP adapters. Keep
 * that transport detail here, at the UI boundary, instead of asking every
 * model reply to know which code table its server happened to expose. */
function weatherFromCode(value) {
  const code = Number(value);
  if (!Number.isFinite(code)) return { condition: "", icon: "" };
  if (code === 0) return { condition: t("Ciel clair"), icon: "☀️" };
  if ([1, 2].includes(code)) return { condition: t("Peu nuageux"), icon: "🌤️" };
  if (code === 3) return { condition: t("Couvert"), icon: "☁️" };
  if ([45, 48].includes(code)) return { condition: t("Brouillard"), icon: "🌫️" };
  if ([51, 53, 55, 56, 57].includes(code)) return { condition: t("Bruine"), icon: "🌦️" };
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return { condition: t("Pluie"), icon: "🌧️" };
  if ([71, 73, 75, 77, 85, 86].includes(code)) return { condition: t("Neige"), icon: "❄️" };
  if ([95, 96, 99].includes(code)) return { condition: t("Orage"), icon: "⛈️" };
  return { condition: "", icon: "" };
}

/** Turns Open-Meteo's column-oriented `daily` object into forecast rows. */
function dailyRows(value) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== "object") return [];
  const dates = value.time || value.date || value.dates || [];
  if (!Array.isArray(dates)) return [];
  return dates.map((date, index) => Object.fromEntries(Object.entries(value).map(([key, item]) =>
    [key, Array.isArray(item) ? item[index] : item]).concat([["date", date]])));
}

function firstArray(data, keys) {
  for (const key of keys) if (Array.isArray(data[key]) && data[key].length) return data[key];
  return null;
}

/**
 * Where a row's three parts come from when the payload did not name them
 * `title` / `meta` / `value`: the keys the makix tools return for a place, a
 * food, a programme, a road or a lookup. The first key present wins, and a key
 * already used as the title is never repeated as the meta.
 */
const ROW_TITLE_KEYS = ["title", "name", "place", "label", "food", "road", "programme", "program", "ip", "channel"];
const ROW_META_KEYS = ["meta", "detail", "subtitle", "info", "channel", "date", "commune", "location", "org",
  "genres", "portion", "services", "offset"];
const ROW_VALUE_KEYS = ["value", "time", "kcal", "calories", "price", "km", "rating", "distance"];
/** Units a bare number gets, by the key it came from. */
const ROW_UNITS = { kcal: " kcal", calories: " kcal", km: " km", price: " €" };

function pickKey(entry, keys, taken = "") {
  const key = keys.find((name) => name !== taken && entry[name] != null && String(entry[name]).trim()
    && typeof entry[name] !== "object");
  return key ? { key, value: String(entry[key]).trim() } : { key: "", value: "" };
}

/** One row per item: `title` on the left with its `meta` under it, `value` on the right. */
function rowItems(list) {
  return list.map((entry) => {
    if (typeof entry === "string") return { title: entry.trim(), meta: "", value: "", url: "" };
    if (!entry || typeof entry !== "object") return null;
    const title = pickKey(entry, ROW_TITLE_KEYS);
    const meta = pickKey(entry, ROW_META_KEYS, title.key);
    const value = pickKey(entry, ROW_VALUE_KEYS, title.key);
    const unit = ROW_UNITS[value.key] && /^-?\d+([.,]\d+)?$/.test(value.value) ? ROW_UNITS[value.key] : "";
    return {
      title: title.value,
      meta: meta.key === "date" ? shortDate(meta.value) : meta.value,
      value: `${value.value}${unit}`,
      url: safeCardUrl(entry.url || entry.link || entry.href)
    };
  }).filter((item) => item?.title);
}

/** An image hit: the picture itself, the page it came from, a caption. http(s) only, both. */
function imageItems(list) {
  return list.map((entry) => {
    if (typeof entry === "string") entry = { url: entry };
    if (!entry || typeof entry !== "object") return null;
    const src = safeCardUrl(entry.image || entry.src || entry.url);
    if (!src) return null;
    const size = entry.width && entry.height ? `${entry.width}×${entry.height}` : "";
    return {
      src,
      page: safeCardUrl(entry.page_url || entry.page || entry.source || entry.link) || src,
      title: String(entry.title || entry.alt || entry.caption || "").trim(),
      meta: [entry.domain || entry.site, size].map((part) => String(part ?? "").trim()).filter(Boolean).join(" · ")
    };
  }).filter(Boolean);
}

/**
 * One discovery row, whatever the payload called its keys. A row without a
 * title is dropped rather than rendered as an empty link.
 */
function resultItems(list) {
  return list.map((entry) => {
    if (typeof entry === "string") return { title: entry.trim(), url: "", meta: "", description: "" };
    if (!entry || typeof entry !== "object") return null;
    const meta = [entry.channel || entry.source || entry.site, shortDate(entry.published_at || entry.date || entry.published)]
      .map((part) => String(part ?? "").trim()).filter(Boolean).join(" · ");
    return {
      title: String(entry.title || entry.name || entry.label || "").trim(),
      url: safeCardUrl(entry.url || entry.link || entry.href),
      meta,
      description: String(entry.description || entry.snippet || entry.summary || "").trim()
    };
  }).filter((item) => item?.title);
}

/**
 * A day just as often carries its two temperatures in one string —
 * `"17.8–32.7°C"` — as in a `high`/`low` pair. Reading only the pair drops the
 * temperatures from the row entirely, which is the one number a forecast is
 * for. A lone value is the high; a range is high/low in the order written.
 */
function temperatureRange(value) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const parts = text.split(/\s*(?:[–—]|\.\.|\bto\b|(?<=\d)\s*-\s*(?=\d))\s*/);
  if (parts.length < 2) return { high: text, low: null };
  // The unit is usually written once, at the end of the range.
  const unit = /[^\d.,\s-]+$/.exec(parts[1])?.[0] || "";
  const low = /[^\d.,\s-]/.test(parts[0]) ? parts[0] : `${parts[0]}${unit}`;
  return { high: parts[1], low };
}

/** One forecast row per day: the shape the week is the point of the card. */
function forecastDays(list) {
  return dailyRows(list).map((entry) => {
    if (!entry || typeof entry !== "object") return null;
    const day = String(entry.date || entry.day || entry.label || "").trim();
    const range = temperatureRange(entry.temperature ?? entry.temp ?? entry.temps);
    const coded = weatherFromCode(entry.weather_code ?? entry.weathercode ?? entry.code);
    return {
      day: shortDate(day) || day,
      icon: String(entry.icon || entry.emoji || coded.icon || "").trim(),
      condition: String(entry.condition || entry.description || entry.summary || coded.condition || "").trim(),
      high: entry.high ?? entry.temp_max_c ?? entry.temperature_2m_max ?? entry.max ?? range?.high ?? null,
      low: entry.low ?? entry.temp_min_c ?? entry.temperature_2m_min ?? entry.min ?? range?.low ?? null,
      pop: entry.pop ?? entry.precipitation_probability_max ?? entry.precipitation_chance ?? entry.rain_chance ?? entry.precipitation ?? null
    };
  }).filter((item) => item && (item.day || item.condition));
}

/** Escapes the raw line breaks a model leaves inside JSON string literals. */
function escapeJsonNewlines(source) {
  let inString = false;
  let escaped = false;
  let out = "";
  for (const char of String(source)) {
    if (escaped) { out += char; escaped = false; continue; }
    if (char === "\\") { out += char; escaped = inString; continue; }
    if (char === '"') { inString = !inString; out += char; continue; }
    if (inString && (char === "\n" || char === "\r")) { out += char === "\n" ? "\\n" : ""; continue; }
    out += char;
  }
  return out;
}

function jsonCardSource(source, fenceType) {
  let data;
  try {
    data = JSON.parse(source);
  } catch {
    // A model writing a multi-line body inside JSON usually leaves the line
    // breaks raw, which is invalid JSON. Escaping them inside string literals
    // rescues the card instead of falling back to a wall of braces.
    try { data = JSON.parse(escapeJsonNewlines(source)); } catch { return null; }
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;

  const type = knownCardType(data.type || fenceType);
  if (!type) return null;
  const head = {};
  HEAD_KEYS
    .forEach((key) => {
      const value = Array.isArray(data[key]) ? data[key].filter((item) => typeof item !== "object").join(", ") : data[key];
      if (value != null && typeof value !== "object" && String(value).trim()) head[key] = normalizeCardText(value).trim();
    });
  if (type === "post" && !head.platform && fenceType && fenceType !== "post") head.platform = fenceType;

  let body = data.body ?? data.message ?? data.text ?? data.content ?? data.description ?? data.notes
    ?? data.extract ?? data.summary ?? data.overview ?? "";
  if (type === "checklist" || type === "shopping") {
    const items = Array.isArray(data.items) ? data.items : (Array.isArray(data.list) ? data.list : null);
    if (items) body = items.map((item) => {
      const value = typeof item === "string" ? item : (item?.name || item?.item || item?.title || "");
      return value ? `- ${item?.done || item?.checked ? "[x] " : ""}${value}` : "";
    }).filter(Boolean).join("\n");
  }
  // A discovery payload is just as often a list of videos as a list of links,
  // and it arrives under `videos` as readily as under `results`. Without this
  // the whole payload lands nowhere: no head field matches, no body key
  // matches, and the card renders as an empty shell.
  // Chips carry no body and no head: the rows are the card.
  const chips = type === "suggest"
    ? normalizeNext(data.items || data.suggestions || data.next || data.actions || data.prompts)
    : null;
  let results = null;
  let days = null;
  if (["results", "youtube", "search", "link", "news"].includes(type)) {
    // `rows` too: models reach for the word the row cards use.
    const raw = firstArray(data, ["results", "videos", "items", "articles", "headlines", "rows"]);
    if (raw) results = resultItems(raw);
  }
  // A single video or link given as scalar fields is the same object as one
  // row of a list, so it goes down the same rich path instead of being a
  // title pill with nothing under it. Its title then lives in the row, not
  // twice on the card.
  let single = false;
  if (!results?.length && ["youtube", "link", "wiki", "movie"].includes(type) && safeCardUrl(head.url) && head.title) {
    results = resultItems([{ ...data, description: type === "youtube" || type === "link" ? data.description : "" }]);
    single = true;
    // Its description then reads in that row, not a second time above it.
    if (results[0]?.description && body === data.description) body = "";
  }
  const spec = CARD_TYPES[type];
  let rows = null;
  if (spec.presentation === "rows" && !spec.map?.row) {
    const raw = firstArray(data, ["rows", "items", "results", ...(spec.rows || [])]);
    if (raw) rows = rowItems(raw);
  }
  let images = null;
  if (spec.presentation === "gallery") {
    const raw = firstArray(data, ["images", "results", "items"]);
    if (raw) images = imageItems(raw);
  }
  if (type === "weather") {
    const current = data.current || data.current_weather || {};
    const coded = weatherFromCode(data.weather_code ?? data.weathercode ?? current.weather_code ?? current.weathercode);
    // Accept both ZeChat's portable card fields and the familiar shapes used
    // by forecast MCP servers. This is a lossless UI adaptation: values are
    // copied, never guessed, and makes one malformed model mapping less able
    // to erase a perfectly good tool result.
    if (!head.location) head.location = String(data.location || data.city || data.name || data.resolved_address || "").trim();
    if (!head.temperature && (data.temp ?? data.temperature_2m ?? current.temperature_2m ?? current.temperature) != null) {
      head.temperature = formatTemperature(data.temp ?? data.temperature_2m ?? current.temperature_2m ?? current.temperature);
    }
    if (!head.condition) head.condition = String(data.description || current.condition || coded.condition || "").trim();
    if (!head.icon && coded.icon) head.icon = coded.icon;
    if (!head.feels && (data.feels_like ?? data.apparent_temperature ?? current.apparent_temperature) != null) {
      head.feels = formatTemperature(data.feels_like ?? data.apparent_temperature ?? current.apparent_temperature);
    }
    if (!head.humidity && (data.relative_humidity_2m ?? current.relative_humidity_2m) != null) {
      head.humidity = `${data.relative_humidity_2m ?? current.relative_humidity_2m} %`;
    }
    if (!head.wind && (data.wind_speed_10m ?? current.wind_speed_10m ?? current.windspeed) != null) {
      head.wind = String(data.wind_speed_10m ?? current.wind_speed_10m ?? current.windspeed);
    }
    const rawDays = data.days || data.forecast || data.daily;
    if (rawDays) days = forecastDays(rawDays);
  }
  if (type === "weather") {
    // The prose above the card carries the trend; `advice` is the one line
    // worth keeping inside it, so it becomes the body when none was given.
    if (!String(body).trim() && data.advice) body = String(data.advice);
    if (data.temp != null && !head.temperature) head.temperature = formatTemperature(data.temp);
    // `"temperature": 21` and `"temperature": "21"` must read the same as
    // `"temp": 21`; anything non-numeric ("doux") is left as the model wrote it.
    ["temperature", "high", "low"].forEach((key) => {
      if (head[key] && /^-?\d+([.,]\d+)?$/.test(head[key])) head[key] = formatTemperature(head[key].replace(",", "."));
    });
    if (data.feels_like != null) head.feels = formatTemperature(data.feels_like);
    if (data.pop != null) head.pop = formatChance(data.pop);
  }
  // A catalog entry with a `map` describes the rest declaratively: what it
  // finds fills what the generic reading above left empty, and never more.
  const mapped = mapCard(data, spec);
  if (mapped) {
    Object.entries(mapped.head).forEach(([key, value]) => { head[key] = value; });
    if (!rows?.length && mapped.rows?.length) rows = mapped.rows;
    if (!String(body).trim() && mapped.body) body = mapped.body;
  }
  return {
    type, head, results, days, chips, rows, images, single, body: normalizeCardText(body).replace(/\n+$/, ""),
    sections: mapped?.sections || null, links: mapped?.links || null, copy: mapped?.copy || "",
    highlight: mapped?.highlight || "", detailLabel: mapped?.detailLabel || ""
  };
}

function cardSourceFor(pre) {
  const code = pre.querySelector("code");
  if (!code) return null;
  const lang = cardLanguage(code);
  const source = code.textContent || "";
  const direct = knownCardType(lang);
  if (direct) {
    // A direct fence can still carry JSON (a common model habit), in which
    // case normalise its fields rather than displaying the braces as prose.
    const parsed = jsonCardSource(source, direct);
    if (parsed) return parsed;
    const plain = { type: direct, results: null, days: null, chips: null, ...parseCardSource(source) };
    // ```suggest written as one prompt per line, the way a model writes a
    // list when it forgets the JSON form. The rows are still the card.
    if (direct === "suggest") {
      plain.chips = normalizeNext(plain.body.split("\n").map((line) => line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "").trim()).filter(Boolean));
      plain.body = "";
    }
    return plain;
  }
  // Models alternate between `card` and `cards`; accept both spellings, plus
  // their typed forms (`card:email`, `cards:email`).
  const fenceType = /^cards?(?::|-)([\w-]+)$/.exec(lang)?.[1] || "";
  if (lang !== "card" && lang !== "cards" && !fenceType) return null;
  return jsonCardSource(source, fenceType);
}

function checklistItems(body) {
  return body.split("\n")
    // A checked item commonly arrives as `- [x] milk`: consume the list
    // marker and checkbox independently, rather than treating `[x]` as text.
    .map((line) => /^\s*(?:[-*+]\s+|\d+[.)]\s+)?(?:\[([ xX])\]\s+)?(.*)$/.exec(line))
    .filter(Boolean)
    .map((match) => ({ done: /x/i.test(match[1] || ""), text: match[2].trim() }))
    .filter((item) => item.text);
}

/**
 * The discovery list: one tappable row per hit, with the preview a phone
 * screen needs to choose between them. A Markdown table already got this
 * treatment; a structured `card` payload deserves at least as much, which is
 * why both paths now build the list here rather than each inventing one.
 */
function resultList(items, label, player = null) {
  const list = h("ul", { class: "zc-card__items zc-card__results", "aria-label": label });
  items.forEach((item) => {
    // With an in-card player the thumbnail is its own control: it plays the
    // video here, while the title still opens the page outside the app.
    if (player?.playable(item)) {
      const id = YOUTUBE_ID.exec(item.url)?.[1] || "";
      list.appendChild(h("li", { class: "has-play" },
        h("button", { type: "button", class: "zc-card__result-play", title: labelText({ fr: "Lire ici", en: "Play here" }), onclick: () => player.play(item) },
          id ? h("img", { class: "zc-card__result-thumb", src: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`, alt: "", loading: "lazy" }) : null,
          raw(icon("play", 14))),
        h("a", { class: "zc-card__result-link", href: item.url, target: "_blank", rel: "noopener noreferrer" },
          h("span", { class: "zc-card__result-text" },
            h("span", { class: "zc-card__result-title" }, item.title),
            item.meta ? h("span", { class: "zc-card__result-meta" }, item.meta) : null,
            item.description ? h("span", { class: "zc-card__result-desc" }, item.description) : null),
          raw(icon("external", 14)))));
      return;
    }
    const videoId = item.url ? (YOUTUBE_ID.exec(item.url)?.[1] || "") : "";
    // YouTube exposes this stable image URL for every public video, so a row
    // gets its preview without a lookup and without a fabricated field.
    const thumb = videoId
      ? h("img", { class: "zc-card__result-thumb", src: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`, alt: "", loading: "lazy" })
      : null;
    const text = h("span", { class: "zc-card__result-text" },
      h("span", { class: "zc-card__result-title" }, item.title),
      item.meta ? h("span", { class: "zc-card__result-meta" }, item.meta) : null,
      item.description ? h("span", { class: "zc-card__result-desc" }, item.description) : null);
    // A row with no usable link is still a result, just not a target: it stays
    // a plain row rather than an anchor that goes nowhere.
    const row = item.url
      ? h("a", { class: "zc-card__result-link", href: item.url, target: "_blank", rel: "noopener noreferrer" },
        thumb, text, raw(icon("external", 14)))
      : h("span", { class: "zc-card__result-link is-plain" }, text);
    list.appendChild(h("li", {}, row));
  });
  return list;
}

/** What a lone video says under its player; the title opens it outside the app. */
function playerCaption(item) {
  return h("div", { class: "zc-card__player-caption" },
    h("a", { class: "zc-card__result-link", href: item.url, target: "_blank", rel: "noopener noreferrer" },
      h("span", { class: "zc-card__result-text" },
        h("span", { class: "zc-card__result-title" }, item.title),
        item.meta ? h("span", { class: "zc-card__result-meta" }, item.meta) : null,
        item.description ? h("span", { class: "zc-card__result-desc" }, item.description) : null),
      raw(icon("external", 14))));
}

function remoteImage(url, alt) {
  const img = h("img", { alt, loading: "lazy", referrerpolicy: "no-referrer" });
  showRemoteImage(img, url);
  return img;
}

/**
 * A grid of the images themselves: an image search answered with a list of
 * URLs makes the reader open each one to see what it is. Each tile links to
 * the page showing the image, where its context and licence are.
 */
function imageGallery(images, label) {
  const grid = h("ul", { class: "zc-card__gallery", "aria-label": label });
  images.forEach((image) => {
    grid.appendChild(h("li", {},
      h("a", { class: "zc-card__tile", href: image.page, target: "_blank", rel: "noopener noreferrer",
        title: [image.title, image.meta].filter(Boolean).join(" · ") },
      remoteImage(image.src, image.title),
      image.title ? h("span", { class: "zc-card__tile-caption" }, image.title) : null)));
  });
  return grid;
}

/** The week at a glance: one row per day, high/low aligned so the arc reads. */
function forecastList(days) {
  const list = h("ul", { class: "zc-card__days", "aria-label": t("Prévisions") });
  days.forEach((day) => {
    list.appendChild(h("li", { class: "zc-card__day" },
      h("span", { class: "zc-card__day-name" }, day.day),
      day.icon ? h("span", { class: "zc-card__day-icon" }, day.icon) : null,
      h("span", { class: "zc-card__day-cond" }, day.condition),
      day.pop != null ? h("span", { class: "zc-card__day-pop" }, formatChance(day.pop)) : null,
      h("span", { class: "zc-card__day-temp" },
        day.high != null ? h("strong", {}, formatTemperature(day.high)) : null,
        day.low != null ? h("span", {}, formatTemperature(day.low)) : null)
    ));
  });
  return list;
}

/** A compact, data-only weather surface. It deliberately has no clock or
 * synthetic hourly values: a curve is shown only when the forecast supplied
 * temperatures from which it can be drawn. */
function weatherIcon(head) {
  if (head.icon) return head.icon;
  const condition = String(head.condition || "").toLowerCase();
  if (/orage|thunder/.test(condition)) return "⛈️";
  if (/pluie|rain|averse|drizzle/.test(condition)) return "🌧️";
  if (/neige|snow/.test(condition)) return "❄️";
  if (/nuage|cloud|couvert|overcast/.test(condition)) return "☁️";
  if (/partiel|few clouds|partly/.test(condition)) return "🌤️";
  return "☀️";
}

function numberFromTemperature(value) {
  const match = String(value ?? "").replace(",", ".").match(/-?\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : null;
}

function weatherTrend(days) {
  const points = days.slice(0, 8).map((day) => numberFromTemperature(day.high));
  if (points.length < 2 || points.some((value) => !Number.isFinite(value))) return null;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = Math.max(max - min, 1);
  const width = 320;
  const height = 74;
  const padX = 12;
  const padY = 17;
  const coords = points.map((value, index) => {
    const x = padX + (index * (width - padX * 2)) / (points.length - 1);
    const y = padY + ((max - value) / span) * (height - padY * 2);
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), value };
  });
  const line = coords.map(({ x, y }) => `${x},${y}`).join(" ");
  const area = `${padX},${height - padY} ${line} ${width - padX},${height - padY}`;
  return h("section", { class: "zc-weather__trend", "aria-label": t("Tendance des températures") },
    h("div", { class: "zc-weather__trend-title" }, t("Tendance")),
    h("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": t("Évolution des températures maximales") },
      h("polygon", { class: "zc-weather__trend-fill", points: area }),
      h("polyline", { class: "zc-weather__trend-line", points: line }),
      ...coords.map(({ x, y, value }) => h("g", {},
        h("circle", { class: "zc-weather__trend-dot", cx: x, cy: y, r: 2.5 }),
        h("text", { x, y: y - 7, "text-anchor": "middle" }, String(Math.round(value)))
      ))
    )
  );
}

function weatherOverview(head, days) {
  const metrics = [
    [t("Précipitations"), head.pop],
    [t("Humidité"), head.humidity],
    [t("Vent"), head.wind],
    [t("Ressenti"), head.feels]
  ].filter(([, value]) => value != null && String(value).trim());
  return h("section", { class: "zc-weather__overview" },
    h("div", { class: "zc-weather__place" },
      h("span", { class: "zc-weather__place-pin", "aria-hidden": "true" }, "⌖"),
      h("span", {}, head.location || "Météo locale")
    ),
    h("div", { class: "zc-weather__now" },
      h("span", { class: "zc-weather__icon", "aria-hidden": "true" }, weatherIcon(head)),
      h("div", {},
        head.temperature ? h("div", { class: "zc-weather__temperature" }, head.temperature) : null,
        head.condition ? h("div", { class: "zc-weather__condition" }, head.condition) : null,
        metrics.length ? h("dl", { class: "zc-weather__metrics" }, ...metrics.map(([label, value]) =>
          h("div", {}, h("dt", {}, label), h("dd", {}, value)))) : null
      )
    ),
    weatherTrend(days || [])
  );
}

/**
 * The follow-up row: one button per suggestion.
 *
 * A chip **fills the composer and stops** — it does not send. A one-click send
 * would spend a turn on a question the reader has not finished reading, and the
 * suggestion is a proposal, not a decision. The click leaves the app through a
 * bubbling event rather than a direct call, so the renderer keeps knowing
 * nothing about the composer, exactly as it knows nothing about the clipboard.
 */
function chipList(chips) {
  const list = h("div", { class: "zc-card__chips", role: "group", "aria-label": t("Suggestions de suite") });
  chips.forEach((chip) => {
    list.appendChild(h("button", {
      type: "button",
      class: "zc-card__chip",
      title: chip.prompt,
      onclick: (event) => event.currentTarget.dispatchEvent(new CustomEvent("zc-suggest", {
        bubbles: true,
        detail: { prompt: chip.prompt }
      }))
    }, raw(icon("sparkle", 13)), h("span", {}, chip.title)));
  });
  return list;
}

function renderCardBody(card, body) {
  if (card.spec.presentation === "items") {
    const items = body.split("\n").map((line) => line.trim()).filter(Boolean);
    if (items.length) return h("ul", { class: "zc-card__items", "aria-label": labelText(card.channel.label) },
      ...items.map((item) => h("li", {}, item)));
  }
  if (card.spec.presentation !== "checklist") {
    return h("div", { class: "zc-card__body" }, body);
  }

  const items = checklistItems(body);
  // A normal paragraph is still a valid list card: degrading to the text
  // surface is kinder than dropping a half-formed model answer.
  if (!items.length) return h("div", { class: "zc-card__body" }, body);
  const list = h("ul", { class: "zc-card__checklist", "aria-label": labelText(card.channel.label) });
  items.forEach((item) => {
    const toggle = h("button", {
      type: "button",
      class: `zc-card__check${item.done ? " is-done" : ""}`,
      "aria-pressed": String(item.done),
      title: item.done ? t("Marquer comme à faire") : t("Marquer comme fait"),
      onclick: (event) => {
        const button = event.currentTarget;
        const done = !button.classList.contains("is-done");
        button.classList.toggle("is-done", done);
        button.setAttribute("aria-pressed", String(done));
        button.title = done ? t("Marquer comme à faire") : t("Marquer comme fait");
      }
    }, raw(icon("check", 13)), h("span", {}, item.text));
    list.appendChild(h("li", {}, toggle));
  });
  return list;
}

function enhanceCards(container) {
  container.querySelectorAll("pre").forEach((pre) => {
      if (pre.closest(".zc-rich-block")) return;
      const source = cardSourceFor(pre);
      if (!source) return;
      const { type, head, body, results, days, chips, rows, images, single, sections, links, copy, highlight, detailLabel } = source;
      const card = resolveCard(type, head);
      if (!card) return;

      const figure = h("figure", {
        class: `zc-rich-block zc-card zc-card--${type}`,
        "data-channel": card.channelName
      });
      const accent = accentStyle(card.spec.accent);
      if (accent) figure.setAttribute("style", accent);
      const label = labelText(card.channel.label);

      const meta = h("span", { class: "zc-rich-block__meta" },
        raw(icon(card.spec.icon, 14)), h("span", {}, label));
      // The count only appears where a limit is real and hard — an SMS, a
      // post. Everywhere else it would be a number with no consequence, which
      // is decoration dressed as a tool.
      if (card.channel.limit) {
        const over = body.length > card.channel.limit;
        meta.appendChild(h("span", {
          class: `zc-rich-block__detail${over ? " is-over" : ""}`,
          title: over ? `Au-delà de la limite de ${card.channel.limit} caractères` : ""
        }, `${body.length}/${card.channel.limit}`));
      }

      const actions = h("span", { class: "zc-rich-block__actions" });
      // Nothing to copy: a suggestion is a thing to click, and a Copy button
      // here would be a control that leads nowhere.
      const copyable = type !== "suggest";
      // Subject and body are two different things to paste into two different
      // fields, so they are two buttons rather than one button copying a blob
      // the user then has to edit apart.
      if (head.subject) {
        let subjectButton;
        // A different icon, not just a different label: on a narrow screen the
        // labels are hidden and two `copy` glyphs side by side would be two
        // buttons nobody can tell apart.
        subjectButton = richBlockButton("Objet", "tag",
          () => copyRichBlockText(subjectButton, head.subject), "Copier l’objet");
        actions.appendChild(subjectButton);
      }
      // What the button puts on the clipboard is what the card shows: for a
      // list card that is the rows, not the (usually empty) body text.
      // An entry may name what Copy takes (a translation copies the
      // translation); a lead section is the next best thing.
      const clipboard = copy || sections?.find((section) => section.lead)?.text || (results?.length
        ? results.map((item) => [item.title, item.url].filter(Boolean).join("\n")).join("\n\n")
        : rows?.length
          ? [...(head.from || head.to ? [[head.from, head.to].filter(Boolean).join(" → ")] : []),
            ...rows.map((row) => [row.title, row.meta, row.value].filter(Boolean).join(" · "))].join("\n")
          : images?.length
            ? images.map((image) => [image.title, image.src].filter(Boolean).join("\n")).join("\n\n")
            : body)
        // A declarative card with neither rows nor body copies what it shows:
        // its fields, then its sections.
        || (card.spec.map ? [
          ...(card.spec.fields || []).filter((name) => head[name])
            .map((name) => `${labelText(card.spec.labels?.[name] || CARD_FIELD_LABELS[name] || name)} : ${head[name]}`),
          ...(sections || []).map((section) => `${section.label}\n${section.text}`)
        ].join("\n") : "");
      if (links?.length) actions.append(...linkButtons(links));
      if (copyable && clipboard) {
        let copyButton;
        copyButton = richBlockButton("Copier", "copy",
          () => copyRichBlockText(copyButton, clipboard), "Copier le texte");
        actions.appendChild(copyButton);
      }

      const parts = [h("figcaption", { class: "zc-rich-block__toolbar" }, meta, actions)];

      // A single linked item already shows its title, link, source and date
      // in its row (or under its player): repeating them as fields would set a
      // raw URL beside the title that opens it.
      const fields = (card.channel.fields || []).filter((name) => head[name]
        && !(single && ["title", "url", "channel", "source", "published_at"].includes(name)));
      // A card with neither a head nor a body is a decorated empty box: it
      // tells the user nothing and hides whatever the model actually emitted.
      // Leaving the fence as code is the honest fallback.
      if (!fields.length && !body.trim() && !results?.length && !days?.length && !chips?.length
        && !rows?.length && !images?.length && !sections?.length) return;
      if (type === "weather") {
        parts.push(weatherOverview(head, days));
      } else if (fields.length) {
        parts.push(h("dl", { class: "zc-card__head" }, ...fields.map((name) =>
          h("div", { class: "zc-card__field" },
            h("dt", {}, labelText(card.spec.labels?.[name] || CARD_FIELD_LABELS[name] || name)),
            h("dd", {}, head[name])
          )
        )));
      }

      // textContent, never markdown: the card renders what will be pasted, and
      // what will be pasted is exactly these characters. Checklists are the
      // one exception in form, not content: their rows remain literal text
      // when copied, while the local view gains a useful tick affordance.
      if (body.trim()) parts.push(renderCardBody(card, body));
      if (chips?.length) parts.push(chipList(chips));
      if (days?.length) parts.push(forecastList(days));
      if (sections?.length) parts.push(sectionList(sections));
      if (images?.length) parts.push(imageGallery(images, label));
      if (rows?.length) parts.push(rowList(rows, label, { highlight, detailLabel }));
      const player = card.spec.player && results?.length ? videoPlayer(results) : null;
      if (player) parts.push(player.stage);
      // A single video is the player, with its title, channel and date under it.
      if (player && single) parts.push(playerCaption(results[0]));
      // A single video is the player: listing it again under itself says nothing.
      if (results?.length && !(player && single)) parts.push(resultList(results, label, player));
      const count = (images?.length || 0) + (rows?.length || 0) + (single ? 0 : results?.length || 0);
      if (count) meta.appendChild(h("span", { class: "zc-rich-block__detail" }, String(count)));

      pre.parentNode.insertBefore(figure, pre);
      figure.append(...parts);
      pre.remove();
  });
}

/**
 * Models often format search/video tool results as a Markdown table despite a
 * card being much easier to scan and use. Recognise only the very specific
 * `title + link` shape, so ordinary comparison/data tables retain their table
 * affordance. This is deliberately a renderer fallback, not an attempt to
 * guess the meaning of every table.
 */
function enhanceResultTables(container) {
  container.querySelectorAll("table").forEach((table) => {
    if (table.closest(".zc-rich-block")) return;
    const headers = [...(table.rows[0]?.cells || [])].map((cell) =>
      cell.textContent.trim().toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    );
    const titleIndex = headers.findIndex((name) => /^(title|titre|video|nom)$/.test(name));
    const linkIndex = headers.findIndex((name) => /^(link|lien|url|watch|voir)$/.test(name));
    const dateIndex = headers.findIndex((name) => /^(date|published|publie)$/.test(name));
    if (titleIndex < 0 || linkIndex < 0) return;

    const items = [...table.rows].slice(1).map((row) => {
      const anchor = row.cells[linkIndex]?.querySelector("a[href]");
      const url = anchor?.href || "";
      const title = row.cells[titleIndex]?.textContent.trim() || "";
      const date = dateIndex >= 0 ? row.cells[dateIndex]?.textContent.trim() : "";
      return { title, date, url };
    }).filter((item) => item.title && /^https?:/i.test(item.url));
    if (items.length < 2) return;

    const isVideo = items.some((item) => /(?:youtube\.com|youtu\.be|vimeo\.com)/i.test(item.url));
    const label = isVideo ? t("Vidéos") : t("Résultats");
    const figure = h("figure", { class: `zc-rich-block zc-card zc-card--${isVideo ? "youtube" : "results"} zc-card--table-results` });
    let copyButton;
    copyButton = richBlockButton("Copier", "copy", () =>
      copyRichBlockText(copyButton, items.map((item) => `${item.title}\n${item.url}`).join("\n\n")),
      "Copier les liens"
    );
    const toolbar = h("figcaption", { class: "zc-rich-block__toolbar" },
      h("span", { class: "zc-rich-block__meta" }, raw(icon(isVideo ? "play" : "search", 14)),
        h("span", {}, label), h("span", { class: "zc-rich-block__detail" }, `${items.length}`)),
      h("span", { class: "zc-rich-block__actions" }, copyButton));
    const list = resultList(items.map((item) => ({
      title: item.title, url: item.url, meta: item.date, description: ""
    })), label);
    table.replaceWith(figure);
    figure.append(toolbar, list);
  });
}

function enhanceTables(container) {
  container.querySelectorAll("table").forEach((table) => {
    if (table.closest(".zc-markdown-table")) return;
    const rows = table.rows.length;
    const columns = table.rows[0]?.cells.length || 0;
    const frame = h("figure", { class: "zc-rich-block zc-markdown-table" });
    const meta = h("span", { class: "zc-rich-block__meta" },
      raw(icon("checklist", 14)), h("span", {}, t("Tableau")),
      h("span", { class: "zc-rich-block__detail" }, `${rows} × ${columns}`)
    );
    let copyButton;
    copyButton = richBlockButton("Copier", "copy", () => {
      const tsv = [...table.rows]
        .map((row) => [...row.cells].map((cell) => cell.innerText.trim()).join("\t"))
        .join("\n");
      copyRichBlockText(copyButton, tsv);
    }, "Copier le tableau");
    const toolbar = h("figcaption", { class: "zc-rich-block__toolbar" }, meta,
      h("span", { class: "zc-rich-block__actions" }, copyButton));
    const scroller = h("div", { class: "zc-markdown-table__scroller", tabindex: "0" });
    table.parentNode.insertBefore(frame, table);
    scroller.appendChild(table);
    frame.append(toolbar, scroller);
  });
}

function enhanceCode(container) {
  container.querySelectorAll("pre").forEach((pre) => {
    // Mermaid and the cards own their own rendering. The card list is read
    // from the registry so a new type never has to remember to come back here.
    if (pre.closest(".zc-rich-block") || pre.querySelector("code.language-mermaid")) return;
    if (Object.keys(CARD_TYPES).some((type) => pre.querySelector(`code.language-${type}`))) return;
    const code = pre.querySelector("code");
    const language = pre.dataset.language
      || [...(code?.classList || [])].find((name) => name.startsWith("language-"))?.slice(9)
      || "texte";
    const source = code?.textContent || pre.textContent || "";
    if (code && window.hljs && source.length <= 50000) {
      try {
        const normalized = language === "texte" ? "" : language;
        const result = normalized && window.hljs.getLanguage(normalized)
          ? window.hljs.highlight(source, { language: normalized, ignoreIllegals: true })
          : window.hljs.highlightAuto(source);
        code.innerHTML = sanitize(result.value);
        code.classList.add("hljs");
        code.dataset.highlighted = "yes";
        if (language === "texte" && result.language) pre.dataset.detectedLanguage = result.language;
      } catch {
        // A highlighter failure must never hide the original source.
        code.textContent = source;
      }
    }
    const frame = h("figure", { class: "zc-rich-block zc-code-block" });
    const meta = h("span", { class: "zc-rich-block__meta" }, raw(icon("code", 14)),
      h("span", {}, (pre.dataset.detectedLanguage || language).toUpperCase()));
    let copyButton;
    copyButton = richBlockButton("Copier", "copy", () => {
      copyRichBlockText(copyButton, source);
    }, t("Copier le code"));
    const toolbar = h("figcaption", { class: "zc-rich-block__toolbar" }, meta,
      h("span", { class: "zc-rich-block__actions" }, copyButton));
    pre.parentNode.insertBefore(frame, pre);
    frame.append(toolbar, pre);
  });
}

function enhanceLinkCards(container) {
  container.querySelectorAll("p > a[href]").forEach((anchor) => {
    const paragraph = anchor.parentElement;
    if (!paragraph || paragraph.closest(".zc-rich-block, .zc-footnotes")) return;
    if (anchor.classList.contains("zc-artifact-chip") || anchor.querySelector("img") || paragraph.querySelectorAll("a").length !== 1) return;
    if (paragraph.textContent.trim() !== anchor.textContent.trim()) return;

    let url;
    try { url = new URL(anchor.href); } catch { return; }
    if (!/^https?:$/.test(url.protocol)) return;

    const host = url.hostname.replace(/^www\./, "");
    const rawLabel = anchor.textContent.trim();
    const label = /^https?:\/\//i.test(rawLabel) ? host : rawLabel;
    const path = `${url.pathname === "/" ? "" : url.pathname}${url.search ? " · paramètres" : ""}`;
    const badge = (host[0] || "↗").toUpperCase();
    const card = h("a", {
      class: "zc-link-card",
      href: url.href,
      target: "_blank",
      rel: "noopener noreferrer",
      title: `Ouvrir ${host}`
    },
      h("span", { class: "zc-link-card__badge", "aria-hidden": "true" }, badge),
      h("span", { class: "zc-link-card__content" },
        h("span", { class: "zc-link-card__title" }, label),
        h("span", { class: "zc-link-card__url" }, host + path)
      ),
      h("span", { class: "zc-link-card__open", "aria-hidden": "true" }, raw(icon("external", 15)))
    );
    paragraph.replaceWith(card);
  });
}

/** true for an SVG source — the one kind of image that upscales for free. */
function isVectorSource(source) {
  const value = String(source || "");
  return /^data:image\/svg\+xml/i.test(value) || /\.svg($|[?#])/i.test(value.split(/[?#]/)[0]);
}

// --- the shared lightbox ----------------------------------------------------
//
// One overlay for every kind of enlargeable content, images and Mermaid
// diagrams alike. Two overlays would drift: a second one built for diagrams
// would get its own Escape handling, its own backdrop, its own idea of what
// "full screen" means, and the app would open the same-looking window in two
// slightly different ways depending on what was clicked.
//
// Zoom lives here rather than on the caller for the same reason. It is a
// property of *looking closely at something*, not of Mermaid: an image opened
// full screen has always been just as un-zoomable, and now is not.

/** Zoom bounds. 1 is "as the stage lays it out", not "natural size". */
const ZOOM_MIN = 0.25;
const ZOOM_MAX = 8;
const ZOOM_STEP = 1.25;

let lightboxState = null; // { root, content, zoom, panX, panY, ... }

function clampZoom(value) {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, value));
}

function ensureLightbox() {
  if (lightboxState) return lightboxState;

  const content = h("div", { class: "zc-image-lightbox__content" });
  const caption = h("div", { class: "zc-image-lightbox__caption" });
  const zoomLabel = h("span", { class: "zc-image-lightbox__zoom-value" }, "100%");
  const stage = h("div", { class: "zc-image-lightbox__stage" }, content);

  const state = {
    root: null, content, caption, zoomLabel, stage,
    zoom: 1, panX: 0, panY: 0,
    // Panning only ever makes sense once zoomed past the fit: at fit scale the
    // whole thing is already on screen and dragging it away is pure loss.
    dragging: false, dragStartX: 0, dragStartY: 0, panStartX: 0, panStartY: 0
  };

  const apply = () => {
    content.style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
    state.zoomLabel.textContent = `${Math.round(state.zoom * 100)}%`;
    state.root.classList.toggle("is-zoomed", state.zoom > 1.001);
  };
  state.apply = apply;

  const setZoom = (next, origin = null) => {
    const target = clampZoom(next);
    if (Math.abs(target - state.zoom) < 0.0001) return;
    if (origin) {
      // Zoom towards the pointer, so the thing under the cursor stays under it.
      // Zooming to the centre instead is what makes a user chase a detail
      // around the screen with the scroll wheel.
      const rect = state.stage.getBoundingClientRect();
      const dx = origin.x - (rect.left + rect.width / 2) - state.panX;
      const dy = origin.y - (rect.top + rect.height / 2) - state.panY;
      const ratio = target / state.zoom;
      state.panX -= dx * (ratio - 1);
      state.panY -= dy * (ratio - 1);
    }
    state.zoom = target;
    if (state.zoom <= 1.001) { state.panX = 0; state.panY = 0; }
    apply();
  };
  state.setZoom = setZoom;

  const resetZoom = () => { state.zoom = 1; state.panX = 0; state.panY = 0; apply(); };
  state.resetZoom = resetZoom;

  const zoomButton = (label, iconName, title, onclick) => h("button", {
    type: "button", class: "zc-image-lightbox__tool", title, "aria-label": title, onclick
  }, raw(icon(iconName, 15)), label ? h("span", {}, label) : null);

  const toolbar = h("div", { class: "zc-image-lightbox__tools", role: "toolbar", "aria-label": t("Zoom") },
    zoomButton(null, "minus", t("Dézoomer"), () => setZoom(state.zoom / ZOOM_STEP)),
    h("button", {
      type: "button", class: "zc-image-lightbox__tool zc-image-lightbox__zoom-reset",
      title: t("Taille d\u2019origine"), "aria-label": t("Réinitialiser le zoom"),
      onclick: () => resetZoom()
    }, state.zoomLabel),
    zoomButton(null, "plus", t("Zoomer"), () => setZoom(state.zoom * ZOOM_STEP))
  );

  const close = () => {
    state.root.classList.remove("is-open");
    resetZoom();
    // Clearing the stage matters for diagrams: a cloned SVG left in the DOM
    // keeps its `<defs>` ids alive, and the next Mermaid render on the page
    // resolves its gradients and markers against this hidden copy instead.
    content.replaceChildren();
    state.opener?.focus?.();
    state.opener = null;
  };
  state.close = close;

  const root = h("div", { class: "zc-image-lightbox", role: "dialog", "aria-modal": "true" },
    h("button", { type: "button", class: "zc-image-lightbox__close", title: t("Fermer"), "aria-label": t("Fermer l\u2019aperçu") }, raw(icon("x", 18))),
    toolbar,
    stage,
    caption
  );
  state.root = root;

  root.addEventListener("click", (event) => {
    if (event.target === root || event.target === stage || event.target.closest(".zc-image-lightbox__close")) close();
  });
  root.addEventListener("wheel", (event) => {
    if (!root.classList.contains("is-open")) return;
    event.preventDefault();
    setZoom(state.zoom * (event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP), { x: event.clientX, y: event.clientY });
  }, { passive: false });
  root.addEventListener("dblclick", (event) => {
    if (event.target.closest(".zc-image-lightbox__tools, .zc-image-lightbox__close")) return;
    if (state.zoom > 1.001) resetZoom();
    else setZoom(2, { x: event.clientX, y: event.clientY });
  });

  stage.addEventListener("mousedown", (event) => {
    if (state.zoom <= 1.001 || event.button !== 0) return;
    state.dragging = true;
    state.dragStartX = event.clientX; state.dragStartY = event.clientY;
    state.panStartX = state.panX; state.panStartY = state.panY;
    root.classList.add("is-panning");
    event.preventDefault();
  });
  window.addEventListener("mousemove", (event) => {
    if (!state.dragging) return;
    state.panX = state.panStartX + (event.clientX - state.dragStartX);
    state.panY = state.panStartY + (event.clientY - state.dragStartY);
    apply();
  });
  window.addEventListener("mouseup", () => {
    if (!state.dragging) return;
    state.dragging = false;
    root.classList.remove("is-panning");
  });

  document.addEventListener("keydown", (event) => {
    if (!root.classList.contains("is-open")) return;
    if (event.key === "Escape") { close(); return; }
    if (event.key === "+" || event.key === "=") { event.preventDefault(); setZoom(state.zoom * ZOOM_STEP); }
    else if (event.key === "-") { event.preventDefault(); setZoom(state.zoom / ZOOM_STEP); }
    else if (event.key === "0") { event.preventDefault(); resetZoom(); }
  });

  document.body.appendChild(root);
  lightboxState = state;
  return state;
}

/**
 * Opens the shared overlay on an already-built node.
 *
 * @param {Node} node        what to show, full size — owned by the lightbox
 * @param {object} opts
 * @param {string} [opts.caption]
 * @param {boolean} [opts.vector]  true when the content upscales for free
 * @param {boolean} [opts.diagram] true when the content is themed from the page
 *   and needs its own surface behind it rather than the bare backdrop
 * @param {Element} [opts.opener]  what to return focus to on close
 */
export function openLightbox(node, { caption = "", vector = false, diagram = false, opener = null } = {}) {
  if (!node) return;
  const state = ensureLightbox();
  state.opener = opener;
  state.content.replaceChildren(node);
  state.caption.textContent = caption;
  state.caption.classList.toggle("is-empty", !caption);
  state.root.classList.toggle("is-vector", !!vector);
  state.root.classList.toggle("is-diagram", !!diagram);
  state.resetZoom();
  state.root.classList.add("is-open");
  state.root.querySelector(".zc-image-lightbox__close").focus();
}

export function openImageLightbox(img) {
  // No source means there is nothing to enlarge: opening anyway gives a
  // full-screen backdrop with a caption floating over emptiness, which reads
  // as a broken app rather than as a missing image.
  const source = img?.currentSrc || img?.src || "";
  if (!source) return;
  const preview = h("img", {
    class: "zc-image-lightbox__image",
    src: source,
    alt: img.alt || t("Image agrandie"),
    draggable: "false"
  });
  openLightbox(preview, { caption: img.alt || "", vector: isVectorSource(source), opener: img });
}

/**
 * Opens a rendered Mermaid diagram full screen.
 *
 * The live SVG is cloned rather than moved: moving it would empty the diagram
 * out of the transcript for as long as the overlay is up, and a re-render
 * behind the overlay (a theme switch, a new turn) would then paint into a node
 * that is no longer in the page. Vector, always — a diagram is the one thing
 * that gains real detail from being blown up to the full stage.
 */
export function openMermaidLightbox(figure) {
  const svg = figure?.querySelector(".zc-mermaid__viewport svg");
  if (!svg) return;
  const clone = svg.cloneNode(true);
  clone.removeAttribute("id");
  // Mermaid caps the rendered SVG at the width of the chat column; full screen
  // is exactly where that cap has to go, or "enlarge" would show the same
  // 700px-wide picture on a 2000px stage.
  // Sized by the stage's own CSS, not here. Forcing width and height to 100%
  // both looked right and was wrong: the stage is 96vw x 88vh, and a wide,
  // short diagram pushed into that box fits to the width and leaves most of
  // the height empty — the diagram then reads as a thin strip stranded in the
  // middle of a black screen. Clearing the cap is all this has to do; the
  // stage fits it, and zoom takes it from there.
  clone.style.maxWidth = "none";
  clone.style.maxHeight = "none";
  openLightbox(clone, { caption: t("Diagramme Mermaid"), vector: true, diagram: true, opener: figure });
}

function enhanceImages(container) {
  container.querySelectorAll("img").forEach((img) => {
    if (img.dataset.richImage === "true") return;
    img.dataset.richImage = "true";
    // A Markdown image from any other site is blocked by the CSP: fetch it.
    const src = img.getAttribute("src") || "";
    if (!img.closest(".zc-card__tile") && viaLoader(src)) showRemoteImage(img, src);
    img.loading = "lazy";
    img.decoding = "async";
    img.tabIndex = 0;
    img.title = img.title || t("Cliquer pour agrandir");
    img.addEventListener("click", () => openImageLightbox(img));
    img.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openImageLightbox(img);
      }
    });
  });
}

function enhanceVideos(container) {
  container.querySelectorAll(".zc-video-embed[data-video-url]").forEach((placeholder) => {
    if (placeholder.dataset.enhanced === "true") return;
    placeholder.dataset.enhanced = "true";
    const url = placeholder.dataset.videoUrl;
    const title = placeholder.dataset.videoTitle || "Vidéo";
    const provider = videoProvider(url);
    if (!provider) {
      placeholder.replaceWith(h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, title));
      return;
    }
    const frame = h("figure", { class: "zc-rich-block zc-video-card" });
    const toolbar = h("figcaption", { class: "zc-rich-block__toolbar" },
      h("span", { class: "zc-rich-block__meta" }, raw(icon("play", 14)), h("span", {}, title)),
      h("a", { class: "zc-rich-block__button", href: url, target: "_blank", rel: "noopener noreferrer", title: t("Ouvrir la source") }, raw(icon("external", 13)), h("span", {}, t("Ouvrir")))
    );
    const stage = h("div", { class: "zc-video-card__stage" });
    if (provider.type === "video") {
      stage.appendChild(h("video", { controls: "", preload: "metadata", src: provider.src }));
    } else {
      const load = h("button", { type: "button", class: "zc-video-card__load" }, raw(icon("play", 22)), h("span", {}, t("Charger la vidéo")));
      load.addEventListener("click", () => {
        stage.replaceChildren(h("iframe", {
          src: provider.src,
          title,
          loading: "lazy",
          allow: "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture",
          allowfullscreen: ""
        }));
      });
      stage.appendChild(load);
    }
    frame.append(toolbar, stage);
    const parent = placeholder.parentElement;
    const isStandalone = parent?.tagName === "P" && !parent.textContent.trim();
    if (isStandalone) parent.replaceWith(frame);
    else placeholder.replaceWith(frame);
  });
}

function currentMermaidTheme() {
  const styles = getComputedStyle(document.documentElement);
  const token = (name, fallback) => styles.getPropertyValue(name).trim() || fallback;
  const variables = {
    background: token("--bg-surface", "#ffffff"), primaryColor: token("--brand-tint", "#e0f2fe"),
    primaryTextColor: token("--text", "#0f172a"), primaryBorderColor: token("--brand", "#0284c7"),
    secondaryColor: token("--bg-subtle", "#f8fafc"), secondaryTextColor: token("--text", "#0f172a"),
    tertiaryColor: token("--bg-hover", "#e0f2fe"), tertiaryTextColor: token("--text", "#0f172a"),
    lineColor: token("--text-secondary", "#475569"), textColor: token("--text", "#0f172a"),
    mainBkg: token("--brand-tint", "#e0f2fe"), nodeBorder: token("--brand", "#0284c7"),
    clusterBkg: token("--bg-subtle", "#f8fafc"), clusterBorder: token("--stroke-strong", "#cbd5e1"),
    edgeLabelBackground: token("--bg-surface", "#ffffff"),
    // Mermaid is part of the product's visual language, so its labels should
    // carry the same friendly display voice as cards and headings.
    fontFamily: token("--font-display", "Nunito, sans-serif"), fontSize: "14px"
  };
  return { variables, signature: JSON.stringify(variables) };
}

function configureMermaid() {
  const mermaid = window.mermaid;
  if (!mermaid) return null;
  const theme = currentMermaidTheme();
  if (theme.signature !== mermaidThemeSignature) {
    // `useMaxWidth: false`, everywhere it is offered.
    //
    // With it on — Mermaid's default — the SVG is emitted as `width="100%"`
    // with a `max-width` style, so the diagram is squeezed into whatever column
    // holds it. A flowchart fanning out to fourteen leaves is ~2500px wide
    // naturally; in a 700px chat column that is a 3.5x reduction and the labels
    // land at two or three pixels. The diagram is not small because it is a
    // thumbnail, it is small because it was told to fit.
    //
    // Off, Mermaid emits its intrinsic width and the viewport scrolls — which
    // is what `.zc-mermaid__viewport` was already built for, custom scrollbars
    // and all. Legible and scrollable beats complete and unreadable.
    //
    // Set per diagram type because Mermaid reads it per type; a bare top-level
    // key is ignored and the sequence diagrams stay squashed.
    const fit = { useMaxWidth: false };
    mermaid.initialize({
      startOnLoad: false, securityLevel: "strict", suppressErrorRendering: true,
      theme: "base", themeVariables: theme.variables,
      // `htmlLabels: false` keeps labels as real SVG <text>, which stays sharp
      // at any zoom — an HTML label in a foreignObject blurs when scaled.
      flowchart: { htmlLabels: false, ...fit },
      sequence: fit, gantt: fit, journey: fit, class: fit, state: fit,
      er: fit, pie: fit, mindmap: fit, timeline: fit, quadrantChart: fit,
      gitGraph: fit, requirement: fit, sankey: fit, xyChart: fit
    });
    mermaidThemeSignature = theme.signature;
  }
  return mermaid;
}

/**
 * How a rendered Mermaid diagram is sanitised.
 *
 * Mermaid draws node labels as real HTML inside `<foreignObject>` — that is how
 * it gets wrapping, bold and emoji right — and the SVG profile alone throws all
 * of it away. DOMPurify's namespace check only lets HTML live inside an SVG
 * parent that is an "HTML integration point", and its default list is
 * `['annotation-xml']`: `foreignObject` is *not* on it. So every label was
 * removed while the boxes that had been sized around them stayed, which is why
 * a diagram rendered as a set of empty rectangles with only the subgraph titles
 * — those are plain `<text>` — still readable.
 *
 * Naming `foreignObject` as an integration point is the whole fix. What it does
 * NOT do is loosen anything else: scripts, event handlers, `javascript:` URLs
 * and iframes are still stripped, and the tags below are refused outright.
 * Mermaid only ever puts text markup in a label, so forbidding the loaders
 * costs nothing and keeps a model-authored diagram from asking for a resource.
 */
export const MERMAID_SANITIZE = {
  USE_PROFILES: { svg: true, svgFilters: true, html: true },
  ADD_TAGS: ["foreignObject"],
  HTML_INTEGRATION_POINTS: { foreignobject: true },
  FORBID_TAGS: ["img", "iframe", "object", "embed", "audio", "video", "form", "input", "button"]
};

/** Exported so a test can assert on the thing that actually runs. */
export function sanitizeMermaidSvg(svg) {
  return sanitize(svg, MERMAID_SANITIZE);
}

/**
 * How much wider than its viewport a diagram may be before fitting beats
 * scrolling.
 *
 * Neither extreme works on its own, and both were tried. Fitted to the column
 * (Mermaid's default), a flowchart fanning out to fourteen leaves renders its
 * labels at two or three pixels — the "miniature illisible". At natural size it
 * is perfectly sharp and you open it scrolled into the middle of a diagram four
 * times wider than the column, with no idea what you are looking at.
 *
 * So the choice is made per diagram, on the one thing that decides it: how far
 * it would have to shrink. Up to twice the viewport, scrolling is a nudge and
 * the labels stay readable. Past that, no amount of scrolling gives back the
 * shape, and an overview you can click to enlarge is worth more than a sharp
 * fragment.
 */
const MERMAID_MAX_SCROLL_RATIO = 2;

/**
 * Decides between scrolling at natural size and fitting to the column.
 *
 * Reads the width Mermaid put on the SVG before any CSS has had a say, which is
 * why it runs off `viewBox` rather than `getBoundingClientRect`: the rect is
 * already the laid-out width and would report the answer as the question.
 */
export function mermaidFitsByScrolling(naturalWidth, viewportWidth) {
  // Unmeasurable — no viewBox, or called before layout. Fitting is the only
  // safe answer: the scrolling branch sets an explicit pixel width, and a width
  // derived from nothing is `0px`, which does not look wrong so much as absent.
  // Fitting degrades to exactly the behaviour that shipped before this rule.
  if (!Number.isFinite(naturalWidth) || !Number.isFinite(viewportWidth)) return false;
  if (naturalWidth <= 0 || viewportWidth <= 0) return false;
  return naturalWidth <= viewportWidth * MERMAID_MAX_SCROLL_RATIO;
}

function sizeMermaidSvg(viewport) {
  const svg = viewport.querySelector("svg");
  if (!svg) return;
  const box = svg.viewBox?.baseVal;
  const natural = box?.width || Number.parseFloat(svg.getAttribute("width")) || 0;
  // The drawable width, padding excluded — `clientWidth` still counts it.
  const style = getComputedStyle(viewport);
  const inner =
    viewport.clientWidth -
    Number.parseFloat(style.paddingLeft || 0) -
    Number.parseFloat(style.paddingRight || 0);

  const scrolls = mermaidFitsByScrolling(natural, inner);
  viewport.classList.toggle("is-scrolling", scrolls);
  if (scrolls) {
    svg.style.width = `${natural}px`;
    svg.style.maxWidth = "none";
  } else {
    svg.style.width = "100%";
    svg.style.maxWidth = "100%";
  }
  // Start at the left edge whatever the outcome: a centred scroll position
  // opens the diagram in its middle, and the root of a tree is at the top left.
  viewport.scrollLeft = 0;
}

/* ---- looking closely at a diagram, in place -------------------------------
 *
 * Full screen was the only way to inspect a diagram, and it is the wrong only
 * way: reading a flowchart while re-reading the paragraph that explains it means
 * leaving the overlay and opening it again for every glance. So the diagram
 * zooms and moves where it sits, and full screen goes back to being what it
 * should be — the gesture for when the diagram deserves the whole display.
 *
 * Zoom is applied as a scale on a wrapper whose *layout* box grows with it, not
 * as a bare `transform` on the SVG. That distinction is the whole design:
 * a transform alone leaves the scroll area at its unzoomed size, so a diagram
 * zoomed to 300% has 200% of itself unreachable behind the edge of the viewport.
 * Growing the box means the viewport's own scrollbars — already built and
 * already styled — become the pan, and "move" needs no second mechanism.
 */

const FIGURE_ZOOM_MIN = 0.5;
const FIGURE_ZOOM_MAX = 4;
const FIGURE_ZOOM_STEP = 1.25;

function figureView(figure) {
  if (!figure.__view) figure.__view = { zoom: 1 };
  return figure.__view;
}

/** Lays the diagram out at the current zoom and refreshes the readout. */
function applyFigureZoom(figure) {
  const view = figureView(figure);
  const viewport = figure.querySelector(".zc-mermaid__viewport");
  const canvas = figure.querySelector(".zc-mermaid__canvas");
  const svg = canvas?.querySelector("svg");
  if (!viewport || !canvas || !svg) return;

  if (view.zoom === 1) {
    // Hand the diagram back to `sizeMermaidSvg`, which knows the fit rules.
    canvas.style.transform = "";
    canvas.style.width = "";
    canvas.style.height = "";
    svg.style.height = "";
    sizeMermaidSvg(viewport);
  } else {
    const rect = svg.getBoundingClientRect();
    // Measured at zoom 1 and remembered: reading it back while scaled would
    // compound the scale on every step and the diagram would run away.
    if (!view.baseWidth) {
      view.baseWidth = rect.width / (view.appliedZoom || 1);
      view.baseHeight = rect.height / (view.appliedZoom || 1);
    }
    canvas.style.transformOrigin = "0 0";
    canvas.style.transform = `scale(${view.zoom})`;
    canvas.style.width = `${view.baseWidth * view.zoom}px`;
    canvas.style.height = `${view.baseHeight * view.zoom}px`;
    viewport.classList.add("is-scrolling");
  }
  view.appliedZoom = view.zoom;
  figure.classList.toggle("is-zoomed", view.zoom > 1.001);
  const label = figure.querySelector(".zc-mermaid__zoom-value");
  if (label) label.textContent = `${Math.round(view.zoom * 100)}%`;
}

function setFigureZoom(figure, next, origin = null) {
  const view = figureView(figure);
  const target = Math.min(FIGURE_ZOOM_MAX, Math.max(FIGURE_ZOOM_MIN, next));
  if (Math.abs(target - view.zoom) < 0.0001) return;
  const viewport = figure.querySelector(".zc-mermaid__viewport");
  // Keep whatever is under the cursor under the cursor. Without this, zooming
  // in on a leaf of a wide tree walks the leaf off the screen and the user
  // chases it with the scrollbar.
  const anchor = origin && viewport
    ? { x: origin.x - viewport.getBoundingClientRect().left, y: origin.y - viewport.getBoundingClientRect().top }
    : null;
  const beforeX = viewport ? viewport.scrollLeft : 0;
  const beforeY = viewport ? viewport.scrollTop : 0;
  const ratio = target / view.zoom;
  view.zoom = target;
  applyFigureZoom(figure);
  if (viewport) {
    if (anchor) {
      viewport.scrollLeft = (beforeX + anchor.x) * ratio - anchor.x;
      viewport.scrollTop = (beforeY + anchor.y) * ratio - anchor.y;
    } else {
      viewport.scrollLeft = beforeX * ratio;
      viewport.scrollTop = beforeY * ratio;
    }
  }
}

function resetFigureZoom(figure) {
  const view = figureView(figure);
  view.zoom = 1;
  applyFigureZoom(figure);
  const viewport = figure.querySelector(".zc-mermaid__viewport");
  if (viewport) { viewport.scrollLeft = 0; viewport.scrollTop = 0; }
}

/**
 * Drag to move, on the viewport's own scroll offsets.
 *
 * Returns whether the pointer actually travelled, because the diagram is also
 * a click target: without this, every drag that ended over the diagram opened
 * it full screen, and moving a zoomed diagram was impossible.
 */
function installMermaidPan(figure, viewport) {
  let panning = false;
  let moved = false;
  let startX = 0, startY = 0, scrollX = 0, scrollY = 0;

  viewport.addEventListener("mousedown", (event) => {
    if (event.button !== 0 || event.target.closest("a")) return;
    const canScroll = viewport.scrollWidth > viewport.clientWidth || viewport.scrollHeight > viewport.clientHeight;
    if (!canScroll) return;
    panning = true; moved = false;
    startX = event.clientX; startY = event.clientY;
    scrollX = viewport.scrollLeft; scrollY = viewport.scrollTop;
    figure.classList.add("is-panning");
    event.preventDefault();
  });
  window.addEventListener("mousemove", (event) => {
    if (!panning) return;
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) moved = true;
    viewport.scrollLeft = scrollX - dx;
    viewport.scrollTop = scrollY - dy;
  });
  window.addEventListener("mouseup", () => {
    if (!panning) return;
    panning = false;
    figure.classList.remove("is-panning");
    // Swallow the click the browser is about to synthesise at the end of a
    // drag, so releasing the mouse over the diagram does not open it.
    if (moved) viewport.__swallowClick = true;
  });

  // Ctrl/Cmd + wheel zooms; a bare wheel keeps scrolling the conversation.
  // Hijacking the plain wheel is what makes a page with three diagrams in it
  // impossible to scroll past.
  viewport.addEventListener("wheel", (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    const view = figureView(figure);
    setFigureZoom(figure, view.zoom * (event.deltaY < 0 ? FIGURE_ZOOM_STEP : 1 / FIGURE_ZOOM_STEP), {
      x: event.clientX, y: event.clientY
    });
  }, { passive: false });
}

/* ---- exporting a diagram --------------------------------------------------
 *
 * A diagram the user cannot take out of the app is a diagram they will
 * screenshot, badly. Two formats, because they answer two different needs:
 * SVG for anything that will be edited or printed, PNG for anything that will
 * be pasted into a message or a slide.
 *
 * The export is deliberately *not* the DOM node as it stands. The live SVG
 * inherits its font from the page and sits on a transparent background, so a
 * file made by serialising it verbatim renders in Times New Roman on whatever
 * the viewer's backdrop happens to be — black text on a dark background, most
 * of the time. Both are pinned here instead.
 */

/**
 * The diagram as it will leave the app: standalone, opaque, and its own size.
 *
 * Exported so the shape of the file can be asserted without writing one — the
 * download itself is a browser gesture, but "does it carry a background and a
 * font" is exactly the part that silently regresses.
 */
export function exportableSvg(figure) {
  const svg = figure?.querySelector(".zc-mermaid__viewport svg");
  if (!svg) return null;
  const clone = svg.cloneNode(true);
  const box = svg.viewBox?.baseVal;
  const width = box?.width || svg.getBoundingClientRect().width || 800;
  const height = box?.height || svg.getBoundingClientRect().height || 600;

  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");
  clone.setAttribute("width", String(width));
  clone.setAttribute("height", String(height));
  clone.setAttribute("viewBox", `${box?.x ?? 0} ${box?.y ?? 0} ${width} ${height}`);
  clone.style.maxWidth = "none";
  clone.style.width = "";
  clone.style.height = "";
  clone.removeAttribute("id");

  const styles = getComputedStyle(document.documentElement);
  const surface = styles.getPropertyValue("--bg-surface").trim() || "#ffffff";
  const font = styles.getPropertyValue("--font-sans").trim() || "Inter, sans-serif";
  // The theme's own surface, not white: the diagram's colours were derived
  // from it, and exporting a dark-theme diagram onto white is how a legible
  // picture becomes an unreadable one.
  const background = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  background.setAttribute("x", String(box?.x ?? 0));
  background.setAttribute("y", String(box?.y ?? 0));
  background.setAttribute("width", String(width));
  background.setAttribute("height", String(height));
  background.setAttribute("fill", surface);
  clone.insertBefore(background, clone.firstChild);
  clone.style.fontFamily = font;

  return { markup: new XMLSerializer().serializeToString(clone), width, height };
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoked on the next frame, not immediately: revoking synchronously after
  // `click()` races the navigation and yields a zero-byte file on some builds.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function diagramFilename(extension) {
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  return `diagramme-${stamp}.${extension}`;
}

export function exportMermaidSvg(figure) {
  const out = exportableSvg(figure);
  if (!out) return false;
  downloadBlob(new Blob([out.markup], { type: "image/svg+xml;charset=utf-8" }), diagramFilename("svg"));
  return true;
}

/** Raster export, at 2x so the result survives being pasted into a slide. */
const PNG_SCALE = 2;

export function exportMermaidPng(figure) {
  const out = exportableSvg(figure);
  if (!out) return Promise.resolve(false);
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(out.width * PNG_SCALE);
      canvas.height = Math.round(out.height * PNG_SCALE);
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => {
        if (blob) downloadBlob(blob, diagramFilename("png"));
        resolve(!!blob);
      }, "image/png");
    };
    image.onerror = () => resolve(false);
    // A data URI rather than a blob URL: an SVG loaded from a blob URL taints
    // the canvas in some webviews and `toBlob` then throws a security error.
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(out.markup)}`;
  });
}

async function paintMermaidFigure(figure, source) {
  const mermaid = configureMermaid();
  const viewport = figure.querySelector(".zc-mermaid__viewport");
  if (!mermaid || !viewport) return;
  figure.classList.add("is-loading");
  figure.classList.remove("has-error");
  try {
    const id = `zc-mermaid-${Date.now()}-${++richBlockId}`;
    const { svg, bindFunctions } = await mermaid.render(id, source);
    const canvas = h("div", { class: "zc-mermaid__canvas" });
    canvas.innerHTML = sanitizeMermaidSvg(svg);
    viewport.replaceChildren(canvas);
    bindFunctions?.(canvas);
    // A re-render (theme switch) invalidates the measured base size, so the
    // zoom has to be laid out again from scratch rather than trusted.
    if (figure.__view) { figure.__view.baseWidth = 0; figure.__view.baseHeight = 0; }
    applyFigureZoom(figure);
    viewport.setAttribute("role", "button");
    viewport.title = t("Cliquer pour agrandir · ⌘/Ctrl + molette pour zoomer");
    figure.classList.remove("has-error");
  } catch {
    viewport.replaceChildren(
      h("div", { class: "zc-mermaid__error" }, t("Diagramme Mermaid invalide — source conservée ci-dessous.")),
      h("pre", { class: "zc-mermaid__source" }, h("code", {}, source))
    );
    figure.classList.add("has-error");
    // Nothing rendered, so there is nothing to enlarge: leaving the affordance
    // on would open an empty full-screen stage over the error message.
    viewport.removeAttribute("role");
    viewport.removeAttribute("title");
  } finally {
    figure.classList.remove("is-loading");
  }
}

function installMermaidThemeObserver() {
  if (mermaidThemeObserverInstalled) return;
  mermaidThemeObserverInstalled = true;
  let queued = false;
  const rerender = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(async () => {
      queued = false;
      mermaidThemeSignature = "";
      for (const figure of document.querySelectorAll(".zc-mermaid-diagram")) {
        if (figure.__mermaidSource) await paintMermaidFigure(figure, figure.__mermaidSource);
      }
    });
  };
  new MutationObserver(rerender).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  window.matchMedia?.("(prefers-color-scheme: dark)")?.addEventListener?.("change", rerender);
}

/** The `− 100% +` group. Icon-only, because three words here would be three too many. */
function mermaidZoomControls(figure) {
  const step = (iconName, title, delta) => h("button", {
    type: "button", class: "zc-mermaid__zoom-button", title, "aria-label": title,
    onclick: () => setFigureZoom(figure, figureView(figure).zoom * delta)
  }, raw(icon(iconName, 13)));
  return h("span", { class: "zc-mermaid__zoom", role: "group", "aria-label": t("Zoom du diagramme") },
    step("minus", t("Dézoomer"), 1 / FIGURE_ZOOM_STEP),
    h("button", {
      type: "button", class: "zc-mermaid__zoom-value",
      title: t("Réinitialiser le zoom"), "aria-label": t("Réinitialiser le zoom"),
      onclick: () => resetFigureZoom(figure)
    }, "100%"),
    step("plus", t("Zoomer"), FIGURE_ZOOM_STEP)
  );
}

function enhanceMermaid(container) {
  const blocks = container.querySelectorAll("pre:has(code.language-mermaid)");
  if (!blocks.length) return;
  installMermaidThemeObserver();
  blocks.forEach((pre) => {
    const source = pre.querySelector("code")?.textContent || "";
    const figure = h("figure", { class: "zc-rich-block zc-mermaid-diagram" });
    figure.__mermaidSource = source;
    let copyButton;
    copyButton = richBlockButton("Copier", "copy", () => copyRichBlockText(copyButton, source), "Copier la source Mermaid");
    const expandButton = richBlockButton("Agrandir", "maximize", () => openMermaidLightbox(figure), "Ouvrir le diagramme en plein écran");
    // Two formats behind one button, because they are one intent — "get this
    // out of here" — and two side-by-side buttons would put the rarer choice
    // at the same rank as the common one.
    let exportButton;
    exportButton = richBlockButton("Exporter", "save", (event) => {
      const menu = figure.querySelector(".zc-mermaid__export-menu");
      if (menu) { menu.remove(); return; }
      const item = (label, run) => h("button", {
        type: "button", class: "zc-mermaid__export-item",
        onclick: async () => { figure.querySelector(".zc-mermaid__export-menu")?.remove(); await run(); }
      }, label);
      const opened = h("div", { class: "zc-mermaid__export-menu", role: "menu" },
        item("SVG", () => exportMermaidSvg(figure)),
        item("PNG", () => exportMermaidPng(figure))
      );
      event.currentTarget.after(opened);
      // One outside click closes it. Deferred, or the click that opened the
      // menu is the click that closes it again.
      setTimeout(() => document.addEventListener("click", function away(e) {
        if (opened.contains(e.target)) return;
        opened.remove();
        document.removeEventListener("click", away);
      }), 0);
    }, t("Exporter le diagramme en SVG ou PNG"));
    const toolbar = h("figcaption", { class: "zc-rich-block__toolbar" },
      h("span", { class: "zc-rich-block__meta" }, raw(icon("graph", 14)), h("span", {}, "MERMAID")),
      h("span", { class: "zc-rich-block__actions" },
        mermaidZoomControls(figure), expandButton, exportButton, copyButton));
    // Clicking the diagram itself opens it, the way clicking an image does —
    // a toolbar button alone would make the diagram the one piece of media in
    // the transcript that does nothing when you click it. The viewport was
    // already focusable for scrolling, so it costs one keydown handler to make
    // the same gesture reachable from the keyboard.
    const viewport = h("div", {
      class: "zc-mermaid__viewport",
      tabindex: "0",
      role: "button",
      title: t("Cliquer pour agrandir"),
      "aria-label": t("Agrandir le diagramme"),
      onclick: (event) => {
        // A drag that ended here was a pan, not a click on the diagram.
        if (event.currentTarget.__swallowClick) { event.currentTarget.__swallowClick = false; return; }
        openMermaidLightbox(figure);
      },
      onkeydown: (event) => {
        const view = figureView(figure);
        if (event.key === "+" || event.key === "=") { event.preventDefault(); setFigureZoom(figure, view.zoom * FIGURE_ZOOM_STEP); return; }
        if (event.key === "-") { event.preventDefault(); setFigureZoom(figure, view.zoom / FIGURE_ZOOM_STEP); return; }
        if (event.key === "0") { event.preventDefault(); resetFigureZoom(figure); return; }
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        openMermaidLightbox(figure);
      }
    }, h("div", { class: "zc-mermaid__loading" }, t("Génération du diagramme…")));
    pre.replaceWith(figure);
    figure.append(toolbar, viewport);
    installMermaidPan(figure, viewport);
    paintMermaidFigure(figure, source);
  });
}

export function enhanceChatMarkdown(container, { diagrams = true } = {}) {
  if (!container) return;
  enhanceResultTables(container);
  enhanceTables(container);
  enhanceCards(container);
  enhanceCode(container);
  enhanceLinkCards(container);
  enhanceImages(container);
  enhanceVideos(container);
  if (diagrams) enhanceMermaid(container);
  enhancementPlugins.forEach((enhance) => enhance(container));
}
