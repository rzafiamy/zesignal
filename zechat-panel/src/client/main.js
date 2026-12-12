// ZeChat from anywhere: the conversation runs in ZeChat at the other end of
// the hub; this page only draws and forwards. The renderer, the session
// wire, the progress model and the voice code are the browser extension's
// (src/lib, refreshed by `npm run update:lib`); what is the client's own is
// the conversation list, the picture attachments and the settings sheet.
import "./styles.css";
import "./lib/zechat/render.css";
import "./render-tokens.css";
import { openHub, describeHubState, describeApps, loadHubUrl, saveHubUrl, normalizeHubUrl, forgetIdentity, APP } from "./lib/hub.js";
import { createSession, runningTurns, newClientRef } from "./lib/session.js";
import { renderChatMarkdown, enhanceChatMarkdown } from "./lib/zechat/chatMarkdown.js";
import { loadRenderLibs, needsRenderLibs } from "./lib/render-libs.js";
import { shouldCollapse } from "./lib/collapse.js";
import { libraryFile, fetchLibraryFile, saveBlob } from "./lib/library.js";
import { shareableText, shareMessage } from "./lib/share.js";
import { installLinkGuard } from "./lib/links.js";
import { rowStatus, rowStatusHtml, liveLook, elapsed } from "./lib/status.js";
import { PERSONAS, personaOf, loadPersona, savePersona, applyPersona, installPersonaStyles } from "./lib/persona.js";
import { usageFromTrace, usageFromJournal, usageLevel, compactTokens } from "./lib/context.js";
import { TABS, splitByKind, describeTrigger, taskState, taskRuns, runResult, lastResultLine } from "./lib/tabs.js";
import { icon, iconEl, iconPair, mascot } from "./lib/icons.js";
import { THEMES, loadTheme, saveTheme, nextTheme, applyTheme, themeLabel } from "./lib/theme.js";
import { createProgress, fromTrace } from "./lib/progress.js";
import { speak, startDictation } from "./lib/voice.js";
import { createDeviceLink } from "./lib/devices.js";
import { newConversationId, parseConversation, parseConversations, visibleTurns, groupByDay, filterConversations } from "./lib/conversations.js";
import { prepareAttachment, describeImage, composeMessage, kindOf, KIND_ICON, MAX_ATTACHMENTS, MAX_FILE_BYTES, MAX_TEXT_CHARS } from "./lib/attach.js";
import { imageArtifact, imageFromEvent, imagesInText, appendImageRefs, withoutImageRefs, mergeImagesIntoTranscript, fetchImageArtifact } from "./lib/artifacts.js";
import * as plugin from "./lib/plugin.js";
import { readComposer, commandHelp, compactSummary, commandSuggestions } from "./lib/slash.js";
import { installViewport, installChromeInsets, installStickyBottom } from "./lib/viewport.js";
import { Identity } from "./vendor/zehub/zehub.js";
import { safeStorage } from "./vendor/zehub/zehub-bridge.js";
import { version } from "../../package.json";

const $ = (id) => document.getElementById(id);
installViewport();
installLinkGuard(); // a web link opens outside the app, never in its place (lib/links.js)
installChromeInsets(document.querySelector(".main"), document.querySelector(".top"), document.querySelector(".composer"));
const log = $("log");
const input = $("input");
const note = $("note");
const shell = $("shell");
const storage = safeStorage();
$("app-version").textContent = `v${version}`;

let bridge = null;
let deviceLink = null; // this page as one of my devices (lib/devices.js)
let session = null; // the session of the conversation on screen
let current = null; // { id, title } of the conversation on screen
// A turn belongs to ZeChat, not to this page: leaving a conversation stops
// watching it (`detach`), it does not stop it (`stop`). The screen is the
// conversation shown, with the rows — sent messages and their replies — it
// is following; see "rows" below.
let screen = null; // { id, detach: AbortController, rows: Row[] }
// Whether ZeChat queues a message sent mid-turn (REQ-HUB-019): learnt from
// the first `queued` event or snapshot; until then, and on an older ZeChat,
// a message sent while a turn runs is held here instead.
let queueSupported = false;
const sessions = new Map(); // conversation id → session, kept while its turn runs
let running = new Map(); // conversation id → ZeChat's running or queued turn, for the list
const asks = new Map(); // conversation id → the approval its turn is waiting on
const CURRENT_KEY = "zechat.current";
let speaking = null; // { handle, btn } while a reply is read aloud
let dictation = null; // the recording handle while the mic is on
let attachments = []; // [{ file, kind, name, preview, stage, ready }] waiting in the composer, already on their way
let conversations = []; // the list, newest first
const turnArtifacts = new Map(); // conversation id → images emitted during its current turn
const imageUrls = new Map(); // library filename → blob URL promise
const progress = createProgress();

const HINTS = [
  { label: "What's on today", prompt: "What is on my agenda today?", icon: "calendar", detail: "Calendar and tasks" },
  { label: "Pick up where we left", prompt: "What were we working on last time, and what is the next step?", icon: "retry", detail: "From memory and past chats" },
  { label: "Write something", prompt: "Help me draft an email", icon: "mail", detail: "Mail, message, post" },
];

/* ---- chrome: icons, mascot, theme ------------------------------------ */

$("mascot-slot").innerHTML = mascot(26);
$("mascot-mini").innerHTML = mascot(24);
$("mascot-settings").innerHTML = mascot(30);
$("new").innerHTML = icon("edit", 17);
$("new-top").innerHTML = icon("edit", 17);
$("side-toggle").innerHTML = icon("sidebar", 21);
$("menu-icon").innerHTML = icon("more", 22);
$("side-close").innerHTML = icon("x", 17);
$("theme").innerHTML = icon("auto", 17);
$("settings-open").innerHTML = icon("gear", 17);
$("settings-close").innerHTML = icon("x", 17);
$("copy-all").innerHTML = `${icon("copy", 17)}<span>Copy</span>`;
$("delete").innerHTML = `${icon("trash", 17)}<span>Delete</span>`;
$("install").innerHTML = `${icon("bolt", 17)}<span>Install</span>`;
$("settings-open-2").innerHTML = `${icon("gear", 16)}<span>Settings</span>`;
$("note-close").innerHTML = icon("x", 14);
$("send").innerHTML = icon("arrowUp", 19);
$("mic").innerHTML = icon("mic", 17);
$("attach").innerHTML = icon("plus", 17);
$("mascot-gate").innerHTML = mascot(44);
$("pair-settings").prepend(iconEl("gear", 14));
$("pair-copy").prepend(iconEl("copy", 14));
$("pair-retry").prepend(iconEl("retry", 14));
$("save").prepend(iconEl("check", 14));
$("copy").prepend(iconEl("copy", 14));
$("reveal").prepend(iconEl("eye", 14));
$("forget").prepend(iconEl("trash", 14));
document.querySelector(".ask__icon").innerHTML = icon("shield", 15);
for (const el of document.querySelectorAll("[data-ui-icon]")) el.innerHTML = icon(el.dataset.uiIcon, Number(el.dataset.size) || 17);

// Native disclosures retain keyboard support; dismiss on Escape or outside click.
const menus = [...document.querySelectorAll("details.dropdown")];
for (const menu of menus) menu.addEventListener("click", (e) => {
  if (e.target.closest(".menu-action")) menu.open = false;
});
document.addEventListener("click", (e) => {
  for (const menu of menus) if (!e.composedPath().includes(menu)) menu.open = false;
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  for (const menu of menus) if (menu.open) {
    menu.open = false;
    menu.querySelector("summary").focus();
  }
});

installPersonaStyles();
let persona = applyPersona(loadPersona(storage));
let theme = applyTheme(loadTheme());
function drawTheme() {
  const t = themeLabel(theme);
  $("theme").innerHTML = icon(t.icon, 17);
  $("theme").title = t.title;
  $("theme").setAttribute("aria-label", `${t.title}; change theme`);
  for (const b of $("theme-seg").querySelectorAll("button")) {
    b.classList.toggle("is-on", b.dataset.theme === theme);
    b.setAttribute("aria-checked", String(b.dataset.theme === theme));
    if (!b.querySelector("svg")) b.prepend(iconEl(themeLabel(b.dataset.theme).icon, 14));
  }
}
drawTheme();
$("theme").onclick = () => {
  theme = applyTheme(saveTheme(nextTheme(theme)));
  drawTheme();
};
$("theme-seg").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-theme]");
  if (!b || !THEMES.includes(b.dataset.theme)) return;
  theme = applyTheme(saveTheme(b.dataset.theme));
  drawTheme();
  drawSummaries();
});

function mood(name) {
  $("brand").className = `brand is-${name}`;
  $("brand-mini").className = `brand is-${name} wide:hidden`;
}

/* ---- sidebar ---------------------------------------------------------- */

const SIDE_KEY = "zechat.side";
// A column beside the chat needs width *and* height: a phone on its side is
// wider than 768px but has ~340px of height, so it keeps the drawer. Same
// query as `wide:` in styles.css.
const WIDE = "(min-width: 768px) and (min-height: 500px)";
const isWide = () => matchMedia(WIDE).matches;
function setSide(open) {
  shell.classList.toggle("is-side-open", open);
  shell.classList.toggle("is-side-closed", !open);
  $("side-toggle").setAttribute("aria-expanded", String(open));
  $("side-toggle").setAttribute("aria-label", open ? "Close conversations" : "Open conversations");
  $("side-toggle").title = open ? "Close conversations" : "Open conversations";
  if (isWide()) storage.setItem(SIDE_KEY, open ? "open" : "closed");
  if (open) refreshList(); // the desktop may have added to the list meanwhile
}
$("side-toggle").onclick = () => setSide(!shell.classList.contains("is-side-open"));
$("side-close").onclick = () => setSide(false);
$("scrim").onclick = () => setSide(false);
matchMedia(WIDE).addEventListener("change", (e) => setSide(e.matches ? storage.getItem(SIDE_KEY) !== "closed" : false));

