/**
 * A turn's events that `foldTurn` of shared/sessions has no form for, as rows.
 *
 * It goes beside that fold and not in its place: prompts, answers, tool steps, approvals and
 * questions stay there. `readEvents` says for each event whether it has a row of its own, went into
 * another event's row, or isn't this file's (then it isn't in the answer, and the fold goes on).
 *
 * Read from the desktop at 89bc66d1. Rules it keeps:
 * - Order is the turn's own. A row stands where its first event came, and one that ends later changes
 *   there, so nothing moves while somebody reads.
 * - Fields are named one by one. An event is never shown as it came, and one that isn't known gives
 *   its name only: a newer desktop may put anything in it.
 * - What isn't recorded isn't made up. No word on how something ended is "unknown", never done.
 * - Work in the background is told by its kind and number. The command, what the agent called it (Claude Code
 *   puts the command there when it has no name) and the words of its end stay out: each can hold a key or a path.
 * - A rule's `why` stays out. It holds the command that was stopped, or a path somebody protects.
 */
import type { RunEvent } from "../node/index.ts";
import { bareCommand } from "../backgroundControls/command.ts";
import { isSlot, type EventRow, type Item, type Outcome, type Part } from "./rows.ts";
import { body, count, fileName, hostOf, lasted, line, lines, many, num, size } from "./text.ts";

export type Read = { row: EventRow } | { into: string };
type Fields = Record<string, unknown>;

const str = (v: unknown): v is string => typeof v === "string";
const maybe = (v: unknown): boolean => v === undefined || v === null || str(v);
const fields = (v: unknown): Fields => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Fields) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const idOf = (v: unknown): string | undefined => (str(v) && v ? v : undefined);
const chatOf = (v: unknown): string | undefined => (str(v) && /^[\w-]{1,64}$/.test(v) ? v : undefined);

/** What the fold needs of the types it draws itself. Without it that fold would fail on the whole chat. */
const SOUND: Record<string, (e: Fields) => boolean> = {
  text: (e) => str(e.text),
  thinking: (e) => maybe(e.text),
  tool: (e) => str(e.name) && str(e.summary) && maybe(e.detail) && maybe(fields(e.agent).title),
  tool_done: (e) => maybe(e.output) && maybe(e.stat) && (e.patch === undefined || (Array.isArray(e.patch) && e.patch.every(str))),
  result: (e) => str(e.result),
  error: (e) => str(e.message),
  stopped: () => true,
  steer: (e) => str(e.text),
  log: (e) => str(e.text) && maybe(e.label),
  permission: (e) => str(e.request_id) && maybe(e.summary) && (!!e.summary || str(e.tool_name)),
  permission_resolved: (e) => str(e.request_id) && (e.behavior === "allow" || e.behavior === "deny"),
  question: (e) => str(e.request_id) && Array.isArray(e.questions) && e.questions.every((q) => str(fields(q).question)),
  question_answered: (e) => str(e.request_id) && Array.isArray(e.answers) && e.answers.every((a) => list(fields(a).labels).every(str) && Array.isArray(fields(a).labels) && maybe(fields(a).notes)),
};
/** Whether the fold can take this event, for a type it draws itself. */
export const isSound = (raw: unknown): boolean => { const e = fields(raw); return str(e.type) && Object.hasOwn(SOUND, e.type) && SOUND[e.type]!(e); };
/** What each of those is, for the line that says a part of it is missing. */
const WHAT: Record<string, string> = {
  text: "a message", thinking: "a thought", tool: "a step", tool_done: "how a step ended", result: "the answer", error: "an error", steer: "an added message",
  log: "a line of output", permission: "a request for approval", permission_resolved: "the answer to a request for approval", question: "a question", question_answered: "the answer to a question",
};

/** What came from another agent or from Mystical, and not from a person (the dashboard's lib/multi.ts parseFrame). */
export function frameOf(text: string): { title: string; said: string } | null {
  if (!text.startsWith("⇄") || /^⇄ From the user, sent to you directly:\n/.test(text)) return null;
  const agent = /^⇄ ([^\n]{1,200}?) (says|reports back)\. It comes from another agent[^\n]*\n+/.exec(text);
  if (agent) return { title: `${line(agent[1], 60)} ${agent[2]}`, said: text.slice(agent[0].length) };
  const mark = "\n\nYour brief:\n", at = text.startsWith("⇄ You were started as a helper") ? text.indexOf(mark) : -1;
  return at < 0 ? { title: "From Mystical", said: text.slice(1).trim() } : { title: "Brief from the main agent", said: text.slice(at + mark.length) };
}

