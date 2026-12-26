/**
 * The pins of one chat on one desktop, and one change of them at a time.
 *
 * The desktop's route (GET and POST message-pins, 89bc66d1) needs full access. It keeps one set of pins
 * per chat, for every device that opens the chat there. A POST says on or off, never "the other one", and
 * compares nothing: a late one undoes a newer choice. So nothing is kept to send later, and a change is:
 *
 *   review   reads who we are there, the message and the pins, and says what would change and where
 *   confirm  a person's yes. The same is read again; anything different is "stale", and nothing is sent.
 *            Then one POST. When its answer is lost, the pins are read once, and it is never sent again.
 *
 * The answer to a GET holds the pinned messages' words and the paths of their files. Both are dropped as
 * it is read, and nothing here is stored or logged. A change is only for a message the chat shows now, on this very
 * desktop: its row is looked for again at each step, and a pin whose message is hidden is left to the desktop. A message is looked at with at most WINDOW events, and
 * the agent's words only in a turn the chat has read whole, since only a whole turn proves them.
 */
import { problemOf, type ChatPage, type DesktopClient, type ErrorBody, type Method, type NodeLink, type Problem, type RefusalWhy, type StoredEvent } from "../node/index.ts";
import { closedFor, contentOf, isReport, keyOf, numbered, ownTurn, PIN_KINDS, placeOf, proofOf, rowPin, standing, unspoilt, type ChatRecord, type Closed, type Pin, type PinKind, type PinRef, type ShownRow, type Unfit } from "./identity.ts";

export type PinProblem =
  | Problem
  /** What was looked at isn't what is there now. Nothing was sent. */
  | { kind: "stale" }
  /** It is as asked already. Nothing was sent. */
  | { kind: "already"; pinned: boolean }
  /** This message, or this chat, can't be changed from here. Nothing was sent. */
  | { kind: "unfit"; why: Unfit | "gone" | "both" | "hidden" }
  | { kind: "closed"; why: Closed }
  /** Something else is on its way. */
  | { kind: "busy" };
export type PinResult<T> = { ok: true; value: T } | { ok: false; problem: PinProblem };

/** What a yes rests on. It names the message without its words. */
export interface PinReview {
  nodeId: string; chatId: string; desktop: string;
  ref: PinRef;
  pinned: boolean;
  /** Its turn's place in the chat, from 1. */
  turn: number; turns: number;
  /** Epoch seconds. */
  at: number | null;
}
/** `read`: the answer was lost, and the pins show the change. unsure: nobody knows, and it was not sent again. */
export type PinOutcome = { state: "done"; read: boolean } | { state: "unsure" };

export interface PinsNow {
  /** none: not read, or no longer ours to see. old: read once, and the last try failed or the app was away. */
  state: "none" | "reading" | "ready" | "old";
  pins: readonly Pin[];
  /** More than MOST: the rest are on the desktop. */
  more: number;
  problem: PinProblem | null;
  /** A change whose answer was lost, until the pins show it or a person looks at it again. */
  doubt: { key: string; pinned: boolean } | null;
  /** The message a person asked to see, by its own name: a row's key can come to mean another one. `n` is new for each time.
   *  `found`: a search led to it, and no pin. `at`: left is when the person took the scroll meanwhile, lost when no try got there. */
  aim: { turn: string; seq: number | null; n: number; found: boolean; at: "going" | "here" | "left" | "lost" } | null;
}
export interface PinBoard {
  readonly nodeId: string; readonly chatId: string;
  get(): PinsNow;
  subscribe(changed: () => void): () => void;
  /** The chat as its screen has it now. Closes the pins when the chat is no longer this phone's to change. */
  show(record: ChatRecord): void;
  /** Once per call. It never asks again by itself. */
  read(): Promise<void>;
  /** `ref`: what the row stood for when it was drawn. When it stands for something else by now, nothing is asked. */
  review(what: { row: ShownRow; ref: PinRef; pinned: boolean } | { pin: Pin; pinned: false }): Promise<PinResult<PinReview>>;
  /** A review is good for one call. */
  confirm(review: PinReview, sure: { confirmed: true }): Promise<PinResult<PinOutcome>>;
  aim(message: (Pick<PinRef, "turn" | "seq"> & { found?: boolean }) | null): void;
  /** What the transcript made of aim `n`. */
  landed(n: number, at: "here" | "lost"): void;
  /** Nothing scrolls to the aim any more. One that is there stays marked. */
  leave(): void;
  /** The app left the screen: reviews from before are stale, and what comes back isn't drawn. */
  suspend(): void;
  /** The pairing ended. */
  close(): void;
}

