/**
 * What of a search hit is for a person. The desktop looks through whole prompts (bridge/chat_search.py at cc07d702), so it also
 * finds words that stand only in a task's standing orders or in a check-in, and its hit doesn't say who sent the prompt.
 *
 * Where the open chat has the prompt, its sender and its words decide. Elsewhere there are the chat's own row and 80 letters
 * on each side of the words. That settles a hit in the fixed text. One in what changes from prompt to prompt, such as the
 * tasks' briefs in the middle of a check-in, can't be told from a person's own: it stays, and shared/deviceRuns' safeHit
 * keeps its words back. Nothing is read for a hit.
 */
import type { SearchHit } from "../node/index.ts";
import { BUTLER, FOLLOW, promptText, RESUME, senderOf, SPINS, type Sent } from "./note.ts";
import { CHECK_IN, CHECK_IN_TAIL, LIMITS, NOTE, NOTE_HEAD, REMOTE, WORKTREE } from "./standing.ts";

/** The prompt a hit is in. `text`: what of it is shown, or left out where only its sender is known. */
export interface Known { by: string | null; text?: string }
/** Who sent a turn's prompt, and nothing of what it says. */
export interface Sender { turn: string; by: string | null }
export const knownTurn = (t: Sent): Known => ({ by: senderOf(t), text: promptText(t) });
/** From what an open chat shows. `senders`: those of the turns that no row tells of. */
export function knownRow(rows: readonly { k: string; turn: string }[] | null | undefined, turn: string | undefined, senders: readonly Sender[] = []): Known | undefined {
  const r = rows?.find((x) => x.k === "prompt" && x.turn === turn) as { text?: string; by?: string; person?: true } | undefined;
  return r && typeof r.text === "string" ? { by: r.by ?? (r.person ? "dashboard" : null), text: r.text } : senders.find((x) => x.turn === turn);
}

/** `from`: who sent it, for safeHit's own `from`, where that is certain. */
export interface Sifted { hit: SearchHit; from?: { sent_by: string } }
const flat = (s: string): string => s.split(/\s+/).filter(Boolean).join(" ");
const find = (text: string, words: string): number => text.toLowerCase().indexOf(flat(words).toLowerCase());
const AROUND = 80;

/** Its line about the worktree, cut in its folder's name. */
const CUT_WORKTREE = /^You're on branch \S+ in your own worktree \([^)]*$/;

/** Null: the words are only in what isn't shown. */
export function sift(hit: SearchHit, words: string, chat: unknown, known?: Known): Sifted | null {
  if (hit.kind !== "prompt" && hit.kind !== "steer") return { hit };
  if (hit.kind === "prompt" && known) {
    if (known.by === FOLLOW) return null;
    const from = known.by ? { from: { sent_by: known.by } } : {};
    if (known.text === undefined) {
      // Of a turn that isn't read. Those of these two are orders to the model and nothing else.
      if (known.by === SPINS || known.by === RESUME) return null;
      const s = hit.snippet;
      return known.by === BUTLER ? inTask(hit, words, s.replace(/^…|…$/g, "").trim(), s.startsWith("…")) : { hit, ...from };
    }
    const text = flat(known.text), at = find(text, words), q = flat(words).length;
    if (known.by === "mystical:device") return { hit, ...from };
    if (at < 0) return null;
    if (known.by !== BUTLER) return { hit, ...from };
    const a = Math.max(0, at - AROUND), b = Math.min(text.length, at + q + AROUND);
    return { hit: { ...hit, snippet: `${a ? "…" : ""}${text.slice(a, b).trim()}${b < text.length ? "…" : ""}` }, from: { sent_by: BUTLER } };
  }
  const row = (chat ?? {}) as { origin?: unknown; butler?: unknown; mirror?: { origin?: unknown } | null }, cut = hit.snippet.startsWith("…"), s = hit.snippet.replace(/^…|…$/g, "").trim();
  // A chat that no list has, as a task's of a month ago, can be either: safeHit would only say that something was found.
  if ((row.butler || !chat) && (CHECK_IN.test(`${s} `) || s.includes(CHECK_IN_TAIL.slice(0, 80)) || (cut && CHECK_IN_TAIL.includes(s)))) return null;
  return hit.kind === "prompt" && (!chat || row.origin === "butler" || row.mirror?.origin === "butler") ? inTask(hit, words, s, cut) : { hit };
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
