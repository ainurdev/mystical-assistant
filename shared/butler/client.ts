/**
 * The Butler routes, over the app's one signed NodeLink. Each call is one request, once.
 *
 * What isn't here, on purpose, because the route can't say what the person was looking at
 * (UNSUPPORTED has the words for a screen):
 *  - butler/respond names a task and a request, not the turn. A request id comes back in
 *    later turns, so a late Allow could approve another command. The desk answers through
 *    run/<turn>/respond, which names both.
 *  - butler/task names no attempt: a late one ends whatever runs by then. butler/attempt names it, on its own route
 *    that an older desktop doesn't have, and is the only way here.
 *  - butler/tell turns into the answer of whatever question the task asks by then.
 *  - butler/clear hides whatever has finished by then, and names no task.
 *  - butler/retro/submit and dismiss act on the Retro that is open by then. butler/retro/send and
 *    /drop name the very one, and are the only way here (retro.ts).
 *  - butler/locks overwrites a limit and takes no version. butler/add has no key.
 *
 * shortcut: `refusal` repeats the unexported one in shared/node/client.ts. Export that and
 * drop this when shared/node is next touched.
 */
import { problemOf, type ErrorBody, type Method, type NodeLink, type Problem } from "../node/index.ts";
import { deliveryOf, RETRO_NO, type RetroName, type RetroNo, type RetroReceipt } from "./retro.ts";
import { asBoard, isObject, isStub, type Board, type FollowUps, type Overlap, type Pin, type Recs, type RetroDraft, type RetroItem, type RetroScope, type RetroView, type UpdateMode, type Updates } from "./wire.ts";

export type ButlerProblem =
  | Problem
  /** Trying again won't help by itself. butler_offline: the Butler lives on a third machine, which doesn't answer.
   *  not_started: it has nothing there before its first message. */
  | { kind: "unavailable"; why: "desktop" | "experimental_off" | "not_butler" | "butler_offline" | "not_started"; message: string }
  /** A Retro that wasn't sent or dropped as asked. `items`: the ones it is about. */
  | { kind: "retro"; code: RetroNo; items: string[]; message: string }
  /** That attempt isn't there any more, or isn't one this can be done to. Nothing was changed. */
  | { kind: "stale"; message: string };
export type ButlerResult<T> = { ok: true; value: T } | { ok: false; problem: ButlerProblem };

/** What the phone leaves to the desktop, in words for the person. */
export const UNSUPPORTED = {
  wholeBrief: "The rest isn't on this phone. The desktop has all of it.",
  tell: "To message a task, open its chat. Sent from the board, your words could answer a question you haven't seen.",
  tellLater: "This task has no chat to message yet. It gets one once it starts.",
  clear: "Clear finished tasks on the desktop. From here it could also hide one that has just finished.",
  submitRetro: "Your answers are kept on the desktop as a draft, and nothing is sent. Send or drop the Retro there.",
  limits: "Ask the Butler to change a limit, in its chat.",
  attempt: "To mark it done, cancel it or run it again, use the desktop. This board doesn't say which attempt it shows, so from here that could hit a newer one. It takes a newer Mystical where the Butler runs.",
  answerTask: "This request can't be answered from here. Answer it on the desktop.",
  designs: "Open designs on the desktop.",
  add: "To hand over new work, write to the Butler in its chat.",
} as const;

/** For a request the board still lists while its turn isn't on this desktop. Never for one that is over. */
export const answerThere = (seq: number, desktop: string): string => `#${seq} still waits for an answer, but this phone can't give it: its turn runs on another machine. Answer it on ${desktop}'s own board.`;

export interface FollowSave { source: string; title: string; owes: "you" | "agent" }

export interface ButlerClient {
  readonly nodeId: string;
  /** Needs admin. */
  pins(): Promise<ButlerResult<Pin[]>>;
  board(butler: string): Promise<ButlerResult<Board>>;
  updates(butler: string, at?: { mode?: UpdateMode; query?: string; before?: number }): Promise<ButlerResult<Updates>>;
  recs(butler: string): Promise<ButlerResult<Recs>>;
  /** Only where this phone may read the chat itself: its own, or at admin. */
  followups(butler: string, skip?: number): Promise<ButlerResult<FollowUps>>;
  /** As followups. */
  overlap(butler: string): Promise<ButlerResult<Overlap>>;
  /** The open Retro or else the last one; with `id` that very one, which may no longer be either. */
  retro(butler: string, id?: string): Promise<ButlerResult<RetroView>>;