// ── words ────────────────────────────────────────────────────────────────────

/** runner._retry_reason, as the dashboard's lib/clisignals.ts says it. */
function retryWhy(v: unknown): string {
  const e = line(v, 60).toLowerCase(), http = /^http_(\d{3})$/.exec(e);
  if (e.includes("overload") || e === "http_529") return "the service is overloaded";
  if (e.includes("rate_limit") || e === "http_429") return "too many requests";
  if (e === "connection") return "no response";
  if (e.includes("server") || /^http_5\d\d$/.test(e)) return "a server error";
  return http ? `HTTP ${http[1]}` : e.replace(/_/g, " ") || "the request failed";
}

const PLAN: Record<string, [(n: string, c: Fields) => string, Item["mark"]?]> = {
  done: [(n) => `Step ${n} done`, "done"], started: [(n) => `Started step ${n}`, "now"], skipped: [(n) => `Skipped step ${n}`],
  reopened: [(n) => `Step ${n} is open again`], added: [(n) => `Added step ${n}`], removed: [() => "Dropped a step"],
  renamed: [(n) => `Step ${n} now reads`], edited: [(n) => `Step ${n}'s description changed`],
  substeps: [(n, c) => `Step ${n}, ${count(c.done) ?? "?"} of ${count(c.of) ?? "?"} parts done`],
};
function planItem(v: unknown): Item | null {
  const c = fields(v), title = line(c.title, 200), say = str(c.kind) && Object.hasOwn(PLAN, c.kind) ? PLAN[c.kind] : undefined;
  if (!say) return title ? { text: `Changed: ${title}` } : null;
  const n = count(c.n), words = n === null ? say[0]("?", c).replace("Step ?", "A step").replace("step ?", "a step") : say[0](String(n), c);
  return { text: `${words}${title ? `: ${title}` : ""}`, ...(say[1] ? { mark: say[1] } : {}) };
}

/** How a background command ended (runner._note_background, _drop_background). */
const ENDS: Record<string, [Outcome, string, string?]> = {
  completed: ["ok", "Finished"], failed: ["failed", "Failed"], stopped: ["stopped", "Stopped"], killed: ["stopped", "Stopped"],
  replaced: ["stopped", "Stopped", "The next message ended it."], expired: ["stopped", "Stopped", "The wait for it ran out."],
};
const MERGES: Record<string, [Outcome, string, string]> = {
  merged: ["ok", "Taken over", "The changes are in the folder, not committed."],
  conflict: ["failed", "Clashes", "The changes clash with the folder. Nothing was taken over."],
  undone: ["stopped", "Undone", "The changes were taken out of the folder again."],
  discarded: ["stopped", "Thrown away", "The helper's copy is gone. Its chat stays."],
};
const WAS: Record<string, string> = { done: "It had finished.", failed: "It had failed.", stopped: "It had stopped." };
/** The dashboard's lib/butleract.ts: words that wait are never "sent". */
function butlerWords(e: Fields): [Outcome, title: string, word: string | undefined, note: string] {
  const after = count(e.after), by = str(e.was) && Object.hasOwn(WAS, e.was) ? WAS[e.was]! : "Its turn was over.";
  switch (e.action) {
    case "started": return ["none", e.retry === true ? "Started again" : "Started", undefined, after ? `Task ${after} is done.` : ""];
    case "queued": return ["none", "Queued", undefined, after ? `Until task ${after} is done.` : "Until there is a free place."];
    case "added": return ["none", "Added to the brief", undefined, "The task hadn't started."];
    case "sent": return ["none", "Messaged", undefined, "While it was working."];
    case "resumed": return ["none", "Resumed", undefined, by];
    case "held": return ["none", "Message queued", undefined, "Until the agent's turn ends. Not delivered yet."];
    case "delivered": return ["ok", "Message", "Delivered", "As its next turn."];
    case "answered": return ["ok", "Question", "Answered", e.by === "you" ? "With an answer given in the Butler's chat." : "By the Butler."];
    case "reopened": return ["none", "Reopened", undefined, "It is on the board again. Nothing was sent."];
    case "failed": return e.what === "start" ? ["failed", "Start", "Failed", ""] : e.what === "reach" ? ["failed", "Message", "Didn't arrive", "Its machine never took it."] : ["failed", "Message", "Not delivered", ""];
    default: return ["unknown", "Changed", "Not known", "This app doesn't know what was done."];
  }
}