export const MOST = 200, WINDOW = 200;
/** Past every event: the turns' rows and nothing said in them. */
const ROWS_ONLY = { cursor: 1e12 };
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isId = (s: string): boolean => /^[A-Za-z0-9_-]{1,64}$/.test(s);
const no = (problem: PinProblem): { ok: false; problem: PinProblem } => ({ ok: false, problem });

/** The pins without their words, or null for an answer that can't be one. */
export function readPins(body: unknown): Pin[] | null {
  if (!Array.isArray(body)) return null;
  const pins: Pin[] = [], seen = new Set<string>();
  for (const x of body) {
    if (!isObject(x) || typeof x.turn !== "string" || !x.turn || typeof x.kind !== "string") return null;
    const { turn, seq } = x;
    if (seq !== null && !(typeof seq === "number" && Number.isSafeInteger(seq) && seq >= 0)) return null;
    if ((seq === null) !== (x.kind === "prompt")) return null;
    const pin: Pin = { turn, seq, kind: (PIN_KINDS as readonly string[]).includes(x.kind) ? (x.kind as PinKind) : "other",
      at: typeof x.at === "number" && Number.isFinite(x.at) ? x.at : null, files: Array.isArray(x.attachments) ? x.attachments.length : 0 };
    if (seen.has(keyOf(pin))) return null;
    seen.add(keyOf(pin));
    pins.push(pin);
  }
  return pins;
}

function refusal(status: number, body: unknown, write: boolean): Problem {
  const b = (isObject(body) ? body : {}) as ErrorBody, message = typeof b.error === "string" ? b.error : `HTTP ${status}`;
  if (status === 401) return { kind: "refused", why: (["unpaired", "network", "clock"] as const).find((w) => w === b.why) ?? ("signature" satisfies RefusalWhy), message };
  if (status === 403) return { kind: "access", message };
  if (status === 404) return { kind: "not_found", message };
  if (status === 409) return { kind: "conflict", message };
  if (status >= 400 && status < 500) return { kind: "invalid", message };
  return { kind: write ? "uncertain" : "desktop", message };
}
/** After these nothing read before is ours to show. */
const LOST = new Set(["refused", "access", "not_found", "not_paired", "wrong_machine"]);

interface Target { ref: PinRef; also: number[]; /** Its content as this phone holds it. */ what: string; /** The pin's own time, for one from the list. */ at: number | null }
interface Found { target: Target; turn: number; turns: number; at: number | null; mark: string }