  /** That one attempt of that task, as the board gave both, or nothing. `still`: asked last thing before it leaves. */
  setTask(butler: string, task: string, attempt: string, state: "done" | "cancelled" | "queued", still?: () => boolean): Promise<ButlerResult<Board>>;
  /** At most 24 at once. It only adds, so nothing is unread by it. */
  markRead(butler: string, ids: number[]): Promise<ButlerResult<unknown>>;
  /** Each becomes one task, however often it is sent. */
  startRecs(butler: string, ids: string[]): Promise<ButlerResult<Recs>>;
  dismissRec(butler: string, id: string, on: boolean): Promise<ButlerResult<Recs>>;
  /** `rev`: the note_rev it was written over. "conflict" when that has moved on. */
  noteRec(butler: string, id: string, note: string, rev: number): Promise<ButlerResult<Recs>>;
  saveFollowUp(butler: string, save: FollowSave): Promise<ButlerResult<{ id: string; added: boolean }>>;
  resolveFollowUp(butler: string, id: string, result: string): Promise<ButlerResult<unknown>>;
  /** Null: no date. */
  deferFollowUp(butler: string, id: string, until: number | null): Promise<ButlerResult<unknown>>;
  reopenFollowUp(butler: string, id: string): Promise<ButlerResult<unknown>>;
  startRetro(butler: string, scope: RetroScope): Promise<ButlerResult<RetroView>>;
  stopRetro(butler: string, retro: string): Promise<ButlerResult<RetroView>>;
  draftRetro(butler: string, item: string, draft: RetroDraft): Promise<ButlerResult<RetroItem>>;
  /** Once, and only that very Retro. `still`: asked right before it leaves. */
  sendRetro(butler: string, name: RetroName, still?: () => boolean): Promise<ButlerResult<RetroReceipt>>;
  dropRetro(butler: string, name: RetroName, still?: () => boolean): Promise<ButlerResult<{ again: boolean }>>;
  setPinned(butler: string, on: boolean): Promise<ButlerResult<unknown>>;
}

const isId = (s: string): boolean => /^[A-Za-z0-9_-]{1,64}$/.test(s);
const word = (s: string): string => encodeURIComponent([...s].map((c) => (/^[\ud800-\udfff]$/.test(c) ? "�" : c)).join(""));
const bad = (message: string): { ok: false; problem: ButlerProblem } => ({ ok: false, problem: { kind: "invalid", message } });