const part = (v: unknown, label?: string, o: { mono?: true; end?: boolean } = {}): Part[] => {
  const { text, cut } = body(v, o.end);
  return text ? [{ ...(label ? { label } : {}), text, ...(o.mono ? { mono: true as const } : {}), ...(cut ? { cut: true as const } : {}) }] : [];
};
/** The first line that says something, for the shut row. */
const firstLine = (v: unknown, most = 160): string => line(str(v) ? v.slice(0, 4000).split("\n").find((l) => l.trim()) : "", most);

/** The desktop names 40 of each and says nothing of the rest. */
const failures = (fresh: number, known: number): string =>
  (fresh ? (fresh >= 40 ? "40 or more new failures" : many(fresh, "new failure")) : known ? (known === 1 ? "the one that failed was known before" : `${known >= 40 ? "40 or more" : `all ${known}`} known before`) : "");

type Draft = Omit<EventRow, "key" | "turn">;

// ── events that stand alone ──────────────────────────────────────────────────

const ALONE: Record<string, (e: Fields) => Draft> = {
  plan(e) {
    const done = count(e.done), total = count(e.total), whole = done !== null && total !== null && total > 0 && done <= total;
    const first = e.first === true, more = count(e.more) ?? 0;
    const steps = lines(e.steps, 60, 200), items: Item[] = first ? steps.map((text, i) => ({ text: `${i + 1}. ${text}` })) : list(e.changes).slice(0, 60).map(planItem).filter((x) => x !== null);
    const left = first ? Math.max(0, (total ?? steps.length) - steps.length) : more;
    if (left) items.push({ text: `And ${left} more` });
    return { kind: "plan", outcome: "none", title: first ? `Made a plan${total ? `: ${many(total, "step")}` : ""}` : whole ? `Plan: ${done} of ${total} done` : "The plan changed",
      ...(items.length ? { items } : { note: "What changed isn't in the event." }), ...(whole ? { progress: { done, total } } : {}) };
  },
  checks(e) {
    const code = num(e.code), passed = count(e.passed), failed = count(e.failed), skipped = count(e.skipped);
    const fresh = lines(e.new, 60), known = lines(e.known, 60), ended = lasted(num(e.ms));
    // gateway_tools._run_checks_now gives 124 only when it ended the command itself, and writes that under the output.
    const late = code === 124 && str(e.tail) && /\(timed out\)\s*$/.test(e.tail);
    const [outcome, word]: [Outcome, string] = typeof e.ok !== "boolean" ? ["unknown", "Result not known"] : e.ok ? ["ok", "Passed"] : ["failed", late ? "Timed out" : "Failed"];
    const nums = [passed !== null && `${passed} passed`, failed !== null && `${failed} failed`, skipped !== null && `${skipped} skipped`].filter(Boolean).join(", ");
    const note = [nums || (code !== null && code !== 0 ? `Exit code ${code}` : ""), failures(fresh.length, known.length), ended].filter(Boolean).join(", ");
    return { kind: "checks", outcome, word, title: "Checks", ...(note ? { note } : {}), ...(fresh.length ? { items: fresh.map((text) => ({ text, mark: "bad" as const })) } : {}),
      parts: [...part(e.command, "Command", { mono: true }), ...(known.length ? [{ label: "Known before", text: known.join("\n") }] : []), ...part(e.tail, "End of the output", { mono: true, end: true })] };
  },
  report(e) {
    const file = fileName(e.path), bytes = size(count(e.bytes)), text = part(e.snapshot, "The report, as it was then"), about = part(e.summary, "Summary");
    return { kind: "report", outcome: "none", title: line(e.title, 160) || "Report", note: [file, bytes].filter(Boolean).join(", ") || "A report",
      ...(text.length ? {} : { items: [{ text: "The whole report is on the desktop." }] }), parts: [...about, ...text] };
  },
  rule(e) {
    const name = line(e.rule, 80), tool = str(e.tool) && /^[\w.:-]{1,80}$/.test(e.tool) ? e.tool.split("__").at(-1)! : "", said = line(e.decision, 60);
    const blocked = said === "blocked", asked = said === "ask";
    return { kind: "rule", outcome: blocked ? "refused" : "none", ...(blocked ? { word: "Blocked" } : {}), title: `Rule: ${name || "without a name"}`,
      note: [blocked ? "It didn't run" : asked ? "It has to be approved first" : said ? `${said[0]!.toUpperCase()}${said.slice(1)}` : "It did something", tool].filter(Boolean).join(", ") };
  },
  delegation(e) {
    const name = line(e.name, 60), chat = chatOf(e.session_id), brief = part(e.brief, "Brief");
    // The desktop writes this before it knows that the helper could start (channel.delegate).
    return { kind: "delegation", outcome: "none", title: `Helper: ${name || "without a name"}`,
      note: [line(e.agent, 60), line(e.profile, 60), e.write === true ? "in its own copy of the code" : e.write === false ? "changes nothing" : ""].filter(Boolean).join(", ") || "Work was handed to it.",
      ...(brief.length ? { parts: brief } : {}), ...(chat ? { chat } : {}) };
  },
  merge(e) {
    const name = line(e.name, 60) || "a helper", known = str(e.state) && Object.hasOwn(MERGES, e.state) ? MERGES[e.state] : undefined, chat = chatOf(e.session_id);
    const [outcome, word, note] = known ?? ["unknown", "Not known", "This app doesn't know what became of them."];
    return { kind: "merge", outcome, word, title: `Changes of ${name}`, note, ...(chat ? { chat } : {}) };
  },
  switch(e) {
    const from = line(e.from, 60), to = line(e.to, 60), n = count(e.turns);
    return { kind: "switch", outcome: "none", quiet: true, title: `${from ? `Moved from ${from}` : "Moved"} to ${to || "another agent"}`,
      ...(n === null ? {} : { note: e.whole === true ? `${many(n, "turn")} went along.` : `The newest ${many(n, "turn")} went along, not all.` }) };
  },
  resume: () => ({ kind: "resume", outcome: "refused", word: "Not carried on", quiet: true, title: "A restart cut this turn", note: "Claude Code didn't pick it up. Send a message to go on." }),
  divider: (e) => ({ kind: "divider", outcome: "none", quiet: true, title: line(e.text, 300) || "A break in the work" }),
  butler_activity(e) {
    const [outcome, verb, word, note] = butlerWords(e), n = count(e.n), title = line(e.title, 160), chat = chatOf(e.session);
    const qa = list(e.qa).slice(0, 20).map(fields).flatMap((x) => part(x.a, line(x.q, 300) || "Answer"));
    const said = part(e.said, e.action === "started" || e.action === "queued" ? "Brief" : "Message"), why = line(e.error, 300);
    const first = firstLine(e.said) || firstLine(fields(list(e.qa)[0]).a);
    return { kind: "butler", outcome, ...(word ? { word } : {}), title: `${verb}: ${[n === null ? "" : `#${n}`, title].filter(Boolean).join(" ") || "a task"}`, ...(note ? { note } : {}),
      ...(why ? { items: [{ text: why, mark: "bad" as const }] } : {}), ...(first ? { tease: first } : {}),
      ...(said.length || qa.length ? { parts: [...said, ...qa] } : {}), ...(chat ? { chat } : {}) };
  },
  ratelimit(e) {
    const credits = e.error_code === "credits_required", at = num(e.resets_at);
    return { kind: "limit", outcome: "refused", word: "Not accepted", title: credits ? "Out of credits" : "Usage limit reached", ...(at !== null && at > 0 && at < 1e11 ? { until: at } : {}) };
  },
  offer(e) {
    const rounds = count(e.rounds);
    return { kind: "offer", outcome: "none", title: `Offered a review${line(e.title, 160) ? `: ${line(e.title, 160)}` : ""}`,
      note: [line(e.detail, 240), rounds ? `Up to ${many(rounds, "round")}.` : ""].filter(Boolean).join(" ") || "It can be started from the desktop." };
  },
  spinoffs: () => ({ kind: "spinoffs", outcome: "none", title: "Offered separate tasks", note: "They are listed on the desktop." }),
  recommendations: () => ({ kind: "recommendations", outcome: "none", title: "Recommendations", note: "They are listed on the desktop." }),
  data(e) {
    const view = line(e.view, 30), kinds: Record<string, string> = { table: "Table", chart: "Chart", kanban: "Board", stats: "Figures", diagram: "Diagram", diff: "Code change" };
    return { kind: "data", outcome: "none", title: line(e.title, 160) || "A view", note: [Object.hasOwn(kinds, view) ? kinds[view] : "View", line(e.caption, 240)].filter(Boolean).join(". ") };
  },
  design(e) {
    const pages = lines(e.pages, 60, 120);
    return { kind: "design", outcome: "none", title: `Design: ${line(e.title, 160) || "without a title"}`, note: pages.length ? many(pages.length, "page") : "A design board", ...(pages.length ? { items: pages.map((text) => ({ text })) } : {}) };
  },
  figure(e) {
    const n = list(e.images).filter(str).length;
    return { kind: "figure", outcome: "none", title: line(e.caption, 400) || "A picture", note: e.kind === "compare" ? "Before and after" : n ? many(n, "picture") : "The picture isn't in the event." };
  },
  browser: (e) => ({ kind: "browser", outcome: "none", title: "Opened a page in the Mystical browser", note: hostOf(e.url) || "On the desktop" }),
  browser_mode: (e) => ({ kind: "browser", outcome: "none", quiet: true, title: e.mode === "native" ? "The browser is now the desktop app's own" : e.mode === "stream" ? "The browser is now the streamed one" : "Another browser is used now",
    note: [line(e.why, 200), "Each keeps its own sign-ins."].filter(Boolean).join(" ") }),
};

