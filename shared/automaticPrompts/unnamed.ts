/**
 * A message that nobody is on record for: from before senders were kept (2026-12-23), or a copy of one. The desktop's own
 * search takes some of them for Mystical's (bridge/prompt_visible.py at 425b5740), and this is that rule, by the page's own row.
 *
 * Sure, and then it is drawn as one that has its sender: what opens a Butler's task, a check-in in a Butler's chat, a device
 * run's report, a nudge. Not sure, and then nobody is named: the same words in a chat whose row says nothing of a Butler, as
 * in a teammate's chat continued here. The orders could be somebody's paste there. They are left out, and the row says so.
 * All of the fixed text has to be there, up to its end, so words with something of one's own behind them stay whole.
 */
import { BUTLER, FOLLOW, promptText, RESUME, senderOf, SPINS, type Sent } from "./note.ts";
import { CHECK_IN, CHECK_IN_ENDS, LOCKS, MOVED, NOTE_ENDS, NOTE_HEAD, RETURNED, SPUN, SPUN_END } from "./standing.ts";

const AUTO = "mystical:auto", DEVICE = "mystical:device", FRAME = /^\[from the Butler “[^\n]*?”\] /, RULE = "\n\n---\n\n";
const flat = (s: string): string => s.split(/\s+/).filter(Boolean).join(" ");
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** All that is kept of that. It is a row itself, so `named` takes it as one. For what is shown only: no right and no role comes of it. */
export interface Place { butler_of: boolean; butler: boolean }
/** A copy's row without what its desktop notes for itself of the other machine: only which one it is, by which others tell that its turns run there. */
export function withoutNotes<T extends { origin?: string | null; node?: string | null }>(row: T): T {
  if (!row.origin?.startsWith("mirror:") || !row.node?.startsWith("{")) return row;
  let id: unknown;
  try { id = (JSON.parse(row.node) as { id?: unknown }).id; } catch { /* then nobody can say, and it counts as another machine's */ }
  return { ...row, node: JSON.stringify(typeof id === "string" ? { id } : {}) };
}
/** What a chat's rows say of it. A list tells what a copy is a copy of in `mirror`; a page only in `node`, which is the desktop's own field, as text. */
export function placeOf(...rows: readonly unknown[]): Place {
  const at = { butler_of: false, butler: false };
  for (const r of rows) {
    if (!isObject(r)) continue;
    let node: unknown = r.node;
    if (typeof node === "string" && node.startsWith("{")) try { node = JSON.parse(node); } catch { node = null; }
    const there = [r.mirror, isObject(node) ? node.mirror : null].filter(isObject);
    if ([r, ...there].some((x) => x.origin === "butler" || !!x.butler_of)) at.butler_of = true;
    if (r.butler) at.butler = true;
  }
  return at;
}

/** Where the message itself may begin. */
function starts(text: string): string[] {
  const m = MOVED.exec(text), all: string[] = [];
  for (let i = m ? text.indexOf(RULE, m[0].length) : -1; i >= 0; i = text.indexOf(RULE, i + 1)) all.push(text.slice(i + RULE.length));
  return all.length ? all : [text];
}
const orders = (text: string): boolean => { const all = flat(text.replace(LOCKS, "")); return all.includes(NOTE_HEAD) && NOTE_ENDS.some((e) => all.endsWith(e)); };

/** The turn, or what was added to one, as it is to be read here. `rows`: what is known of its chat. */
export function named<T extends Sent & { seq?: number }>(t: T, ...rows: readonly unknown[]): T {
  const auto = t.sent_by === AUTO;
  if (t.sent_by && !auto) return t;
  const { butler_of: task, butler } = placeOf(...rows), all = starts(t.prompt), last = all.at(-1)!, by = (sent_by: string, prompt = last): T => ({ ...t, prompt, sent_by });
  for (const raw of all) {
    const text = raw.trim(), words = `${flat(text)} `, told = words.trimEnd();
    if (RETURNED.test(text)) return by(DEVICE, text);
    if (auto ? CHECK_IN.test(words) || SPUN.test(words) : SPUN.test(words) && told.endsWith(SPUN_END)) return by(auto ? FOLLOW : SPINS, text);
    if (auto ? text.startsWith("⏮") : senderOf({ prompt: text }) === RESUME) return by(RESUME, text);
    if (!auto && CHECK_IN.test(words) && CHECK_IN_ENDS.some((e) => e.test(told))) return butler ? by(FOLLOW, text) : { ...t, held: "all" };
  }
  const framed = all.filter((x) => FRAME.test(x)).at(-1);
  if (auto) return framed ? by(BUTLER, framed) : flat(last).includes(NOTE_HEAD) ? by(BUTLER) : t;
  if (t.seq !== 0) return t;
  return task ? by(BUTLER) : orders(last) ? { ...t, prompt: last, held: "orders" } : t;
}

/** The same for an event: what was added to a running turn. Any other comes back as it is. */
export function namedStep<E extends { type: string }>(e: E, ...rows: readonly unknown[]): E {
  const { text, sent_by } = e as { text?: unknown; sent_by?: unknown };
  if (e.type !== "steer" || typeof text !== "string" || (sent_by && typeof sent_by !== "string")) return e;
  const was: Sent = { prompt: text, sent_by: (sent_by as string | undefined) || null }, n = named(was, ...rows);
  return n === was ? e : { ...e, text: n.held ? promptText(n) : n.prompt, ...(n.sent_by ? { sent_by: n.sent_by } : {}) };
}
