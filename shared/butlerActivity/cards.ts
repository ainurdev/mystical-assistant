/**
 * What the Butler did to an agent (`butler_activity`, bridge/butler_activity.py at 89bc66d1), on top of
 * the row that shared/eventRows makes of it. That row has the words, inert and with keys hidden. This
 * adds what one event by itself can't tell, or what it would say with more certainty than there is:
 *
 * - One record, one card. A copy by the same id goes into the first.
 * - When it happened. A card between turns stands at the end of the turn before, perhaps hours later.
 * - Refused, failed, and not known are three things.
 * - Each card tells of its own moment. Two are never tied together: no id joins "queued" to "delivered",
 *   and the same words can be sent twice.
 * - Whether the agent ever answered isn't in any record, so no card says so.
 */
import type { EventRow, Read } from "../eventRows/index.ts";
import type { RunEvent } from "../node/index.ts";

export const ACTIVITY = "butler_activity";
/** `at`: epoch seconds, where the desktop's stored copy says it. A running turn's own list doesn't. */
export interface ActivityRow extends EventRow { kind: "butler"; at?: number }
export const isActivity = (row: EventRow): row is ActivityRow => row.kind === "butler";

type Fields = Record<string, unknown>;
const WORDS = new Set(["started", "queued", "added", "sent", "resumed", "held", "delivered"]);

function told(row: EventRow, e: Fields): ActivityRow {
  const out: ActivityRow = { ...row, kind: "butler" }, at = e.at;
  const say = (outcome: EventRow["outcome"], word: string, note: string) => { out.outcome = outcome; out.word = word; out.note = note; };
  // The shut card's line from the text as it is shown: the row's own still has a picture's address.
  const line = out.parts?.[0]?.text.split("\n").find((l) => l.trim())?.trim();
  if (line) out.tease = line.length > 160 ? `${line.slice(0, /[\ud800-\udbff]/.test(line[159] ?? "") ? 159 : 160).trimEnd()}…` : line; else delete out.tease;
  if (typeof at === "number" && at > 0 && at < 1e11) out.at = at;
  switch (e.action) {
    case "held": out.note = "Not delivered at that time: the agent's turn had to end first. Another card says when it goes out."; break;
    case "failed":
      if (e.what === "message") say("refused", "Refused", "It wasn't delivered.");
      // The desktop writes this too when the other machine's answer was lost, so it may have arrived.
      else if (e.what === "reach") say("unknown", "Not confirmed", "Its machine never said that it took it.");
      else if (e.what !== "start") { out.title = out.title.replace(/^Message:/, "Something:"); say("failed", "Failed", "This app doesn't know what was tried."); }
      break;
    case "answered":
      // "butler" also stands for a person's words typed on the board (BUT-F5).
      out.note = e.by === "you" ? "With an answer given in the Butler's chat." : e.by === "butler" ? "Through the Butler." : "Who answered isn't recorded.";
      if (!out.parts) say("unknown", "Answer not recorded", out.note);
  }
  if (typeof e.action === "string" && WORDS.has(e.action) && !out.parts) out.note = [out.note, "What was said isn't recorded."].filter(Boolean).join(" ");
  return out;
}

/** `read` and `events` are what readEvents gave and got. Every other row stays the object it was. */
export function withActivity(read: ReadonlyMap<number, Read>, events: readonly RunEvent[]): ReadonlyMap<number, Read> {
  if (!events.some((e) => e.type === ACTIVITY)) return read;
  const out = new Map(read), first = new Map<string, string>();
  events.forEach((raw, i) => {
    const had = read.get(i), e = raw as Fields;
    if (raw.type !== ACTIVITY || !had || !("row" in had)) return;
    const id = typeof e.id === "string" && e.id ? `${e.id}/${String(e.action)}` : "", same = id ? first.get(id) : undefined;
    if (same) { out.set(i, { into: same }); return; }
    if (id) first.set(id, had.row.key);
    out.set(i, { row: told(had.row, e) });
  });
  return out;
}

const idOf = (e: RunEvent): unknown => (e.type === ACTIVITY ? (e as Fields).id : undefined);
/**
 * A turn's stored events and its live list as one. `join` is the fold's own (joinLive): it wants the two
 * to agree event by event, and a card can be stored in a turn whose live list never had it (from
 * another machine, or made from history). It would then draw the whole turn twice.
 */
export function joinActivity(stored: readonly RunEvent[], live: readonly RunEvent[], join: (stored: readonly RunEvent[], live: readonly RunEvent[]) => readonly RunEvent[]): readonly RunEvent[] {
  const kept = new Map(stored.filter((e) => e.type === ACTIVITY).map((e) => [idOf(e), e]));
  if (!live.length || !kept.size) return join(stored, live);
  const there = new Set(live.map(idOf)), plain: RunEvent[] = [], extra: [at: number, e: RunEvent][] = [];
  for (const e of stored) if (e.type === ACTIVITY && !there.has(idOf(e))) extra.push([plain.length, e]); else plain.push(e);
  // The stored copy of a card says when it was; the live one doesn't.
  const out = join(plain, live).map((e) => (e.type === ACTIVITY && kept.get(idOf(e))) || e);
  for (const [at, e] of extra.reverse()) out.splice(at, 0, e);
  return out;
}

/** What the phone knows of the open Butler chat (shared/sessions Snapshot), and of the chats that desktop listed. */
export interface Here {
  nodeId: string; chatId: string; link: string; access: string;
  desktop: { rights: { readChats: boolean } } | null;
  rows: readonly { k: string; row?: EventRow }[];
}
export interface ListedChat { machine: string; id: string; project: string; title: string }
/**
 * The agents' chats that may be opened from these cards, by id. A card only names one. It counts when
 * this phone may read that desktop's chats now (#71's `openTasks`) and that very desktop has it in its
 * list. Not its number, its title, or having the Butler's board. The desktop decides again on opening.
 */
export function taskChats(now: Here, listed: readonly ListedChat[]): ReadonlyMap<string, ListedChat> {
  const out = new Map<string, ListedChat>();
  if (now.link !== "online" || now.access === "unknown" || now.access === "none" || !now.desktop?.rights.readChats) return out;
  const named = new Set(now.rows.flatMap((r) => (r.row && isActivity(r.row) && r.row.chat ? [r.row.chat] : [])));
  for (const c of listed) if (c.machine === now.nodeId && c.id !== now.chatId && named.has(c.id)) out.set(c.id, c);
  return out;
}
