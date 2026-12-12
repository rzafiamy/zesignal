// Cards engine — what a catalog entry's declarative `map` turns into.
//
// The catalog (catalog.js) says *what* a card shows: which head fields, which
// list is its rows, how a row reads, which sections fold, which links it
// offers. This file is the one interpreter of that data, so a new card type is
// a catalog entry and never a new branch here. The grammar is documented in
// docs/CARDS.md; the short version:
//
//   "{price|eur}"            a path, through a filter
//   "{name,address}"         the first of several paths that has a value
//   "{dept.name} ({dept.code})"  dotted paths; `list.0.key` indexes, `list.key` spreads
//   "{stale?Prix ancien}"    text when the value is truthy (`!` when it is not)
//
// A template with a placeholder that has no value renders empty, so a field the
// tool did not return is omitted rather than shown half-filled.
import { h, raw, icon } from "zesdk";
import { getIntlLocale, getLocale, t } from "../i18n.js";
import catalog from "./catalog.js";

export const CARD_FIELD_LABELS = catalog.fieldLabels;

/** Head keys a JSON payload may carry as-is: only the fields an entry names itself. */
export const DECLARED_FIELDS = [...new Set(catalog.types.flatMap((spec) => [
  ...(spec.fields || []), ...Object.values(spec.channels || {}).flatMap((channel) => channel.fields || [])
]))];

/** type → spec. A mapped entry with no `fields` shows its mapped head, in order. */
export const CARD_TYPES = Object.fromEntries(catalog.types.map(({ type, ...spec }) => [type, {
  ...spec,
  fields: spec.fields || Object.keys(spec.map?.head || {})
}]));

export const CARD_TYPE_ALIASES = Object.fromEntries(catalog.types.flatMap((spec) =>
  (spec.aliases || []).map((alias) => [alias, spec.type])));

/** A catalog string is French and goes through `t`; an `{ fr, en }` object picks the locale. */
export function localized(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) return value[getLocale()] ?? value.en ?? value.fr ?? "";
  return value;
}

export function labelText(value) {
  return typeof value === "string" ? t(value) : String(localized(value) ?? "");
}

