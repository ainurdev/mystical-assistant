/**
 * What a desktop answers about team shares, read into what a screen may show.
 *
 * Read off bridge/team.py at 89bc66d1; contract/teamShares/answers.json has its own answers. All of
 * it is written by other people, so it is data here: every text is stripped of what could hide or
 * reorder it, nothing is a link, and the fields no screen needs are left behind at this door: the
 * folder a picture lies in, download addresses, avatars, Rivendell's file ids.
 */

export type ShareKind = "session" | "picture" | "file";
export interface Person { id: string; name: string }
/** What came with a share, as its sender's desktop counted it. Null: it didn't say. */
export interface Facts {
  project: string | null; branch: string | null;
  turns: number | null; pictures: number | null; picturesOf: number | null; code: boolean;
  /** Only on what you sent: turns that were still running, and what was left out to fit. */
  unfinished: number; trimmed: "outputs" | "tools" | null;
  name: string | null; bytes: number | null;
  thread: string | null;
}
export interface Received {
  /** `title` and `yours` can be the first words of a job's prompt when a chat of yours came back: a screen takes both from words.ts, nameGot. */
  id: string; kind: ShareKind; title: string; note: string; from: Person;
  /** When it was sent, as the desktop wrote it: part of which share this is. */
  sent: string; sentAt: number | null;
  facts: Facts;
  /** The desktop's own facts about it, to hold the stored chat's against: project, branch, code, thread and counts. */
  about: string;
  /** Its read-only copy on the desktop. Only for a session. */
  chat: string | null;
  opened: boolean; continued: boolean;
  /** "update": a newer version of one you have. "back": your own chat, sent back. */
  relation: "update" | "back" | null;
  /** How many of it this person sent, this one included. */
  version: number; newTurns: number | null;
  prev: { state: "opened" | "continued"; version: number | null } | null;
  /** The title of your own chat in the same thread, and its id at that desktop. */
  yours: string | null; own: string | null;
}
export type SentState = "queued" | "failed" | "waiting" | "delivered" | "opened" | "continued" | "dismissed";
export interface Sent {
  /** `title` is what it went under. It can be the first words of a job's prompt, so a screen takes the name from words.ts, nameSent. */
  id: string; kind: ShareKind; title: string; note: string; to: Person;
  sentAt: number | null; stateAt: number | null; state: SentState; removed: boolean; error: string | null; facts: Facts;
  /** How many of this chat went to this person, of the ones the desktop lists. */
  sends: number;
}
/** On its way to the desktop. Its title is left behind: it can be a job's prompt, and nothing else in the row tells whose chat it is. */
export interface Coming { id: string; from: string; stage: "download" | "filing"; pct: number }
export interface Overview {
  inbox: Received[]; sent: Sent[]; coming: Coming[]; people: (Person & { on: boolean; seenAt: number | null })[];
  /** Why the desktop couldn't ask Rivendell. Then `people` and `sent` are not all there is. */
  error: string | null;
  /** Rows this app can't read. Said, never dropped in silence. */
  odd: number;
}

export type Part = { k: "said"; text: string } | { k: "added"; text: string } | { k: "note"; text: string; bad?: true } | { k: "step"; name: string; text: string; failed: boolean };
export interface CopyTurn {
  id: string; prompt: string; at: number | null; unfinished: boolean;
  /** Null: its answers weren't read yet. */
  parts: Part[] | null;
  /** What the copy has and this app doesn't show. */
  hidden: { outputs: number; thoughts: number; pictures: number; other: number };
}
export interface Before { from: Person; title: string; sentAt: number | null; turns: { prompt: string; answer: string }[] }
export interface Copy {
  title: string;
  /** The Rivendell connection it came over: the list doesn't name it, so pages are only held against each other. */
  instance: string; turns: CopyTurn[];
  /** Older turns with answers there are. Ask from here. */
  older: number | null;
  /** The chat it was continued from came along. */
  before: { from: Person; turns: number; sent: string } | null;
}

export interface Preview {
  title: string; project: string; branch: string | null;
  turns: number; pictures: number; picturesOf: number; blanked: number;
  running: boolean; unfinished: number; thread: string | null;
  before: { from: string; turns: number } | null;
}

type Row = Record<string, unknown>;
export const isRow = (x: unknown): x is Row => typeof x === "object" && x !== null && !Array.isArray(x);
const count = (x: unknown): number | null => (typeof x === "number" && Number.isSafeInteger(x) && x >= 0 ? x : null);
const seconds = (x: unknown): number | null => { const t = typeof x === "string" ? Date.parse(x) / 1000 : NaN; return Number.isFinite(t) ? t : null; };