export function createPinBoard({ link, desktop, chatId }: { link: NodeLink; desktop: DesktopClient; chatId: string }): PinBoard {
  const { nodeId } = desktop, listeners = new Set<() => void>(), kept = new WeakMap<PinReview, { era: number; target: Target; mark: string }>();
  const NONE: PinsNow = { state: "none", pins: [], more: 0, problem: null, doubt: null, aim: null };
  let now = NONE, record: ChatRecord | null = null, era = 0, reads = 0, aims = 0, busy = false, closed = false;
  const set = (next: Partial<PinsNow>) => { now = { ...now, ...next }; for (const l of [...listeners]) l(); };
  const shut = (): Closed | null => (closed || !record ? "unread" : closedFor(record));
  /** Nothing of the chat's pins stays, and no answer on its way counts. */
  const drop = (problem: PinProblem | null) => { era++; reads++; set({ ...NONE, problem }); };

  async function ask(method: Method, path: string, body?: unknown): Promise<PinResult<unknown>> {
    let got;
    try { got = await link.request({ nodeId, method, path: `/node/api/${path}`, ...(body === undefined ? {} : { body }) }); } catch (e) { return no(problemOf(e, method === "POST")); }
    return got.status === 200 ? { ok: true, value: got.body } : no(refusal(got.status, got.body, method === "POST"));
  }
  async function list(): Promise<PinResult<Pin[]>> {
    const got = await ask("GET", `message-pins?session=${chatId}`);
    if (!got.ok) return got;
    const pins = readPins(got.value);
    return pins ? { ok: true, value: pins } : no({ kind: "desktop", message: "an answer this app can't read" });
  }
  /** Take in a list that was just read. */
  function take(pins: Pin[]): void {
    const { doubt } = now, shown = doubt && pins.some((p) => keyOf(p) === doubt.key) === doubt.pinned;
    set({ state: "ready", pins: pins.slice(0, MOST), more: Math.max(0, pins.length - MOST), problem: null, doubt: shown ? null : doubt });
  }

  async function read(): Promise<void> {
    const why = shut();
    if (why) { if (now.state !== "none" || now.problem) drop(null); return; }
    if (!record!.online || !isId(chatId)) return;
    const mine = ++reads;
    set({ state: "reading" });
    const got = await list();
    if (mine !== reads || closed) return;
    if (got.ok) take(got.value);
    else if (LOST.has(got.problem.kind)) drop(got.problem);
    else set({ state: now.pins.length || now.more ? "old" : "none", problem: got.problem });
  }

  /** What this phone holds of a message its chat shows now, or why it isn't one to change. */
  function shown(ref: PinRef): { ok: true; what: string } | { ok: false; problem: PinProblem } {
    const place = placeOf(record!, { ...ref, at: null, files: 0 });
    if (place.at !== "here") return no(place.at === "unfit" ? { kind: "unfit", why: place.why } : place.at === "unclear" || place.at === "unread" ? { kind: "stale" } : { kind: "unfit", why: place.at === "gone" ? "gone" : place.at === "older" ? "older" : "hidden" });
    const e = record!.stored.find((x) => x.turn_id === ref.turn && x.seq === ref.seq), t = record!.turns.find((x) => x.id === ref.turn);
    const what = ref.seq === null ? t && JSON.stringify(["prompt", t.prompt]) : e && contentOf(e);
    return what ? { ok: true, what } : no({ kind: "stale" });
  }
  /** The message as the desktop has it now, or why it isn't one to pin. Never more than WINDOW events. */
  async function look(t: Target, pinned: boolean): Promise<PinResult<Found>> {
    const { seq } = t.ref, got = await desktop.chat(chatId, seq === null ? ROWS_ONLY : { cursor: seq, before: seq + WINDOW, tail: WINDOW });
    if (!got.ok) return got;
    const page: ChatPage = got.value, turns = page.turns.filter((x) => x.id === t.ref.turn), turn = turns[0];
    const why = closedFor({ chat: page.session, chatId, level: "admin", received: false });
    if (why) return no({ kind: "closed", why });
    if (numbered(page.session) || !ownTurn(t.ref.turn)) return no({ kind: "unfit", why: "numbered" });
    if (!turn) return no({ kind: "unfit", why: "gone" });
    if (turns.length > 1) return no({ kind: "stale" });
    const here = shown(t.ref);                      // the chat goes on while this asks
    if (!here.ok) return here;
    if (here.what !== t.what) return no({ kind: "stale" });
    const proof = proofOf(record!, t.ref);
    if (proof) return no({ kind: "unfit", why: proof });
    let what: string, at: number | null = turn.started;
    if (seq === null) {
      if (isReport(turn)) return no({ kind: "unfit", why: "report" });
      what = JSON.stringify(["prompt", turn.prompt]);
    }
    else {
      const there = page.events.filter((e) => e.seq === seq), e: StoredEvent | undefined = there[0];
      if (!e) return no({ kind: "unfit", why: "gone" });
      const content = contentOf(e);
      if (there.length > 1 || e.turn_id !== turn.id || e.type !== t.ref.kind || content === null) return no({ kind: "stale" });
      const agent = e.type === "text" || e.type === "result";
      if (agent && turn.status === "running") return no({ kind: "unfit", why: "open" });
      // What came since the chat was read can take the proof back.
      const off = !agent ? standing(turn, [e], 0) : unspoilt(turn, page.events.filter((x) => x.turn_id === turn.id)) ? null : "unproven";
      if (off) return no({ kind: "unfit", why: off });
      what = content;
      at = typeof e.at === "number" ? e.at : null;
    }
    if (t.what !== what) return no({ kind: "stale" });
    const pins = await list();
    if (!pins.ok) return pins;
    const on = pins.value.filter((p) => p.turn === t.ref.turn && (p.seq === seq || (p.seq !== null && t.also.includes(p.seq))));
    if (!on.length === !pinned) { take(pins.value); return no({ kind: "already", pinned }); }
    if (on.length > 1) return no({ kind: "unfit", why: "both" });
    const pin = on[0];
    // The row's words can be pinned under the result that repeats them: then that pin is the one to remove.
    if (pin && pin.seq !== seq) {
      const ref: PinRef = { turn: turn.id, seq: pin.seq, kind: "result" }, copy = shown(ref);
      return copy.ok ? look({ ref, also: [], what: copy.what, at: pin.at }, pinned) : copy;
    }
    if (pin && (pin.kind !== t.ref.kind || (t.at !== null && t.at !== pin.at))) return no({ kind: "stale" });
    return { ok: true, value: { target: t, turn: page.turns.indexOf(turn) + 1, turns: page.turns.length, at, mark: JSON.stringify([t.ref, what, !!pin]) } };
  }
  /** Who we are there, asked now, and the message. */
  async function check(t: Target, pinned: boolean): Promise<PinResult<{ found: Found; name: string }>> {
    const who = await desktop.connect();
    if (!who.ok) return who;
    if (who.value.info.level !== "admin") return no({ kind: "closed", why: "level" });
    const found = await look(t, pinned);
    return found.ok ? { ok: true, value: { found: found.value, name: who.value.info.name } } : found;
  }
  /** One thing at a time. Whatever comes back for an earlier picture of the chat is stale. */
  async function alone<T>(run: (mine: number) => Promise<PinResult<T>>): Promise<PinResult<T>> {
    const why = shut();
    if (why) return no({ kind: "closed", why });
    if (!record!.online) return no({ kind: "unreachable", message: "not connected" });
    if (!isId(chatId)) return no({ kind: "invalid", message: "not a chat id" });
    if (busy) return no({ kind: "busy" });
    busy = true;
    try {
      const got = await run(era);
      if (!got.ok && LOST.has(got.problem.kind)) drop(got.problem);
      return got;
    } finally { busy = false; }
  }

  return {
    nodeId, chatId,
    get: () => now,
    subscribe(l) { listeners.add(l); return () => { listeners.delete(l); }; },
    show(next) {
      if (closed || next.nodeId !== nodeId || next.chatId !== chatId) return; // another desktop can have a chat with this id
      record = next;
      const why = closedFor(next);
      // "unread" is also a chat that is being read again: what was seen stays until it is known.
      if (why && why !== "unread" && (now.state !== "none" || now.aim)) drop(null);
      else if (!next.online && now.state === "ready") set({ state: "old" });
    },
    read,
    review: (what) => alone(async (mine) => {
      let target: Target;
      if ("row" in what) {
        const got = rowPin(record!, what.row);
        if (!got) return no({ kind: "stale" });
        if (!got.ok) return no({ kind: "unfit", why: got.why });
        if (keyOf(got.ref) !== keyOf(what.ref) || got.ref.kind !== what.ref.kind) return no({ kind: "stale" });
        const here = shown(got.ref);
        if (!here.ok) return here;
        target = { ref: got.ref, also: got.also, what: here.what, at: null };
      } else {
        const { kind, turn, seq, at } = what.pin;
        if (kind === "other") return no({ kind: "stale" });
        const ref: PinRef = { turn, seq, kind }, here = shown(ref);
        if (!here.ok) return here;
        target = { ref, also: [], what: here.what, at };
      }
      const got = await check(target, what.pinned);
      if (mine !== era) return no({ kind: "stale" });
      if (!got.ok) return got;
      const { found, name } = got.value;
      const review: PinReview = { nodeId, chatId, desktop: name, ref: found.target.ref, pinned: what.pinned, turn: found.turn, turns: found.turns, at: found.at };
      kept.set(review, { era: mine, target: found.target, mark: found.mark });
      if (now.doubt?.key === keyOf(review.ref)) set({ doubt: null }); // looked at anew
      return { ok: true, value: review };
    }),
    confirm: (review, sure) => alone<PinOutcome>(async (mine) => {
      const had = kept.get(review);
      kept.delete(review);
      if (!had || had.era !== mine || sure.confirmed !== true) return no({ kind: "stale" });
      const again = await check(had.target, review.pinned);
      if (mine !== era) return no({ kind: "stale" });
      if (!again.ok) return again;
      if (again.value.found.mark !== had.mark) return no({ kind: "stale" });
      const { turn, seq } = review.ref;
      const got = await ask("POST", "message-pins", { session_id: chatId, turn, seq, pinned: review.pinned });
      const lost = got.ok ? !isObject(got.value) || got.value.ok !== true : got.problem.kind === "uncertain";
      if (!got.ok && !lost) return got;
      if (lost) set({ doubt: { key: keyOf(review.ref), pinned: review.pinned } });
      if (mine !== era) return { ok: true, value: lost ? { state: "unsure" } : { state: "done", read: false } };
      reads++;                                        // a list asked for before this change may miss it
      const pins = await list();
      if (mine !== era) return { ok: true, value: lost ? { state: "unsure" } : { state: "done", read: false } };
      if (pins.ok) take(pins.value);
      else if (LOST.has(pins.problem.kind)) drop(pins.problem);
      else set({ state: "old", problem: pins.problem });
      return { ok: true, value: !lost ? { state: "done", read: false } : pins.ok && pins.value.some((p) => keyOf(p) === keyOf(review.ref)) === review.pinned ? { state: "done", read: true } : { state: "unsure" } };
    }),
    aim(m) { set({ aim: m === null ? null : { turn: m.turn, seq: m.seq, n: ++aims, found: m.found === true, at: "going" } }); },
    landed(n, at) { if (now.aim?.n === n && now.aim.at === "going") set({ aim: { ...now.aim, at } }); },
    leave() { if (now.aim?.at === "going") set({ aim: { ...now.aim, at: "left" } }); },
    suspend() { era++; reads++; if (now.state !== "none" || now.aim) set({ state: now.state === "none" || (now.state === "reading" && !now.pins.length) ? "none" : "old", aim: null }); },
    close() { drop(null); closed = true; record = null; listeners.clear(); },
  };
}

