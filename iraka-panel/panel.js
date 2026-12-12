// Iraka's panel: ZeKai's layout, Signal's colours. Everything goes through
// window.iraka (preload.cjs) to ZeSignal's main process; this page loads
// nothing from the network.
"use strict";
(() => {
  const $ = (id) => document.getElementById(id);
  const api = window.iraka;
  const WORDS = window.IRAKA_I18N;
  const LIBRARY = "zechat://library/";
  let lang = "fr";
  let threads = [];
  let current = "";
  let busy = false;
  let bot = null; // the answer being written: { el, text, tools }
  let files = []; // [Attached …] lines waiting for the next request
  let rec = null;

  const t = (key, vars = {}) => {
    const s = (WORDS[lang] || WORDS.en)[key] ?? WORDS.en[key] ?? key;
    return typeof s === "string" ? s.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "") : s;
  };
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const errText = (e) => String(e && e.message ? e.message : e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");

  // --- words ------------------------------------------------------------------

  function applyLang() {
    document.documentElement.lang = lang;
    document.querySelectorAll("[data-t]").forEach((n) => (n.textContent = t(n.dataset.t)));
    document.querySelectorAll("[data-t-title]").forEach((n) => (n.title = t(n.dataset.tTitle)));
    $("input").placeholder = t("placeholder");
    const chips = $("chips");
    chips.replaceChildren(...t("chips").map((c) => {
      const b = el("button", "", c);
      b.onclick = () => send(c);
      return b;
    }));
    const langs = $("langs");
    langs.replaceChildren(...["fr", "mg", "en"].map((l) => {
      const b = el("button", l === lang ? "on" : "", l);
      b.onclick = async () => { lang = await api.invoke("lang", { lang: l }); applyLang(); renderThreads(); refreshView(); };
      return b;
    }));
    renderStatus(lastStatus);
  }

  // --- status and view ----------------------------------------------------------

  let lastStatus = { state: "connecting" };
  function renderStatus(s) {
    lastStatus = s || lastStatus;
    const b = $("banner");
    const st = lastStatus.state;
    $("mic").hidden = lastStatus.voice === false;
    $("attach").hidden = lastStatus.files === false;
    if (st === "ready") { b.hidden = true; return; }
    b.hidden = false;
    b.textContent = st === "connecting" ? t("connecting") : lastStatus.error === "closed" ? t("closed") : t("absent");
  }
  async function refreshView(v) {
    if (v === undefined) v = await api.view();
    $("viewing").textContent = v ? t("viewing", { t: v.title }) : t("noview");
  }

  // --- threads ------------------------------------------------------------------

  function renderThreads() {
    const ul = $("threads");
    if (!threads.length) { ul.replaceChildren(el("li", "none", t("none"))); return; }
    ul.replaceChildren(...threads.map((th) => {
      const li = el("li", th.id === current ? "on" : "", th.title);
      li.title = th.title;
      li.onclick = () => { openThread(th.id); $("side").hidden = true; };
      const del = el("button", "ghost del", "🗑");
      del.title = t("delete");
      del.onclick = async (ev) => {
        ev.stopPropagation();
        if (!del.classList.contains("on")) { del.classList.add("on"); setTimeout(() => del.classList.remove("on"), 2500); return; }
        threads = await api.invoke("forget", { id: th.id });
        if (th.id === current) newThread();
        renderThreads();
      };
      li.append(del);
      return li;
    }));
  }
  async function loadThreads() { threads = await api.invoke("threads"); renderThreads(); }

  function newThread() {
    current = "";
    bot = null;
    $("out").replaceChildren($("hello") || helloEl);
    $("panel").classList.add("empty");
    $("title").textContent = "Iraka";
    renderThreads();
  }
  const helloEl = $("hello");

  async function openThread(id) {
    current = id;
    bot = null;
    const th = threads.find((x) => x.id === id);
    $("title").textContent = th ? th.title : "Iraka";
    renderThreads();
    const out = $("out");
    out.replaceChildren();
    $("panel").classList.remove("empty");
    try {
      const msgs = await api.invoke("history", { id });
      for (const m of msgs) {
        if (m.role === "user") addUser(stripView(m.content));
        else addBot(m.content);
      }
    } catch (e) {
      out.append(el("div", "msg err", t("error", { e: errText(e) })));
    }
    scrollDown(true);
  }
  const stripView = (s) => s.replace(/^<view [^>]*>[\s\S]*?<\/view>\s*/, "");

  // --- messages -------------------------------------------------------------------

  function scrollDown(force) {
    const out = $("out");
    if (force || out.scrollHeight - out.scrollTop - out.clientHeight < 120) out.scrollTop = out.scrollHeight;
  }
  function addUser(text) {
    $("panel").classList.remove("empty");
    $("hello")?.remove();
    $("out").append(el("div", "msg user", text));
    scrollDown(true);
  }
  function render(target, md) {
    const html = window.DOMPurify.sanitize(window.marked.parse(md || "", { breaks: true }), {
      ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|zechat:\/\/library\/)/i,
    });
    target.innerHTML = html;
    target.querySelectorAll("img").forEach(async (img) => {
      const src = img.getAttribute("src") || "";
      img.removeAttribute("src");
      if (src.startsWith(LIBRARY)) {
        const data = await api.invoke("file", { reference: src }).catch(() => null);
        if (data) img.src = data;
      }
    });
    target.querySelectorAll("a").forEach((a) => {
      const href = a.getAttribute("href") || "";
      if (href.startsWith(LIBRARY)) {
        a.title = t("show");
        a.onclick = (ev) => { ev.preventDefault(); api.invoke("reveal", { reference: href }); };
      } else {
        a.target = "_blank";
      }
    });
  }
  function addBot(md) {
    const box = el("div", "msg bot");
    const body = el("div", "body");
    render(body, md);
    box.append(body, actions(() => md));
    $("out").append(box);
    return box;
  }
  function actions(getText) {
    const acts = el("div", "acts");
    const copy = el("button", "ghost", "⧉");
    copy.title = t("copy");
    copy.onclick = () => navigator.clipboard.writeText(getText());
    const say = el("button", "ghost", "🔊");
    say.title = t("listen");
    say.onclick = () => speak(getText(), say);
    acts.append(copy, say);
    return acts;
  }
  async function speak(md, btn) {
    btn.disabled = true;
    try {
      const plain = md.replace(/```[\s\S]*?```/g, "").replace(/[*_#>`[\]]/g, "").replace(/\(zechat:[^)]*\)|\(https?:[^)]*\)/g, "");
      const r = await api.invoke("speak", { text: plain, language: lang });
      const audio = new Audio(`data:${r.mimeType};base64,${r.audioBase64}`);
      audio.onended = () => (btn.disabled = false);
      await audio.play();
    } catch (e) {
      btn.disabled = false;
      $("out").append(el("div", "msg err", t("error", { e: errText(e) })));
    }
  }

  function startBot() {
    const box = el("div", "msg bot");
    const tools = el("div", "tools");
    const body = el("div", "body typing");
    box.append(tools, body);
    $("out").append(box);
    bot = { el: box, body, tools, text: "", timer: 0 };
    scrollDown(true);
  }
  function flush() {
    if (!bot) return;
    bot.timer = 0;
    render(bot.body, bot.text);
    scrollDown();
  }
  function endBot(answer, error, stopped) {
    if (!bot) startBot();
    const b = bot;
    clearTimeout(b.timer);
    b.body.classList.remove("typing");
    const text = answer || b.text;
    if (text) {
      render(b.body, text);
      b.el.append(actions(() => text));
    }
    if (error) b.el.append(el("div", "msg err", t("error", { e: error })));
    else if (stopped && !text) b.body.textContent = t("stopped");
    bot = null;
    setBusy(false);
    scrollDown();
  }
  function setBusy(on) {
    busy = on;
    $("send").hidden = on;
    $("stop").hidden = !on;
  }

  function addDraft({ text, title }) {
    $("panel").classList.remove("empty");
    $("hello")?.remove();
    const card = el("div", "draft");
    card.append(el("div", "to", title ? t("draftFor", { t: title }) : t("draft")), el("div", "text", text));
    const row = el("div", "row");
    const ins = el("button", "", t("insert"));
    ins.onclick = async () => {
      const ok = await api.insert(text);
      ins.textContent = ok ? t("inserted") : t("insert");
      if (!ok) card.append(el("div", "msg err", t("notInserted")));
    };
    const copy = el("button", "sec", t("copy"));
    copy.onclick = async () => { await navigator.clipboard.writeText(text); copy.textContent = t("copied"); };
    row.append(ins, copy);
    card.append(row);
    // Before the answer being written, which will refer to it.
    if (bot) bot.el.before(card); else $("out").append(card);
    scrollDown(true);
  }

  // --- sending --------------------------------------------------------------------

  async function send(text) {
    text = (text ?? $("input").value).trim();
    if ((!text && !files.length) || busy) return;
    const full = [text, ...files.map((f) => f.line)].filter(Boolean).join("\n\n");
    addUser([text, ...files.map((f) => `📎 ${f.name}`)].filter(Boolean).join("\n"));
    $("input").value = "";
    autosize();
    files = [];
    renderFiles();
    setBusy(true);
    startBot();
    try {
      await api.invoke("send", { id: current, text: full });
    } catch (e) {
      if (bot) endBot("", errText(e));
    }
  }

  function onEvent({ event, payload }) {
    if (payload.sessionId !== current) return;
    if (event === "agent://token") {
      if (!bot) startBot();
      bot.text += payload.token || "";
      if (!bot.timer) bot.timer = setTimeout(flush, 60);
    } else if (event === "agent://tool") {
      if (!bot) startBot();
      bot.tools.append(el("span", "tool", String(payload.label || "").replace(/^[^·]*·\s*/, "")));
    } else if (event === "agent://turn") {
      if (payload.state === "running") { if (!bot) startBot(); setBusy(true); }
      else if (["done", "stopped", "error"].includes(payload.state)) endBot(payload.answer, payload.error, payload.state === "stopped");
    }
  }

  // --- files and voice --------------------------------------------------------------

  function renderFiles() {
    $("files").replaceChildren(...files.map((f) => el("span", "", `📎 ${f.name}`)));
  }
  $("attach").onclick = () => $("file").click();
  $("file").onchange = async () => {
    const list = [...$("file").files];
    $("file").value = "";
    for (const f of list) {
      $("hint").textContent = t("attaching");
      try {
        const data = new Uint8Array(await f.arrayBuffer());
        let bin = "";
        for (let i = 0; i < data.length; i += 0x8000) bin += String.fromCharCode(...data.subarray(i, i + 0x8000));
        const r = await api.invoke("attach", { name: f.name, mimeType: f.type, dataBase64: btoa(bin) });
        files.push({ name: f.name, line: r.line });
      } catch (e) {
        $("out").append(el("div", "msg err", t("error", { e: errText(e) })));
      }
    }
    $("hint").textContent = "";
    renderFiles();
  };

  // Dictation: 16 kHz mono WAV, which every speech model reads.
  async function startRec() {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const ctx = new AudioContext({ sampleRate: 16000 });
    const src = ctx.createMediaStreamSource(stream);
    const node = ctx.createScriptProcessor(4096, 1, 1);
    const chunks = [];
    node.onaudioprocess = (e) => chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
    src.connect(node);
    node.connect(ctx.destination);
    rec = { stream, ctx, node, chunks };
    $("mic").classList.add("on");
    $("hint").textContent = t("listening");
  }
  function wav(chunks, rate) {
    const n = chunks.reduce((a, c) => a + c.length, 0);
    const buf = new DataView(new ArrayBuffer(44 + n * 2));
    const str = (o, s) => [...s].forEach((c, i) => buf.setUint8(o + i, c.charCodeAt(0)));
    str(0, "RIFF"); buf.setUint32(4, 36 + n * 2, true); str(8, "WAVEfmt ");
    buf.setUint32(16, 16, true); buf.setUint16(20, 1, true); buf.setUint16(22, 1, true);
    buf.setUint32(24, rate, true); buf.setUint32(28, rate * 2, true); buf.setUint16(32, 2, true); buf.setUint16(34, 16, true);
    str(36, "data"); buf.setUint32(40, n * 2, true);
    let o = 44;
    for (const c of chunks) for (const v of c) { buf.setInt16(o, Math.max(-1, Math.min(1, v)) * 0x7fff, true); o += 2; }
    return new Uint8Array(buf.buffer);
  }
  async function stopRec() {
    const r = rec;
    rec = null;
    $("mic").classList.remove("on");
    r.node.disconnect();
    r.stream.getTracks().forEach((tr) => tr.stop());
    const rate = r.ctx.sampleRate;
    await r.ctx.close();
    if (!r.chunks.length) { $("hint").textContent = ""; return; }
    $("hint").textContent = t("transcribing");
    try {
      const data = wav(r.chunks, rate);
      let bin = "";
      for (let i = 0; i < data.length; i += 0x8000) bin += String.fromCharCode(...data.subarray(i, i + 0x8000));
      const res = await api.invoke("transcribe", { audioBase64: btoa(bin), mimeType: "audio/wav" });
      const input = $("input");
      input.value = [input.value.trim(), (res.text || "").trim()].filter(Boolean).join(" ");
      autosize();
      input.focus();
    } catch (e) {
      $("out").append(el("div", "msg err", t("error", { e: errText(e) })));
    }
    $("hint").textContent = "";
  }
  $("mic").onclick = () => (rec ? stopRec() : startRec().catch((e) => $("out").append(el("div", "msg err", t("error", { e: errText(e) })))));

  // --- composer and chrome -------------------------------------------------------------

  function autosize() {
    const i = $("input");
    i.style.height = "auto";
    i.style.height = `${Math.min(i.scrollHeight, 160)}px`;
  }
  $("input").addEventListener("input", autosize);
  $("input").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
  });
  $("send").onclick = () => send();
  $("stop").onclick = () => current && api.invoke("stop", { id: current });
  $("menu").onclick = () => ($("side").hidden = !$("side").hidden);
  $("side-close").onclick = () => ($("side").hidden = true);
  $("new").onclick = () => { newThread(); $("side").hidden = true; $("input").focus(); };
  $("close").onclick = () => api.close();
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") $("side").hidden = true; });

  api.on("iraka:status", renderStatus);
  api.on("iraka:view", refreshView);
  api.on("iraka:event", onEvent);
  api.on("iraka:draft", addDraft);
  api.on("iraka:thread", async (id) => {
    if (!current) current = id;
    await loadThreads();
    const th = threads.find((x) => x.id === current);
    if (th) $("title").textContent = th.title;
  });

  (async () => {
    const s = await api.invoke("settings");
    lang = WORDS[s.lang] ? s.lang : "fr";
    applyLang();
    await loadThreads();
    refreshView();
    renderStatus(await api.status());
    $("input").focus();
  })();
})();
