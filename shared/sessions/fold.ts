/**
 * A turn's events as the rows a phone shows: what was asked, the work as one row that opens,
 * what the agent said, and short records. No React and no clock, so it runs in a check.
 *
 * A turn can come from two places: the chat's stored events, and the running turn's own list
 * in the desktop's memory. After a desktop restart that list can start anew under the same
 * turn id, so neither one alone is always whole; joinLive puts them together.
 *
 * Nothing is dropped in silence. An event this app doesn't know gets a plain line.
 */
import { FOLLOW, noteOf, PAIRED, promptText, senderOf, type AutoNote, type Sent } from "../automaticPrompts/index.ts";
import type { Said } from "../chatAside/said.ts";
import { withActivity } from "../butlerActivity/index.ts";
import { readEvents, stepExtra, withoutRunCommands, type EventRow } from "../eventRows/index.ts";
import { answersIn } from "../fileReferences/answered.ts";
import { isKnown, type KnownEvent, type QuestionAnswer, type RunEvent, type Turn } from "../node/index.ts";
import { placeViews, stripViews } from "../views/index.ts";
import { endedWell, type TurnEnding } from "../turnOutcomes/index.ts";
import { HOOKS_TEXT, HOOKS_TITLE, isHooksWarning } from "./hooks.ts";

export interface Step {
  key: string;
  /** "Bash", "Read", … or "Thought", "Hook". */
  name: string;
  text: string;
  /** The whole of `text`, when that was cut. */
  detail?: string;
  state: "running" | "done" | "failed" | "unknown";
  ms?: number;
  /** "120 lines", "exit 1": the tool's own short word. */
  stat?: string;
  output?: string;
  patch?: string[];
}
export type NoteTone = "plain" | "ok" | "bad" | "ask";
export type Row =
  | { k: "prompt"; key: string; turn: string; text: string; at: number; auto: boolean; /** Sent from a person's own surface, by the desktop's record. Left out when nobody knows. */ person?: true; /** How many, where files are all it was. */ files?: number; /** Mystical's own name for itself as the sender. */ by?: string; /** Nobody is on record for it, and not all of it is shown: shared/automaticPrompts unnamed.ts. */ held?: true; /** How one that Mystical sent is drawn. `text` is then no more than a person may read of it. */ note?: AutoNote }
  /** Added to a running turn. */
  | { k: "added"; key: string; turn: string; text: string; auto: boolean; person?: true; note?: AutoNote }
  | { k: "work"; key: string; turn: string; steps: Step[]; running: boolean }
  /** `answer`: said by the agent in a turn that is on record as ended well, by its row and by its events. Left out when nobody knows.
   *  `sound`: the turn's own row says that it ended well, and nothing against it. Neither is ever on a result's words. */
  | { k: "text"; key: string; turn: string; text: string; answer?: true; sound?: true; /** An answer beyond doubt, and where it is stored: shared/chatAside. The session adds it. */ said?: Said }
  | { k: "note"; key: string; turn: string; tone: NoteTone; text: string }
  /** The desktop's own warning about this turn, in this app's words: hooks.ts. */
  | { k: "warning"; key: string; turn: string; title: string; text: string }
  /** Plans, checks, reports and the rest: shared/eventRows. */
  | { k: "event"; key: string; turn: string; row: EventRow }
  /** Why it ended, where there is something to say: shared/turnOutcomes. Always the last row of its turn. */
  | { k: "end"; key: string; turn: string; ending: TurnEnding };

/** Text sent by Mystical itself or by a page, not by a person (bridge/sender.py). */
const automatic = (by: string | null | undefined): boolean => !!by && by !== PAIRED && /^(mystical:|browser$)/.test(by);
/** Said by a person for sure: PEOPLE of bridge/sender.py. No sender at all proves nothing. */
const person = (by: string | null | undefined): { person?: true } => (by && /^(?:dashboard|miniapp|telegram|native|you)$/.test(by) ? { person: true } : {});
const sentBy = (by: string | null | undefined): { by?: string } => (by?.startsWith("mystical:") ? { by } : {});
const noted = (note: AutoNote | null): { note?: AutoNote } => (note ? { note } : {});

