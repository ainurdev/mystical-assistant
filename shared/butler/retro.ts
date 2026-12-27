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
 * aside or left open. `exact` covers which ones, and with `pictures` on the Retro the desktop also promises that
 * they go as they were added or that nothing goes. It says there whether they all can, now: that isn't in
 * `exact`, since a file can go while the Retro stays as it is. A desktop without `pictures` may leave some out
 * and not say so, so a Retro that has any isn't sent there from here. One without pictures needs none of this.
 */
import type { RetroItem, RetroView } from "./wire.ts";

export interface RetroName { butler: string; retro: string; exact: string }
/** How far the message of a submitted Retro got: in the queue, its turn started (which stays so until the turn says more, or ends), handed to the agent, not sent and not going to be by itself, or not known. */
const DELIVERY = ["waiting", "starting", "delivered", "failed", "unsure"] as const;
export type DeliveryState = (typeof DELIVERY)[number];
/** `why`: the desktop's sentence for the person, only when it failed. */
export interface Delivery { state: DeliveryState; why: string }
/** `delivery` as a desktop gives it. Undefined: it says nothing, as an older one, one whose own screen sent it, or one that doesn't tell this phone. Null: it can't be read. */
export function deliveryOf(x: unknown): Delivery | null | undefined {
  if (x === undefined) return undefined;
  const d = (typeof x === "object" && x ? x : {}) as { state?: unknown; why?: unknown }, state = DELIVERY.find((s) => s === d.state);
  return state && typeof d.why === "string" ? { state, why: state === "failed" ? plainLine(d.why) : "" } : null;
}
/** A desktop's own sentence on one line, without marks that aren't seen, and not without end. */
const plainLine = (x: string): string => x.replace(/[\p{C}\p{Zl}\p{Zp}\s]+/gu, (m) => (/[\s\p{Zl}\p{Zp}]/u.test(m) ? " " : "")).trim().slice(0, 400);

/**
 * What came of a send. `again`: it had gone before, and this is how it stands. `told`: the desktop put the message in the Butler's
 * queue, which doesn't say that it arrived: only `delivery` does. `missed`: items whose request got no answer. `unsure`: those of them whose answer left and may have
 * arrived, as the other machine didn't say; undefined from a desktop that doesn't tell them apart, null when it can't be read. `outcome` and `pictures` are the desktop's own summary:
 * null and undefined from one that gives none, `pictures` null when it can't be read.
 */