function timeLabel(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  const sameDay = new Date().toDateString() === d.toDateString();
  return sameDay ? d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

// The sidebar's tabs, as on the desktop: Chat, and Tasks — the scheduled
// tasks and the conversations their runs wrote.
const TAB_KEY = "zechat.tab";
let tab = TABS.includes(storage.getItem(TAB_KEY)) ? storage.getItem(TAB_KEY) : "chat";
let tasks = null; // ZeChat's scheduled tasks; null until read, or when refused
let tasksError = "";
// Outline at rest, filled while selected (the tab's aria-selected, in CSS).
for (const el of document.querySelectorAll("[data-tab-icon]")) el.innerHTML = iconPair(el.dataset.tabIcon, 16);
$("side-tabs").addEventListener("click", (e) => {
  const b = e.target.closest("[data-tab]");
  if (!b) return;
  tab = b.dataset.tab;
  storage.setItem(TAB_KEY, tab);
  drawList();
  if (tab === "task") refreshTasks();
});
$("side-tabs").addEventListener("keydown", (e) => {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
  e.preventDefault();
  tab = e.key === "Home" ? "chat" : e.key === "End" ? "task" : tab === "chat" ? "task" : "chat";
  storage.setItem(TAB_KEY, tab);
  drawList();
  $(`tab-${tab}`).focus();
});

/** The scheduled tasks, from ZeChat's `tasks` scope; a refusal is shown, not thrown. */
async function refreshTasks() {
  if (!hubReady || !bridge) return;
  try {
    const list = await bridge.invoke("tasks_load");
    tasks = Array.isArray(list) ? list : [];
    tasksError = "";
  } catch (err) {
    tasks = null;
    const message = err?.message || String(err);
    tasksError = /scope/i.test(message)
      ? "This device may not see ZeChat's tasks. On the desktop, Settings → Hub, tick “Tasks” (and “History” for their results)."
      : `Could not read the tasks: ${message}`;
  }
  drawList();
}

function drawList() {
  const host = $("convos");
  host.innerHTML = "";
  const query = $("search").value;
  const split = splitByKind(filterConversations(withRunning(), query));
  const q = query.trim().toLowerCase();
  const shownTasks = (tasks || []).filter((t) => !q || `${t.title} ${t.prompt}`.toLowerCase().includes(q));
  for (const id of TABS) {
    const b = $(`tab-${id}`);
    b.setAttribute("aria-selected", String(id === tab));
    b.tabIndex = id === tab ? 0 : -1;
    b.querySelector("[data-count]").textContent = String(split[id].length + (id === "task" ? shownTasks.length : 0));
  }
  host.setAttribute("aria-labelledby", `tab-${tab}`);
  if (tab === "task") return drawTaskTab(host, split.task, shownTasks, q);
  const shown = split.chat;
  if (!shown.length) {
    host.innerHTML = `<div class="side__empty">${conversations.length ? "Nothing matches." : bridge ? "No conversation yet. Say something." : "Set the hub URL in settings to begin."}</div>`;
    return;
  }
  drawConvos(host, shown);
}

function drawTaskTab(host, results, shownTasks, q) {
  const group = (text) => {
    const label = document.createElement("span");
    label.className = "side__group";
    label.textContent = text;
    host.appendChild(label);
  };
  const hint = (text) => {
    const p = document.createElement("p");
    p.className = "side__hint";
    p.textContent = text;
    host.appendChild(p);
  };
  group("Scheduled");
  if (tasksError) hint(tasksError);
  else if (tasks == null) hint("Reading the tasks…");
  else if (!shownTasks.length) hint(q ? "No task matches." : "No scheduled task. Create them in ZeChat on the desktop.");
  for (const t of shownTasks) {
    // Every task opens its sheet: what each run answered, readable with the
    // “Tasks” scope alone; the full conversation is one more tap from there.
    const row = document.createElement("button");
    row.type = "button";
    row.dataset.task = t.id;
    row.title = "See its results";
    const state = taskState(t, Date.now(), timeLabel);
    const result = lastResultLine(t);
    row.className = `task-row${t.status === "paused" ? " is-paused" : ""}${state.startsWith("failing") ? " is-failing" : ""}`;
    row.innerHTML = `<span class="task-row__icon">${icon("hourglass", 15)}</span><span class="task-row__main"><span class="task-row__title"></span><span class="task-row__meta"></span>${result ? `<span class="task-row__result"></span>` : ""}</span>`;
    row.querySelector(".task-row__title").textContent = t.title || t.prompt || "Task";
    row.querySelector(".task-row__meta").textContent = `${describeTrigger(t.trigger)} · ${state}`;
    if (result) row.querySelector(".task-row__result").textContent = result;
    host.appendChild(row);
  }
  if (results.length) drawConvos(host, results, "Results · ");
  else {
    group("Results");
    hint(q ? "No result matches." : "What a task writes when it runs appears here. Seeing it needs the “History” scope for this device.");
  }
}

function drawConvos(host, shown, prefix = "") {
  for (const group of groupByDay(shown)) {
    const label = document.createElement("span");
    label.className = "side__group";
    label.textContent = `${prefix}${group.label}`;
    host.appendChild(label);
    for (const c of group.items) {
      const b = document.createElement("button");
      b.type = "button";
      // What the list says of a conversation, strongest first: it waits on
      // you, it is working, its message waits its turn, it has news.
      const t = running.get(c.id);
      const mark = asks.has(c.id) ? "asking" : t?.state === "queued" ? "queued" : t ? "running" : unread.has(c.id) ? "unread" : "";
      b.className = `convo${c.id === current?.id ? " is-on" : ""}${mark ? ` is-${mark}` : ""}`;
      b.dataset.id = c.id;
      b.title = c.title;
      const label = { asking: "Needs your approval", running: "Working…", queued: "Queued", unread: "New reply" }[mark];
      b.innerHTML = `${prefix ? icon("hourglass", 15) : icon("chat", 15)}<span class="convo__title"></span>${mark ? `<span class="convo__mark" title="${label}" aria-label="${label}"></span>` : `<span class="convo__time"></span>`}`;
      b.querySelector(".convo__title").textContent = c.title;
      if (!mark) b.querySelector(".convo__time").textContent = timeLabel(c.updatedAt);
      host.appendChild(b);
    }
  }
}
$("search").addEventListener("input", drawList);
$("convos").addEventListener("click", (e) => {
  const taskRow = e.target.closest("button.task-row");
  if (taskRow) return openTask(taskRow.dataset.task);
  const b = e.target.closest(".convo");
  if (!b) return;
  if (!conversations.some((c) => c.id === b.dataset.id) && !running.has(b.dataset.id)) {
    return setNote("That run's conversation is not visible from this device: it needs the “History” scope (desktop Settings → Hub).", true);
  }
  openConversation(b.dataset.id);
  if (!isWide()) setSide(false);
});

/* ---- a task's results ------------------------------------------------- */

// A scheduled task's sheet: each run's answer, newest first, as ZeChat keeps
// it with the task (its first 500 characters) — so the results are there with
// the “Tasks” scope alone. A run whose conversation this device can see opens
// it in full.
const taskSheet = $("task-sheet");
$("task-sheet-close").innerHTML = icon("x", 17);
$("task-sheet-close").onclick = () => taskSheet.close();
taskSheet.addEventListener("click", (e) => {
  if (e.target === taskSheet) return taskSheet.close();
  const open = e.target.closest("[data-open-run]");
  if (open) {
    taskSheet.close();
    openConversation(open.dataset.openRun);
    if (!isWide()) setSide(false);
  }
});

function openTask(id) {
  const t = (tasks || []).find((x) => x.id === id);
  if (!t) return;
  $("task-sheet-title").textContent = t.title || "Task";
  $("task-sheet-meta").textContent = `${describeTrigger(t.trigger)} · ${taskState(t, Date.now(), timeLabel)}`;
  $("task-sheet-prompt").textContent = t.prompt || "";
  const host = $("task-runs");
  host.innerHTML = "";
  const runs = taskRuns(t);
  if (!runs.length) host.innerHTML = `<p class="task-runs__empty">It has not run yet. Its answers will be here.</p>`;
  for (const run of runs) {
    const { ok, text, clipped } = runResult(run);
    const card = document.createElement("article");
    card.className = `task-run${ok ? "" : " is-failed"}`;
    const visible = run.conversationId && (conversations.some((c) => c.id === run.conversationId) || running.has(run.conversationId));
    const when = new Date(run.endedAt || run.startedAt || 0);
    card.innerHTML = `<div class="task-run__head"><span class="task-run__state">${icon(ok ? "check" : "x", 12)}<span>${ok ? "Done" : "Failed"}</span></span><span class="task-run__when"></span>${visible ? `<button type="button" class="state__act task-run__open" data-open-run="">${icon("message", 11)}<span>Open</span></button>` : ""}</div><div class="prose"></div>`;
    card.querySelector(".task-run__when").textContent = `· ${when.toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`;
    if (visible) card.querySelector("[data-open-run]").dataset.openRun = run.conversationId;
    const body = card.querySelector(".prose");
    if (ok) renderInto(body, text || "_(no answer kept)_", { again: () => renderInto(body, text) });
    else body.textContent = text;
    if (ok && clipped) {
      const more = document.createElement("p");
      more.className = "task-run__more";
      more.textContent = visible ? "Shortened — Open shows the whole answer." : "Shortened. The whole answer is in its conversation, which needs the “History” scope for this device (desktop Settings → Hub).";
      card.appendChild(more);
    }
    host.appendChild(card);
  }
  taskSheet.showModal();
}

/** A running turn's first words, as a title for a conversation that has none yet. */
const firstWords = (text) => String(text || "").trim().split("\n")[0].slice(0, 60) || "New chat";

/**
 * The list, plus the conversations running in ZeChat that have no file yet:
 * a first turn is written when it ends, and a chat left before then must
 * still be there to come back to.
 */
function withRunning() {
  const known = new Set(conversations.map((c) => c.id));
  const fresh = [...running.values()]
    .filter((t) => !known.has(t.sessionId))
    .map((t) => ({ id: t.sessionId, title: firstWords(t.message), profile: "", tags: [], turns: [], createdAt: t.startedAtMs, updatedAt: t.startedAtMs }));
  return [...fresh, ...conversations].sort((a, b) => b.updatedAt - a.updatedAt);
}

let listTimer = null;
let listWaiters = []; // settled by whichever read runs, since a later call cancels an earlier one's timer
/** Reads the list back from ZeChat; debounced, since a turn end and a title both trigger it. */
function refreshList(delay = 0) {
  clearTimeout(listTimer);
  const read = new Promise((resolve) => listWaiters.push(resolve));
  listTimer = setTimeout(async () => {
    const waiting = listWaiters.splice(0);
    const resolve = () => waiting.forEach((r) => r());
    if (!hubReady || !bridge) return resolve();
    try {
      const [texts, turns] = await Promise.all([bridge.invoke("vault_conversations_load"), runningTurns(bridge)]);
      conversations = parseConversations(texts);
      running = new Map(turns.map((t) => [t.sessionId, t]));
      const mine = conversations.find((c) => c.id === current?.id);
      if (mine && mine.title !== current.title) setTitle(mine.title);
      drawList();
      if (tab === "task") refreshTasks();
      // While something runs, the list keeps an eye on it: a turn started
      // on another page of this device ends without telling this one.
      if (running.size) refreshList(10_000);
    } catch (err) {
      setNote(`Could not read the conversations: ${err?.message || err}`, true);
    }
    resolve();
  }, delay);
  return read;
}

function setTitle(title) {
  if (current) current.title = title;
  $("title").textContent = title || "New chat";
  const count = unread.size ? `(${unread.size}) ` : "";
  document.title = `${count}${title && title !== "New chat" ? `${title} · ZeChat` : "ZeChat"}`;
}

/* ---- the gate --------------------------------------------------------- */

// The connection page is the login: until the hub says `ready` — this device
// enrolled and a ZeChat answering — it is the only thing on screen, and the
// shell (conversations, chat, composer) is not just covered but hidden. A
// drop mid-session brings it back; the shell returns on reconnection.
let hubReady = false;
let enrolLine = ""; // the enrol command, kept for the clipboard, never drawn
function drawStatus(status) {
  const d = describeHubState(status);
  const was = hubReady;
  const state = status?.state || "idle";
  hubReady = state === "ready";
  const gate = $("gate");
  const show = (title, text, { copy = false, retry = false, tone = "" } = {}) => {
    $("pair-title").textContent = title;
    $("pair-text").textContent = text;
    $("pair-copy").hidden = !copy;
    $("pair-retry").hidden = !retry;
    gate.className = `gate${tone ? ` ${tone}` : ""}`;
  };
  // Nothing about the identity is drawn here — not the key, not the
  // algorithm, not the enrol line: a screen, a screenshot or a bot reading
  // the page learns nothing. The line goes to the clipboard on request.
  if (status?.enrolCommand) enrolLine = status.enrolCommand;
  if (state === "idle") {
    show("Let's get set up", "This page talks to your ZeChat through a ZeHub relay. Enter the hub URL — the one from ZeChat's Settings → Hub — to connect.", { tone: "is-quiet" });
    mood("sleepy");
  } else if (state === "connecting") {
    const lost = /lost|reconnect/i.test(status?.error || "");
    show(lost ? "Reconnecting" : "Connecting", lost ? "The connection to the hub dropped. Trying again…" : status?.error ? "The hub did not answer. Trying again…" : "Reaching the hub…", { tone: "is-quiet is-busy" });
    mood("sleepy");
  } else if (state === "pairing") {
    show("Pair this device", "The hub does not know this device yet. Copy the enrol line, run it once where zehub runs, then Retry.", { copy: true, retry: true });
    mood("sleepy");
  } else if (state === "offline") {
    show("ZeChat is not on the hub", "This device is in, but no ZeChat is connected. Open ZeChat → Settings → Hub → Connect, or run `zechat connect`. This page will notice by itself.", { tone: "is-busy" });
    mood("sleepy");
  } else if (state === "closed") {
    show("Stopped", status.error || "The connection was closed.", { retry: true, tone: "is-err" });
    mood("sad");
  } else {
    show("Connected", "", { tone: "is-ok" });
    if (!activeRow()) mood("idle");
  }
  // The gate is the page until ready; the shell is the page after.
  gate.hidden = hubReady;
  shell.hidden = !hubReady;
  if (!hubReady) {
    for (const menu of menus) menu.open = false;
    if (dictation) $("mic").click();
  }
  $("gate-dot").className = `dot${d.cls ? ` ${d.cls}` : ""}`;
  $("gate-label").textContent = d.label;
  $("settings-status").className = `settings-status${d.cls ? ` is-${d.cls}` : ""}`;
  $("settings-status").lastElementChild.textContent = d.label;
  drawSummaries();
  updateSend();
  $("mic").disabled = !hubReady;
  $("attach").disabled = !hubReady;
  drawApps(status);
  followTarget(status);
  if (hubReady && !was) {
    refreshList().then(comeBack);
    deviceLink?.announce(); // who this is, and what it lends — again after every reconnection
  }
}

// Several ZeChats on the hub: the person picks one (REQ-UIH-008). Shown
// only when there is a choice — one control, one display.
function drawApps(status) {
  const apps = describeApps(status);
  $("apps").hidden = apps.length < 2;
  $("apps-list").replaceChildren(
    ...apps.map((a) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "apps__item";
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(a.current));
      b.innerHTML = `${icon("monitor", 16)}<span><strong></strong><small></small></span>`;
      b.querySelector("strong").textContent = a.label;
      b.querySelector("small").textContent = a.detail;
      b.onclick = () => {
        if (a.current) return;
        try {
          bridge.useApp(a.peer);
        } catch (err) {
          setNote(err?.message || String(err), true);
        }
      };
      return b;
    }),
  );
}