/** Enough to tell two events apart, without the fields a stored copy gains or loses. */
function sign(e: RunEvent): string {
  const x = e as Record<string, unknown>;
  return [e.type, x.id, x.request_id, String(x.text ?? x.summary ?? x.message ?? x.result ?? "").slice(0, 200)].join("\u0001");
}

/**
 * The stored events of a turn and its live list as one. Usually one is the start of the
 * other. When the live list began anew, it carries on somewhere inside or after the stored
 * ones: the earliest place where everything they share agrees.
 */
export function joinLive(stored: readonly RunEvent[], live: readonly RunEvent[]): readonly RunEvent[] {
  if (!stored.length) return live;
  if (!live.length) return stored;
  const a = stored.map(sign), b = live.map(sign);
  for (let i = 0; i < a.length; i++) {
    let n = 0;
    while (i + n < a.length && n < b.length && a[i + n] === b[n]) n++;
    if (i + n === a.length) return i === 0 ? live : [...stored.slice(0, i), ...live];
    if (n === b.length) return stored;
  }
  return [...stored, ...live];
}

const answered = (answers: QuestionAnswer[] | undefined): string =>
  (answers ?? []).map((a) => [a.labels.join(", "), a.notes?.trim()].filter(Boolean).join(": ")).filter(Boolean).join("; ");

export interface FoldOptions {
  /** The turn may still go on: its open steps are running and its open cards still wait. */
  live: boolean;
  /** endingOf() of this turn. */
  ending?: TurnEnding | null;
}
/** An error's own words can hold a path, a command or a key, so they stay on the desktop. */
const BROKE = "An error came up here. Its details are on the desktop.";