export interface RetroReceipt { again: boolean; told: boolean; missed: string[]; unsure?: string[] | null; outcome: string | null; pictures?: { saved: number; sent: number | null; items: Record<string, number> } | null; delivery?: Delivery | null }
/** Why a desktop refused one. unknown: it was passed on by another machine without a reason that can be told apart. */
export const RETRO_NO = ["changed", "cards", "undecided", "nothing", "dismissed", "submitted", "sending", "unfinished", "far", "pictures", "picture_limit", "place", "unknown"] as const;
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
const allPictures = (v: RetroView): number => v.items.reduce((k, i) => k + (picturesOf(i) ?? 0), 0);
/** What the desktop says of a picture that can't go as it was added, and what helps. */
const PICTURE_OFF: Record<string, string> = {
  gone: "is gone there or can't be read. Remove it there, or add it again",
  changed: "isn't the file that was added any more. Remove it there and add it again",
  unknown: "was added before Mystical there kept a record of what is in a picture. Remove it there and add it again",
  big: "is over that machine's size limit. Remove it there, or add a smaller one",
};
const known = (s: unknown): s is string => typeof s === "string" && (s === "ready" || Object.hasOwn(PICTURE_OFF, s));
/** One word for each picture on an item, in their order, or null when there isn't. */
const statesOf = (i: RetroItem): string[] | null => {
  const s: unknown = i.pictures ?? (picturesOf(i) === 0 ? [] : null);
  return Array.isArray(s) && s.length === picturesOf(i) && s.every(known) ? s : null;
};
const titles = (its: readonly RetroItem[]): string => its.map((i) => `“${i.title}”`).join(", ");
const things = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Why this Retro can't be sent from here, or null. Dropping it answers nothing, so that asks only for its name. */
export function whyNotSend(v: RetroView): string | null {
  const asks = v.items.filter((i) => isRequest(i) && i.state === "answered").length;
  if (asks) return `Sending this would also answer ${asks === 1 ? "a request a task" : `${asks} requests tasks`} may be waiting on. This phone answers those on their own card only, so send this Retro on the desktop.`;
  if (!v.items.some((i) => handled(i) || !!i.reply?.trim())) return "Nothing to send yet. Answer, mark or set aside at least one item.";
  return whyNoPictures(v);
}
/** Why the pictures in it keep it from being sent from here, or null: there are none, or the desktop says that every one can go. */
export function whyNoPictures(v: RetroView): string | null {
  if (v.items.some((i) => picturesOf(i) === null)) return "This phone can't tell which pictures would go along, so send this Retro on the desktop.";
  const all = allPictures(v), p = v.retro?.pictures as { count?: unknown; limit?: unknown; ready?: unknown } | null | undefined, states = v.items.map(statesOf);
  if (p === undefined && all) return `It has ${things(all, "picture")}, and the Butler's machine doesn't say whether ${all === 1 ? "it" : "they all"} would go. That takes a newer Mystical there. Your answers stay drafts; send this Retro on the desktop.`;
  const good = states.every((s) => s?.every((x) => x === "ready"));
  if (states.includes(null) || (p !== undefined && !(p && p.count === all && Number.isSafeInteger(p.limit) && (p.limit as number) > 0 && p.ready === (good && all <= (p.limit as number)))))
    return "What the desktop says about the pictures in it doesn't add up, so it isn't sent from here. Your answers stay drafts. Open it again, or look on the desktop.";
  if (p && all > (p.limit as number)) return `It has ${all} pictures, and the Butler's machine sends at most ${p.limit as number} at once. Remove some on the desktop first: ${titles(v.items.filter((i) => picturesOf(i)))}.`;
  return good ? null : `A picture in it can't go as it was added: ${titles(v.items.filter((_, k) => states[k]!.some((x) => x !== "ready")))}. What to do is said there. Your answers stay drafts.`;
}
/** All of it that was before the person's eyes. The desktop's `exact` says the same: this doesn't take its word alone. */
export const looksOf = (v: RetroView): string => JSON.stringify([v.retro?.id, v.retro?.lede, v.items.map(itemLook)]);
export const itemLook = (i: RetroItem): unknown[] => [i.id, i.retro, i.kind, i.title, i.body, i.why, i.presets, i.state, i.picks, i.none, i.reply, i.later_until ?? null, i.images ?? null, i.ref];

/** The same, and what the desktop says of its pictures: what a send is for. A drop or a draft doesn't depend on them. */
export const reviewOf = (v: RetroView): string => JSON.stringify([looksOf(v), v.retro?.pictures ?? null, v.items.map((i) => i.pictures ?? null)]);

/** What is said on an item that has pictures, or null. `live`: its Retro can still be sent. */
export function pictureWords(i: RetroItem, live: boolean): string | null {
  const n = picturesOf(i), one = n === 1;
  if (n === null) return "This phone can't tell which pictures are on this. Look on the desktop.";
  if (!n) return null;
  const seen = `${things(n, "picture")} added on the desktop. ${one ? "It" : "They"} can only be seen there`, states = statesOf(i);
  if (!live) return `${seen}.`;
  if (!states) return `${seen}. It doesn't say whether ${one ? "it" : "they"} can go along, so this Retro isn't sent from here.`;
  const off = states.flatMap((s, k) => (s === "ready" ? [] : [`${one ? "It" : `Picture ${k + 1}`} ${PICTURE_OFF[s]}.`]));
  return off.length ? `${seen}. ${off.join(" ")}` : `${seen}, and ${one ? "goes" : "go"} along if this Retro is sent, whatever you do with this item.`;
}
/** What sending does, before it is done. `mode`: the Butler's own chat's. */
export function sendWords(v: RetroView, where: string, mode: string | null): string {
  const n = (s: string) => v.items.filter((i) => i.state === s).length, answered = n("answered"), done = n("done"), later = n("later"), left = v.items.length - answered - done - later;
  const drafts = v.items.filter((i) => !handled(i) && !!i.reply?.trim()).length;
  const shown = v.items.filter((i) => picturesOf(i)), pictures = allPictures(v), one = pictures === 1;
  const on = shown.map((i) => `${picturesOf(i)} on “${i.title}”${i.state === "later" ? " (set aside)" : handled(i) ? "" : " (left open)"}`).join(", ");
  return [
    `Send Retro ${v.retro?.seq ?? ""} to the Butler? ${things(answered, "answer")}, ${done} marked done or seen, ${later} set aside, ${left} left open.`,
    "It goes as one message to the Butler's chat, which then acts on your answers. Your decisions are recorded.",
    drafts ? `What you typed on ${things(drafts, "open item")} goes along too.` : "",
    pictures ? `${things(pictures, "picture")} added on the desktop ${one ? "goes" : "go"} along too: ${on}. ${one ? "It" : "They"} can only be seen there, so look there first if you don't know ${one ? "it" : "them"}.` : "",
    pictures ? "The desktop checks them once more as it sends, and sends nothing if one can't go as it was added." : "",
    later || left ? "What you set aside or left open is not decided, and comes up again." : "",
    v.retro?.state === "building" ? "It is still being made, and sending it stops that." : "",
    mode === null ? `This phone can't see the Butler's permission mode, so it may run commands on ${where} without asking.`
      : mode === "bypassPermissions" || mode === "full-access" ? `The Butler runs commands on ${where} without asking.` : "",
    "It can't be taken back.",
  ].filter(Boolean).join(" ");
}
export const dropWords = (v: RetroView): string => `Drop Retro ${v.retro?.seq ?? ""}? Nothing in it is sent, and the Butler isn't told. ${v.retro?.state === "building" ? "It also stops being made. " : ""}What is still open can come up in the next one.`;