// Another ZeChat is another set of conversations: what was on screen
// belonged to the one before, so the page starts over on the new one.
let lastTarget = null;
function followTarget(status) {
  const target = status?.state === "ready" ? status.target : null;
  if (!target) return;
  if (lastTarget && target !== lastTarget) {
    sessions.clear();
    running = new Map();
    asks.clear();
    newConversation();
    setNote(`Now on ${describeApps(status).find((a) => a.current)?.label || target}.`);
    if (hubReady) refreshList();
  }
  lastTarget = target;
}

$("pair-copy").onclick = () => enrolLine && copyText(enrolLine, $("pair-copy"));
$("pair-retry").onclick = () => bridge?.retry();
$("pair-settings").onclick = () => openSettings("connection");

/* ---- activity -------------------------------------------------------- */

// What the turn on screen is doing, as a caption under its reply — where a
// chat shows someone typing — and in the mascot's mood.
function activityText(state) {
  if (state.step === "tool") {
    if (/media.?generate.?image|generat.*image/i.test(state.label)) return "Generating image";
    if (/plot.?chart|creat.*chart/i.test(state.label)) return "Creating chart";
    return state.label && state.label !== "Using a tool" ? state.label : "Using a tool";
  }
  return {
    context: "Opening the chat", screenshot: "Looking at the picture", queued: "Waiting its turn",
    thinking: "Thinking", writing: "Writing", asking: "Needs your OK",
    done: "Done", error: "Something went wrong",
  }[state.step] || state.label;
}

progress.watch((state) => {
  const caption = activeRow()?.reply?.caption;
  if (caption && state) {
    const look = liveLook(state.step);
    caption.className = `live is-${look.tone} is-${state.step}`;
    const glyph = caption.querySelector(".live__glyph");
    if (glyph.dataset.icon !== look.icon) {
      glyph.dataset.icon = look.icon;
      glyph.className = `live__glyph${look.anim ? ` is-${look.anim}` : ""}`;
      glyph.innerHTML = icon(look.icon, 13);
    }
    const label = activityText(state);
    const el = caption.querySelector(".live__label");
    if (el.textContent !== label) {
      el.textContent = label;
      el.classList.remove("is-new");
      void el.offsetWidth; // restart the fade-in for the new step
      el.classList.add("is-new");
    }
    caption.title = state.label;
  }
  if (!state) {
    if (!speaking && !dictation) mood(hubReady ? "idle" : "sleepy");
    return;
  }
  mood(state.mood);
});

/* ---- log -------------------------------------------------------------- */

function empty() {
  log.innerHTML = "";
  const el = document.createElement("div");
  el.className = "empty is-idle";
  const canChat = Boolean(bridge);
  el.innerHTML = `${mascot(52)}<span class="empty__eyebrow">YOUR ZECHAT, ANYWHERE</span><h3>${canChat ? "What's on your mind?" : "Let's get set up"}</h3><p>${
    canChat ? "Ask anything. Your memory, tools and past conversations are ZeChat's, at home." : "Set the hub URL in the settings to begin."
  }</p>${canChat ? `<div class="empty__hints">${hints().map((h) => `<button type="button" class="hint" data-prompt="${h.prompt}">${icon(h.icon, 18)}<span><strong>${h.label}</strong><small>${h.detail}</small></span>${icon("arrowUp", 14, "hint__arrow")}</button>`).join("")}</div>` : `<div class="empty__hints"><button type="button" class="hint" data-settings>${icon("gear", 18)}<span><strong>Open settings</strong><small>Hub URL, pairing, theme</small></span>${icon("arrowUp", 14, "hint__arrow")}</button></div>`}`;
  log.appendChild(el);
}

/** The welcome's suggestions: a plugin's own (the side panel's are about the page), else the client's. */
function hints() {
  const theirs = plugin.each("hints").flat().filter(Boolean);
  return theirs.length ? theirs : HINTS;
}

const sticky = installStickyBottom(log);

function scrollDown() {
  sticky.down();
}

/** Follows a reply down only for someone already at the bottom — not one reading further up. */
function scrollDownIfNear() {
  sticky.follow();
}

function savedImages(id) {
  try {
    const value = JSON.parse(storage.getItem(`zechat.images.${id}`) || "[]");
    return Array.isArray(value) ? value.filter((m) => Number.isInteger(m.ordinal) && m.ordinal > 0 && imageArtifact(m.ref)).slice(0, 200) : [];
  } catch { return []; }
}

function rememberImages(id, ordinal, artifacts) {
  const marks = savedImages(id);
  for (const item of artifacts) {
    const image = imageArtifact(item.ref, item.title);
    if (image && !marks.some((m) => m.ordinal === ordinal && m.ref === image.ref)) {
      marks.push({ ordinal, ref: image.ref, title: image.title });
    }
  }
  storage.setItem(`zechat.images.${id}`, JSON.stringify(marks.slice(-200)));
}

async function imageUrl(name) {
  if (!imageUrls.has(name)) {
    const loading = fetchImageArtifact(bridge, `zechat://library/${encodeURIComponent(name)}`)
      .catch((error) => { imageUrls.delete(name); throw error; });
    imageUrls.set(name, loading);
  }
  return imageUrls.get(name);
}

/**
 * A message's markdown, through the desktop's renderer. While a reply streams
 * only the parse runs; `final` adds what the desktop adds once a turn is done
 * (highlighting, diagrams, formulas, lightboxes), loading those libraries the
 * first time a message needs them.
 */
function renderInto(bubble, text, { final = true, again } = {}) {
  bubble.innerHTML = renderChatMarkdown(text);
  if (!final) return;
  enhanceChatMarkdown(bubble);
  if (!needsRenderLibs(text)) return;
  const source = bubble.dataset.source;
  loadRenderLibs(text).then((loaded) => {
    // Drawn again only if nothing redrew it meanwhile.
    if (loaded && bubble.isConnected && bubble.dataset.source === source) again();
  });
}

function renderAssistant(bubble, text, { final = true } = {}) {
  bubble.dataset.source = text;
  renderInto(bubble, withoutImageRefs(text), { final, again: () => renderAssistant(bubble, text) });
  const images = imagesInText(text);
  if (!images.length) return;
  const gallery = document.createElement("div");
  gallery.className = "artifact-gallery";
  for (const image of images) {
    const figure = document.createElement("figure");
    figure.className = "artifact";
    const visual = document.createElement("div");
    visual.className = "artifact__visual";
    visual.textContent = "Loading image…";
    const caption = document.createElement("figcaption");
    const title = document.createElement("span");
    title.textContent = image.title;
    caption.appendChild(title);
    figure.append(visual, caption);
    gallery.appendChild(figure);
    const load = () => imageUrl(image.name).then((url) => {
      if (!figure.isConnected) return;
      visual.textContent = "";
      const button = document.createElement("button");
      button.type = "button";
      button.className = "artifact__open";
      button.title = "Open image";
      button.setAttribute("aria-label", `Open ${image.title}`);
      const img = document.createElement("img");
      img.src = url;
      img.alt = image.title;
      button.appendChild(img);
      button.onclick = () => showLightbox(url);
      const download = document.createElement("a");
      download.href = url;
      download.download = image.name;
      download.textContent = "Download";
      caption.appendChild(download);
      visual.appendChild(button);
    }).catch((error) => {
      if (!figure.isConnected) return;
      visual.textContent = "";
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "artifact__retry";
      retry.textContent = `Image unavailable · Retry`;
      retry.title = error?.message || String(error);
      retry.onclick = load;
      visual.appendChild(retry);
    });
    load();
  }
  bubble.appendChild(gallery);
}

/** One message; `ctx` is the attachments card under a user message, `after` the message it goes right after. */
function addMessage(role, text, ctx, { after = null, device = null } = {}) {
  log.querySelector(".empty")?.remove();
  const el = document.createElement("div");
  el.className = `msg ${role}`;
  if (role === "assistant") el.insertAdjacentHTML("beforeend", `<span class="msg__avatar">${mascot(28)}</span>`);
  const body = document.createElement("div");
  body.className = "msg__body";
  const bubble = document.createElement("div");
  bubble.className = "bubble prose";
  if (role === "user") {
    // Rendered like a reply, folded when long (the desktop's rule).
    bubble.dataset.source = text;
    const draw = () => renderInto(bubble, text, { again: () => { draw(); refreshCollapse(el); } });
    draw();
    const frame = document.createElement("div");
    frame.className = "bubble-frame";
    frame.appendChild(bubble);
    const more = document.createElement("button");
    more.type = "button";
    more.className = "msg__more";
    more.dataset.more = "";
    more.textContent = "View more";
    more.setAttribute("aria-expanded", "false");
    body.append(frame, more);
    requestAnimationFrame(() => refreshCollapse(el));
  } else body.appendChild(bubble);
  if (ctx) body.appendChild(ctxCard(ctx));
  // Which of my devices said it (ZeChat REQ-HUB-026).
  if (device) {
    const from = document.createElement("div");
    from.className = "msg__device";
    from.title = device.peer;
    from.textContent = `via ${device.label}`;
    body.appendChild(from);
  }
  if (role === "assistant") {
    const actions = document.createElement("div");
    actions.className = "msg__actions";
    actions.innerHTML = `<button type="button" class="btn icon" data-speak title="Read aloud" aria-label="Read aloud">${icon("speaker", 14)}</button><button type="button" class="btn icon" data-copy-msg title="Copy" aria-label="Copy">${icon("copy", 14)}</button><button type="button" class="btn icon" data-share-msg title="Share" aria-label="Share">${icon("share", 14)}</button>`;
    body.appendChild(actions);
  }
  el.appendChild(body);
  // A reply goes under its own message, even with later ones already sent.
  const at = after;
  if (at) at.after(el);
  else log.appendChild(el);
  if (role === "assistant") {
    const ordinal = [...log.querySelectorAll(".msg.assistant")].indexOf(el) + 1;
    renderAssistant(bubble, appendImageRefs(text, savedImages(current?.id).filter((m) => m.ordinal === ordinal)));
  }
  if (at) scrollDownIfNear();
  else scrollDown();
  return { el, bubble };
}

/** Folds a long user message; re-measured when its content changes shape. */
function refreshCollapse(el) {
  const bubble = el.querySelector(".bubble");
  if (!bubble) return;
  const collapsible = shouldCollapse({ charCount: bubble.innerText.length, scrollHeight: bubble.scrollHeight });
  el.classList.toggle("is-collapsible", collapsible);
  if (!collapsible) el.classList.remove("is-expanded");
  const more = el.querySelector("[data-more]");
  if (more) {
    const open = el.classList.contains("is-expanded");
    more.textContent = open ? "View less" : "View more";
    more.setAttribute("aria-expanded", String(open));
  }
}