/** A catalog accent is a theme token (`ok`, `warn`, `brand`…) or a literal colour. */
export function accentStyle(accent) {
  const value = String(accent || "").trim();
  if (/^[a-z][a-z-]*$/.test(value)) return `--zc-card-accent: var(--${value})`;
  if (/^#[0-9a-f]{3,8}$/i.test(value)) return `--zc-card-accent: ${value}`;
  return "";
}

/** http(s) only: a card must never turn a model string into a live scheme. */
export function safeCardUrl(value) {
  const url = String(value ?? "").trim();
  return /^https?:\/\//i.test(url) ? url : "";
}

/**
 * Walks a dotted path. A numeric segment indexes a list; any other segment
 * applied to a list is applied to each element and the results are joined, so
 * `sections.items` gathers the items of every section of a tool result.
 */
export function pluck(data, path) {
  let current = [data];
  let spread = false;
  for (const key of String(path).split(".")) {
    const next = [];
    current.forEach((item) => {
      if (Array.isArray(item) && !/^\d+$/.test(key)) {
        spread = true;
        item.forEach((element) => { if (element && typeof element === "object" && element[key] !== undefined) next.push(element[key]); });
      } else if (item != null && typeof item === "object" && item[key] !== undefined) {
        next.push(item[key]);
      }
    });
    current = next;
  }
  return spread ? current.flat() : current[0];
}

function present(value) {
  return value !== undefined && value !== null && value !== false && value !== ""
    && !(Array.isArray(value) && !value.length);
}

/** What a value reads as in a card: lists joined, objects and booleans never printed. */
function scalar(value) {
  if (value == null || typeof value === "boolean") return "";
  if (Array.isArray(value)) return value.map(scalar).filter(Boolean).join(", ");
  if (typeof value === "object") return "";
  return String(value).trim();
}

function number(value) {
  const parsed = typeof value === "number" ? value : Number(String(value).replace(",", "."));
  return Number.isFinite(parsed) ? parsed : null;
}

/** `2026-10-01` reads as "1 oct.", and keeps its year only when it is not this one. */
export function cardDate(value) {
  const text = String(value ?? "").trim();
  const date = new Date(text);
  if (!text || Number.isNaN(date.getTime())) return text;
  const options = { day: "numeric", month: "short" };
  if (date.getFullYear() !== new Date().getFullYear()) options.year = "numeric";
  return date.toLocaleDateString(getIntlLocale(), options);
}

const FILTERS = {
  num: (value) => number(value)?.toLocaleString(getIntlLocale()) ?? scalar(value),
  eur: (value) => number(value)?.toLocaleString(getIntlLocale(),
    { style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 3 }) ?? scalar(value),
  km: (value) => {
    const km = number(value);
    return km == null ? scalar(value) : `${km.toLocaleString(getIntlLocale(), { maximumFractionDigits: 1 })} km`;
  },
  date: (value) => cardDate(value),
  upper: (value) => scalar(value).toUpperCase()
};

/**
 * Fills one template against `data`. Returns "" as soon as an unconditional
 * placeholder has no value. `encode` URL-encodes each filled value, for link
 * templates; a template that is one bare placeholder is a whole URL and is
 * left as it is.
 */
export function fill(template, data, { encode = false, nested = false } = {}) {
  const source = localized(template);
  if (typeof source !== "string") return "";
  const whole = /^\{[^{}?!]+\}$/.test(source);
  let out = "";
  let index = 0;
  while (index < source.length) {
    if (source[index] !== "{") { out += source[index++]; continue; }
    let depth = 0;
    let end = index;
    for (; end < source.length; end += 1) {
      if (source[end] === "{") depth += 1;
      else if (source[end] === "}" && --depth === 0) break;
    }
    if (end >= source.length) { out += source.slice(index); break; }
    const expr = source.slice(index + 1, end);
    index = end + 1;
    const match = /^([^?!|]+)(?:\|(\w+))?(?:([?!])([\s\S]*))?$/.exec(expr);
    if (!match) { out += `{${expr}}`; continue; }
    const [, paths, filter, condition, text] = match;
    const value = paths.split(",").map((path) => pluck(data, path.trim())).find(present);
    if (condition) {
      if ((condition === "?") === present(value)) out += fill(text, data, { encode, nested: true });
      continue;
    }
    let filled = present(value) && typeof value !== "object" && FILTERS[filter] ? FILTERS[filter](value) : scalar(value);
    if (!filled) return "";
    out += encode && !whole ? encodeURIComponent(filled) : filled;
  }
  // Conditional text keeps its own spacing; only the whole result is trimmed.
  return nested ? out : out.trim();
}

/** A slot given as a list: the first template that fills. */
function first(template, data, options) {
  for (const item of Array.isArray(template) ? template : [template]) {
    const value = fill(item, data, options);
    if (value) return value;
  }
  return "";
}

/** A slot given as a list of parts: every part that fills. */
function every(template, data) {
  return (Array.isArray(template) ? template : template ? [template] : [])
    .map((item) => fill(item, data)).filter(Boolean);
}

function fillUrl(template, data) {
  return safeCardUrl(first(template, data, { encode: true }));
}

/** A label is a template when it names a value, a word to translate otherwise. */
function fillLabel(template, data) {
  const source = localized(template);
  return typeof source === "string" && source.includes("{") ? fill(source, data) : labelText(template);
}

function mapRow(item, row) {
  if (typeof item === "string") return { title: item.trim(), meta: "", value: "", url: "", badges: [], detail: "" };
  if (!item || typeof item !== "object") return null;
  return {
    title: first(row.title, item),
    meta: every(row.meta, item).join(" · "),
    value: first(row.value, item),
    url: fillUrl(row.url, item),
    badges: every(row.badges, item),
    detail: first(row.detail, item)
  };
}

/**
 * Applies an entry's `map` to a payload. `one` names lists that, holding a
 * single object, are that object: a search that found one repository is the
 * repository, shown as its fields rather than as a list of one.
 */
export function mapCard(data, spec) {
  const map = spec?.map;
  if (!map || !data || typeof data !== "object") return null;
  let root = data;
  let single = false;
  for (const path of map.one || []) {
    const list = pluck(data, path);
    if (Array.isArray(list) && list.length === 1 && list[0] && typeof list[0] === "object") {
      root = { ...data, ...list[0] };
      single = true;
      break;
    }
  }
  const head = {};
  Object.entries(map.head || {}).forEach(([key, template]) => {
    const value = fill(template, root);
    if (value) head[key] = value;
  });
  let rows = null;
  if (!single && map.row) {
    for (const path of map.rows || []) {
      const list = pluck(data, path);
      if (Array.isArray(list) && list.length) {
        rows = list.map((item) => mapRow(item, map.row)).filter((item) => item?.title);
        break;
      }
    }
  }
  return {
    head,
    rows,
    body: map.body ? fill(map.body, root) : "",
    sections: (map.sections || [])
      .map((section) => ({ label: labelText(section.label), text: fill(section.text, root), fold: !!section.fold, lead: !!section.lead }))
      .filter((section) => section.text),
    links: (map.links || [])
      .map((link) => ({ label: fillLabel(link.label, root), icon: link.icon || "external", url: fillUrl(link.url, root) }))
      .filter((link) => link.url && link.label),
    copy: map.copy ? fill(map.copy, root) : "",
    highlight: map.highlight || "",
    detailLabel: labelText(map.row?.detailLabel || { fr: "Détails", en: "Details" })
  };
}

// --- renderers ------------------------------------------------------------------

/**
 * A detail is tool text that may carry fenced code (a Stack Overflow answer):
 * the fences become code blocks, everything else stays literal text.
 */
function detailBody(text) {
  const box = h("div", { class: "zc-card__detail-text" });
  String(text).split(/```[\w-]*\n?/).forEach((part, index) => {
    const chunk = part.replace(/^\n+|\n+$/g, "");
    if (!chunk) return;
    box.appendChild(index % 2 ? h("pre", { class: "zc-card__detail-code" }, h("code", {}, chunk)) : h("p", {}, chunk));
  });
  return box;
}

/** Scan-and-compare rows: the answer to "how far / how much / when" sits on the right. */
export function rowList(rows, label, { highlight = "", detailLabel = "" } = {}) {
  const list = h("ul", { class: "zc-card__items zc-card__rows", "aria-label": label });
  rows.forEach((row, index) => {
    const text = h("span", { class: "zc-card__row-text" },
      h("span", { class: "zc-card__row-title" }, row.title),
      row.meta ? h("span", { class: "zc-card__row-meta" }, row.meta) : null,
      row.badges?.length ? h("span", { class: "zc-card__badges" },
        ...row.badges.map((badge) => h("span", { class: "zc-card__badge" }, badge))) : null);
    const value = row.value ? h("span", { class: "zc-card__row-value" }, row.value) : null;
    const best = highlight === "first" && index === 0 && rows.length > 1;
    const item = h("li", { class: best ? "is-best" : "" }, row.url
      ? h("a", { class: "zc-card__row", href: row.url, target: "_blank", rel: "noopener noreferrer" }, text, value)
      : h("span", { class: "zc-card__row" }, text, value));
    if (row.detail) {
      item.appendChild(h("details", { class: "zc-card__detail" },
        h("summary", {}, detailLabel || t("Détails")), detailBody(row.detail)));
    }
    list.appendChild(item);
  });
  return list;
}

/** Labelled text blocks: the original beside its translation, a leaflet's sections. */
export function sectionList(sections) {
  return h("div", { class: "zc-card__sections" }, ...sections.map((section) => section.fold
    ? h("details", { class: "zc-card__section" },
      h("summary", {}, section.label), h("div", { class: "zc-card__section-text" }, section.text))
    : h("section", { class: `zc-card__section${section.lead ? " is-lead" : ""}` },
      h("div", { class: "zc-card__section-label" }, section.label),
      h("div", { class: "zc-card__section-text" }, section.text))));
}

/** Toolbar links: icon and one word each, opening outside the app. */
export function linkButtons(links) {
  return links.map((link) => h("a", {
    class: "zc-rich-block__button", href: link.url, target: "_blank", rel: "noopener noreferrer", title: link.url
  }, raw(icon(link.icon, 13)), h("span", {}, link.label)));
}

export const YOUTUBE_ID = /(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/)([A-Za-z0-9_-]{6,})/;

export function videoProvider(url) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, "");
    if (host === "youtu.be") return { type: "iframe", src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(parsed.pathname.slice(1))}` };
    if (["youtube.com", "m.youtube.com"].includes(host)) {
      const id = parsed.searchParams.get("v") || parsed.pathname.split("/").filter(Boolean).pop();
      if (id) return { type: "iframe", src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}` };
    }
    if (host === "vimeo.com" || host === "player.vimeo.com") {
      const id = parsed.pathname.split("/").filter(Boolean).pop();
      if (id) return { type: "iframe", src: `https://player.vimeo.com/video/${encodeURIComponent(id)}` };
    }
    if (/\.(mp4|webm|ogg)(?:$|\?)/i.test(parsed.href)) return { type: "video", src: parsed.href };
  } catch {}
  return null;
}