// Control characters, and the ones that turn text round or can't be seen: a name must read as it is.
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f­؜᠎​-‏‪-‮⁠-⁯﻿￹-￻]|[\u{e0000}-\u{e007f}]/gu;
/** Many lines, at most `cap` characters. */
export function words(x: unknown, cap = 20_000): string {
  const t = typeof x === "string" ? x.replace(/\r\n?/g, "\n").replace(HIDDEN, "").trim() : "";
  return t.length > cap ? `${[...t.slice(0, cap)].slice(0, -1).join("")}…` : t;
}
export const line = (x: unknown, cap = 200): string => words(typeof x === "string" ? x.replace(/\s+/g, " ") : "", cap);
/** An id is compared as it came: one that would need cleaning or cutting is none at all, or two could become one. */
const idOf = (x: unknown): string => (typeof x === "string" && /^[\x21-\x7e]{1,64}$/.test(x) ? x : "");
const person = (x: unknown): Person | null => (isRow(x) ? { id: idOf(x.id), name: line(x.name, 80) || "Someone without a name" } : null);

/** The ids that go into a path. The node port refuses the rest of what could stand there. */
export const isShareId = (x: unknown): x is string => typeof x === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(x);
export const isChatId = (x: unknown): x is string => typeof x === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(x);
const thread = (x: unknown): string | null => (typeof x === "string" && /^[0-9a-f]{16}$/.test(x) ? x : null);
const kindOf = (x: unknown): ShareKind | null => (x === "session" || x === "picture" || x === "file" ? x : null);

const aboutOf = (x: unknown): string => {
  const m = isRow(x) ? x : {};
  return JSON.stringify(["project", "repo", "branch", "turns", "pictures", "pictures_total", "code", "commitSha", "thread"].map((k) => m[k] ?? null));
};

function facts(x: unknown): Facts {
  const m = isRow(x) ? x : {};
  return {
    project: line(m.repo).split("/").pop() || line(m.project).split("/").pop() || null, branch: line(m.branch) || null,
    turns: count(m.turns), pictures: count(m.pictures), picturesOf: count(m.pictures_total), code: m.code === true,
    unfinished: count(m.unfinished) ?? 0, trimmed: m.trimmed === "outputs" || m.trimmed === "tools" ? m.trimmed : null,
    // Never a folder on the way to it.
    name: line(m.name).split(/[\\/]/).pop()!.trim() || null, bytes: count(m.bytes), thread: thread(m.thread),
  };
}

function received(x: unknown): Received | null {
  if (!isRow(x)) return null;
  const kind = kindOf(x.kind), from = person(x.from);
  if (!isShareId(x.id) || !kind || !from || typeof x.sent !== "string") return null;
  const p = isRow(x.prev) ? x.prev : null;
  return {
    id: x.id, kind, from, title: line(x.title) || "Without a title", note: words(x.note, 2000), sent: x.sent, sentAt: seconds(x.sent), facts: facts(x.meta), about: aboutOf(x.meta),
    chat: kind === "session" && isChatId(x.session) ? x.session : null, opened: x.opened === true, continued: x.continued === true,
    relation: x.relation === "update" || x.relation === "back" ? x.relation : null, version: Math.max(1, count(x.version) ?? 1), newTurns: count(x.new_turns),
    prev: p && (p.state === "opened" || p.state === "continued") ? { state: p.state, version: count(p.version) } : null,
    yours: isRow(x.yours) ? line(x.yours.title) || "Session" : null, own: isRow(x.yours) && isChatId(x.yours.id) ? x.yours.id : null,
  };
}

function sent(x: unknown): Sent | null {
  if (!isRow(x)) return null;
  const kind = kindOf(x.kind), to = person(x.to);
  if (!isShareId(x.id) || !kind || !to) return null;
  // The order the desktop's own list goes by (lib/team.ts sentStatus).
  const at: [SentState, unknown][] = [["continued", x.continuedAt], ["opened", x.openedAt], ["dismissed", x.dismissedAt], ["delivered", x.deliveredAt]];
  const now = x.queued === true ? null : at.find(([, v]) => typeof v === "string" && v);
  return {
    id: x.id, kind, to, title: line(x.title) || "Without a title", note: words(x.note, 2000), sentAt: seconds(x.sentAt), stateAt: now ? seconds(now[1]) : null,
    state: x.queued === true ? (x.error ? "failed" : "queued") : now?.[0] ?? "waiting", removed: typeof x.dismissedAt === "string" && !!x.dismissedAt,
    error: line(x.error, 300) || null, facts: facts(x.meta), sends: 1,
  };
}