/** Whether the receipt's lists of requests can be believed: each names a request that was in what was read, once, and what is unsure is among the missed. */
function asksAdd(v: RetroView, { missed, unsure }: RetroReceipt): boolean {
  const once = (ids: readonly string[]) => new Set(ids).size === ids.length;
  return once(missed) && missed.every((id) => v.items.some((i) => i.id === id && isRequest(i))) && (unsure === undefined || (unsure !== null && once(unsure) && unsure.every((id) => missed.includes(id))));
}
/** The requests that a send left without a known answer. One that may have been answered is never told as unanswered, nor as answered. */
function asksWords(v: RetroView, { missed, unsure }: RetroReceipt): string[] {
  const maybe = unsure ?? [], none = missed.filter((id) => !maybe.includes(id)), named = (ids: readonly string[]) => titles(v.items.filter((i) => ids.includes(i.id))), one = maybe.length === 1;
  return [
    none.length ? `Your answer${none.length === 1 ? "" : "s"} to ${things(none.length, "request")} didn't go through: ${named(none)}. Whether ${none.length === 1 ? "it still waits" : "they still wait"} is on the ${none.length === 1 ? "task" : "tasks"}.` : "",
    maybe.length ? `Your ${one ? "answer" : "answers"} to ${things(maybe.length, "request")} may have arrived, or not: ${named(maybe)}. Look at the ${one ? "task" : "tasks"} before you answer again. Nothing is sent again by itself.` : "",
  ];
}

/** Whether what a receipt says went fits what was read, and itself. `off`: the word its summary must have, as the message hasn't gone. */
function adds(v: RetroView, r: RetroReceipt, off: "waiting" | "not_sent" | null): boolean {
  const all = allPictures(v), p = r.pictures;
  if (!asksAdd(v, r) || (off && (r.told || r.outcome !== off))) return false;
  // A desktop from before these two: only a Retro without pictures goes there.
  if (r.outcome === null && p === undefined && r.delivery === undefined) return !all;
  if (!p || p.saved !== all || Object.keys(p.items).some((id) => !v.items.some((i) => i.id === id))) return false;
  const each = v.items.map((i) => [picturesOf(i) ?? 0, p.items[i.id] ?? 0] as const), every = each.every(([had, went]) => had === went);
  if (p.sent === null) return every && !r.told && (off !== null || r.outcome === "uncertain");
  if (p.sent !== each.reduce((k, [, went]) => k + went, 0) || each.some(([had, went]) => went > had)) return false;
  return off !== null || (r.told && r.outcome === (every && !r.missed.length ? "sent" : "incomplete"));
}
/** The items of which not every picture went along. */
const short = (v: RetroView, r: RetroReceipt): RetroItem[] => v.items.filter((i) => (picturesOf(i) ?? 0) > (r.pictures?.items[i.id] ?? 0));
/** Whether something in it isn't in the message, or a request in it wasn't surely answered. That is apart from whether the message arrived. */
export const lacks = (v: RetroView, r: RetroReceipt): boolean => r.missed.length > 0 || short(v, r).length > 0;

/**
 * How far its message got, by the receipt, held against what was read. The desktop's own five (Delivery), of which `delivered` alone
 * says that it was handed to the Butler's agent, and none that the Butler read it, acted on it or answered. taken: the desktop took the Retro in and doesn't say more, as an older one, whose `told` means no
 * more than that. mismatch: the receipt contradicts itself or what was read, so it proves nothing.
 */
