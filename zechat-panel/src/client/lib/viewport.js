// The height the app may use, as `--app-h` on <html>. iOS Safari ignores
// `interactive-widget=resizes-content`: the keyboard shrinks only the
// *visual* viewport, then Safari scrolls the whole page up to show the
// caret — the header slides off-screen and the page can be dragged around.
// Sizing the shell to the visual viewport and pinning the document at 0
// keeps the header on top and the composer right above the keyboard.
// A pinch zoom shrinks the visual viewport too; that is not a keyboard, so
// the layout keeps its height then.
export function appHeight(vv, fallback) {
  const h = vv?.height;
  const zoomed = (vv?.scale ?? 1) > 1.01;
  return Math.round(h > 0 && !zoomed ? h : fallback);
}

export function installViewport(win = window) {
  const root = win.document.documentElement;
  const vv = win.visualViewport;
  const update = () => {
    root.style.setProperty("--app-h", `${appHeight(vv, win.innerHeight)}px`);
    // Only undo Safari's own scroll: while the person pinch-zooms, the
    // visual viewport is meant to move.
    if (win.scrollY && (!vv || vv.scale <= 1)) win.scrollTo(0, 0);
  };
  update();
  vv?.addEventListener("resize", update);
  vv?.addEventListener("scroll", update);
  win.addEventListener("orientationchange", update);
  win.addEventListener("resize", update);
  return update;
}

// The glass bars' heights, as `--top-h` and `--composer-h` on the pane that
// holds them: the conversation runs under both and is padded by these, so a
// composer growing with its text never covers the last line.
export function installChromeInsets(pane, top, composer) {
  if (!pane || typeof ResizeObserver !== "function") return;
  const set = () => {
    if (top) pane.style.setProperty("--top-h", `${Math.round(top.offsetHeight)}px`);
    if (composer) pane.style.setProperty("--composer-h", `${Math.round(composer.offsetHeight)}px`);
  };
  const observer = new ResizeObserver(set);
  for (const el of [top, composer]) if (el) observer.observe(el);
  set();
}

// Keeps a scroll container at its bottom for as long as the person leaves it
// there. "At the bottom" is decided by their own scrolling, not re-measured
// after the content grew: a streamed reply, a card or an image loading late,
// or the composer growing over the log all add height without a scroll event,
// and measuring then found the reader 120px "away" and let go for good — the
// last message left frozen under the composer. Scrolls jump: a smooth scroll
// still under way reads as "not at the bottom" too.
export const NEAR_BOTTOM = 120;

export function installStickyBottom(log, { near = NEAR_BOTTOM } = {}) {
  let stuck = true;
  const distance = () => log.scrollHeight - log.scrollTop - log.clientHeight;
  const down = () => {
    stuck = true;
    log.scrollTop = log.scrollHeight;
  };
  const follow = () => {
    if (stuck) log.scrollTop = log.scrollHeight;
  };
  log.addEventListener("scroll", () => { stuck = distance() < near; }, { passive: true });
  if (typeof MutationObserver === "function") {
    new MutationObserver(follow).observe(log, { childList: true, subtree: true, characterData: true });
  }
  if (typeof ResizeObserver === "function") new ResizeObserver(follow).observe(log);
  // Images and iframes settle their height after insertion; `load` does not bubble.
  log.addEventListener("load", follow, true);
  return { down, follow, isStuck: () => stuck };
}
