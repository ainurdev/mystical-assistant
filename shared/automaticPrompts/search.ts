/**
 * What of a search hit is for a person. A desktop at cc07d702 looks through whole prompts (bridge/chat_search.py), so it also
 * finds words that stand only in a task's standing orders or in a check-in, and its hit doesn't say who sent the prompt.
 *
 * Where the open chat has the prompt, its sender and its words decide. A later desktop looks only through what a person may
 * read and names the sender (`SearchHit.source`): that settles a hit in a chat or a turn this phone hasn't read, unless it
 * goes against what is known here. Not where it says "mystical" or "unknown": a device run's report that came by an older
 * machine can be either. Without it there are the chat's own row and 80 letters
 * on each side of the words. That settles a hit in the fixed text. One in what changes from prompt to prompt, such as the
 * tasks' briefs in the middle of a check-in, can't be told from a person's own: it stays, and shared/deviceRuns' safeHit
 * keeps its words back. Nothing is read for a hit.
 */
import type { HitOrigin, HitSource, SearchHit } from "../node/index.ts";
import { BUTLER, FOLLOW, PAIRED, promptText, RESUME, senderOf, SPINS, type Sent } from "./note.ts";
import { CHECK_IN, CHECK_IN_TAIL, LIMITS, MOVED_HEAD, NOTE, NOTE_HEAD, REMOTE, SPUN, WORKTREE } from "./standing.ts";

/** The prompt a hit is in. `text`: what of it is shown, or left out where only its sender is known. */
export interface Known { by: string | null; text?: string; held?: Sent["held"] }
/** Who sent a turn's prompt, and nothing of what it says. */
export interface Sender { turn: string; by: string | null; held?: Sent["held"] }
export const knownTurn = (t: Sent): Known => ({ by: senderOf(t), text: promptText(t), ...(t.held ? { held: t.held } : {}) });
/** From what an open chat shows. `senders`: those of the turns that no row tells of. */
export function knownRow(rows: readonly { k: string; turn: string }[] | null | undefined, turn: string | undefined, senders: readonly Sender[] = []): Known | undefined {
  const r = rows?.find((x) => x.k === "prompt" && x.turn === turn) as { text?: string; by?: string; person?: true; held?: true } | undefined;
  return r && typeof r.text === "string" ? { by: r.by ?? (r.person ? "dashboard" : null), text: r.text, ...(r.held ? { held: "orders" as const } : {}) } : senders.find((x) => x.turn === turn);
}

/** `from`: who sent it, for safeHit's own `from`, where that is certain. */
export interface Sifted { hit: SearchHit; from?: { sent_by: string | null } }
const flat = (s: string): string => s.split(/\s+/).filter(Boolean).join(" ");
const find = (text: string, words: string): number => text.toLowerCase().indexOf(flat(words).toLowerCase());
const AROUND = 80;

/** Its line about the worktree, cut in its folder's name. */
const CUT_WORKTREE = /^You're on branch \S+ in your own worktree \([^)]*$/;

/** The desktop's own word for a sender (bridge/prompt_visible.py origin). */
const originOf = (by: string): HitOrigin => (/^(?:dashboard|miniapp|telegram|native|you|browser)$/.test(by) ? "person" : by === PAIRED ? "paired" : by === BUTLER ? "butler" : by === "mystical:device" ? "device" : by.startsWith("mystical:") ? "mystical" : "unknown");
/** What the desktop says, unless this phone knows otherwise. It can tell a Butler's prompt where the sender is missing or only "nobody typed it". `known` is of a prompt, never of what was added in its turn. */
function sourceFor(hit: SearchHit, known?: Known): HitSource | undefined {
  const s = hit.source, by = hit.kind === "prompt" ? known?.by : undefined;
  return !s || by === undefined || (by === null ? s.origin === "unknown" || s.origin === "butler" : originOf(by) === s.origin || (by === "mystical:auto" && s.origin === "butler")) ? s : undefined;
}
const SENT: Partial<Record<HitOrigin, string>> = { person: "dashboard", paired: PAIRED, butler: BUTLER };
/** The hit as it came, where the desktop's word for it is enough. */
function vouched(hit: SearchHit, words: string, known?: Known): Sifted | undefined {
  const by = SENT[sourceFor(hit, known)?.origin ?? "unknown"];
  return by && find(hit.snippet, words) >= 0 ? { hit, from: { sent_by: by } } : undefined;
}
/** Who to name for a found message. "someone": not Mystical, and nothing says that it was the one who reads it. */
export function whose(hit: SearchHit, known?: Known): "you" | "someone" | "mystical" {
  const by = hit.kind === "prompt" ? known?.by : null, o = by ? originOf(by) : sourceFor(hit, known)?.origin;
  if (!o || (by && o === "person")) return "you";
  return o === "person" || o === "paired" || o === "unknown" ? "someone" : "mystical";
}

/**
 * Whether a chat's name is the start of what Mystical wrote for the model. A chat without a name gets its first message's
 * first 60 letters (store.py start_turn), a check-in's or a nudge's too. A name that a model made of such a message can't be told.
 */