export type RetroOutcome = DeliveryState | "taken" | "mismatch";
export function outcomeOf(v: RetroView, r: RetroReceipt): RetroOutcome {
  const d = r.delivery;
  if (!adds(v, r, d?.state === "waiting" ? "waiting" : d?.state === "failed" ? "not_sent" : null)) return "mismatch";
  return d ? d.state : d === undefined && r.told ? "taken" : "unsure";
}
/**
 * What a later read by that Retro's own id says of it. One that no longer says how far it got, as after this phone's access there was
 * lowered, or that is about another Retro, takes back what the receipt said: nothing is read into what is left out.
 */
export function laterOf(id: string, r: RetroReceipt, v: RetroView): { outcome: RetroOutcome; delivery: Delivery | null | undefined } {
  const d = v.retro?.id === id && v.retro.state === "submitted" ? deliveryOf(v.retro.delivery) : undefined;
  return { delivery: d, outcome: d ? d.state : d === null ? "unsure" : r.delivery !== undefined || r.told ? "taken" : "unsure" };
}

/** How far it got, in a sentence or two. */
function farWords(at: Exclude<RetroOutcome, "mismatch">, why: string): string {
  switch (at) {
    case "waiting": return "The message to the Butler waits in its queue and hasn't gone yet.";
    case "starting": return "The Butler's turn with it has started. Whether the message got there isn't known yet, and that can take until the turn ends.";
    case "delivered": return "The desktop reports that the message was handed to the Butler. That doesn't say that it has read it or done anything with it: what it answers is in its chat.";
    case "failed": return `The message to the Butler didn't go, and won't by itself. ${why || "The desktop doesn't say why."}`;
    case "unsure": return "It isn't known whether the message reached the Butler. Look in its chat first. If it isn't there, write that it should read the result of this Retro.";
    case "taken": return "Whether the message reached the Butler isn't said. Look in its chat.";
  }
}
/** How a submitted Retro stands, for its page: a word after its name, and what that means. Null for one that isn't submitted. */
export function submittedWords(v: RetroView): { word: string; text: string } | null {
  if (v.retro?.state !== "submitted") return null;
  const d = deliveryOf(v.retro.delivery), at = d ? d.state : d === null ? "unsure" : "taken";
  const word = { waiting: "waiting to go to the Butler", starting: "on its way to the Butler", delivered: "handed to the Butler", failed: "saved, but not sent", unsure: "saved, not known to have arrived", taken: "submitted" }[at];
  return { word, text: farWords(at, d?.why ?? "") };
}
/** Whether how far it got can still change, so that it is worth reading again. A failed one too: the desktop can send it anew. */
export function unsettled(v: RetroView | null | undefined): boolean {
  const d = v?.retro?.state === "submitted" ? deliveryOf(v.retro.delivery) : undefined;
  return d !== undefined && d?.state !== "delivered";
}

/** What the desktop's receipt says, without a word more. `later`: what was read of it since (laterOf). It never mends a receipt that doesn't add up. */
export function receiptWords(v: RetroView, r: RetroReceipt, desktop: string, later: ReturnType<typeof laterOf> | null = null): string {
  const all = allPictures(v), of = `Retro ${v.retro?.seq ?? ""}`, own = outcomeOf(v, r), again = r.again ? "It had been taken in before, and nothing went twice." : "";
  if (own === "mismatch") return [`What ${desktop} says it sent of ${of} doesn't match what you read, so it isn't known what the Butler got${r.missed.length || r.unsure === null || r.unsure?.length ? ", or whether a task got your answer. Look in its chat and at the tasks" : ". Look in its chat"}. Nothing is sent again by itself.`, again].filter(Boolean).join(" ");
  const at = later?.outcome ?? own, off = short(v, r);
  return [
    `Your answers in ${of} are saved on ${desktop}.`,
    farWords(at === "mismatch" ? "unsure" : at, (later ? later.delivery : r.delivery)?.why ?? ""),
    ...asksWords(v, r),
    off.length ? `${r.pictures?.sent ?? 0} of ${things(all, "picture")} are in that message. Missing from: ${titles(off)}.` : "",
    again,
  ].filter(Boolean).join(" ");
}