/** A chat that went to the same person again is one row, its newest, as on the desktop (lib/team.ts foldSent). */
function fold(rows: Sent[]): Sent[] {
  const first = new Map<string, Sent>(), out: Sent[] = [];
  for (const r of rows) {
    const key = r.state !== "queued" && r.state !== "failed" && r.facts.thread && r.to.id ? `${r.facts.thread}\n${r.to.id}` : null, had = key === null ? undefined : first.get(key);
    if (had) { had.sends++; continue; }
    if (key !== null) first.set(key, r);
    out.push(r);
  }
  return out;
}

export function readOverview(b: unknown): Overview | null {
  if (!isRow(b) || !Array.isArray(b.inbox) || !Array.isArray(b.outbox) || !Array.isArray(b.roster)) return null;
  let odd = 0;
  const all = <T>(list: unknown[], read: (x: unknown) => T | null): T[] => list.flatMap((x) => { const r = read(x); if (r === null) { odd++; return []; } return [r]; });
  const inbox = all(b.inbox, received), ids = new Set<string>();
  // One id for two shares would open one under the other's name.
  const clean = inbox.filter((r) => { if (ids.has(r.id)) { odd++; return false; } ids.add(r.id); return true; });
  return {
    inbox: clean, sent: fold(all(b.outbox, sent)),
    coming: all(Array.isArray(b.receiving) ? b.receiving : [], (x) => (isRow(x) && isShareId(x.id)
      ? { id: x.id, from: line(x.from, 80) || "Someone without a name", stage: x.stage === "filing" ? "filing" as const : "download" as const, pct: Math.min(100, count(x.pct) ?? 0) } : null)),
    people: all(b.roster, (x) => { const p = person(x); return p && p.id && isRow(x) ? { ...p, on: x.online === true, seenAt: seconds(x.lastSeenAt) } : null; }),
    error: b.error === null || b.error === undefined ? null : line(b.error, 300) || "It gave no reason.", odd,
  };
}

/** Which share a stored chat says it is. The page has it as the JSON text the desktop keeps. */
export interface Mark { share: string; from: string; sent: string; about: string; /** The Rivendell connection it came over. */ instance: string; unfinished: string[]; before: Copy["before"] }
export function markOf(session: unknown): Mark | null {
  if (!isRow(session) || typeof session.origin !== "string" || !session.origin.startsWith("team:")) return null;
  let t: unknown = session.team;
  try { if (typeof t === "string") t = JSON.parse(t); } catch { return null; }
  if (!isRow(t) || t.kind !== "session" || !isShareId(t.share) || typeof t.sent !== "string" || !isRow(t.from)) return null;
  if (typeof t.instance !== "string" || !t.instance || session.origin !== `team:${t.instance}`) return null;
  const e = isRow(t.earlier) ? t.earlier : null, who = e && person(e.from);
  return { share: t.share, from: idOf(t.from.id), sent: t.sent, about: aboutOf(t.meta), instance: t.instance, unfinished: Array.isArray(t.unfinished) ? t.unfinished.filter((x) => typeof x === "string") : [],
    before: e && who ? { from: who, turns: count(e.turns) ?? 0, sent: typeof e.sent === "string" ? e.sent : "" } : null };
}

const list = (x: unknown): number => (Array.isArray(x) ? x.length : 0);
/** One page of the copy, over what was read of it before. Null when it can't be read as a chat. */
export function readCopy(b: unknown, mark: Mark, had: Copy | null): Copy | null {
  if (!isRow(b) || !isRow(b.session) || !Array.isArray(b.turns) || !Array.isArray(b.events)) return null;
  const by = new Map<string, Row[]>();
  for (const e of b.events) {
    if (!isRow(e) || typeof e.turn_id !== "string" || typeof e.type !== "string") return null;
    const of = by.get(e.turn_id);
    if (of) of.push(e); else by.set(e.turn_id, [e]);
  }
  const older = b.has_older === true ? count(b.oldest_seq) : null, turns: CopyTurn[] = [];
  if (b.has_older === true && older === null) return null;
  for (const t of b.turns) {
    if (!isRow(t) || typeof t.id !== "string") return null;
    const events = by.get(t.id), was = had?.turns.find((x) => x.id === t.id);
    // A turn without events is told from one that wasn't read by whether older ones are left.
    const read = events ? partsOf(events) : was?.parts ? { parts: was.parts, hidden: was.hidden } : { parts: older === null ? [] : null, hidden: { outputs: 0, thoughts: 0, pictures: 0, other: 0 } };
    turns.push({ id: t.id, prompt: words(t.prompt), at: typeof t.started === "number" ? t.started : null, unfinished: mark.unfinished.includes(t.id), parts: read.parts,
      hidden: events ? { ...read.hidden, pictures: read.hidden.pictures + list(t.attachments) } : read.hidden });
  }
  return { title: line(b.session.title) || "Without a title", instance: mark.instance, turns, older, before: mark.before };
}

