/**
 * A prompt that Mystical sent, as the row a person reads: a line that says what it is, and behind it what was said.
 * The dashboard's own rule (lib/sender.ts mysticalNote and Transcript.tsx at cc07d702), but for the block of standing
 * orders behind a task's brief. The dashboard has it under its line. Here it is left out everywhere, as is a check-in.
 *
 * Who sent it is the desktop's record, never a guess by the words: a person can write or paste the same.
 */
import { body, line } from "../eventRows/text.ts";
import type { Part } from "../eventRows/index.ts";
import { firstWords } from "../butlerActivity/tease.ts";
import { CARRIED, FLOW_HEAD, NO_PATH, NOTE_HEAD, REMOTE, WORKTREE } from "./standing.ts";

/** `PAIRED`: a paired device sent it for somebody. Neither Mystical's own nor proof of who that was. */
export const BUTLER = "mystical:butler", FOLLOW = "mystical:butler-follow", PAIRED = "mystical:paired";
/** `why`: the desktop's reason for sending it. `parts`: what opens, already safe to draw. */
export interface AutoNote { title: string; tease?: string; why?: string; parts?: Part[] }
export interface Sent { prompt: string; sent_by?: string | null; sent_why?: string | null }

const TITLES: Readonly<Record<string, string>> = {
  mcp: "MCP loaded", nudge: "Nudge", wait: "Wait over", resume: "Resumed", automation: "Automation", chat: "From a chat", step: "Next step", ticket: "Ticket", work: "Work list", job: "Rivendell",
  api: "Run API", spinoff: "Spin-off", checks: "Checks finished", "checks-passed": "Checks finished", "checks-failed": "Checks failed", "checks-lost": "Checks lost",
};
/** Drawn in another way: a goal, the council and another agent have their own stamps, and a device run's report its own words (shared/deviceRuns). */
const OTHERS = new Set(["goal", "council", "agent", "device", "butler-follow"]);

/** Told by the reason that comes with it. Without one, by the mark `butler.tell` puts before everything it passes on. */
const FRAME = /^\[from the Butler “[^\n]*?”\] /;
const started = (t: Sent): boolean => (t.sent_why ? / started task #\d+$/.test(t.sent_why) : !FRAME.test(t.prompt));
const HEAD = new RegExp(`\\n${NOTE_HEAD.replace(/[[\]]/g, "\\$&").replace(" ", "\\n")}`, "g");

/**
 * A task's first prompt is one text: title, brief, perhaps a line about where it runs, the orders, the limits. Everything
 * after the title is somebody's own words, which can quote those orders, so the last block is the real one: only the
 * limits follow it, each on no line of its own. `brief` undefined: there is no such block, as from a desktop that words
 * it otherwise. Then nothing says where the brief ends.
 */
function split(prompt: string): { title: string; brief?: string } {
  const text = prompt.replace(NO_PATH, "").replace(FLOW_HEAD, ""), end = [...text.matchAll(HEAD)].at(-1)?.index, own = end === undefined ? text : text.slice(0, end).trimEnd(), nl = own.indexOf("\n");
  const title = nl < 0 ? own : own.slice(0, nl);
  if (end === undefined) return { title };
  const brief = nl < 0 ? "" : own.slice(nl).trim();
  return { title, brief: (brief.endsWith(REMOTE) ? brief.slice(0, -REMOTE.length) : brief.replace(WORKTREE, "")).trimEnd() };
}

export const SPINS = "mystical:spinoff-follow", RESUME = "mystical:resume";
const LOOKED = "Mystical had this chat look at the ones it started.";
/** For a turn that only goes on with the one before. */
const carried = (t: Sent): string | undefined => (!t.sent_by || t.sent_by === RESUME || t.sent_by === "mystical:auto" ? CARRIED.get(t.prompt.trim()) : undefined);
/** Whether a person didn't write it. */
export const automatic = (t: Sent): boolean => (!!t.sent_by?.startsWith("mystical:") && t.sent_by !== PAIRED) || !!carried(t);

/** The desktop's name for who sent it. A turn that goes on by itself has none on record, and gets a resume's. Null: not known. */
export const senderOf = (t: Sent): string | null => t.sent_by || (carried(t) ? RESUME : null);

/**
 * The turn with its sender, where that goes without saying: a Butler's task from before senders were kept (bridge/sender.py)
 * opens its chat with a prompt that nobody is named for. The desktop's search takes it for the Butler's too. `chats`: its rows.
 */
export function named<T extends Sent & { seq: number }>(t: T, ...chats: readonly unknown[]): T {
  const task = chats.some((c) => { const r = (c ?? {}) as { origin?: unknown; mirror?: { origin?: unknown } | null }; return r.origin === "butler" || r.mirror?.origin === "butler"; });
  return task && t.seq === 0 && !senderOf(t) ? { ...t, sent_by: BUTLER } : t;
}

/** What a person may read of a prompt: all of a person's own, a task's title and brief, and nothing of a check-in. */
export function promptText(t: Sent): string {
  if (t.sent_by === FOLLOW) return "";
  if (t.sent_by === SPINS) return LOOKED;
  const went = carried(t);
  if (went) return `${went}.`;
  if (t.sent_by !== BUTLER || !started(t)) return t.prompt;
  const { title, brief } = split(t.prompt);
  return body([title, brief].filter(Boolean).join("\n\n")).text;
}

const partOf = (text: string, label?: string): Part[] | undefined => { const { text: safe, cut } = body(text); return safe ? [{ text: safe, ...(label ? { label } : {}), ...(cut ? { cut: true as const } : {}) }] : undefined; };
/** Null: a person's own words, or one that is drawn in another way. */
export function noteOf(t: Sent): AutoNote | null {
  const went = carried(t), why = line(t.sent_why, 200);
  if (went) return { title: `Resumed: ${went}`, ...(why ? { why } : {}) };
  if (!t.sent_by?.startsWith("mystical:") || t.sent_by === PAIRED) return null;
  const kind = t.sent_by.slice(9);
  if (OTHERS.has(kind)) return null;
  const said = (title: string, words: string, label?: string): AutoNote => {
    const parts = partOf(words, label), tease = parts && line(firstWords(parts[0]!.text), 160);
    return { title, ...(tease ? { tease } : {}), ...(why ? { why } : {}), ...(parts ? { parts } : {}) };
  };
  if (kind === "butler") {
    if (!started(t)) return said("From the Butler", t.prompt.replace(FRAME, ""));
    const { title, brief } = split(t.prompt), name = `Task from the Butler: ${line(title, 200)}`;
    return brief === undefined ? { title: name, tease: "This phone can't tell the brief from Mystical's own instructions here. The desktop has it.", ...(why ? { why } : {}) } : said(name, brief, "Brief");
  }
  // A look at the chats this one started: its prompt is an order to the model, and the dashboard never draws it.
  if (t.sent_by === SPINS) return { title: LOOKED, ...(why ? { why } : {}) };
  const words = t.prompt.replace(NO_PATH, "").replace(/^(?:\[mystical\]|⧖|⏮)\s+/, "");
  return said(TITLES[kind] ?? "Mystical", kind === "work" || kind === "spinoff" ? words.replace(FLOW_HEAD, "") : words);
}