function ctxCard({ shots, parts }) {
  const wrap = document.createElement("div");
  wrap.className = "ctxwrap";
  if (shots?.length) {
    const row = document.createElement("div");
    row.className = "ctxshots";
    for (const src of shots) {
      const img = document.createElement("img");
      img.className = "ctxshot";
      img.src = src;
      img.alt = "picture sent to ZeChat";
      img.title = "The picture ZeChat described — tap to open";
      img.onclick = () => showLightbox(src);
      row.appendChild(img);
    }
    wrap.appendChild(row);
  }
  if (parts?.length) {
    const card = document.createElement("div");
    card.className = "ctxcard";
    for (const p of parts) {
      const t = document.createElement("span");
      t.className = `ctxcard__tag${p.ok ? "" : " is-off"}`;
      t.title = p.detail || p.label;
      t.appendChild(iconEl(p.icon, 11));
      t.append(p.label);
      card.appendChild(t);
    }
    wrap.appendChild(card);
  }
  return wrap;
}

function showLightbox(src) {
  $("lightbox-img").src = src;
  $("lightbox").showModal();
}
$("lightbox").onclick = () => $("lightbox").close();

function showTool(label) {
  if (!label) return;
  progress.set("tool", label);
}

async function copyText(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
    if (btn) copyFeedback(btn);
  } catch { /* clipboard refused; nothing to say */ }
}

/** A check on the button for a moment: it worked. */
function copyFeedback(btn) {
  if (btn.classList.contains("is-ok")) return;
  btn.classList.add("is-ok");
  const was = btn.innerHTML;
  btn.innerHTML = icon("check", 14);
  setTimeout(() => {
    btn.classList.remove("is-ok");
    btn.innerHTML = was;
  }, 1200);
}

// One listener for everything clickable inside a reply: copy buttons on code
// and cards, follow-up chips, the speaker, and the welcome hints.
log.addEventListener("click", (e) => {
  const more = e.target.closest("[data-more]");
  if (more) {
    const el = more.closest(".msg");
    el.classList.toggle("is-expanded");
    refreshCollapse(el);
    if (!el.classList.contains("is-expanded")) el.scrollIntoView({ block: "nearest" });
    return;
  }
  const file = e.target.closest("a[href^='zechat://library/']");
  if (file) {
    e.preventDefault();
    return downloadLibraryFile(file);
  }
  const msgCopy = e.target.closest("[data-copy-msg]");
  if (msgCopy) return copyText(msgCopy.closest(".msg").querySelector(".bubble").innerText.trim(), msgCopy);
  const shareBtn = e.target.closest("[data-share-msg]");
  if (shareBtn) return shareReply(shareBtn);
  const speakBtn = e.target.closest("[data-speak]");
  if (speakBtn) return toggleSpeak(speakBtn);
  if (e.target.closest("[data-settings]")) return openSettings("connection");
  const chip = e.target.closest("[data-prompt]");
  if (chip) {
    input.value = chip.dataset.prompt;
    autosize();
    send();
  }
});

// A reply's buttons show once it is tapped or clicked: one reply at a time,
// and not for a tap that meant something else — a link, a button, a picture,
// a selection being made.
function pickMessage(el) {
  for (const m of log.querySelectorAll(".msg.is-picked")) if (m !== el) m.classList.remove("is-picked");
  el?.classList.toggle("is-picked");
}
log.addEventListener("click", (e) => {
  const msg = e.target.closest(".msg.assistant");
  if (msg?.classList.contains("is-live")) return;
  if (e.target.closest(".msg__actions")) return;
  if (msg && e.target.closest("a, button, summary, input, textarea, select, img, [role='button'], [data-prompt]")) return;
  if (String(getSelection?.() || "").trim()) return;
  pickMessage(msg);
});
document.addEventListener("click", (e) => {
  if (!log.contains(e.target)) pickMessage(null);
});

/** A reply, as text that reads well wherever it is shared (lib/share.js). */
async function shareReply(btn) {
  const bubble = btn.closest(".msg").querySelector(".bubble");
  const text = `${shareableText(withoutImageRefs(bubble.dataset.source || bubble.innerText))}\n\n— ZeChat`;
  try {
    const how = await shareMessage(text, { title: current?.title && current.title !== "New chat" ? current.title : "ZeChat" });
    if (how === "copied") {
      setNote("Copied, ready to paste — this browser has no share sheet.");
      copyFeedback(btn);
    }
  } catch (err) {
    setNote(`Could not share: ${err?.message || err}`, true);
  }
}

// A follow-up chip (the renderer's `suggest` card) sends its prompt, as the
// client always did; the desktop fills its composer instead.
log.addEventListener("zc-suggest", (e) => {
  const prompt = String(e.detail?.prompt || "").trim();
  if (!prompt) return;
  input.value = prompt;
  autosize();
  send();
});
// The renderer's toasts (a copy that failed…) land in the note line.
addEventListener("zechat-toast", (e) => setNote(e.detail.message, e.detail.kind === "error"));

/**
 * A `zechat://library/…` file in a reply — a PDF, a document, a chart the agent
 * made — downloaded through the hub. Reading the library is ZeChat's `library`
 * scope: without it the hub refuses, and the note says how to grant it.
 */
async function downloadLibraryFile(anchor) {
  const ref = libraryFile(anchor.getAttribute("href"));
  if (!ref || anchor.classList.contains("is-loading")) return;
  anchor.classList.add("is-loading");
  anchor.classList.remove("has-error");
  setNote(`Fetching ${ref.name}…`);
  try {
    const { blob } = await fetchLibraryFile(bridge, ref);
    saveBlob(blob, ref.name);
    setNote("");
  } catch (err) {
    anchor.classList.add("has-error");
    setNote(libraryError(err, ref.name), true);
  } finally {
    anchor.classList.remove("is-loading");
  }
}

/** What to say when the library refused: a denied scope is fixed at the desktop. */
function libraryError(err, name) {
  const message = err?.message || String(err);
  if (/scope|not allowed|denied|forbidden|refus/i.test(message)) {
    return `${name}: this device may not read ZeChat's library. On the desktop, Settings → Hub, tick "Library" for this device.`;
  }
  return `${name}: ${message}`;
}

/* ---- voice ------------------------------------------------------------ */

function toggleSpeak(btn) {
  if (speaking?.btn === btn) return stopSpeaking();
  stopSpeaking();
  const bubble = btn.closest(".msg").querySelector(".bubble");
  const text = bubble.dataset.source || bubble.innerText;
  btn.classList.add("is-on");
  btn.closest(".msg__actions").classList.add("is-on");
  const handle = speak(hubReady ? bridge : null, text, {
    onState: (s, source, detail) => {
      if (s === "loading") {
        btn.innerHTML = icon("sparkle", 14);
        setNote("Preparing the voice…");
      } else if (s === "playing") {
        btn.innerHTML = icon("stop", 14);
        setNote(source === "local" ? "Reading with the browser's voice" : "");
        mood("talking");
      } else if (s === "done") {
        if (speaking?.btn === btn) stopSpeaking();
      } else if (s === "error") {
        if (speaking?.btn === btn) stopSpeaking();
        setNote(`Could not read aloud: ${detail}`, true);
      }
    },
  });
  speaking = { handle, btn };
}

function stopSpeaking() {
  if (!speaking) return;
  speaking.handle.stop();
  speaking.btn.classList.remove("is-on");
  speaking.btn.closest(".msg__actions")?.classList.remove("is-on");
  speaking.btn.innerHTML = icon("speaker", 14);
  speaking = null;
  setNote("");
  if (!activeRow()) mood(hubReady ? "idle" : "sleepy");
}

async function toggleMic() {
  const btn = $("mic");
  if (dictation) {
    const d = dictation;
    dictation = null;
    updateSend();
    btn.classList.remove("is-on");
    btn.classList.add("is-busy");
    btn.innerHTML = icon("sparkle", 17);
    setNote("Transcribing…");
    mood("thinking");
    try {
      const text = await d.stop();
      if (text) {
        input.value = input.value ? `${input.value.trimEnd()} ${text}` : text;
        autosize();
        setNote("");
      } else setNote("Nothing was heard.", true);
    } catch (err) {
      setNote(`Could not transcribe: ${err?.message || err}`, true);
    } finally {
      btn.classList.remove("is-busy");
      btn.innerHTML = icon("mic", 17);
      btn.style.removeProperty("--lvl");
      mood(hubReady ? "idle" : "sleepy");
      input.focus();
    }
    return;
  }
  try {
    dictation = await startDictation(bridge, { onLevel: (l) => btn.style.setProperty("--lvl", l.toFixed(2)) });
    updateSend();
    btn.classList.add("is-on");
    btn.innerHTML = icon("stop", 16);
    setNote("Listening — press again to stop.");
    mood("listening");
  } catch (err) {
    setNote(`Microphone: ${err?.message || err}`, true);
  }
}
$("mic").onclick = toggleMic;

/* ---- firewall ask ----------------------------------------------------- */

// An ask belongs to a conversation. The one on screen shows it; another
// one's waits, marked in the list, until the person opens it — or until
// ZeChat's deadline denies it, counted from when ZeChat asked, not from
// when this page happened to see it.
let askTick = null;
function askFor(id, toolName, args, { expiresAt }) {
  return new Promise((resolve) => {
    const entry = { toolName, args, expiresAt, resolve };
    entry.timer = setTimeout(() => settleAsk(id, false), Math.max(0, expiresAt - Date.now()));
    asks.set(id, entry);
    if (current?.id !== id) setNote(`"${titleOf(id)}" is waiting for your approval.`);
    if (!watching(id)) notify(titleOf(id), `Waiting for your approval to run ${toolName}.`, id);
    drawAsk();
    drawList();
  });
}

function settleAsk(id, allow) {
  const entry = asks.get(id);
  if (!entry) return;
  asks.delete(id);
  clearTimeout(entry.timer);
  entry.resolve(allow);
  if (current?.id === id) progress.set("thinking");
  drawAsk();
  drawList();
}

/** Shows the ask of the conversation on screen, if its turn is waiting on one. */
function drawAsk() {
  clearInterval(askTick);
  const entry = current && asks.get(current.id);
  const box = $("ask");
  box.hidden = !entry;
  if (!entry) return;
  $("ask-tool").textContent = entry.toolName;
  $("ask-args").textContent = entry.args;
  progress.set("asking", `Allow ${entry.toolName}?`);
  const draw = () => {
    const left = Math.max(0, Math.round((entry.expiresAt - Date.now()) / 1000));
    $("ask-left").textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  };
  draw();
  askTick = setInterval(draw, 1000);
}
$("ask-allow").onclick = () => current && settleAsk(current.id, true);
$("ask-block").onclick = () => current && settleAsk(current.id, false);

/* ---- context window --------------------------------------------------- */

// How full the conversation's context window is — ZeChat measures it at the
// start of every turn (lib/context.js). Live from the trace while a turn
// runs; from the conversation's journal when it is opened. Nothing is shown
// until there is a measure: a guess would be worse than no ring.
const usage = new Map(); // conversation id → { used, max, pct }

function setUsage(id, u) {
  if (!u) return;
  usage.set(id, u);
  if (current?.id === id) drawUsage();
}

function drawUsage() {
  const u = current && usage.get(current.id);
  const btn = $("ctx");
  btn.hidden = !u;
  if (!u) return;
  btn.className = `ctx is-${usageLevel(u.pct)}`;
  btn.style.setProperty("--pct", String(u.pct));
  $("ctx-pct").textContent = `${u.pct}%`;
  const said = `Context window: ${u.pct}% used — ${compactTokens(u.used)} of ${compactTokens(u.max)} tokens`;
  btn.title = said;
  btn.setAttribute("aria-label", said);
}
$("ctx").onclick = () => {
  const u = current && usage.get(current.id);
  if (!u) return;
  setNote(`Context window: ${u.pct}% used — ${compactTokens(u.used)} of ${compactTokens(u.max)} tokens.${u.pct >= 75 ? " ZeChat will compact older turns as it fills; a new chat starts empty." : ""}`);
};

/** The last measure of a conversation, read from its journal once. */
async function loadUsage(id) {
  if (usage.has(id) || !bridge) return;
  try {
    setUsage(id, usageFromJournal(await bridge.invoke("event_journal_load", { sessionId: id })));
  } catch { /* no journal, or not this device's to read: no ring */ }
}

/* ---- session ---------------------------------------------------------- */

// The activity of the turn on screen follows its trace, under its reply.
function onTrace(p) {
  const t = fromTrace(p);
  if (!t || !activeRow()) return;
  progress.set(t.step, t.detail);
}