export interface PinBoards {
  /** The same one for the same chat while something holds it. Let go of it with `release`. */
  hold(nodeId: string, chatId: string): PinBoard;
  release(board: PinBoard): void;
  /** Every board, or one desktop's: the app left the screen, or that desktop doesn't answer for itself any more. */
  suspend(nodeId?: string): void;
  /** One desktop's, or all with null: with every unpairing, and before a new pairing is used. */
  forget(nodeId: string | null): void;
}
/** An id means nothing without its desktop, so a board is found by both. */
export function createPinBoards(o: { link: NodeLink; desktop(nodeId: string): DesktopClient }): PinBoards {
  const open = new Map<string, { board: PinBoard; users: number }>(), at = (nodeId: string, chatId: string) => `${nodeId}/${chatId}`;
  return {
    hold(nodeId, chatId) {
      const key = at(nodeId, chatId);
      let x = open.get(key);
      if (!x) open.set(key, x = { board: createPinBoard({ link: o.link, desktop: o.desktop(nodeId), chatId }), users: 0 });
      x.users++;
      return x.board;
    },
    release(board) {
      const key = at(board.nodeId, board.chatId), x = open.get(key);
      if (x?.board === board && --x.users <= 0) { open.delete(key); board.close(); }
    },
    suspend(nodeId) { for (const x of open.values()) if (nodeId === undefined || x.board.nodeId === nodeId) x.board.suspend(); },
    forget(nodeId) { for (const [key, x] of [...open]) if (nodeId === null || x.board.nodeId === nodeId) { open.delete(key); x.board.close(); } },
  };
}