function refusal(status: number, body: unknown, write: boolean, denied404: boolean): ButlerProblem {
  const b = (isObject(body) ? body : {}) as ErrorBody & { offline?: unknown; old_node?: unknown };
  const message = b.error || `HTTP ${status}`;
  const off = (why: "desktop" | "experimental_off" | "not_butler" | "butler_offline"): ButlerProblem => ({ kind: "unavailable", why, message });
  if (status === 401) return { kind: "refused", why: (["unpaired", "network", "clock"] as const).find((w) => w === b.why) ?? "signature", message };
  if (status === 403) return { kind: "access", message };
  // A desktop says this of a write that this phone may not do, or not any more. One that lacks the route says it too.
  if (status === 404) return denied404 || (write && /^not found$/i.test(message)) || /^no such (chat|butler)/i.test(message) ? { kind: "not_found", message } : off("desktop");
  if (status === 409) return /experimental/i.test(message) ? off("experimental_off") : b.old_node === true ? off("desktop") : { kind: "conflict", message };
  if (status === 400 && /isn't a butler/i.test(message)) return off("not_butler");
  if (status >= 400 && status < 500) return { kind: "invalid", message };
  // A desktop that passes a write on to the Butler's own machine answers 503 also when only the reply was lost.
  if (write) return { kind: "uncertain", message };
  return status === 503 && b.offline === true ? off("butler_offline") : { kind: "desktop", message };
}

/** What butler/retro/send and /drop say when they refuse. Another machine's refusal comes without its reason, and of a 409 that could be any of them. */
function retroNo(status: number, body: unknown): ButlerProblem | null {
  const b = (isObject(body) ? body : {}) as { error?: unknown; code?: unknown; items?: unknown; old_node?: unknown }, message = typeof b.error === "string" ? b.error : `HTTP ${status}`;
  const code = RETRO_NO.find((c) => c === b.code);
  if (code && status >= 400 && status < 500) return { kind: "retro", code, items: Array.isArray(b.items) ? b.items.filter((i): i is string => typeof i === "string") : [], message };
  return status === 409 && b.old_node !== true && !/experimental/i.test(message) ? { kind: "retro", code: "unknown", items: [], message } : null;
}

/**
 * What butler/attempt says when it refuses, where that differs from the rest. Any 409 of it changed nothing. With a `node`, the
 * machine that the Butler lives on turned this desktop down, which says nothing of this phone's own pairing or access.
 */
function attemptNo(status: number, body: unknown): ButlerProblem | null {
  const b = (isObject(body) ? body : {}) as { error?: unknown; node?: unknown; old_node?: unknown }, message = typeof b.error === "string" ? b.error : `HTTP ${status}`;
  if (status === 409) return b.old_node === true || /experimental/i.test(message) ? null : { kind: "stale", message };
  if (status < 400 || status >= 500 || status === 400 || typeof b.node !== "string" || !b.node) return null;
  if (status === 404) return /^no such route/i.test(message) ? { kind: "invalid", message: "The Butler's own machine needs a newer Mystical for this" } : null;
  return { kind: "invalid", message: "The Butler's own machine turned this desktop down. Look there, under Settings, Nodes" };
}

const whole = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 0;
/** What a receipt says of the pictures, or null when that can't be read. */
function sentPictures(p: unknown): RetroReceipt["pictures"] {
  return isObject(p) && whole(p.saved) && (p.sent === null || whole(p.sent)) && isObject(p.items) && Object.values(p.items).every(whole)
    ? { saved: p.saved, sent: p.sent, items: p.items as Record<string, number> } : null;
}

export function createButlerClient(link: NodeLink, nodeId: string): ButlerClient {
  async function ask<T>(method: Method, sub: string, read: (b: Record<string, unknown>) => T | null, body?: unknown, denied404 = false, no?: (status: number, body: unknown) => ButlerProblem | null): Promise<ButlerResult<T>> {
    const write = method === "POST";
    let got;
    try {
      got = await link.request({ nodeId, method, path: `/node/api/${sub}`, ...(body === undefined ? {} : { body }) });
    } catch (e) {
      return { ok: false, problem: problemOf(e, write) };
    }
    if (got.status !== 200) return { ok: false, problem: no?.(got.status, got.body) ?? refusal(got.status, got.body, write, denied404) };
    if (isObject(got.body) && got.body.butler === null) return { ok: false, problem: { kind: "unavailable", why: "not_butler", message: "This chat isn't a Butler." } };
    const value = isObject(got.body) ? read(got.body) : null;
    // Asked for a part of a Butler that hasn't begun, the desktop answers with its empty board.
    if (value === null && isObject(got.body) && isStub(got.body)) return { ok: false, problem: { kind: "unavailable", why: "not_started", message: typeof got.body.note === "string" ? got.body.note : "" } };
    return value === null ? { ok: false, problem: { kind: write ? "uncertain" : "desktop", message: "an answer this app can't read" } } : { ok: true, value };
  }
  const as = <T>(...lists: string[]) => (b: Record<string, unknown>): T | null => (lists.every((k) => Array.isArray(b[k])) ? (b as T) : null);
  const board = (b: Record<string, unknown>) => asBoard(b);
  const yes = (b: Record<string, unknown>) => (b.ok === true ? b : null);
  const got = (butler: string, sub: string, more = "") => `${sub}?session=${butler}${more}`;
  /** One write. An id that isn't one is stopped here: the path and the body carry it as it is. */
  const post = async <T>(butler: string, sub: string, read: (b: Record<string, unknown>) => T | null, body: object, ...ids: string[]): Promise<ButlerResult<T>> =>
    ([butler, ...ids].every(isId) ? ask("POST", `butler/${sub}`, read, { session_id: butler, ...body }) : bad("not an id"));
  const get = async <T>(butler: string, sub: string, read: (b: Record<string, unknown>) => T | null, more = "", denied404 = false): Promise<ButlerResult<T>> =>
    (isId(butler) ? ask("GET", got(butler, sub, more), read, undefined, denied404) : bad("not a chat id"));

  const end = async <T>(butler: string, sub: "retro/send" | "retro/drop", n: RetroName, still: (() => boolean) | undefined, read: (b: Record<string, unknown>) => T | null): Promise<ButlerResult<T>> => {
    if (![butler, n.butler, n.retro, n.exact].every(isId)) return bad("not a Retro this phone can name");
    if (still?.() === false) return bad("This was left before it could go.");
    return ask("POST", `butler/${sub}`, (b) => (b.ok === true && b.retro === n.retro ? read(b) : null), { session_id: butler, butler: n.butler, retro: n.retro, exact: n.exact }, true, retroNo);
  };

  return {
    nodeId,
    async pins() {
      const r = await ask<{ butlers: Pin[] }>("GET", "butlers", as("butlers"));
      return r.ok ? { ok: true, value: r.value.butlers.filter((p) => isObject(p) && typeof p.id === "string") } : r;
    },
    board: (b) => get(b, "butler", board),
    updates: (b, { mode = "", query = "", before = 0 } = {}) =>
      get<Updates>(b, "butler/updates", as("items"), `&mode=${mode}&query=${word(query.trim().slice(0, 200))}&before=${Math.max(0, Math.trunc(before))}`),
    recs: (b) => get<Recs>(b, "butler/recs", as("cards")),
    followups: (b, skip = 0) => get<FollowUps>(b, "butler/followups", as("items"), `&skip=${skip}`, true),
    overlap: (b) => get<Overlap>(b, "butler/overlap", as("pairs", "unchecked"), "", true),
    retro: async (b, id) => (id === undefined || isId(id) ? get<RetroView>(b, "butler/retro", as("items"), id === undefined ? "" : `&retro=${id}`) : bad("not a Retro this phone can name")),

    async setTask(b, task, attempt, state, still) {
      if (![b, task].every(isId) || typeof attempt !== "string" || !attempt) return bad("not an attempt this phone can name");
      if (still?.() === false) return bad("This was left before it could go.");
      return ask("POST", "butler/attempt", board, { session_id: b, task, attempt, state }, false, attemptNo);
    },
    markRead: async (b, ids) => (ids.length && ids.length <= 24 && ids.every((i) => Number.isSafeInteger(i) && i > 0) ? post(b, "read", yes, { ids }) : bad("1 to 24 updates")),
    startRecs: async (b, ids) => (ids.length ? post<Recs>(b, "recs/start", as("cards"), { ids }, ...ids) : bad("nothing picked")),
    dismissRec: (b, id, on) => post<Recs>(b, "recs/dismiss", as("cards"), { id, on }, id),
    noteRec: (b, id, note, rev) => post<Recs>(b, "recs/note", as("cards"), { id, text: note, rev }, id),
    saveFollowUp: (b, s) => post(b, "followup/save", (r) => (typeof r.id === "string" ? { id: r.id, added: r.added === true } : null), s),
    // A follow-up's own id can hold a colon ("retro:…"), and only ever travels in the body.
    resolveFollowUp: async (b, id, result) => (result.trim() ? post(b, "followup/resolve", (r) => r, { id, result: result.trim() }) : bad("say how it ended")),
    deferFollowUp: (b, id, until) => post(b, "followup/defer", (r) => r, { id, until }),
    reopenFollowUp: (b, id) => post(b, "followup/reopen", (r) => r, { id }),
    startRetro: (b, scope) => post<RetroView>(b, "retro/start", as("items"), { scope }),
    stopRetro: (b, retro) => post<RetroView>(b, "retro/stop", as("items"), { retro }, retro),
    draftRetro: (b, item, d) => post<RetroItem>(b, "retro/item", (r) => (typeof r.id === "string" ? (r as unknown as RetroItem) : null),
      "later" in d ? { item, later_until: d.later } : { item, ...d }, item),
    sendRetro: (b, n, still) => end(b, "retro/send", n, still, (r) => (typeof r.told === "boolean" && Array.isArray(r.missed) ? { again: r.again === true, told: r.told, missed: r.missed.map(String), ...("unsure" in r ? { unsure: Array.isArray(r.unsure) && r.unsure.every((x) => typeof x === "string") ? r.unsure : null } : {}), outcome: "outcome" in r ? String(r.outcome) : null, ...("pictures" in r ? { pictures: sentPictures(r.pictures) } : {}), ...("delivery" in r ? { delivery: deliveryOf(r.delivery) } : {}) } : null)),
    dropRetro: (b, n, still) => end(b, "retro/drop", n, still, (r) => ({ again: r.again === true })),
    setPinned: (b, on) => post(b, "pin", (r) => r, { on }),
  };
}