const titleOf = (id) => conversations.find((c) => c.id === id)?.title || (running.has(id) ? firstWords(running.get(id).message) : "A conversation");

/** The one session per conversation, joined rather than rebuilt: a rebuild would stop its turn. */
function sessionFor(id) {
  let s = sessions.get(id);
  if (s) return s;
  s = createSession(bridge, {
    sessionId: id,
    attach: true,
    onToolStatus: (label) => current?.id === id && activeRow() && showTool(label),
    onTrace: (p) => {
      setUsage(id, usageFromTrace(p));
      if (current?.id === id) onTrace(p);
    },
    onAsk: (toolName, args, ask) => askFor(id, toolName, args, ask),
    onTurn: (p) => onTurn(id, p),
    ...plugin.sessionOptions(id),
  });
  sessions.set(id, s);
  return s;
}

/** A turn queued, started or ended, on screen or not. */
function onTurn(id, p) {
  if (p.state === "queued") {
    queueSupported = true;
    if (!running.has(id)) running.set(id, { sessionId: id, turnId: p.turnId, state: "queued", message: p.message || "", startedAtMs: Date.now() });
  } else if (p.state === "running") {
    turnArtifacts.set(id, []);
    running.set(id, { sessionId: id, turnId: p.turnId, state: "running", message: p.message || "", startedAtMs: Date.now() });
  } else {
    running.delete(id);
    const onScreen = screen?.id === id;
    if (!onScreen && turnArtifacts.get(id)?.length) {
      persistImageRefs(id, turnArtifacts.get(id)).catch((error) => setNote(`Could not save a generated image: ${error?.message || error}`, true));
      turnArtifacts.delete(id);
    }
    // A reply is news when nobody was looking at it arrive.
    if ((p.state === "done" || p.state === "error") && p.answer !== "" && !watching(id)) {
      markUnread(id);
      const preview = p.state === "error" ? `Failed: ${p.error || "the turn failed"}` : previewOf(p.answer);
      notify(titleOf(id), preview, id);
      if (!onScreen) setNote(p.state === "done" ? `"${titleOf(id)}" has its answer.` : `"${titleOf(id)}" failed: ${p.error || "the turn failed"}`, p.state === "error");
    }
    if (!onScreen) retire(id);
    refreshList(600); // ZeChat wrote the transcript (and titled it), and knows what waits next
  }
  if (screen?.id === id) onScreenTurn(p);
  drawList();
}

/** Closes a conversation's session once nothing needs it: not on screen, not running or queued, not asking. */
function retire(id) {
  if (current?.id === id || running.has(id) || asks.has(id)) return;
  sessions.get(id)?.close();
  sessions.delete(id);
}

/* ---- rows: what was sent, and what came back -------------------------- */

// Every message on screen that is still somewhere between the composer and
// its answer is a row: the person's bubble with a status under it, then —
// once its turn runs — the reply, drawn as it comes, right after it. A row
// is known by the page's own ref for what it sent here, and by ZeChat's turn
// id for what it found waiting; it learns the other from the turn's events.
//
// States: held (kept here: a ZeChat without a queue is busy) · preparing
// (pictures) · sending · queued · running · done · stopped · cancelled · error.
const LIVE = new Set(["held", "preparing", "sending", "queued", "running"]);
let rowSeq = 0;

/** A fresh screen for a conversation; whatever the previous one followed is left to run in ZeChat. */
function newScreen(id) {
  screen?.detach.abort();
  screen = { id, detach: new AbortController(), rows: [] };
  progress.idle();
}

/** The row whose turn is running on screen, if any. */
function activeRow() {
  return screen?.rows.find((r) => r.state === "running") || null;
}

function findRow({ clientRef, turnId }) {
  if (!screen) return null;
  return screen.rows.find((r) => (clientRef != null && r.ref === clientRef) || (turnId != null && r.turnId === turnId)) || null;
}

/** The person's bubble, and the status line a row keeps under it. */
function addRow({ text, message = text, ref = null, turnId = null, state, ctx = null }) {
  const row = { key: ++rowSeq, ref, turnId, state, message, text, detail: "", error: "", stop: null, following: false, reply: null };
  row.user = addMessage("user", text, ctx);
  row.user.el.dataset.row = row.key;
  row.status = document.createElement("div");
  row.status.className = "msg__status";
  row.user.el.querySelector(".msg__body").appendChild(row.status);
  screen.rows.push(row);
  drawRow(row);
  return row;
}

const rowByKey = (key) => screen?.rows.find((r) => r.key === Number(key)) || null;

function drawRow(row) {
  // Its place in line, for a message waiting behind others.
  const waiting = screen?.rows.filter((r) => r.state === "queued" || r.state === "held") || [];
  const view = rowStatus(row, { position: waiting.indexOf(row) + 1 });
  row.status.className = `msg__status is-${row.state}`;
  row.status.innerHTML = rowStatusHtml(view, row.key);
  row.user.el.classList.toggle("is-cancelled", row.state === "cancelled");
  // One waiting message leaving the line moves the others up.
  if (!["queued", "held"].includes(row.state)) for (const r of waiting) if (r !== row) redrawPlace(r);
}

/** Redraws a waiting row's place in line without touching the others again. */
function redrawPlace(row) {
  const waiting = screen?.rows.filter((r) => r.state === "queued" || r.state === "held") || [];
  row.status.innerHTML = rowStatusHtml(rowStatus(row, { position: waiting.indexOf(row) + 1 }), row.key);
}

/** The reply bubble under a row's message, made once, with its caption and Stop while the turn runs. */
function startReply(row) {
  if (row.reply) return row.reply;
  const after = row.user.el;
  row.reply = addMessage("assistant", "", null, { after });
  // The live pill: what the turn is doing, how long it has been at it, Stop.
  const caption = document.createElement("div");
  caption.className = "live is-live is-thinking";
  caption.setAttribute("role", "status");
  caption.innerHTML = `<span class="live__glyph is-twinkle">${icon("sparkle", 13)}</span><span class="live__label">Thinking</span><span class="live__time"></span><button type="button" class="live__stop" data-row-stop="${row.key}" title="Stop" aria-label="Stop the reply">${icon("stop", 11, "", { filled: true })}</button>`;
  row.reply.el.querySelector(".msg__body").insertBefore(caption, row.reply.el.querySelector(".msg__actions"));
  row.reply.caption = caption;
  row.reply.el.classList.add("is-live");
  const started = Date.now();
  const tick = () => { caption.querySelector(".live__time").textContent = elapsed(Date.now() - started); };
  row.reply.clock = setInterval(tick, 1000);
  return row.reply;
}

function endReply(row) {
  if (row.reply) clearInterval(row.reply.clock);
  row.reply?.caption?.remove();
  if (row.reply) row.reply.caption = null;
  row.reply?.el.classList.remove("is-live");
}

/** A turn event for the conversation on screen: its row moves on. */
function onScreenTurn(p) {
  let row = findRow(p);
  // Sent from somewhere else — the desktop, another tab: shown all the same.
  if (!row && (p.state === "queued" || p.state === "running") && p.message) {
    row = addRow({ text: p.message, turnId: p.turnId, ref: p.clientRef ?? null, state: p.state === "running" ? "running" : "queued" });
  }
  if (!row) return;
  if (p.turnId != null) row.turnId = p.turnId;
  if (p.state === "queued") {
    if (row.state === "sending" || row.state === "preparing") row.state = "queued";
  } else if (p.state === "running") {
    row.state = "running";
    startReply(row);
    progress.set("thinking");
    if (!row.following) followRow(row);
  } else {
    // Ended before it ever ran: withdrawn, or its session went away.
    if (row.state === "queued" && p.state === "stopped") row.state = "cancelled";
    else if (row.state !== "cancelled") row.state = p.state === "error" ? "error" : p.state === "done" ? "done" : "stopped";
    if (p.state === "error") row.error = p.error || "the turn failed";
    if (!row.following && row.reply) finishReply(row, p.answer || "");
    flushHeld();
  }
  drawRow(row);
  scrollDownIfNear();
}

/** Picks up the turn now running in the conversation on screen, for a row that was not following it. */
async function followRow(row) {
  const mine = screen;
  row.following = true;
  row.stop = new AbortController();
  let back = null;
  try {
    back = await sessionFor(mine.id).resume({ signal: row.stop.signal, detach: mine.detach.signal });
  } catch (err) {
    setNote(`Could not reach the turn: ${err?.message || err}`, true);
  }
  if (!back?.tokens) {
    row.following = false;
    return;
  }
  // The snapshot is the authority on which turn runs; follow that one's row.
  let target = row;
  if (back.state.turnId !== row.turnId) {
    row.following = false;
    target = findRow({ turnId: back.state.turnId }) || addRow({ text: back.state.message, turnId: back.state.turnId, state: back.state.state });
    target.following = true;
    target.stop = row.stop;
  }
  if (screen !== mine) return drain(back.tokens);
  pump(target, back.tokens, back.state.partial);
}

/** A follower no one will read still has to run to its end, so it lets go of the session's events. */
function drain(tokens) {
  (async () => {
    for await (const _ of tokens);
  })().catch(() => {});
}

/** Draws a row's reply as it comes, for as long as its conversation is on screen. */
async function pump(row, tokens, initial = "") {
  const mine = screen;
  row.following = true;
  let acc = initial;
  if (acc) renderAssistant(startReply(row).bubble, acc, { final: false });
  try {
    for await (const token of tokens) {
      if (screen !== mine) continue; // detached: the loop is already ending
      const reply = startReply(row);
      if (!acc) progress.set("writing");
      acc += token;
      renderAssistant(reply.bubble, acc, { final: false });
      scrollDownIfNear();
    }
    if (screen !== mine) return; // another conversation is on screen now
    if (row.stop?.signal.aborted) row.state = "stopped";
    else if (LIVE.has(row.state) && row.state !== "held") row.state = row.reply ? "done" : row.state === "queued" ? "cancelled" : "done";
    if (row.reply || acc) await finishReply(row, acc);
  } catch (err) {
    if (screen !== mine) return;
    row.state = "error";
    row.error = err?.message || String(err);
    if (row.reply && !acc) {
      row.reply.el.remove();
      row.reply = null;
    } else if (row.reply) endReply(row);
    if (activeRow() == null) progress.idle();
  } finally {
    row.following = false;
    if (screen === mine) {
      drawRow(row);
      if (row.state !== "running" && running.get(mine.id)?.turnId === row.turnId) running.delete(mine.id);
      drawList();
      flushHeld();
    }
  }
}

/** A reply that ended: its images kept, its caption gone, the list re-read. */
async function finishReply(row, text) {
  const id = screen.id;
  const reply = startReply(row);
  endReply(row);
  const artifacts = turnArtifacts.get(id) || [];
  const ordinal = [...log.querySelectorAll(".msg.assistant")].indexOf(reply.el) + 1;
  if (artifacts.length && ordinal > 0) rememberImages(id, ordinal, artifacts);
  const acc = appendImageRefs(text, artifacts);
  renderAssistant(reply.bubble, acc || (row.state === "stopped" ? "_(stopped)_" : row.state === "error" ? "_(failed)_" : "_(no answer)_"));
  turnArtifacts.delete(id);
  if (!activeRow()) {
    progress.set(row.state === "error" ? "error" : "done");
    setTimeout(() => !activeRow() && progress.idle(), 1400);
  }
  if (isWide() && document.activeElement === document.body) input.focus();
  refreshList(600); // ZeChat wrote the transcript (and titled it)
  try {
    await persistImageRefs(id);
  } catch (error) {
    setNote(`The image is visible here, but could not be saved in the conversation: ${error?.message || error}`, true);
  }
}

/** Writes the images a turn made into its conversation's transcript, as library references. */
async function persistImageRefs(id, fresh = []) {
  if (!fresh.length && !savedImages(id).length) return;
  const files = await bridge.invoke("vault_conversations_load");
  const raw = (Array.isArray(files) ? files : []).find((file) => parseConversation(file)?.id === id);
  if (!raw) return;
  const convo = parseConversation(raw);
  if (fresh.length) {
    const assistants = convo.turns.filter((t) => t.role === "assistant");
    const ordinal = assistants.filter((t) => String(t.content || "").trim()).length + (assistants.at(-1) && !String(assistants.at(-1).content || "").trim() ? 1 : 0);
    if (ordinal) rememberImages(id, ordinal, fresh);
  }
  const marks = savedImages(id);
  const updated = mergeImagesIntoTranscript(raw, marks);
  if (!updated) return;
  await bridge.invoke("vault_conversations_save", { id, content: updated, profile: convo.profile || null });
}

