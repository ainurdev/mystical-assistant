/**
 * Sending or dropping the very Retro that was on screen (butler/retro/send and /drop).
 *
 * The desktop names a Retro as it stands with three strings: the Butler, the Retro, and `exact`, which
 * covers all of its items and every draft in them. It gives `exact` only to a device that may send it, so
 * without one there is nothing to send with, and the older routes, which act on whatever is open by then,
 * are never used instead.
 *
 * A Retro can hold a task's live request. When that item was answered, as the dashboard lets you, sending
 * the Retro answers the request too. This phone answers requests on their own card and nowhere else, so
 * such a Retro is left to the desktop. One that only lists a request answers nothing: it stays open.
 *
 * Pictures are added on the desktop and seen only there. A send takes those of every item, also of one set
 * aside or left open. `exact` covers their paths, and each picture gets a path of its own, so another picture
 * is another Retro. It covers neither what is in the files nor whether they are still there.
 */
import type { RetroItem, RetroView } from "./wire.ts";

export interface RetroName { butler: string; retro: string; exact: string }
/** What came of a send. `again`: it had gone before, and this is what came of it then. `missed`: items whose request got no answer. */
export interface RetroReceipt { again: boolean; told: boolean; missed: string[] }
/** Why a desktop refused one. unknown: it was passed on by another machine without a reason that can be told apart. */
export const RETRO_NO = ["changed", "cards", "undecided", "nothing", "dismissed", "submitted", "sending", "unfinished", "far", "unknown"] as const;
export type RetroNo = (typeof RETRO_NO)[number];

const some = (x: unknown): x is string => typeof x === "string" && !!x;
export const isOpen = (v: RetroView | null | undefined): boolean => v?.retro?.state === "building" || v?.retro?.state === "ready";
/** Null: over, from a desktop of before this, or not for this phone to send. */
export function nameOf(v: RetroView | null | undefined): RetroName | null {
  const r = v?.retro;
  return r && isOpen(v) && some(r.id) && some(r.butler) && some(r.exact) ? { butler: r.butler, retro: r.id, exact: r.exact } : null;
}
/** Whether an item stands for a task's live request. Any one mark of it is enough. */
export const isRequest = (i: RetroItem): boolean => i.kind === "permission" || !!i.ref?.request_id || i.answerable !== undefined;
const handled = (i: RetroItem): boolean => i.state === "answered" || i.state === "done" || i.state === "later";
/** The pictures on an item, or null when the desktop didn't list them in a way that can be counted. */
const picturesOf = (i: RetroItem): number | null => (Array.isArray(i.images) && i.images.every(some) ? i.images.length : null);
/** What a desktop passes on with one message unless it is set otherwise (UPLOAD_MAX_COUNT). It drops the rest and doesn't say so. */
const PICTURES_MAX = 8;
const things = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Why this Retro can't be sent from here, or null. Dropping it answers nothing, so that asks only for its name. */
export function whyNotSend(v: RetroView): string | null {
  const asks = v.items.filter((i) => isRequest(i) && i.state === "answered").length;
  if (asks) return `Sending this would also answer ${asks === 1 ? "a request a task" : `${asks} requests tasks`} may be waiting on. This phone answers those on their own card only, so send this Retro on the desktop.`;
  if (!v.items.some((i) => handled(i) || !!i.reply?.trim())) return "Nothing to send yet. Answer, mark or set aside at least one item.";
  const pictures = v.items.map(picturesOf), all = pictures.reduce<number>((k, n) => k + (n ?? 0), 0);
  if (pictures.includes(null)) return "This phone can't tell which pictures would go along, so send this Retro on the desktop.";
  return all > PICTURES_MAX ? `It has ${all} pictures, and a desktop may pass on only the first ${PICTURES_MAX} without saying so. Remove some there first.` : null;
}
/** All of it that was before the person's eyes. The desktop's `exact` says the same: this doesn't take its word alone. */
export const looksOf = (v: RetroView): string => JSON.stringify([v.retro?.id, v.retro?.lede, v.items.map(itemLook)]);
export const itemLook = (i: RetroItem): unknown[] => [i.id, i.retro, i.kind, i.title, i.body, i.why, i.presets, i.state, i.picks, i.none, i.reply, i.later_until ?? null, i.images ?? null, i.ref];