function partsOf(events: Row[]): Pick<CopyTurn, "hidden"> & { parts: Part[] } {
  const parts: Part[] = [], hidden = { outputs: 0, thoughts: 0, pictures: 0, other: 0 }, steps = new Map<string, Extract<Part, { k: "step" }>>();
  let said = "";
  const note = (text: string, bad?: true) => { parts.push({ k: "note", text, ...(bad ? { bad } : {}) }); };
  for (const e of events) {
    switch (e.type) {
      case "text": { const text = words(e.text); if (text) { parts.push({ k: "said", text }); said = text; } break; }
      case "steer": { const text = words(e.text); if (text) parts.push({ k: "added", text }); break; }
      case "result": {
        const text = words(e.result), last = said;
        if (e.is_error === true) note(text ? `It ended with an error: ${text}` : "It ended with an error.", true);
        else if (text && last !== text) parts.push({ k: "said", text });
        break;
      }
      case "tool": {
        const s = { k: "step" as const, name: line(e.name, 80) || "A tool", text: line(e.summary, 400), failed: false };
        parts.push(s);
        if (typeof e.id === "string") steps.set(e.id, s);
        break;
      }
      case "tool_done": {
        const s = typeof e.id === "string" ? steps.get(e.id) : undefined;
        if (s && e.is_error === true) s.failed = true;
        if (typeof e.output === "string" && e.output) hidden.outputs++;
        hidden.pictures += list(e.images);
        break;
      }
      case "thinking": hidden.thoughts++; break;
      case "error": note(`Error: ${words(e.message, 2000) || "it gave no reason"}`, true); break;
      case "divider": note(line(e.text, 400) || "A break in the chat"); break;
      case "switch": note(`The agent changed from ${line(e.from, 80) || "one"} to ${line(e.to, 80) || "another"}.`); break;
      case "delegation": note(`It gave work to a helper: ${line(e.name, 80) || "without a name"}`); break;
      case "merge": note(`A helper's work was looked at: ${line(e.name, 80) || "without a name"}`); break;
      case "data": note(`A drawn view, whose rows stayed with the sender: ${line(e.title) || "without a title"}`); break;
      case "design": note(`A design board, which stayed with the sender: ${line(e.title) || "without a title"}`); break;
      default: hidden.other++;
    }
  }
  return { parts, hidden };
}

export function readBefore(b: unknown): (Before & { sent: string }) | null {
  const from = isRow(b) ? person(b.from) : null;
  if (!isRow(b) || !from || !Array.isArray(b.turns) || !b.turns.every(isRow)) return null;
  return { from, title: line(b.title) || "Without a title", sent: typeof b.sent === "string" ? b.sent : "", sentAt: seconds(b.sent),
    turns: b.turns.map((t) => ({ prompt: words((t as Row).prompt), answer: words((t as Row).answer) })) };
}

export function readPreview(b: unknown): Preview | null {
  if (!isRow(b)) return null;
  const turns = count(b.turns), pictures = count(b.pictures), blanked = count(b.redacted), e = isRow(b.earlier) ? b.earlier : null;
  // Whatever isn't there would read as "nothing of that goes along".
  if (typeof b.title !== "string" || typeof b.project !== "string" || turns === null || pictures === null || blanked === null || typeof b.running !== "boolean" || b.earlier === undefined || (b.earlier !== null && !e)) return null;
  return { title: line(b.title) || "Without a title", project: line(b.project), branch: line(b.branch) || null, turns, pictures, picturesOf: Math.max(pictures, count(b.pictures_total) ?? 0), blanked,
    running: b.running, unfinished: count(b.unfinished) ?? 0, thread: thread(b.thread), before: e ? { from: line(e.from, 80) || "Someone without a name", turns: count(e.turns) ?? 0 } : null };
}