/** Only on a ZeChat without a queue: a message held here goes once the turn before it has ended. */
function flushHeld() {
  if (!screen || queueSupported) return;
  if (screen.rows.some((r) => r.state === "sending" || r.state === "queued" || r.state === "running")) return;
  const next = screen.rows.find((r) => r.state === "held");
  if (next) dispatch(next);
}

/** Stops watching the conversation on screen. What runs or waits there goes on in ZeChat. */
function leaveView() {
  newScreen(null);
}

function remember(id) {
  storage.setItem(CURRENT_KEY, id || "");
}

/** A fresh conversation: a new id, an empty log; ZeChat opens it on the first message. */
function newConversation() {
  const was = current?.id;
  current = { id: newConversationId(), title: "New chat" };
  newScreen(current.id);
  if (was) retire(was);
  session = sessionFor(current.id);
  remember(current.id);
  stopSpeaking();
  clearAttachments();
  setTitle("New chat");
  empty();
  drawUsage();
  drawAsk();
  drawList();
}

/**
 * A conversation from the list: opened in ZeChat under the same id (the
 * backend restores its checkpoint, or the page joins it while open); when
 * there is no checkpoint, the turns from the file are handed back so the
 * agent has what the person is looking at. A turn still running is picked
 * up where it stands, and the messages waiting behind it are shown waiting.
 */
async function openConversation(id, { force = false } = {}) {
  if (!bridge || (!force && id === current?.id)) return;
  const convo = conversations.find((c) => c.id === id);
  if (!convo && !running.has(id) && !sessions.has(id)) return;
  const was = current?.id;
  stopSpeaking();
  clearAttachments();
  current = { id, title: titleOf(id) };
  newScreen(id);
  const mine = screen;
  if (was && was !== id) retire(was);
  remember(id);
  seen(id);
  setTitle(current.title);
  drawList();
  drawUsage();
  loadUsage(id);
  log.innerHTML = "";
  const fromFile = visibleTurns(convo?.turns);
  for (const t of fromFile) addMessage(t.role, t.text, null, { device: t.device });
  session = sessionFor(id);
  drawAsk();
  // A running turn holds the agent, so its history cannot be read until the
  // turn ends — and needs no reading: the file has every turn before it.
  const { following, queue } = await followCurrent(mine);
  if (screen !== mine) return;
  if (!following) {
    try {
      const history = await session.history();
      if (screen !== mine) return; // the person moved on meanwhile
      const live = visibleTurns(history);
      if (!live.length && convo?.turns.length) {
        await session.loadHistory(convo.turns);
      } else if (live.length !== fromFile.length) {
        // ZeChat's memory of it is the truth; redraw from there.
        log.innerHTML = "";
        for (const t of live) addMessage(t.role, t.text, null, { device: t.device });
      }
      setNote("");
    } catch (err) {
      setNote(`Could not open it in ZeChat: ${err?.message || err}`, true);
    }
  }
  if (screen !== mine) return;
  // What waits behind the turn, in order, after everything already said.
  for (const q of queue) if (!findRow({ turnId: q.turnId })) addRow({ text: q.message, turnId: q.turnId, ref: q.clientRef ?? null, state: "queued" });
  if (!log.children.length) empty();
  scrollDown();
}

/**
 * The turn running (or first waiting) in the conversation on screen, if
 * there is one: its text so far, then the rest as it comes. Returns whether
 * there was one to follow, and the messages queued behind it.
 */
async function followCurrent(mine) {
  const stop = new AbortController();
  let back = null;
  try {
    back = await sessionFor(mine.id).resume({ signal: stop.signal, detach: mine.detach.signal });
  } catch (err) {
    setNote(`Could not reach the turn: ${err?.message || err}`, true);
  }
  if (Array.isArray(back?.state?.queue)) queueSupported = true;
  const queue = back?.state?.queue || [];
  if (!back?.tokens) return { following: false, queue };
  if (screen !== mine) {
    drain(back.tokens);
    return { following: false, queue: [] };
  }
  const { state, tokens } = back;
  log.querySelector(".empty")?.remove();
  const lastSaid = [...log.querySelectorAll(".msg.user .bubble")].at(-1)?.textContent?.trim();
  // Its message is on screen already when the file was written mid-way; else it gets a row.
  let row = findRow({ turnId: state.turnId });
  if (!row) {
    if (lastSaid === state.message.trim()) {
      const el = [...log.querySelectorAll(".msg.user")].at(-1);
      row = { key: ++rowSeq, ref: state.clientRef ?? null, turnId: state.turnId, state: state.state, message: state.message, text: state.message, detail: "", error: "", stop: null, following: false, reply: null, user: { el, bubble: el.querySelector(".bubble") } };
      el.dataset.row = row.key;
      row.status = document.createElement("div");
      row.status.className = "msg__status";
      el.querySelector(".msg__body").appendChild(row.status);
      mine.rows.push(row);
    } else {
      row = addRow({ text: state.message, turnId: state.turnId, ref: state.clientRef ?? null, state: state.state });
    }
  }
  row.state = state.state;
  row.stop = stop;
  drawRow(row);
  if (state.state === "running") {
    running.set(mine.id, { sessionId: mine.id, turnId: state.turnId, state: "running", message: state.message, startedAtMs: state.startedAtMs });
    startReply(row);
    progress.set(state.partial ? "writing" : "thinking");
    if (state.tool) showTool(state.tool);
  }
  pump(row, tokens, state.partial);
  drawAsk(); // an approval it waits on outranks "thinking"
  return { following: true, queue };
}

// Leaving the page is not the conversation ending: what runs or waits goes
// on in ZeChat, and this page picks it up when it comes back. What is idle
// is closed, since a session left open keeps its MCP connections.
addEventListener("pagehide", () => {
  for (const id of [...sessions.keys()]) {
    if (running.has(id) || asks.has(id) || screen?.id === id) continue;
    sessions.get(id).close();
    sessions.delete(id);
  }
});
// Back from the browser's page cache: the sessions closed above reopen.
addEventListener("pageshow", (e) => {
  if (e.persisted && hubReady) refreshList().then(() => current && openConversation(current.id, { force: true }));
});
// Back on the page: what arrived meanwhile is read, and the list catches up.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  if (current) seen(current.id);
  if (hubReady) refreshList();
});

/** Once the hub is ready: the conversation this page was on, picked up where it stands. */
let booted = false;
function comeBack() {
  if (!booted) {
    booted = true;
    const id = storage.getItem(CURRENT_KEY);
    if (id && (conversations.some((c) => c.id === id) || running.has(id))) return openConversation(id, { force: true });
    return newConversation();
  }
  // A dropped link came back: what the screen missed meanwhile — replies,
  // messages that started or finished — is redrawn from ZeChat's own record.
  if (current && (conversations.some((c) => c.id === current.id) || running.has(current.id))) openConversation(current.id, { force: true });
}

const startNew = () => {
  if (!bridge) return openSettings("connection");
  newConversation();
  if (!isWide()) setSide(false);
  input.focus();
};
$("new").onclick = startNew;
$("new-top").onclick = startNew;

$("copy-all").onclick = () => {
  const lines = [...log.querySelectorAll(".msg:not(.is-cancelled)")].map((m) => {
    const who = m.classList.contains("user") ? "You" : "ZeChat";
    const bubble = m.querySelector(".bubble");
    return `## ${who}\n\n${bubble.dataset.source || bubble.innerText}`;
  });
  copyText(lines.join("\n\n"));
  setNote(lines.length ? "Conversation copied." : "Nothing to copy yet.");
};

$("delete").onclick = async () => {
  if (!current || !hubReady) return;
  const known = conversations.some((c) => c.id === current.id);
  if (!known) return newConversation();
  if (!confirm(`Delete "${current.title}"? This removes it from ZeChat too.`)) return;
  try {
    const id = current.id;
    leaveView();
    settleAsk(id, false);
    await sessions.get(id)?.cancelQueued();
    sessions.get(id)?.stop();
    await sessions.get(id)?.close();
    sessions.delete(id);
    running.delete(id);
    await bridge.invoke("vault_conversations_delete", { id });
    storage.removeItem(`zechat.images.${id}`);
    seen(id);
    conversations = conversations.filter((c) => c.id !== id);
    newConversation();
  } catch (err) {
    setNote(`Could not delete: ${err?.message || err}`, true);
  }
};

/* ---- composer --------------------------------------------------------- */

const setNote = (text, isErr = false) => {
  note.hidden = !text;
  note.className = `composer__notice${isErr ? " is-error" : ""}`;
  note.setAttribute("role", isErr ? "alert" : "status");
  $("note-icon").textContent = isErr ? "!" : "i";
  $("note-text").textContent = text || "";
};
$("note-close").onclick = () => setNote("");

function updateSend() {
  $("send").disabled = !hubReady || (!input.value.trim() && !attachments.length) || Boolean(dictation);
}
function autosize() {
  input.style.height = "auto";
  const max = Math.min(240, (window.visualViewport?.height || window.innerHeight) * 0.3);
  input.style.height = `${Math.min(max, input.scrollHeight)}px`;
  updateSend();
}
window.addEventListener("resize", autosize);
input.addEventListener("input", autosize);

/* ---- attachments ------------------------------------------------------ */

$("attach").onclick = () => $("file").click();
$("file").addEventListener("change", async () => {
  const files = [...$("file").files];
  $("file").value = "";
  await addFiles(files);
});
// Paste or drop a picture straight into the composer.
input.addEventListener("paste", (e) => {
  const files = [...(e.clipboardData?.files || [])];
  if (files.length) {
    e.preventDefault();
    addFiles(files);
  }
});
for (const ev of ["dragover", "drop"]) {
  document.addEventListener(ev, (e) => {
    if (![...(e.dataTransfer?.types || [])].includes("Files")) return;
    e.preventDefault();
    if (ev === "drop") addFiles([...e.dataTransfer.files]);
  });
}

async function addFiles(files) {
  for (const file of files) {
    const kind = kindOf(file);
    if (!kind) {
      setNote(`${file.name}: ZeChat cannot read this kind of file (pictures, PDF, Word, Excel, text and recordings).`, true);
      continue;
    }
    if (file.size > MAX_FILE_BYTES) {
      setNote(`${file.name}: ${Math.round(file.size / 1048576)} MB is too large to send through the hub (10 MB at most).`, true);
      continue;
    }
    if (attachments.length >= MAX_ATTACHMENTS) {
      setNote(`${MAX_ATTACHMENTS} files at most per message.`, true);
      break;
    }
    // A thumbnail at once, from the file itself; the work it needs starts now
    // (compress, upload, read), so Send only waits for what is left of it.
    const a = { file, kind, name: file.name || (kind === "image" ? "photo.jpg" : "file"), preview: kind === "image" ? URL.createObjectURL(file) : null, stage: "queued" };
    a.ready = prepareAttachment(bridge, file, kind, { onStage: (stage) => {
      a.stage = stage;
      drawAttachmentStage(a);
      if (stage === "ready" || stage === "failed") updateSend();
    } });
    attachments.push(a);
  }
  drawAttachments();
}

const STAGE = {
  queued: { icon: "hourglass", label: "Waiting" },
  compressing: { icon: "sparkle", label: "Compressing" },
  uploading: { icon: "cloud", label: "Uploading" },
  ready: { icon: "check", label: "Ready" },
  failed: { icon: "x", label: "Failed" },
};