/** `turn`: its status and its reason as the desktop sent them last. Without them no row is an answer. */
export function foldTurn(turn: Pick<Turn, "id" | "prompt" | "started" | "sent_by" | "runtime"> & Pick<Sent, "held"> & Partial<Pick<Turn, "status" | "outcome" | "attachments" | "sent_why">>, given: readonly RunEvent[], o: FoldOptions): Row[] {
  const events = withoutRunCommands(given, turn.runtime);      // a Run's command can hold a password
  const rows: Row[] = [];
  if (turn.prompt.trim()) rows.push({ k: "prompt", key: `${turn.id}:p`, turn: turn.id, text: promptText(turn), at: turn.started, auto: automatic(turn.sent_by), ...person(turn.sent_by), ...sentBy(senderOf(turn)), ...(turn.held ? { held: true as const } : {}), ...noted(noteOf(turn)) });
  else if (turn.attachments?.length) rows.push({ k: "prompt", key: `${turn.id}:p`, turn: turn.id, text: "", at: turn.started, auto: automatic(turn.sent_by), ...person(turn.sent_by), files: turn.attachments.length });
  const open = new Map<string, Step>();   // steps still waiting for their end, by tool id
  const asks = new Map<string, { row: Extract<Row, { k: "note" }>; what: string }>();
  let said = "";
  const sure = !o.live && endedWell(turn) && answersIn(given) ? { answer: true as const } : {}, sound = endedWell(turn) ? { sound: true as const } : {};
  const work = (key: string): Extract<Row, { k: "work" }> => {
    const last = rows.at(-1);
    if (last?.k === "work") return last;
    const row: Row = { k: "work", key, turn: turn.id, steps: [], running: false };
    rows.push(row);
    return row;
  };
  const note = (key: string, tone: NoteTone, text: string) => {
    const row = { k: "note" as const, key, turn: turn.id, tone, text };
    rows.push(row);
    return row;
  };

  const one = (e: KnownEvent, key: string) => {
    switch (e.type) {
      case "text":
        if (!e.text.trim()) return;
        said = e.text.trim();
        rows.push({ k: "text", key, turn: turn.id, text: e.text, ...sure, ...sound });
        return;
      case "result":
        // The last thing said comes a second time as the result.
        // A failing one is never drawn: its words may be the error's own, and the end's row says the rest.
        if (e.is_error) { if (!o.ending) note(key, "bad", BROKE); }
        else if (e.result.trim() && e.result.trim() !== said) rows.push({ k: "text", key, turn: turn.id, text: e.result });
        said = e.result.trim();
        return;
      case "thinking":
        work(key).steps.push({ key, name: "Thought", text: e.text?.trim() ?? "", state: "done", ms: e.ms });
        return;
      case "tool": {
        const step: Step = { key, name: e.name, text: e.agent?.title || e.summary, detail: e.detail, state: "running" };
        work(key).steps.push(step);
        open.set(e.id ?? key, step);
        return;
      }
      case "tool_done": {
        const id = e.id !== undefined && open.has(e.id) ? e.id : e.id === undefined ? [...open.keys()].at(-1) : undefined;
        const step = id === undefined ? undefined : open.get(id);
        if (!step || id === undefined) return;
        open.delete(id);
        step.state = e.is_error ? "failed" : "done";
        step.ms = e.ms; step.stat = e.stat; step.output = [e.output, stepExtra(e)].filter(Boolean).join("\n\n") || undefined; step.patch = e.patch;
        return;
      }
      case "log":
        if (isHooksWarning(e, turn.runtime)) {
          // Once for a turn, also where a restart of the desktop put it in the list again.
          if (!rows.some((r) => r.k === "warning")) rows.push({ k: "warning", key, turn: turn.id, title: HOOKS_TITLE, text: HOOKS_TEXT });
          return;
        }
        work(key).steps.push({ key, name: e.label || (e.src === "hook" ? "Hook" : "Output"), text: e.text, state: e.error ? "failed" : "done" });
        return;
      case "retry":
        work(key).steps.push({ key, name: "Retry", text: `${e.error}, try ${e.attempt} of ${e.max}`, state: "done" });
        return;
      case "background":
        work(key).steps.push({ key, name: e.kind === "monitor" ? "Watching" : "In the background", text: e.text || e.command, state: "done" });
        return;
      case "background_done":
        work(key).steps.push({ key, name: "Background work ended", text: `${e.text} (${e.state})`, state: e.state === "failed" ? "failed" : "done" });
        return;
      case "steer":
        // A check-in can come into a turn that has answered and still waits on background work (queue_manager._follow_up).
        if (e.sent_by === FOLLOW) return;
        rows.push({ k: "added", key, turn: turn.id, text: e.text, auto: automatic(e.sent_by), ...person(e.sent_by), ...noted(noteOf({ prompt: e.text, sent_by: e.sent_by })) });
        return;
      case "error": if (!o.ending) note(key, "bad", BROKE); return;
      case "stopped": if (!o.ending) note(key, "plain", "The turn was stopped."); return;
      case "permission": {
        const what = e.summary || e.tool_name;
        asks.set(e.request_id, { row: note(key, "ask", `Asked for approval: ${what}`), what });
        return;
      }
      case "question": {
        const what = e.questions.map((q) => q.question).join(" ");
        asks.set(e.request_id, { row: note(key, "ask", `Asked: ${what}`), what });
        return;
      }
      // Whose answer it was isn't on record, so no name and no "you".
      case "permission_resolved": {
        const ask = asks.get(e.request_id);
        asks.delete(e.request_id);
        const scope = e.scope === "chat" ? " in this chat" : e.scope === "turn" ? " for this turn" : "";
        const text = `${e.behavior === "deny" ? "Denied" : "Allowed"}${scope}${ask ? `: ${ask.what}` : "."}`;
        if (ask) { ask.row.tone = e.behavior === "deny" ? "plain" : "ok"; ask.row.text = text; } else note(key, "plain", text);
        return;
      }
      case "question_answered": {
        const ask = asks.get(e.request_id);
        asks.delete(e.request_id);
        const text = `Answered: ${answered(e.answers) || "no option picked"}`;
        if (ask) { ask.row.tone = "ok"; ask.row.text = `${ask.what}\n${text}`; } else note(key, "plain", text);
        return;
      }
    }
  };

  const read = withActivity(readEvents(turn.id, events, o), events);
  events.forEach((e, i) => {
    const key = `${turn.id}:${i}`, own = read.get(i);
    if (own) { if ("row" in own) rows.push({ k: "event", key, turn: turn.id, row: own.row }); return; }
    if (isKnown(e)) one(e, key);
    else {
      const last = rows.at(-1), text = `Not shown on the phone yet: ${e.type.replace(/_/g, " ")}`;
      if (!(last?.k === "note" && last.text === text)) note(key, "plain", text);
    }
  });

  placeData(rows, o.live);
  for (const s of open.values()) if (!o.live) s.state = "unknown";
  if (!o.live) for (const a of asks.values()) { a.row.tone = "plain"; a.row.text += "\nNo answer is recorded."; }
  const last = rows.at(-1);
  if (o.live && last?.k === "work") last.running = true;
  if (o.ending) rows.push({ k: "end", key: `${turn.id}:end`, turn: turn.id, ending: o.ending });
  return rows;
}