/** Why it was refused, and what that means for what was sent. `did`: "sent" or "dropped". `message`: the desktop's own words. */
export function noWords(code: RetroNo, v: RetroView, items: readonly string[], did: "sent" | "dropped", desktop: string, message = ""): string {
  const names = items.map((id) => v.items.find((i) => i.id === id)?.title).filter(some).map((t) => `“${t}”`).join(", "), of = names ? `: ${names}` : "", none = `Nothing was ${did}.`;
  switch (code) {
    case "changed": return `${none} This Retro changed or was replaced since you read it.`;
    case "cards": return `${none} It holds an answer to a request that isn't open any more, or can't be answered from here${of}.`;
    case "undecided": return `${none} An item is marked answered without a clear answer${of}.`;
    case "nothing": return `${none} No item is answered, marked or set aside yet.`;
    case "dismissed": return `${none} This Retro was dropped already.`;
    case "pictures": return `${none} A picture in it can't go as it was added${of}. Remove it on the desktop, or add it again.`;
    case "picture_limit": return `${none} It has more pictures than the Butler's machine sends at once${of}. Remove some on the desktop.`;
    // Its folder, its machine or this phone's say there couldn't be made sure of, before anything was taken in.
    case "place": { const why = plainLine(message).replace(/^nothing was sent:?\s*/i, "").replace(/\.$/, ""); return `${none}${why ? ` ${desktop} says: ${why}.` : ` ${desktop} can't make sure where the Butler works.`} Your answers stay drafts.`; }
    case "submitted": return did === "sent" ? "Nothing was sent now. This Retro had been submitted already, with other answers than these." : "Not dropped. This Retro had been submitted already.";
    case "far": return `${none} This Butler runs on a machine beyond ${desktop}. Do it there.`;
    case "sending": return "It is being sent right now, from an earlier tap or another screen. This tap sent nothing more.";
    case "unfinished": return `${desktop} was interrupted while it sent this Retro. Some of it may have gone out, and it isn't sent again by itself. Look at the tasks and the Butler's chat.`;
    default: return `${desktop} didn't confirm this. It isn't known whether the Retro was ${did}.`;
  }
}
/** A refusal after which it isn't known what went out. */
export const isUnsure = (code: RetroNo): boolean => code === "unknown" || code === "sending" || code === "unfinished";

/** `v` as it was sent, when no receipt came: how far a message got doesn't say whether its pictures are in it. */
export function picturesUnsaid(v: RetroView): string {
  const all = allPictures(v);
  return all ? `Whether ${all === 1 ? "the picture" : `all ${all} pictures`} in it went along isn't said.` : "";
}
/** How it stands after a try that wasn't confirmed. A state alone doesn't say whose answers went. */
export function fateWords(was: RetroName, v: RetroView, unsure: boolean): string {
  const r = v.retro;
  if (!r || r.id !== was.retro) return r ? "Another Retro is the newest one now." : "There is no Retro there now.";
  if (r.state === "submitted") return `It shows as submitted now, which doesn't say from where. ${submittedWords(v)!.text}`;
  if (r.state === "dismissed") return "It shows as dropped now.";
  if (r.exact !== was.exact) return "It is still open, and isn't what you read any more. Look through it again first.";
  // Whether the pictures can go isn't in `exact`.
  const off = whyNoPictures(v);
  return `${unsure ? `It is still open${off ? "" : ", as you read it"}. The first try may yet arrive.` : "It is still open."}${off ? ` ${off}` : ""}`;
}
/** What stands for a task's request in a Retro. `away`: this phone can't answer the Butler's tasks at all. */
export const requestWord = (i: RetroItem, away: boolean): string => (i.answerable === false ? "This stands for a task's request. It isn't open any more, or can't be answered from a Retro here."
  : away ? "This stands for a task's request. Answer it on the desktop." : "This stands for a request that is waiting now. Answer it under Tasks.");
/** The same once its Retro is over: whether it still waits isn't said here. */
export const REQUEST_THEN = "This stood for a task's request. Whether that still waits is on the task.";
/** What became of an item, under its title. Nothing in it is a draft any more once its Retro is over, and an answer to a request says nothing of the request. */
export function itemWord(i: RetroItem, v: RetroView, day: (at: number) => string): string | null {
  if (i.state === "open") return null;
  if (i.state === "answered") return v.retro?.state === "submitted" ? (isRequest(i) ? "Answered in this Retro. Its task shows what came of that" : "Answered in this Retro") : v.retro?.state === "dismissed" ? "Answer not sent" : "Answer kept as a draft";
  return ({ done: "Done", later: i.later_until === "next" ? "Set aside until the next Retro" : Number(i.later_until) ? `Set aside until ${day(Number(i.later_until))}` : "Set aside" } as Record<string, string>)[i.state] ?? i.state;
}