function drawAttachments() {
  const host = $("attachments");
  host.innerHTML = "";
  attachments.forEach((a, i) => {
    const el = document.createElement("div");
    el.className = `attachment${a.preview ? "" : " is-file"}`;
    el.title = a.name;
    el.innerHTML = a.preview
      ? `<img alt="">`
      : `<span class="attachment__icon">${icon(KIND_ICON[a.kind] || "doc", 18)}</span><span class="attachment__name"></span>`;
    if (a.preview) {
      el.querySelector("img").src = a.preview;
      el.querySelector("img").onclick = () => showLightbox(a.preview);
    } else el.querySelector(".attachment__name").textContent = a.name;
    const stage = document.createElement("span");
    stage.className = "attachment__stage";
    stage.setAttribute("role", "status");
    el.appendChild(stage);
    a.el = el;
    drawAttachmentStage(a);
    const x = document.createElement("button");
    x.type = "button";
    x.className = "attachment__x";
    x.title = "Remove";
    x.setAttribute("aria-label", `Remove ${a.name}`);
    x.innerHTML = icon("x", 12);
    x.onclick = () => {
      attachments.splice(i, 1);
      if (a.preview) URL.revokeObjectURL(a.preview);
      drawAttachments();
    };
    el.appendChild(x);
    host.appendChild(el);
  });
  updateSend();
}

/** A chip's badge: what its file is going through, a check once it is ready. */
function drawAttachmentStage(a) {
  const badge = a.el?.querySelector(".attachment__stage");
  if (!badge) return;
  const s = STAGE[a.stage] || STAGE.queued;
  a.el.dataset.stage = a.stage;
  badge.innerHTML = icon(s.icon, 11);
  badge.title = a.stage === "failed" ? "Could not be prepared — it will be sent with the reason" : s.label;
  badge.setAttribute("aria-label", `${a.name}: ${s.label}`);
}
function clearAttachments() {
  for (const a of attachments) if (a.preview) URL.revokeObjectURL(a.preview);
  attachments = [];
  drawAttachments();
}

/**
 * Each file on its road to the turn (lib/attach.js): a picture shrunk, kept
 * and described; a document read, and handed to ZeChat's short-term memory
 * when it is too long for the message. `session` is the conversation's.
 */
async function gatherAttachments(taken, question, status, session) {
  const parts = [];
  const shots = [];
  const described = [];
  for (const [i, a] of taken.entries()) {
    const n = taken.length > 1 ? ` ${i + 1}/${taken.length}` : "";
    const tag = { icon: KIND_ICON[a.kind] || "doc", label: a.name };
    try {
      // Compressed, uploaded and read when it was attached; only a file
      // still on its way is waited for here.
      if (a.stage !== "ready" && a.stage !== "failed") status(`Finishing the upload of ${a.name}`);
      const prepared = await a.ready;
      if (prepared.error) throw new Error(prepared.error);
      const { ref } = prepared;
      if (a.kind === "image") {
        const image = prepared.image;
        shots.push(`data:image/jpeg;base64,${image}`);
        status(`ZeChat is looking at the picture${n}`);
        const description = await describeImage(bridge, image, question);
        if (!String(description || "").trim()) throw new Error("the vision model returned nothing");
        described.push({ kind: "image", name: a.name, description, ref });
        parts.push({ ...tag, ok: true, detail: `${Math.round(image.length * 0.75 / 1024)} KB${ref ? " · kept in the library" : ""}` });
        continue;
      }
      const doc = prepared.doc;
      const content = doc.text.slice(0, a.kind === "pdf" ? Infinity : MAX_TEXT_CHARS);
      const stub = await session.offloadText({ text: content, source: "attachment", fileName: a.name });
      described.push({ kind: a.kind, name: a.name, ref, transcript: doc.transcript,
        ...(stub?.offloaded ? { stub } : { content }) });
      parts.push({ ...tag, ok: true, detail: `${doc.detail}${stub?.offloaded ? " · stored in ZeChat's memory" : ""}${ref ? " · kept in the library" : ""}` });
    } catch (err) {
      const error = err?.message || String(err);
      described.push({ kind: a.kind, name: a.name, error });
      parts.push({ ...tag, ok: false, detail: error });
    }
  }
  return { described, parts, shots };
}

/* ---- send ------------------------------------------------------------- */

// Sending never waits for the reply before it. The message is on screen at
// once; ZeChat queues it behind whatever runs (REQ-HUB-019) and answers in
// order, each reply under its own message. A ZeChat too old to queue gets the
// message held here instead, and sent when the turn before it ends.
async function send() {
  let text = input.value.trim();
  if ((!text && !attachments.length) || !hubReady || !current || !screen) return;
  if (dictation) return; // finish dictating first
  hideSlashMenu();
  // A slash command (ZeChat REQ-CMD-017): run here, refused with its usage
  // (the text left to correct), or sent as typed for ZeChat to read.
  if (text) {
    const command = readComposer(text);
    if (command.kind !== "send") return runCommand(command);
    text = command.text;
  }
  askNotifications();
  const mine = screen;
  const taken = attachments.splice(0);
  drawAttachments();
  input.value = "";
  autosize();
  stopSpeaking();
  remember(mine.id);
  setNote("");
  const row = addRow({ text: text || (taken.every((a) => a.kind === "image") ? "(picture)" : "(file)"), ref: newClientRef(), state: taken.length ? "preparing" : "sending" });
  let described = [];
  if (taken.length) {
    const got = await gatherAttachments(taken, text, (detail) => {
      row.detail = detail;
      drawRow(row);
    }, sessionFor(mine.id));
    described = got.described;
    for (const a of taken) if (a.preview) URL.revokeObjectURL(a.preview);
    if (got.parts.length) row.user.el.querySelector(".msg__body").insertBefore(ctxCard(got), row.status);
    if (screen !== mine || row.state === "cancelled") return;
  }
  const ask = text || (taken.every((a) => a.kind === "image") ? "What do you see in this picture?" : "Here is a file — tell me what it contains.");
  row.message = composeMessage(ask, described);
  // What a plugin adds — the side panel's page context — goes around it.
  try {
    const added = await plugin.compose({ ask: row.message, sessionId: mine.id, session: sessionFor(mine.id), status: (detail) => {
      row.state = "preparing";
      row.detail = detail;
      drawRow(row);
    } });
    row.message = added.message;
    if (added.parts.length || added.shots.length) row.user.el.querySelector(".msg__body").insertBefore(ctxCard(added), row.status);
  } catch (err) {
    setNote(`Could not add the page: ${err?.message || err}`, true);
  }
  if (screen !== mine || row.state === "cancelled") return;
  dispatch(row);
}

/** A note from this page, not from the model: drawn like a reply, never sent or saved. */
function addLocalNote(markdown) {
  const { el } = addMessage("assistant", markdown, null);
  el.classList.add("is-note");
  el.querySelector(".msg__actions")?.remove();
}

/** Runs a command that is not a turn: `/help`, `/compact`, `/use-skill`. */
async function runCommand(command) {
  if (command.kind === "error") return setNote(command.message, true);
  const clear = () => {
    input.value = "";
    autosize();
    updateSend();
  };
  if (command.kind === "help") {
    clear();
    return addLocalNote(commandHelp());
  }
  const session = sessionFor(screen.id);
  try {
    if (command.kind === "compact") {
      setNote("Compacting…");
      clear();
      return setNote(compactSummary(await session.compact()));
    }
    if (command.kind === "use-skill") {
      await session.forceSkill(command.name);
      clear();
      return setNote(`Skill "${command.name}" loaded for this conversation.`);
    }
  } catch (err) {
    setNote(`/${command.kind}: ${err?.message || err}`, true);
  }
}

/* ---- slash command completion ------------------------------------------ */

// While a command name is typed, the commands it can be — the desktop's table
// (ZeChat REQ-CMD-006, REQ-CMD-017). Arrows move, Tab or Enter takes one,
// Escape closes.
const slashMenu = $("slash-menu");
let slashItems = [];
let slashActive = -1;

function hideSlashMenu() {
  slashItems = [];
  slashActive = -1;
  slashMenu.hidden = true;
  slashMenu.replaceChildren();
  input.removeAttribute("aria-activedescendant");
}

function drawSlashMenu() {
  slashItems = commandSuggestions(input.value);
  if (!slashItems.length || input.value.includes("\n")) return hideSlashMenu();
  slashActive = Math.min(Math.max(slashActive, -1), slashItems.length - 1);
  slashMenu.replaceChildren(...slashItems.map((item, index) => {
    const option = document.createElement("button");
    option.type = "button";
    option.id = `slash-${index}`;
    option.className = `slash-menu__item${index === slashActive ? " is-active" : ""}`;
    option.setAttribute("role", "option");
    option.setAttribute("aria-selected", String(index === slashActive));
    const label = document.createElement("code");
    label.textContent = item.label;
    const detail = document.createElement("span");
    detail.textContent = item.detail;
    option.append(label, detail);
    // Before the textarea loses focus, so the keyboard stays up on a phone.
    option.addEventListener("pointerdown", (e) => e.preventDefault());
    option.onclick = () => takeSlash(index);
    return option;
  }));
  slashMenu.hidden = false;
  if (slashActive >= 0) input.setAttribute("aria-activedescendant", `slash-${slashActive}`);
  else input.removeAttribute("aria-activedescendant");
}

function takeSlash(index) {
  const item = slashItems[index];
  if (!item) return;
  input.value = item.replacement;
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
  autosize();
  updateSend();
  slashActive = -1;
  drawSlashMenu();
}

input.addEventListener("input", () => {
  slashActive = -1;
  drawSlashMenu();
});
input.addEventListener("blur", () => setTimeout(() => {
  if (document.activeElement !== input) hideSlashMenu();
}, 150));
input.addEventListener("keydown", (e) => {
  if (slashMenu.hidden || !slashItems.length || e.isComposing) return;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    const n = slashItems.length;
    slashActive = e.key === "ArrowDown" ? (slashActive + 1) % n : (slashActive <= 0 ? n - 1 : slashActive - 1);
    drawSlashMenu();
  } else if (e.key === "Tab" || (e.key === "Enter" && slashActive >= 0)) {
    e.preventDefault();
    e.stopImmediatePropagation(); // taking a command is not sending it
    takeSlash(slashActive >= 0 ? slashActive : 0);
  } else if (e.key === "Escape") {
    e.preventDefault();
    hideSlashMenu();
  }
});

/** Hands a row's message to ZeChat, and follows its reply from there. */
function dispatch(row) {
  const mine = screen;
  const busy = mine.rows.some((r) => r !== row && (r.state === "sending" || r.state === "queued" || r.state === "running")) || running.has(mine.id);
  if (!queueSupported && busy) {
    row.state = "held";
    drawRow(row);
    return;
  }
  row.state = "sending";
  row.error = "";
  row.stop = new AbortController();
  drawRow(row);
  if (!running.has(mine.id)) running.set(mine.id, { sessionId: mine.id, state: "queued", message: row.message, startedAtMs: Date.now() });
  drawList();
  pump(row, sessionFor(mine.id).stream(row.message, { signal: row.stop.signal, detach: mine.detach.signal, clientRef: row.ref }));
}

$("send").onclick = send;
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing && isWide()) {
    e.preventDefault();
    send();
  }
});

// A row's own controls: take back a message still waiting, stop the reply
// being written, send again what failed.
log.addEventListener("click", async (e) => {
  const cancel = e.target.closest("[data-row-cancel]");
  if (cancel) {
    const row = rowByKey(cancel.dataset.rowCancel);
    if (!row) return;
    if (row.state === "held" || row.state === "preparing") {
      row.state = "cancelled";
      return drawRow(row);
    }
    if (row.state !== "queued" || row.turnId == null) return;
    cancel.disabled = true;
    const taken = await sessionFor(screen.id).cancelQueued(row.turnId);
    if (!taken.includes(row.turnId) && row.state === "queued") setNote("Too late: it has started. Stop it from its reply.");
    return;
  }
  const stop = e.target.closest("[data-row-stop]");
  if (stop) {
    const row = rowByKey(stop.dataset.rowStop);
    if (!row || !screen) return;
    // An approval it waits on is refused too: the stop only lands once that wait is over.
    settleAsk(screen.id, false);
    plugin.each("stop"); // and whatever a plugin was asking the person (the panel's "allow on this site?")
    if (row.following && row.stop) row.stop.abort();
    else sessionFor(screen.id).stop();
    return;
  }
  const retry = e.target.closest("[data-row-retry]");
  if (retry) {
    const row = rowByKey(retry.dataset.rowRetry);
    if (!row || row.state !== "error") return;
    row.ref = newClientRef();
    row.turnId = null;
    row.reply?.el.remove();
    row.reply = null;
    dispatch(row);
  }
});

/* ---- notifications ---------------------------------------------------- */