// ── a turn ───────────────────────────────────────────────────────────────────

/**
 * `turn` and the places in `events` make the keys, so give it the very list the fold walks through.
 * `live`: the turn may still go on. Then what has no end yet is running or waiting, and else unknown.
 */
export function readEvents(turn: string, events: readonly RunEvent[], o: { live: boolean }): ReadonlyMap<number, Read> {
  const out = new Map<number, Read>();
  const steps = new Map<string, "open" | "over">();     // tool ids, as the fold keeps them
  const tasks = new Map<string, EventRow>(), asks = new Map<string, EventRow>();
  let started = 0, tries: { row: EventRow; n: number; e: Fields } | null = null, driving: EventRow | null = null, before = "", odd: { row: EventRow; n: number } | null = null;

  const put = (i: number, d: Draft): EventRow => {
    const row: EventRow = { key: `${turn}:${i}`, turn, ...d, ...(isSlot(d.kind) || d.kind === "report" || d.kind === "proposal" ? { event: d.kind === "background" ? bareCommand(events[i]!) : events[i]! } : {}) };
    if (row.parts && !row.parts.length) delete row.parts;
    out.set(i, { row });
    return row;
  };
  const set = (row: EventRow, outcome: Outcome, word: string, note?: string) => { row.outcome = outcome; row.word = word; if (note) row.note = note; };

  const lost = (row: EventRow, note: string) => set(row, "unknown", "End not recorded", note);

  const one = (e: Fields, type: string, i: number): void => {
    const id = idOf(e.id);
    if (Object.hasOwn(ALONE, type)) return void put(i, ALONE[type]!(e));
    switch (type) {
      case "retry": {
        if (tries && before === "retry") { tries.n++; tries.e = e; out.set(i, { into: tries.row.key }); }
        else tries = { row: put(i, { kind: "retry", outcome: "none", quiet: true, title: "" }), n: 1, e };
        const { row, n } = tries;
        row.title = `Asked again ${n === 1 ? "once" : `${n} times`}: ${retryWhy(e.error)}`;
        return;
      }
      case "background": {
        // #94 counts the same ones (commandsOf): its page and this row give a command the same number.
        const n = id && /^[A-Za-z0-9._-]{1,128}$/.test(id) ? ` ${++started}` : "", key = id ?? `#${i}`, had = tasks.get(key);
        if (had?.outcome === "running") lost(had, "Its number was given to a newer one.");
        tasks.set(key, put(i, { kind: "background", outcome: "running", word: "Running", title: `Background ${e.kind === "monitor" ? "monitor" : "command"}${n}` }));
        return;
      }
      case "background_done": {
        const end = str(e.state) && Object.hasOwn(ENDS, e.state) ? ENDS[e.state]! : (["unknown", "Ended", "How it ended isn't known to this app."] as const);
        const had = id ? tasks.get(id) : undefined;
        const row = had ?? put(i, { kind: "background", outcome: "none", title: "Work in the background" });
        if (had) out.set(i, { into: had.key });
        if (id) tasks.set(id, row);                      // a second word on the same end goes there too
        delete row.note;                                // "The agent hears of it" was for the wait
        set(row, end[0], end[1], end[2]);
        return;
      }
      case "background_set": {
        const had = id ? tasks.get(id) : undefined;
        if (had) {
          if (had.outcome === "running") { if (e.notify === true) had.note = "The agent hears of it if nothing finishes in time."; else delete had.note; }
          out.set(i, { into: had.key });
          return;
        }
        const cap = num(e.cap);
        put(i, { kind: "background", outcome: "none", quiet: true, title: cap !== null && cap > 0 ? `Waits up to ${lasted(cap * 1000) || "a moment"} for work in the background` : "The wait for background work was changed" });
        return;
      }
      case "computer_state": {
        const apps = lines(e.apps, 20, 60).join(", "), n = count(e.actions);
        if (e.state === "driving") { driving = put(i, { kind: "computer", outcome: "running", word: "Running", title: "Uses the desktop", ...(apps ? { note: apps } : {}) }); return; }
        if (e.state !== "stopped") return void put(i, { kind: "computer", outcome: "unknown", word: "Not known", title: "Use of the desktop changed" });
        if (driving) set(driving, "stopped", "Stopped");
        driving = null;
        put(i, { kind: "computer", outcome: "stopped", word: "Stopped", title: "Use of the desktop",
          note: [e.by === "esc" ? "With Esc" : e.by === "menu" ? "From the menu bar" : "", n === null ? "" : `after ${many(n, "action")}`].filter(Boolean).join(", ").replace(/^a/, "A") || "Its apps were let go." });
        return;
      }
      case "secret_request": {
        const why = line(e.why, 300), row = put(i, { kind: "secret", outcome: "waiting", word: "Waiting", title: `Asks for a key: ${line(e.name, 80) || "without a name"}`, ...(why ? { note: why } : {}) });
        if (str(e.request_id)) asks.set(e.request_id, row);
        return;
      }
      case "secret_answered": {
        const had = str(e.request_id) ? asks.get(e.request_id) : undefined;
        const row = had ?? put(i, { kind: "secret", outcome: "none", title: "A key was asked for" });
        if (had) out.set(i, { into: had.key });
        if (e.given === true) set(row, "ok", "Given"); else if (e.given === false) set(row, "refused", "Declined"); else set(row, "unknown", "Not known");
        return;
      }
      case "permission": {
        if (e.tool_name !== "ExitPlanMode") return;
        const row = put(i, { kind: "proposal", outcome: "waiting", word: "Waiting", title: "Plan to approve", ...(firstLine(e.detail) ? { tease: firstLine(e.detail).replace(/^#{1,6}\s+/, "") } : {}), parts: part(e.detail, "The plan") });
        if (str(e.request_id)) asks.set(e.request_id, row);
        return;
      }
      case "permission_resolved": {
        const had = asks.get(e.request_id as string);
        if (!had || had.kind !== "proposal") return;
        out.set(i, { into: had.key });
        if (e.behavior === "deny") set(had, "refused", "Not approved"); else set(had, "ok", "Approved", e.scope === "chat" ? "For this chat." : e.scope === "turn" ? "For this turn." : undefined);
        return;
      }
      case "steer": {
        const f = frameOf(e.text as string);
        if (!f) return;
        const first = firstLine(f.said);
        put(i, { kind: "message", outcome: "none", title: f.title, ...(f.said.trim() === first ? { items: [{ text: first }] } : { ...(first ? { tease: first } : {}), parts: part(f.said) }) });
        return;
      }
      case "tool": steps.set(id ?? `#${i}`, "open"); return;
      case "tool_done": {
        // As the fold: without an id it ends the step that began last.
        const of = id ?? [...steps].filter(([, s]) => s === "open").at(-1)?.[0];
        if (of && steps.has(of)) { steps.set(of, "over"); return; }
        put(i, { kind: "step", outcome: e.is_error === true ? "failed" : "ok", word: e.is_error === true ? "Failed" : "Done", title: "A step ended",
          note: ["What it was isn't here, so its output isn't shown", lasted(num(e.ms))].filter(Boolean).join(", ") });   // it can be a Run's (runs.ts)
        return;
      }
    }
    if (Object.hasOwn(SOUND, type)) return;
    const name = line(type, 40).replace(/_/g, " ") || "without a name";
    if (odd && before === type) { odd.n++; odd.row.note = `${odd.n} of them. The desktop shows more.`; out.set(i, { into: odd.row.key }); return; }
    odd = { row: put(i, { kind: "unknown", outcome: "none", quiet: true, title: `Not shown on the phone: ${name}`, note: "This app doesn't know it. The desktop may show more." }), n: 1 };
  };

  events.forEach((raw, i) => {
    const e = fields(raw), type = str(e.type) ? e.type : "";
    if (Object.hasOwn(SOUND, type) && !SOUND[type]!(e)) {
      const failed = type === "result" && e.is_error === true;
      const ask = type === "permission_resolved" && str(e.request_id) ? asks.get(e.request_id) : undefined;
      if (type === "tool_done" && idOf(e.id)) steps.set(e.id as string, "over");
      if (ask?.kind === "proposal") { set(ask, "unknown", "Answer not readable"); out.set(i, { into: ask.key }); before = type; return; }
      put(i, failed ? { kind: "partial", outcome: "failed", word: "Failed", title: "The turn ended with an error", note: "The desktop recorded no words for it." }
        : { kind: "partial", outcome: "unknown", word: "Not readable", quiet: true, title: `A part of this is missing: ${WHAT[type] ?? "a record"}` });
    } else one(e, type, i);
    before = type;
  });

  // The type checker doesn't follow what the closures above did to these.
  const last = tries as { row: EventRow; n: number; e: Fields } | null, drove = driving as EventRow | null;
  if (last && o.live && before === "retry") {
    const n = count(last.e.attempt), max = count(last.e.max);
    last.row.title = `Asks again: ${retryWhy(last.e.error)}`;
    set(last.row, "running", "Trying", n ? `Try ${n}${max ? ` of ${max}` : ""}.` : undefined);
  }
  if (!o.live) {
    if (drove) { drove.outcome = "none"; drove.title = "Used the desktop"; delete drove.word; }
    for (const r of tasks.values()) if (r.outcome === "running") lost(r, "The turn is over, and nothing says how this went.");
    for (const r of asks.values()) if (r.outcome === "waiting") set(r, "unknown", "No answer recorded");
  }
  return out;
}

/** The key of the row that shows an event, for a jump to a message found by its place in the turn. */
export function keyAt(read: ReadonlyMap<number, Read>, turn: string, i: number): string {
  const r = read.get(i);
  return r && "into" in r ? r.into : `${turn}:${i}`;
}

/**
 * What a tool's end carries that a step has no place for, as words to add under its output: the pages
 * a web tool read, by title and machine. Their addresses stay out, since those can carry a key.
 */
export function stepExtra(e: RunEvent): string {
  const pages = list((e as Fields).sources).slice(0, 40).map(fields).map((p) => [line(p.title, 160), hostOf(p.url)].filter(Boolean).join(", ")).filter(Boolean);
  return pages.length ? `Pages read:\n${pages.join("\n")}` : "";
}