const NAMES = /\[\[view:/;
/**
 * A finished turn's answer has the views it names in their places, as the desktop does (RunStream.tsx). The others stay
 * where they came. While it runs, and in anything said before the answer, a marker is only taken out.
 */
function placeData(rows: Row[], live: boolean): void {
  const answer = live ? -1 : rows.indexOf(rows.filter((r) => r.k === "text").at(-1)!);
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]!;
    if (r.k !== "text" || !NAMES.test(r.text)) continue;
    const views = i === answer ? rows.filter((v) => v.k === "event" && v.row.kind === "data" && v.row.event) as Extract<Row, { k: "event" }>[] : [];
    let texts = 0;
    const parts = i === answer ? placeViews(r.text, views.map((v) => v.row.event)).parts : [{ k: "text" as const, text: stripViews(r.text) }];
    const now = parts.flatMap((p): Row[] => (p.k === "view" ? views.filter((v) => v.row.event === p.view) : p.text.trim() ? [{ ...r, key: texts++ ? `${r.key}/${texts}` : r.key, text: p.text }] : []));
    rows.splice(i, 1, ...now.filter((x) => x.k === "text" || x.k === "event"));
    // Each view once: where the answer has it, and not where it came.
    const placed = new Set<Row>(now.filter((x) => x.k === "event")), first = rows.findIndex((x) => placed.has(x) || x === now[0]);
    for (let j = i - 1; j >= Math.max(0, first); j--) if (placed.has(rows[j]!)) rows.splice(j, 1);
  }
}

const eventOf = (x: unknown): unknown => (x as { row?: { event?: unknown } }).row?.event;
/** A sheet of 5,000 rows is one event, and the same object while its turn grows: it isn't written out for each new one. */
function same(a: unknown, b: unknown): boolean {
  const event = eventOf(a), skip = event !== undefined && event === eventOf(b) ? (_: string, v: unknown) => (v === event ? undefined : v) : undefined;
  return JSON.stringify(a, skip) === JSON.stringify(b, skip);
}
/** Keeps the old object for every row that reads the same, so only what changed is drawn again. */
export function keepSame<T extends { key: string }>(before: readonly T[], now: readonly T[]): T[] {
  const had = new Map(before.map((r) => [r.key, r]));
  return now.map((r) => {
    const old = had.get(r.key);
    return old && same(old, r) ? old : r;
  });
}