// A reply that lands while nobody looks at it is marked unread in the list,
// counted on the app's badge and — when the person allowed it — announced
// with a notification that opens the conversation. This works while the page
// lives (a background tab, an installed app not yet suspended); a phone that
// froze the page learns it on coming back, from the list.
const UNREAD_KEY = "zechat.unread";
const unread = new Set((() => {
  try {
    const v = JSON.parse(storage.getItem(UNREAD_KEY) || "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, 200) : [];
  } catch {
    return [];
  }
})());

/** Whether the person is looking at this conversation right now. */
const watching = (id) => current?.id === id && document.visibilityState === "visible";

function saveUnread() {
  storage.setItem(UNREAD_KEY, JSON.stringify([...unread]));
  try {
    if (unread.size) navigator.setAppBadge?.(unread.size)?.catch?.(() => {});
    else navigator.clearAppBadge?.()?.catch?.(() => {});
  } catch { /* no badge on this platform */ }
  setTitle(current?.title);
}

function markUnread(id) {
  if (unread.has(id)) return;
  unread.add(id);
  saveUnread();
}

function seen(id) {
  if (!unread.delete(id)) return;
  saveUnread();
  drawList();
}

/** The first line of a reply, as plain words for a notification. */
function previewOf(text) {
  const line = withoutImageRefs(String(text || "")).split("\n").map((l) => l.trim()).find((l) => l && !l.startsWith("```")) || "Your answer is ready.";
  return line.replace(/[*_`#>|]/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").slice(0, 140);
}

/** Asked once, on a message sent — a gesture, which is what browsers want. */
function askNotifications() {
  if (!("Notification" in window) || Notification.permission !== "default") return;
  Notification.requestPermission().catch(() => {});
}

async function notify(title, body, id) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const options = { body, tag: `zechat-${id}`, icon: "icons/icon-192.png", badge: "icons/icon-192.png", data: { id } };
  try {
    // Through the worker when there is one: Android shows nothing else, and
    // its click (notify-sw.js) opens the conversation even from a closed tab.
    const reg = await navigator.serviceWorker?.getRegistration?.();
    if (reg) return await reg.showNotification(title, options);
  } catch { /* fall back to the page's own */ }
  try {
    const n = new Notification(title, options);
    n.onclick = () => {
      window.focus();
      openConversation(id);
      n.close();
    };
  } catch { /* notifications refused by the platform */ }
}

// The worker hands a notification's click to the page that is already open.
navigator.serviceWorker?.addEventListener?.("message", (e) => {
  if (e.data?.type === "zechat:open" && typeof e.data.id === "string") openConversation(e.data.id);
});

/* ---- settings --------------------------------------------------------- */

// A list of sections and one pane at a time: on a phone the list, then the
// pane it opens (with Back); on a wider screen both side by side. Adding a
// setting is adding a pane and its row in index.html — nothing here grows.
const settings = $("settings");
const SECTION_KEY = "zechat.settings.section";
const SETTINGS_WIDE = "(min-width: 720px)";
const sections = [...document.querySelectorAll("#settings-nav [data-section]")].map((b) => b.dataset.section);
let section = sections.includes(storage.getItem(SECTION_KEY)) ? storage.getItem(SECTION_KEY) : sections[0];
$("settings-back").innerHTML = icon("arrowUp", 17, "settings__back-icon");

/** Shows one section's pane; `null` goes back to the list (a phone's first screen). */
function showSection(id) {
  const wide = matchMedia(SETTINGS_WIDE).matches;
  if (id) {
    section = id;
    storage.setItem(SECTION_KEY, id);
  }
  const onPane = Boolean(id) || wide;
  $("settings-sheet").dataset.view = onPane ? "pane" : "nav";
  for (const pane of document.querySelectorAll("#settings [data-pane]")) pane.hidden = !onPane || pane.dataset.pane !== section;
  for (const b of document.querySelectorAll("#settings-nav [data-section]")) {
    if (b.dataset.section === section && wide) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  }
  const label = document.querySelector(`#settings-nav [data-section="${section}"] strong`)?.textContent;
  $("settings-title").textContent = onPane && !wide ? label : "Settings";
  $("settings-sub").textContent = onPane && !wide ? "Settings" : "On this device";
  $("settings-back").hidden = !onPane || wide;
}

/** What each row says of its section at a glance. */
function drawSummaries() {
  const say = (id, text) => { const el = document.querySelector(`[data-summary="${id}"]`); if (el) el.textContent = text; };
  const p = personaOf(persona);
  say("persona", `${p.name} · ${p.character}`);
  say("appearance", { auto: "System theme", light: "Light theme", dark: "Dark theme" }[theme] || "");
  say("connection", $("settings-status").lastElementChild.textContent);
  say("device", storage.getItem("zehub.peer") || "Not enrolled yet");
  say("about", `Version ${version}`);
}

/** Opens the settings: on the connection while there is none, else where the person left them. */
function openSettings(target) {
  for (const menu of menus) menu.open = false;
  $("url").value = loadHubUrl();
  hint();
  showIdentity();
  drawPersonas();
  drawSummaries();
  const wanted = typeof target === "string" ? target : !hubReady ? "connection" : null;
  showSection(wanted || (matchMedia(SETTINGS_WIDE).matches ? section : null));
  settings.showModal();
}
$("settings-nav").addEventListener("click", (e) => {
  const b = e.target.closest("[data-section]");
  if (b) showSection(b.dataset.section);
});
$("settings-back").onclick = () => showSection(null);
matchMedia(SETTINGS_WIDE).addEventListener("change", () => settings.open && showSection($("settings-sheet").dataset.view === "pane" ? section : null));
$("settings-open").onclick = () => openSettings();
$("settings-open-2").onclick = () => openSettings();
$("settings-close").onclick = () => settings.close();

/* ---- persona ------------------------------------------------------------ */

// The mascot's colour, and soon its voice (lib/persona.js). Applied at once:
// the choice is its own preview.
function drawPersonas() {
  $("persona-list").replaceChildren(...PERSONAS.map((p) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "persona-swatch";
    b.dataset.persona = p.id;
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(p.id === persona));
    b.innerHTML = `<span class="persona-swatch__mascot brand ${p.id === persona ? "is-happy" : "is-idle"}">${mascot(44)}</span><span class="persona-swatch__text"><strong></strong><small></small></span><span class="persona-swatch__check">${icon("check", 14)}</span>`;
    b.querySelector("strong").textContent = p.name;
    b.querySelector("small").textContent = p.character;
    return b;
  }));
}
$("persona-list").addEventListener("click", (e) => {
  const b = e.target.closest("[data-persona]");
  if (!b || b.dataset.persona === persona) return;
  persona = applyPersona(savePersona(b.dataset.persona, storage));
  drawPersonas();
  drawSummaries();
  $("persona-list").querySelector(`[data-persona="${persona}"]`)?.focus({ preventScroll: true });
});
settings.addEventListener("close", () => {
  revealed = false;
  drawEnrol();
});
settings.addEventListener("click", (e) => {
  if (e.target === settings) settings.close();
});

const hint = () => {
  const v = $("url").value.trim();
  $("hint").className = "note";
  if (!v) return ($("hint").textContent = "");
  try {
    const clean = normalizeHubUrl(v);
    $("hint").textContent = clean === v ? "" : `Will dial ${clean}`;
  } catch (e) {
    $("hint").className = "note err";
    $("hint").textContent = e.message;
  }
};
$("url").addEventListener("input", hint);

$("save").onclick = () => {
  try {
    const clean = saveHubUrl($("url").value);
    $("url").value = clean;
    hint();
    settings.close();
    // A new URL is a new bridge; the simplest honest restart is a reload.
    location.reload();
  } catch (e) {
    $("hint").className = "note err";
    $("hint").textContent = e.message;
  }
};

// The enrol line, from the key the bridge made (or makes one now, so the
// person can enrol before the first connection). The key itself is not
// drawn unless asked: the line shows the device's name with the key dotted
// out, Copy puts the whole line on the clipboard, Reveal shows it in full.
let revealed = false;
function drawEnrol() {
  if (!enrolLine) return;
  $("enrol").textContent = revealed ? enrolLine : enrolLine.replace(/^(zehub enrol \S+ )\S+/, "$1••••••••••••");
  $("reveal").setAttribute("aria-pressed", String(revealed));
  $("reveal").lastChild.textContent = revealed ? "Hide" : "Reveal";
}
async function showIdentity() {
  try {
    let secret = storage.getItem("zehub.secret");
    let peer = storage.getItem("zehub.peer");
    if (!secret) {
      const id = await Identity.generate();
      secret = await id.secret();
      storage.setItem("zehub.secret", secret);
    }
    if (!peer) {
      const rand = Array.from(crypto.getRandomValues(new Uint8Array(3)), (b) => b.toString(16).padStart(2, "0")).join("");
      peer = `browser@${rand}`;
      storage.setItem("zehub.peer", peer);
    }
    const id = await Identity.fromSecret(secret);
    enrolLine = `zehub enrol ${peer} ${id.publicKey} --allow '${APP}@*:*'`;
    revealed = false;
    drawEnrol();
  } catch (e) {
    // Safari before 17 and Chrome before 137 cannot make the device key.
    enrolLine = "";
    $("enrol").textContent = /Unrecognized name|Ed25519|not supported/i.test(e?.message || "")
      ? "This browser cannot make a device key. Chrome 137+, Safari 17+ or Firefox 130+ is needed."
      : "Could not make a key.";
  }
}
$("copy").onclick = () => enrolLine && copyText(enrolLine, $("copy"));
$("reveal").onclick = () => {
  revealed = !revealed;
  drawEnrol();
};
$("forget").onclick = () => {
  if (!confirm("Forget this device's key? You will have to enrol it again.")) return;
  forgetIdentity(storage);
  showIdentity();
};

/* ---- install (PWA) ---------------------------------------------------- */

let installPrompt = null;
addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installPrompt = e;
  $("install").hidden = false;
});
$("install").onclick = async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice.catch(() => {});
  installPrompt = null;
  $("install").hidden = true;
};

/* ---- boot ------------------------------------------------------------- */

autosize();
drawList();
{
  // `stop`: what the reply's Stop does, for the turn on screen — a plugin's
  // own Stop (the side panel's, drawn on the page) means the same thing.
  const stop = () => {
    if (!screen) return;
    settleAsk(screen.id, false);
    plugin.each("stop");
    const row = activeRow();
    if (row?.following && row.stop) row.stop.abort();
    else sessionFor(screen.id).stop();
  };
  const api = { bridge: () => bridge, currentId: () => current?.id || null, setNote, icon, progress, send, input, stop, relend: () => deviceLink?.announce() };
  plugin.each("boot", api);
  const slot = $("composer-extra");
  if (slot) plugin.each("composer", slot, api);
}
// Wide screens remember the column; a phone starts with the chat.
setSide(isWide() ? storage.getItem(SIDE_KEY) !== "closed" : false);

// A notification clicked with no page open lands here as `?c=<conversation>`.
{
  const url = new URL(location.href);
  const opened = url.searchParams.get("c");
  if (opened) {
    remember(opened);
    url.searchParams.delete("c");
    history.replaceState(null, "", url.href);
  }
}

bridge = openHub();
// This page as one of my devices (ZeChat REQ-HUB-025/026/027): its name, its
// kind, and what a plugin lends my other devices — the Chrome panel, the page
// beside it.
deviceLink = bridge
  ? createDeviceLink(bridge, {
      kind: () => plugin.each("deviceKind").find(Boolean) || null,
      lend: () => plugin.each("lend").find(Boolean) || null,
      onRemoteCall: (tool) => plugin.each("lentCall", tool),
    })
  : null;
if (!bridge) {
  drawStatus({ state: "idle" });
  empty();
} else {
  bridge.listen("agent://artifact", (event) => {
    const parsed = imageFromEvent(event);
    if (!parsed) return;
    const { sessionId: id, image } = parsed;
    const list = turnArtifacts.get(id) || [];
    if (!list.some((item) => item.ref === image.ref)) list.push(image);
    turnArtifacts.set(id, list);
  });
  bridge.onStatus(drawStatus);
  empty();
  // The conversation this page was on comes back once the hub is ready
  // (`comeBack`); until then there is nothing to open it in.
}
