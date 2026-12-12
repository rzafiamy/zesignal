// The sidebar's two tabs, as on the desktop (zechat src/modules/sidebarTabs.js):
// Chat — the conversations — and Tasks — what scheduled tasks ran, plus the
// tasks themselves. Pure, so the split and the wording are tested.

export const TABS = ["chat", "task"];

/** `task` for a task run's conversation (`task:` / `task_` ids, the desktop's rule), else `chat`. */
export function conversationKind(convo) {
  const id = String(convo?.id || "");
  return id.startsWith("task:") || id.startsWith("task_") ? "task" : "chat";
}

/** `{ chat, task }` — the list split by tab, order kept. */
export function splitByKind(list) {
  const out = { chat: [], task: [] };
  for (const c of list || []) out[conversationKind(c)].push(c);
  return out;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function every(ms) {
  if (!ms || ms < MINUTE) return "often";
  if (ms % DAY === 0) return ms === DAY ? "every day" : `every ${ms / DAY} days`;
  if (ms % HOUR === 0) return ms === HOUR ? "every hour" : `every ${ms / HOUR} h`;
  return `every ${Math.round(ms / MINUTE)} min`;
}

/** A task's trigger in a few words: `daily at 07:30`, `every 2 h`, `once`, `on new mail`. */
export function describeTrigger(trigger) {
  const kind = trigger?.kind;
  if (kind === "daily") return trigger.hhmm ? `daily at ${trigger.hhmm}` : "daily";
  if (kind === "every") return every(trigger.intervalMs);
  if (kind === "once") return "once";
  if (kind === "inbox") return "on new mail";
  return kind ? String(kind) : "manual";
}

/** What a task's row says about it: paused, failing, when it runs next. */
export function taskState(task, now = Date.now(), when = (ts) => new Date(ts).toLocaleString()) {
  const status = String(task?.status || "");
  if (status === "paused") return "paused";
  if (status === "running") return "running now";
  if (["done", "cancelled"].includes(status)) return status;
  if (task?.consecutiveFailures > 0) return `failing (${task.consecutiveFailures})`;
  if (task?.nextRunAt) return task.nextRunAt <= now ? "due" : `next ${when(task.nextRunAt)}`;
  return status || "idle";
}

/** The conversation a task's last run wrote, if it says. */
export function lastRunConversation(task) {
  const runs = Array.isArray(task?.runs) ? task.runs : [];
  for (let i = runs.length - 1; i >= 0; i--) if (runs[i]?.conversationId) return runs[i].conversationId;
  return null;
}

/** A task's runs, newest first — what it produced each time it ran. */
export function taskRuns(task, limit = 20) {
  const runs = Array.isArray(task?.runs) ? task.runs.filter((r) => r && typeof r === "object") : [];
  return runs.slice(-limit).reverse();
}

/**
 * What one run left: its answer (ZeChat keeps its first 500 characters with
 * the task, `tasks::clip`), or why it failed. Readable without the “History”
 * scope — the full transcript is the run's conversation.
 */
export function runResult(run) {
  if (!run) return { ok: false, text: "" };
  if (run.ok === false) return { ok: false, text: String(run.error || "the run failed") };
  const text = String(run.summary || "").trim();
  return { ok: true, text, clipped: [...text].length >= 500 };
}

/** The last run's answer on one line, for the task's row. */
export function lastResultLine(task) {
  const run = taskRuns(task, 1)[0];
  if (!run) return "";
  const { ok, text } = runResult(run);
  const line = text.replace(/[*_`#>|]/g, "").replace(/\s+/g, " ").trim();
  return ok ? line : `Failed: ${line}`;
}