/** What is said on an item that has pictures, or null. `live`: its Retro can still be sent. */
export function pictureWords(i: RetroItem, live: boolean): string | null {
  const n = picturesOf(i), one = n === 1;
  if (n === null) return "This phone can't tell which pictures are on this. Look on the desktop.";
  return n ? `${things(n, "picture")} added on the desktop. ${one ? "It" : "They"} can only be seen there${live ? `, and ${one ? "goes" : "go"} along if this Retro is sent, whatever you do with this item` : ""}.` : null;
}
/** What sending does, before it is done. `mode`: the Butler's own chat's. */
export function sendWords(v: RetroView, where: string, mode: string | null): string {
  const n = (s: string) => v.items.filter((i) => i.state === s).length, answered = n("answered"), done = n("done"), later = n("later"), left = v.items.length - answered - done - later;
  const drafts = v.items.filter((i) => !handled(i) && !!i.reply?.trim()).length;
  const shown = v.items.filter((i) => picturesOf(i)), pictures = shown.reduce((k, i) => k + picturesOf(i)!, 0), one = pictures === 1;
  const on = shown.map((i) => `${picturesOf(i)} on “${i.title}”${i.state === "later" ? " (set aside)" : handled(i) ? "" : " (left open)"}`).join(", ");
  return [
    `Send Retro ${v.retro?.seq ?? ""} to the Butler? ${things(answered, "answer")}, ${done} marked done or seen, ${later} set aside, ${left} left open.`,
    "It goes as one message to the Butler's chat, which then acts on your answers. Your decisions are recorded.",
    drafts ? `What you typed on ${things(drafts, "open item")} goes along too.` : "",
    pictures ? `${things(pictures, "picture")} added on the desktop ${one ? "goes" : "go"} along too: ${on}. ${one ? "It" : "They"} can only be seen there, so look there first if you don't know ${one ? "it" : "them"}.` : "",
    pictures ? "The desktop leaves out a picture whose file is gone, or that is over its own limit for one message, and doesn't say so." : "",
    later || left ? "What you set aside or left open is not decided, and comes up again." : "",
    v.retro?.state === "building" ? "It is still being made, and sending it stops that." : "",
    mode === null ? `This phone can't see the Butler's permission mode, so it may run commands on ${where} without asking.`
      : mode === "bypassPermissions" || mode === "full-access" ? `The Butler runs commands on ${where} without asking.` : "",
    "It can't be taken back.",
  ].filter(Boolean).join(" ");
}
export const dropWords = (v: RetroView): string => `Drop Retro ${v.retro?.seq ?? ""}? Nothing in it is sent, and the Butler isn't told. ${v.retro?.state === "building" ? "It also stops being made. " : ""}What is still open can come up in the next one.`;

/** What the desktop's receipt says, without a word more. */
export function receiptWords(v: RetroView, r: RetroReceipt, desktop: string): string {
  const names = r.missed.map((id) => v.items.find((i) => i.id === id)?.title).filter(some).map((t) => `“${t}”`).join(", ");
  return [
    r.again ? `Retro ${v.retro?.seq ?? ""} had been sent already, and wasn't sent twice.` : `Retro ${v.retro?.seq ?? ""} is sent.`,
    r.told ? "" : `Your answers are saved on ${desktop}, but the message didn't reach the Butler. Write in its chat that it should read the result of this Retro.`,
    r.missed.length ? `${things(r.missed.length, "request")} got no answer${names ? `: ${names}` : ""}. Look at the task.` : "",
  ].filter(Boolean).join(" ");
}
export const allWent = (r: RetroReceipt): boolean => r.told && !r.missed.length;

/** Why it was refused, and what that means for what was sent. `did`: "sent" or "dropped". */
export function noWords(code: RetroNo, v: RetroView, items: readonly string[], did: "sent" | "dropped", desktop: string): string {
  const names = items.map((id) => v.items.find((i) => i.id === id)?.title).filter(some).map((t) => `“${t}”`).join(", "), of = names ? `: ${names}` : "", none = `Nothing was ${did}.`;
  switch (code) {
    case "changed": return `${none} This Retro changed or was replaced since you read it.`;
    case "cards": return `${none} It holds an answer to a request that isn't open any more, or can't be answered from here${of}.`;
    case "undecided": return `${none} An item is marked answered without a clear answer${of}.`;
    case "nothing": return `${none} No item is answered, marked or set aside yet.`;
    case "dismissed": return `${none} This Retro was dropped already.`;
    case "submitted": return did === "sent" ? "Nothing was sent now. This Retro had been sent already, with other answers than these." : "Not dropped. This Retro had been sent already.";
    case "far": return `${none} This Butler runs on a machine beyond ${desktop}. Do it there.`;
    case "sending": return "It is being sent right now, from an earlier tap or another screen. This tap sent nothing more.";
    case "unfinished": return `${desktop} was interrupted while it sent this Retro. Some of it may have gone out, and it isn't sent again by itself. Look at the tasks and the Butler's chat.`;
    default: return `${desktop} didn't confirm this. It isn't known whether the Retro was ${did}.`;
  }
}
/** A refusal after which it isn't known what went out. */
export const isUnsure = (code: RetroNo): boolean => code === "unknown" || code === "sending" || code === "unfinished";

/** How it stands after a try that wasn't confirmed. A state alone doesn't say whose answers went. */
export function fateWords(was: RetroName, v: RetroView, unsure: boolean): string {
  const r = v.retro;
  if (!r || r.id !== was.retro) return r ? "Another Retro is the newest one now." : "There is no Retro there now.";
  if (r.state === "submitted") return "It shows as sent now. That doesn't say from where, or whether the Butler got the message: look in its chat.";
  if (r.state === "dismissed") return "It shows as dropped now.";
  if (r.exact !== was.exact) return "It is still open, and isn't what you read any more. Look through it again first.";
  return unsure ? "It is still open, as you read it. The first try may yet arrive." : "It is still open.";
}
/** What stands for a task's request in a Retro. `away`: this phone can't answer the Butler's tasks at all. */
export const requestWord = (i: RetroItem, away: boolean): string => (i.answerable === false ? "This stands for a task's request. It isn't open any more, or can't be answered from a Retro here."
  : away ? "This stands for a task's request. Answer it on the desktop." : "This stands for a request that is waiting now. Answer it under Tasks.");