export const echoes = (title: string | null): boolean => /(?:^|--- )\[mystical\] |^⏮ |^The device run you sent finished/.test(flat(title ?? ""));
/** The chat's name for a hit. Such a one stays if the hit itself shows that it is somebody's own message it was taken from. */
export function safeTitle(hit: SearchHit, sent_by?: string | null): string | null {
  const { title } = hit, bare = (s: string) => flat(s).replace(/…$/, "").trim();
  if (!echoes(title)) return title;
  const own = hit.kind === "prompt" && !!sent_by && ["person", "paired"].includes(originOf(sent_by)) && bare(hit.snippet).startsWith(bare(title!));
  return own ? title : `Chat, name not shown (id …${hit.chatId.slice(-6)})`;
}

/** Null: the words are only in what isn't shown. */
export function sift(hit: SearchHit, words: string, chat: unknown, known?: Known): Sifted | null {
  if (hit.source?.origin === "device") return null;     // a run's report: not even that it was found, whatever else is said of it
  if (hit.kind !== "prompt" && hit.kind !== "steer") return { hit };
  const sure = vouched(hit, words, known);
  // An open chat that has only seen that nobody is on record knows no more than its own row does.
  if (hit.kind === "prompt" && known && (known.by || known.text !== undefined || known.held === "all")) {
    if (known.by === FOLLOW || (known.held === "all" && known.text === undefined)) return null;
    const from = known.by ? { from: { sent_by: known.by } } : {};
    if (known.text === undefined) {
      // Of a turn that isn't read. Those of these two are orders to the model and nothing else.
      if (known.by === SPINS || known.by === RESUME) return null;
      if (sure) return sure;
      const s = hit.snippet;
      return known.by === BUTLER ? inTask(hit, words, s.replace(/^…|…$/g, "").trim(), s.startsWith("…")) : { hit, ...from };
    }
    const text = flat(known.text), at = find(text, words), q = flat(words).length;
    if (known.by === "mystical:device") return { hit, ...from };
    if (at < 0) return null;
    if (!known.by && sure) return sure;
    if (known.by !== BUTLER && !known.held) return { hit, ...from };
    const a = Math.max(0, at - AROUND), b = Math.min(text.length, at + q + AROUND);
    return { hit: { ...hit, snippet: `${a ? "…" : ""}${text.slice(a, b).trim()}${b < text.length ? "…" : ""}` }, from: { sent_by: known.by } };
  }
  if (sure) return sure;
  const row = (chat ?? {}) as { origin?: unknown; butler?: unknown; mirror?: { origin?: unknown } | null }, cut = hit.snippet.startsWith("…"), s = hit.snippet.replace(/^…|…$/g, "").trim();
  // A chat that no list has, as a task's of a month ago, can be either: safeHit would only say that something was found.
  // In any other chat it is one too where the desktop can't say who sent it, as in a copy: there only a beginning that names a task counts.
  const nobody = hit.source?.origin === "unknown", begins = CHECK_IN.test(`${s} `), sent = !cut && ((begins && !/ moved: (?!#\d)/.test(s.slice(0, 60))) || SPUN.test(`${s} `) || s.startsWith("⏮ "));
  if (nobody && sent) return null;
  if ((row.butler || !chat || nobody) && ((begins && !nobody) || s.includes(CHECK_IN_TAIL.slice(0, 80)) || (cut && CHECK_IN_TAIL.includes(s)))) return null;
  // An older desktop doesn't even say that nobody is on record, and a copy's row doesn't say that it is a Butler's. It can be a
  // person's paste with words of their own behind it, so the message can still be opened, which settles it. Its words wait till then.
  if (chat && (sent || (!cut && s.startsWith(MOVED_HEAD)))) return { hit: { ...hit, snippet: "…" } };
  // At a message's own start the words show whether the orders follow. In the middle of one, only a task's chat makes that likely, or one that another machine made here.
  return hit.kind === "prompt" && (!chat || !cut || row.origin === "butler" || row.mirror?.origin === "butler" || String(row.origin).startsWith("node:") || known?.held) ? inTask(hit, words, s, cut) : { hit };
}

/** In a task's chat, by what stands round the words. `s` ends where the orders begin, if they do in it. */
function inTask(hit: SearchHit, words: string, s: string, cut: boolean): Sifted | null {
  const at = find(s, words), q = flat(words).length, limits = s.indexOf(LIMITS);
  if (at < 0) return { hit };
  if (cut && (NOTE.includes(s) || (limits > 0 && NOTE.endsWith(s.slice(0, limits))))) return null;
  // Where the orders begin. A brief can quote their first words, so all that follows has to agree. They may be cut after a few letters.
  let end = -1, whole = false;
  for (let i = 0; i < s.length && end < 0; i++) {
    const rest = s.slice(i), known = (text: string, least: number) => rest.length >= least && text.startsWith(rest);
    if (known(NOTE, 3) || known(`${REMOTE} ${NOTE}`, 12) || rest.startsWith(NOTE) || CUT_WORKTREE.test(rest)) { end = i; whole = rest.length >= NOTE_HEAD.length && rest.startsWith("---"); }
  }
  if (end < 0) return { hit };
  let own = s.slice(0, end).trimEnd(), sure = whole;
  if (own.endsWith(REMOTE)) own = own.slice(0, -REMOTE.length).trimEnd();
  else if (cut && whole && REMOTE.endsWith(own)) own = "";
  else if (WORKTREE.test(own)) own = own.replace(WORKTREE, "").trimEnd();
  else if (cut && own.endsWith(").")) sure = false;     // perhaps the end of the line about the worktree
  if (at + q > own.length) return null;
  return { hit: { ...hit, snippet: `${cut ? "…" : ""}${own}…` }, ...(sure ? { from: { sent_by: BUTLER } } : {}) };
}