/**
 * The in-card player: a poster and a Play button until asked, then the
 * provider's iframe. Nothing loads from the video host before the click.
 * Returns null when no item is playable.
 */
export function videoPlayer(items) {
  const playable = items.filter((item) => item.url && videoProvider(item.url));
  if (!playable.length) return null;
  const stage = h("div", { class: "zc-video-card__stage zc-card__player" });
  const play = (item, autoplay) => {
    const provider = videoProvider(item.url);
    if (provider.type === "video") {
      stage.replaceChildren(h("video", { controls: "", preload: "metadata", src: provider.src }));
      return;
    }
    stage.replaceChildren(h("iframe", {
      src: `${provider.src}${autoplay ? "?autoplay=1" : ""}`,
      title: item.title || t("Vidéo"),
      loading: "lazy",
      // YouTube refuses an embed that arrives without a Referer (error 153).
      // The hub serves the page with `Referrer-Policy: no-referrer`; this frame
      // alone sends the origin, never the path.
      referrerpolicy: "strict-origin-when-cross-origin",
      allow: "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture",
      allowfullscreen: ""
    }));
  };
  const poster = (item) => {
    const id = YOUTUBE_ID.exec(item.url)?.[1];
    const button = h("button", { type: "button", class: "zc-video-card__load", title: item.title || "" },
      raw(icon("play", 22)), h("span", {}, labelText({ fr: "Lire", en: "Play" })));
    button.addEventListener("click", () => play(item, true));
    stage.replaceChildren(
      id ? h("img", { class: "zc-card__player-poster", src: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, alt: "", loading: "lazy" }) : null,
      button);
  };
  poster(playable[0]);
  return {
    stage,
    playable: (item) => !!(item.url && videoProvider(item.url)),
    play: (item) => {
      play(item, true);
      stage.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    }
  };
}
