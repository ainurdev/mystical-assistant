/**
 * One open Butler: what its board shows, and what a tap on it does.
 *
 * It holds the rules, so no screen has to:
 *  - A tap names what the person was looking at. Right before a write leaves, the desktop
 *    is asked again who it is and what this phone may do there, and the thing itself is
 *    read again. If it isn't the same, nothing is sent and the new state is shown.
 *  - A write leaves once. When its answer is lost this file only reads, says what it found
 *    or that it isn't known, and waits for a new tap.
 *  - Before anything of a Butler is read, each time, the desktop says who it is, this
 *    phone's level and whose chat it is. When that no longer allows it, what was read goes.
 *  - Leaving the screen drops all of it, open cards first, and stops a write that hasn't
 *    left. Coming back reads everything anew and sends nothing.
 *  - A card is answered on its own turn (run/<turn>/respond), never by task and request, and
 *    only while that is the newest turn of the chat the task still runs in, set as it was.
 *  - What was typed or picked on a card that didn't get through is kept here, in memory, for that
 *    same request and no other, and is only ever put back into its fields (`Kept`).
 *
 * What stays open: the board's own writes name a task, a recommendation or a follow-up and
 * take no version, so something changed at the desktop between the last read and the write,
 * a few milliseconds, isn't seen. For a card there is no such gap: its turn is in the path.
 *
 * `gen` numbers the current picture. Whatever comes back for an older one is thrown away.
 */
import { explanationOf, isCard, refuseAllow, refuseAnswer, refuseText, refuseWords, sameAsk, sayNoted } from "../cardDetails/index.ts";
import { checkCard, placeOfTurn, sameCard, type Card, type CardRef, type Desktop, type DesktopClient, type Place, type QuestionAnswer, type Ran, type Result } from "../node/index.ts";
import { actElsewhere, butlerAccess, mayStart, mayTask, NO_ACCESS, type ButlerAccess } from "./access.ts";
import { finished, sourceKey } from "./board.ts";
import { copiedButler, storedButler } from "./pins.ts";
import { answerThere, UNSUPPORTED, type ButlerClient, type ButlerProblem, type ButlerResult } from "./client.ts";
import { deliveryOf, fateWords, isOpen, isRequest, isUnsure, itemLook, lacks, laterOf, looksOf, nameOf, noWords, outcomeOf, picturesUnsaid, receiptWords, reviewOf, unsettled, whyNotSend, type RetroOutcome, type RetroReceipt } from "./retro.ts";
import type { Board, BoardCard, FollowUp, FollowUps, Overlap, Rec, Recs, RetroDraft, RetroItem, RetroScope, RetroView, Task, Update, UpdateMode, Updates } from "./wire.ts";
import { sayTrouble } from "./words.ts";

export interface Clock { now(): number; sleep(ms: number): Promise<void> }
export type TaskAct = "done" | "cancelled" | "queued";

/** What the person typed with a Deny, and what they picked and typed for each question. */
export interface Draft { say: string; picks: { labels: string[]; notes: string }[] }
/** A request being looked at, whole, as its turn lists it. */
export interface OpenCard {
  /** New each time it is shown anew: its buttons must start over with it. */
  key: string;
  task: { id: string; seq: number; title: string; session: string };
  /** What its chat was set to when this was read. An Allow under another mode or profile is another decision. */
  under: string;
  /** Where the turn that asks went, by its own row. Its name is the board's as last read, and only for that very machine. */
  place: Place;
  ref: CardRef;
  state: "open" | "sending" | "checking";
  /** An answer to this very request left this phone before, and nobody knows what became of it. */
  note?: string;
}
export interface Part<T> { value?: T; loading: boolean; problem: ButlerProblem | null }
export interface Notice { tone: "plain" | "warn"; text: string }
export interface DeskSnapshot {
  nodeId: string;
  chatId: string;
  /** opening: nothing is known yet. offline: what is shown is the last that was read. away: the app is in the background. */
  link: "opening" | "online" | "offline" | "away";
  problem: ButlerProblem | null;
  desktop: Desktop | null;
  access: ButlerAccess;
  /**
   * The mode set on the Butler's chat itself, which the tasks it starts take over. Null: not
   * known, as when a profile or the desktop's fallback decides. Say so, never assume one.
   */
  mode: string | null;
  board: Board | null;
  /** This desktop only passes the Butler on: it and its tasks' chats are on another machine. So no request of theirs has a turn here to answer. */
  elsewhere: boolean;
  /** The machine this chat's turns run on, by its own row. Null: this desktop, or it isn't known. */
  runsOn: string | null;
  /** When `board` was read, epoch seconds on this phone. */
  readAt: number | null;
  card: OpenCard | null;
  /** The action under way, or null. One at a time. */
  busy: string | null;
  notice: Notice | null;
  updates: Part<Updates> & { mode: UpdateMode; query: string };
  recs: Part<Recs>;
  followups: Part<FollowUps>;
  overlap: Part<Overlap>;
  retro: Part<RetroView>;
}
export type PartName = "updates" | "recs" | "followups" | "overlap" | "retro";

export type Cut = "left" | "access";
export interface ButlerDesk {
  readonly nodeId: string;
  readonly chatId: string;
  getSnapshot(): DeskSnapshot;
  subscribe(changed: () => void): () => void;
  /** Who we are there, then the board. On opening, and on "Try again". */
  open(): Promise<void>;
  /** Keeps the board fresh while a screen shows it. Returns the way to stop. */
  watch(everyMs?: number): () => void;
  /** The app left the screen, or with "access" this phone's access there was lowered or ended. What it says of a write then depends on which. */
  suspend(cut?: Cut): void;
  /** Reads one part. A screen calls it when it shows that part. */
  load(part: PartName): Promise<void>;
  findUpdates(mode: UpdateMode, query: string): Promise<void>;
  olderUpdates(): Promise<void>;
  /** The page of resolved follow-ups after the first `skip`: FollowUps.more, or 0 for the newest. */
  pageFollowUps(skip: number): Promise<void>;
  dismissNotice(): void;

  /** Reads a request whole from its turn. Only then can it be answered. */
  openCard(task: Task, card: BoardCard): Promise<void>;
  /** The person put it away, and what they typed with it. */
  closeCard(): void;
  /** What is typed on the card shown under `key`, so that it is there again when the same request is read again. It sends nothing. */
  keepDraft(key: string, draft: Draft): void;
  /** What was typed on this very request before, or null. Only for the card that is on screen. */
  draftOf(key: string): Draft | null;
  /** One tap on the card shown under `key`. No "for this turn" or "in this chat" from the board. */
  answerPermission(key: string, choice: "allow" | "deny", say?: string): Promise<boolean>;
  answerQuestion(key: string, answers: QuestionAnswer[]): Promise<boolean>;
  /** `seen`: the row as the person had it before them when they first tapped. It acts on that attempt of the task or on none. */
  setTask(seen: Task, to: TaskAct): Promise<boolean>;
  markRead(seen: Update[]): Promise<boolean>;
  startRecs(seen: Rec[]): Promise<boolean>;
  dismissRec(seen: Rec, on: boolean): Promise<boolean>;
  noteRec(seen: Rec, note: string): Promise<boolean>;
  saveFollowUp(seen: Update, title: string, owes: "you" | "agent"): Promise<boolean>;
  resolveFollowUp(seen: FollowUp, result: string): Promise<boolean>;
  deferFollowUp(seen: FollowUp, until: number | null): Promise<boolean>;
  reopenFollowUp(seen: FollowUp): Promise<boolean>;
  startRetro(scope: RetroScope): Promise<boolean>;
  stopRetro(retroId: string): Promise<boolean>;
  draftRetro(seen: RetroItem, draft: RetroDraft): Promise<boolean>;
  /**
   * The Retro on screen, all of it as `seen`, to its Butler. Never one that would answer a task's request (retro.ts). True only when the
   * desktop reports that all of it was handed to the Butler, which it seldom can right away: the notice says how it stands, and follows what is read later.
   */
  sendRetro(seen: RetroView): Promise<boolean>;
  /** Closes that Retro without sending any of it. */
  dropRetro(seen: RetroView): Promise<boolean>;
  setPinned(on: boolean): Promise<boolean>;
}

export interface DeskDeps {
  desktop: DesktopClient;
  butler: ButlerClient;
  deviceId: string;
  chatId: string;
  /** This phone remembers making this chat. At "run" only then is the desktop asked whether that is so; its answer decides, not this. */
  madeHere?: () => boolean;
  clock: Clock;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const cardId = (t: Pick<Task, "id" | "session">, c: Pick<BoardCard, "job_id" | "request_id">): string => [t.id, t.session, c.job_id, c.request_id].join("/");
/** What the board shows of a card. Its `input` is cut there, so the whole one is compared on the turn. */
const shows = (c: Card) => [c.request_id, c.kind, c.tool_name ?? null, c.summary ?? null, c.questions ?? null, c.cmd?.digest ?? null, c.at ?? null];
/** What must not have changed under a tap on an attempt of a task. A cancel stands whatever that attempt does meanwhile, also when it begins, as long as it isn't over. */
const taskStamp = (t: Task, to: TaskAct) => [t.id, t.seq, t.title, t.attempt, ...(to === "cancelled" ? [] : [t.session, t.state, t.live, t.updated, t.cards.map((c) => cardId(t, c))])];
/** Whether that can be done to an attempt that stands so. */
const fits = (t: Task, to: TaskAct): boolean => (to === "queued" ? t.state === "failed" || t.state === "cancelled" : !finished(t));
const recStamp = (r: Rec) => [r.id, r.title, r.brief, r.why, r.flow, r.project, r.node_name, r.after, r.state, r.note, r.note_rev];
const followStamp = (f: FollowUp) => [f.id, f.kind, f.owes, f.state, f.title, f.until, f.at, f.result, f.asks.length];
const retroStamp = (i: RetroItem) => [itemLook(i), i.updated];
/** Whether the desktop has kept that draft as it was given. */
const keptSo = (i: RetroItem | undefined, d: RetroDraft): boolean => !!i && ("later" in d ? i.state === "later" && (i.later_until === undefined || String(i.later_until) === String(d.later) || Number(i.later_until) === d.later)
  : same([i.state, i.picks, i.none, i.reply], [d.state, d.picks, d.none, d.reply]));
const recsIn = (r: Recs): Rec[] => r.cards.flatMap((c) => c.rows);
/** The machine in a chat page's `node`: JSON text whose id is "" for a chat that came back. */
function machineOf(node: string | null | undefined): string | null {
  try { const id = (JSON.parse(node || "null") as { id?: unknown } | null)?.id; return typeof id === "string" && id ? id : null; } catch { return null; }
}
/** Past every event: a turn's cards without its transcript. */
const NO_EVENTS = 1_000_000_000;
const MOVED = "no longer says the same about the machine it is for. Read it again.";
const CHANGED = "It changed before this left, so nothing was sent. This is how it stands now.";
const OTHER_MODE = "The Butler's permission mode changed since you read this, and a new task takes it over. Nothing was sent.";
/** An answer that failed so may have arrived all the same. A conflict too: for a turn that runs on another machine the desktop says "no such request" also when only its connection to there broke. */
const unsure = (p: ButlerProblem): boolean => p.kind === "uncertain" || p.kind === "conflict";
/** Refused for who asks, or for what the chat is now. */
const turnedDown = (p: ButlerProblem): boolean => p.kind === "not_found" || p.kind === "access" || (p.kind === "unavailable" && p.why === "not_butler");
/** An answer after which what was read isn't this phone's to see any more. */
const shuts = (p: ButlerProblem): boolean => ["access", "not_found", "refused", "wrong_machine", "not_paired"].includes(p.kind) || (p.kind === "unavailable" && p.why !== "butler_offline");
/** This phone, or the machine that answers, isn't the paired one: that is so for all of the Butler, whatever was asked for. */
const unpairs = (p: ButlerProblem): boolean => p.kind === "refused" || p.kind === "wrong_machine" || p.kind === "not_paired";
const LOST: ButlerProblem = { kind: "access", message: "this phone may not read that chat" };
const stands = (got: { ok: boolean }): string => (got.ok ? "This is how it stands now." : "How it stands couldn't be read now.");
const MAY_ARRIVE = "An earlier answer to this left this phone and may still arrive. Nothing is sent again by itself.";
/** One request that was on screen: whose words these are. `sent`: an answer to it left, and its fate isn't known. */
interface Kept { task: OpenCard["task"]; ref: CardRef; draft: Draft | null; sent: boolean }
const lostWords = (what: string): string => `No answer came back. It isn't known whether this arrived: ${what}.`;
/** The notice of a Retro that was sent, or may have been: see `trail`. */
interface Trail { id: string; text: string; n: number; more: boolean | "apart"; left: string | null; words(v: RetroView): Notice & { more: boolean | "apart" } }
/** Waiting and under way are as they should be, and aren't success either. */
const receiptTone = (seen: RetroView, r: RetroReceipt, at: RetroOutcome): Notice["tone"] => (at === "failed" || at === "unsure" || at === "mismatch" || lacks(seen, r) ? "warn" : "plain");
const DID: Record<TaskAct, string> = { done: "marked done", cancelled: "cancelled", queued: "queued to run again" };

export function createButlerDesk({ desktop: d, butler, deviceId, chatId, madeHere, clock }: DeskDeps): ButlerDesk {
  const part = { loading: false, problem: null };
  let now: DeskSnapshot = {
    nodeId: d.nodeId, chatId, link: "opening", problem: null, desktop: null, access: NO_ACCESS, mode: null, board: null, elsewhere: false, runsOn: null, readAt: null, card: null, busy: null, notice: null,
    updates: { ...part, mode: "", query: "" }, recs: part, followups: part, overlap: part, retro: part,
  };
  const heard = new Set<() => void>();
  let gen = 0, reads = 0, adopted = 0, shown = 0;
  /** How often it was confirmed that this phone may not see the Butler. An answer asked for before the last time brings nothing back. */
  let losses = 0;
  let kept: Kept[] = [];
  /** The chat's row, as the desktop gave it on this level. */
  let origin: { origin?: string | null } | null = null, level: string | null = null;
  /** Whether the Butler runs on a third machine, null while that can't be read ("run"), and the id it has there. */
  let elsewhere: boolean | null = null, boardId: string | null = null;
  /** Whether the chat's own row says it is a Butler. Null: this phone may not read that row ("run"), so only a board of its own says it. */
  let isButler: boolean | null = null;
  /** Whether that row is a copy the desktop marked as a Butler's. */
  let copied = false;
  /** Rows asked for, and the newest that was taken: one that comes in late says nothing about now. */
  let rowsAsked = 0, rowTaken = 0;
  /** The same for the Retro: how far its message got only means something as of the newest read. */
  let retrosAsked = 0, retroTaken = 0;
  /**
   * The sent Retro that the notice on screen tells of, by its receipt or, when that was lost, by the reads since. `words`: what the
   * notice says after a read of it, and whether to look again: "apart" only while it isn't the one on screen, whose drafts stay as they are.
   * `n`: the read it is from. `left`: what may still be said once this phone can't read it any more.
   */
  let trail: Trail | null = null;
  /** A write that may be out. What to say if the app leaves before its answer. */
  /** What is said of the write now going on if it is cut off: it had not left, or it had. `doubt`: that, once it was. */
  let unsent: ((cut: Cut) => string) | null = null, out: ((cut: Cut) => string) | null = null, doubt: string | null = null;

  const set = (p: Partial<DeskSnapshot>) => { now = { ...now, ...p }; for (const f of [...heard]) f(); };
  const say = (text: string, tone: Notice["tone"] = "plain") => set({ notice: { text, tone } });
  const name = () => now.desktop?.info.name ?? "the desktop";

  // ── Reading ────────────────────────────────────────────────────────────────

  const PARTS = ["updates", "recs", "followups", "overlap", "retro"] as const;
  /** Nothing of the Butler is left in memory. What was typed into the search stays. */
  const nothing = (): Partial<DeskSnapshot> => ({ board: null, elsewhere: false, runsOn: null, readAt: null, card: null, mode: null, ...Object.fromEntries(PARTS.map((p) => [p, { ...now[p], value: undefined, loading: false, problem: null }])) });

  /** A board to read only: of a chat that is no Butler any more, by its board or by its row, or one of another machine that hasn't begun and that no row vouches for. */
  const idle = (b: Board | null): boolean => !!b && (b.butler.former || isButler === false || (b.butler.unstarted && isButler !== true));
  /** Whether that board and the row agree that this chat is a Butler now. A copy has the id of the chat it copies. */
  const stays = (a: ButlerAccess, b: Board): boolean => (a.why === "other_machine" ? copied && b.butler.id === chatId && !b.butler.former && !b.butler.unstarted : !idle(b));
  /** `a`, cut to what that board leaves of it. */
  function leaves(a: ButlerAccess, b: Board | null, on: Desktop | null): ButlerAccess {
    const cut = { ...a, pin: a.pin && (!b || stays(a, b)), ...(idle(b) ? { act: false, answer: false } : {}) };
    return on && (elsewhere || (b && b.butler.id !== chatId)) ? { ...actElsewhere(cut, on.rights), ...(idle(b) ? { why: a.why } : {}) } : cut;
  }
  /** Whether the board lists that very request, on the same attempt of its task. */
  const lists = (board: Board, { task, ref }: Pick<OpenCard, "task" | "ref">): boolean => board.tasks.some((t) => t.id === task.id && t.session === task.session
    && t.cards.some((c) => c.job_id === ref.jobId && same(shows(c), shows(ref.card))));
  const isOne = (k: Kept, { task, ref }: Pick<OpenCard, "task" | "ref">): boolean => k.task.id === task.id && k.task.session === task.session && sameCard(k.ref, ref) && sameAsk(k.ref.card, ref.card);
  const keptOf = (at: Pick<OpenCard, "task" | "ref">): Kept | undefined => kept.find((k) => isOne(k, at));
  const keep = (at: Pick<OpenCard, "task" | "ref">, p: Partial<Pick<Kept, "draft" | "sent">>): void => {
    const k: Kept = { draft: null, sent: false, ...keptOf(at), task: at.task, ref: at.ref, ...p };
    kept = [...kept.filter((x) => !isOne(x, at)), ...(k.draft || k.sent ? [k] : [])];
  };
  function adopt(board: Board): void {
    const { card } = now;
    const gone = card?.state === "open" && !lists(board, card);
    // Over, asked anew, or asked by another attempt: its words belong to nothing any more.
    kept = idle(board) ? [] : kept.filter((k) => lists(board, k));
    set({ board, elsewhere: board.butler.unstarted || board.butler.id !== chatId, readAt: clock.now() / 1000, link: "online", problem: null, access: leaves(now.access, board, now.desktop),
      ...(gone ? { card: null, notice: { tone: "plain" as const, text: `#${card.task.seq}'s request is no longer open.` } } : {}) });
  }
  /** The name is the board's as last read, and only while it has the task on that very machine. */
  const placeOf = (ran: Ran, taskId: string): Place => placeOfTurn(ran, d.nodeId, (id) => { const t = now.board?.tasks.find((x) => x.id === taskId); return t?.node === id ? t.node_name : null; });
  const told = () => (trail && now.notice?.text === trail.text ? trail : null);
  /** What the `n`th read, by the sent Retro's own id, says of it: the notice on screen follows. */
  function follow(value: RetroView, n: number): void {
    const on = told();
    if (!on || n < on.n) return;
    const { text, tone, more } = on.words(value);
    trail = { ...on, text, n, more };
    if (text !== on.text) set({ notice: { text, tone } });
  }
  /** It names what was in the Retro, so it goes with it. */
  function forgetTrail(): void {
    const on = told();
    if (on) set({ notice: on.left ? { text: on.left, tone: "warn" } : null });
    trail = null;
  }
  /**
   * Reads the open Retro or else the last one, or the one with that `id`, and shows it. Not once something newer was taken: it says
   * nothing about now then. An answer about another Retro than the one named, as from a desktop that doesn't know to look, isn't shown for it.
   */
  async function readRetro(id?: string): Promise<{ got: ButlerResult<RetroView>; newest: boolean; n: number }> {
    const g = gen, l = losses, n = ++retrosAsked, got = await butler.retro(chatId, id), newest = g === gen && l === losses && n > retroTaken;
    if (g !== gen || l !== losses || !now.access.read) return { got: got.ok && g === gen ? { ok: false, problem: now.problem ?? LOST } : got, newest: false, n };
    if (!got.ok) {
      if (newest && unpairs(got.problem)) { failed(got.problem); return { got, newest, n }; }
      if (newest && shuts(got.problem)) { retroTaken = n; forgetTrail(); set({ retro: { loading: false, problem: got.problem, value: undefined } }); }
      return { got, newest, n };
    }
    if (newest && (id === undefined || got.value.retro?.id === id)) { retroTaken = n; set({ retro: { loading: false, problem: null, value: got.value } }); }
    if (id !== undefined ? id === trail?.id : got.value.retro?.id === trail?.id) follow(got.value, n);
    return { got, newest, n };
  }
  /** That Retro read after a try to send it, or what the screen has of it if that came in later: both say the same then. */
  async function retroSince(id: string): Promise<{ got: ButlerResult<RetroView>; n: number }> {
    const [{ got, n }] = await Promise.all([readRetro(id), readBoard()]), on = now.retro.value;
    return on?.retro?.id === id && retroTaken >= n ? { got: { ok: true, value: on }, n: retroTaken } : { got, n };
  }
  /** Only reads: how far the message of a submitted Retro got, of the one on screen and of the one the notice tells of. By their ids, as a next one may be there already. */
  async function followRetros(): Promise<void> {
    const g = gen, v = now.retro.value, on = told(), ids = new Set([...(unsettled(v) ? [v!.retro!.id] : []), ...(on && (on.more === "apart" ? v?.retro?.id !== on.id : on.more) ? [on.id] : [])]);
    for (const id of ids) {
      if (g !== gen || now.link !== "online" || !now.access.read || now.busy) return;
      if (now.retro.value?.retro?.id === id) await readRetro(id);
      else { const n = ++retrosAsked, got = await butler.retro(chatId, id); if (g === gen && now.access.read && got.ok) follow(got.value, n); }
    }
  }
  function failed(problem: ButlerProblem): void {
    // What was read may stay on screen, with its age, only while it is still ours to see and merely can't be read again.
    const quiet = problem.kind === "unreachable" || problem.kind === "desktop" || (problem.kind === "unavailable" && problem.why === "butler_offline");
    if (!quiet) { losses++; kept = []; forgetTrail(); }
    // A card can't be trusted without the board behind it. One on its way keeps its place until its fate is read.
    set({ link: "offline", problem, ...(quiet ? (now.card?.state === "open" ? { card: null } : {}) : { ...nothing(), access: NO_ACCESS }) });
  }
  /** A part was turned down. Whether the board goes with it is asked at once, as only the desktop knows. Its silence says nothing. */
  async function recheck(p: ButlerProblem): Promise<void> {
    if (unpairs(p)) return failed(p);
    if (p.kind !== "access" && p.kind !== "not_found" && !(p.kind === "unavailable" && (p.why === "experimental_off" || p.why === "not_butler"))) return;
    const g = gen;
    if (await prove() && g === gen) await readBoard();
  }
  async function readBoard(): Promise<ButlerResult<Board>> {
    const g = gen, l = losses, n = ++reads;
    let got = await butler.board(chatId);
    // It was asked for before the access went, or without any: at "run" a desktop may still hand it out.
    if (g === gen && (l !== losses || !now.access.read)) return { ok: false, problem: now.problem ?? LOST };
    // The empty board of a chat that hasn't begun over there says "Butler" of an ordinary chat too.
    if (got.ok && got.value.butler.unstarted && isButler === false) got = { ok: false, problem: { kind: "unavailable", why: "not_butler", message: "This chat isn't a Butler." } };
    else if (got.ok) {
      const { id } = got.value.butler;
      // A Butler that runs on a third machine has another id there, from its first turn on. Before that its board
      // carries this chat's own. Whichever id it got, it doesn't change.
      if (id !== chatId && (elsewhere === false || (boardId !== null && id !== boardId))) got = { ok: false, problem: { kind: "not_found", message: "another Butler's board came back" } };
      else if (g === gen) boardId = id === chatId ? null : id;
    }
    // An older read that comes in late says nothing about now.
    if (g === gen && n > adopted) { adopted = n; if (got.ok) adopt(got.value); else failed(got.problem); }
    return got;
  }
  /**
   * Who answers there, what this phone may do there, and whose chat this is: asked before
   * anything of the Butler is, every time. `whole`: also read the chat's row again, for a
   * write. Where the phone may not read it ("run"), the desktop's own ownership check
   * answers instead: butler/followups is a 404 unless this device made the chat. What this
   * phone remembers only decides whether that is worth asking.
   */
  async function identify(whole = false): Promise<ButlerResult<{ desktop: Desktop; access: ButlerAccess }>> {
    const g = gen, l = losses, got = await askWho(whole, () => g === gen && l === losses);
    return g === gen && l !== losses ? { ok: false, problem: now.problem ?? LOST } : got;
  }
  async function askWho(whole: boolean, still: () => boolean): Promise<ButlerResult<{ desktop: Desktop; access: ButlerAccess }>> {
    const who = await d.connect();
    if (!who.ok) return who;
    const { rights } = who.value;
    if (rights.level !== level) { level = rights.level; origin = null; isButler = null; copied = false; }
    if (rights.readChats) {
      // Until it has begun over there the row is all that says what it is, so it is read each time.
      if (!origin || whole || now.board?.butler.unstarted) {
        const n = ++rowsAsked, page = await d.chat(chatId, { tail: 1, cursor: NO_EVENTS });
        if (!page.ok) return page;
        const row = page.value.session;
        if (row.id !== chatId) return { ok: false, problem: { kind: "not_found", message: "another chat came back" } };
        if (still() && n > rowTaken) { rowTaken = n; origin = row; elsewhere = !!row.node; isButler = storedButler(row); copied = copiedButler(row); now = { ...now, mode: row.permission_mode || null, runsOn: machineOf(row.node) }; }
      }
    } else if (!origin && madeHere?.()) {
      const own = await butler.followups(chatId);
      if (!own.ok && own.problem.kind !== "not_found" && own.problem.kind !== "access") return own;
      if (own.ok && still()) { origin = { origin: `node:${deviceId}` }; elsewhere = null; isButler = null; }
    }
    return { ok: true, value: { desktop: who.value, access: butlerAccess(origin, deviceId, rights) } };
  }
  /** What identify() said, taken over: what this phone may no longer see goes from the screen and from memory. */
  function take({ desktop, access: a }: { desktop: Desktop; access: ButlerAccess }): boolean {
    if (!a.read) { set({ desktop }); failed(LOST); return false; }
    const access = leaves(a, now.board, desktop);
    if (!access.answer) kept = [];
    set({ desktop, access,
      ...(access.private ? {} : { followups: part, overlap: part, ...(now.board?.followups ? { board: { ...now.board, followups: null } } : {}) }),
      ...(access.answer || now.card?.state !== "open" ? {} : { card: null }) });
    return true;
  }
  let proving: { gen: number; p: Promise<boolean> } | null = null;
  /** identify() before a read. Reads that start together share one. */
  function prove(): Promise<boolean> {
    if (proving?.gen === gen) return proving.p;
    const g = gen, p = (async () => {
      const who = await identify();
      if (g !== gen) return false;
      if (who.ok) return take(who.value);
      failed(who.problem);
      return false;
    })().finally(() => { if (proving?.p === p) proving = null; });
    proving = { gen: g, p };
    return p;
  }

  async function open(): Promise<void> {
    const g = ++gen, said = doubt ?? unsent?.("left") ?? null;
    doubt = unsent = null;
    origin = null; boardId = null; level = null; isButler = null; copied = false;
    set({ ...nothing(), access: NO_ACCESS, link: "opening", problem: null, busy: null, ...(said ? { notice: { tone: "warn" as const, text: said } } : {}) });
    if (await prove() && g === gen) { await readBoard(); if (g === gen) await followRetros(); }
  }

  /** Reads only, and leaves what is on screen alone until it knows better. */
  async function again(): Promise<void> {
    const g = gen;
    if (!(await prove()) || g !== gen) return;
    await readBoard();
    // The message of a Retro can still go, or fail, long after its receipt.
    if (g === gen) await followRetros();
    // A card is read once and then compared, so the words that explain its command would never come in.
    const at = now.card;
    if (g !== gen || at?.state !== "open" || now.busy || explanationOf(at.ref.card)?.state !== "loading") return;
    const got = await whole(at.task.session, at.ref.jobId, at.ref.card);
    // Read before its machine was known, or for another one: that look at it is over, and so is any yes it led to.
    if (g === gen && now.card === at && !now.busy && got.ok && !same(placeOf(got.ran, at.task.id), at.place)) return set({ card: null, notice: { tone: "warn", text: `#${at.task.seq}'s request ${MOVED}` } });
    if (g !== gen || now.card !== at || now.busy || !got.ok || got.under !== at.under || !sameCard({ ...at.ref, card: got.card }, at.ref) || !sameAsk(got.card, at.ref.card)) return;
    set({ card: { ...at, ref: { ...at.ref, card: got.card } } });
  }

  /** The page of resolved ones on screen: a row there is compared, and read again, on its own page. */
  const skip = () => now.followups.value?.skip ?? 0;
  async function load(p: PartName): Promise<void> {
    const may = () => now.link === "online" && now.access.read && ((p !== "followups" && p !== "overlap") || now.access.private);
    const g = gen, { mode, query } = now.updates;
    if (!may() || !await prove() || g !== gen || !may()) return;
    const put = (v: object) => set({ [p]: { ...now[p], ...v } } as Partial<DeskSnapshot>);
    const l = losses;
    put({ loading: true });
    if (p === "retro") {
      const { got, newest } = await readRetro();
      if (!newest || got.ok) return;
      if (shuts(got.problem)) return recheck(got.problem);
      if (may()) put({ loading: false, problem: got.problem });
      return;
    }
    const got = p === "updates" ? await butler.updates(chatId, { mode, query }) : p === "recs" ? await butler.recs(chatId)
      : p === "followups" ? await butler.followups(chatId, skip()) : await butler.overlap(chatId);
    // A search typed since then has its own answer on the way. One that comes after the access went is dropped.
    if (g !== gen || l !== losses || !may() || (p === "updates" && (mode !== now.updates.mode || query !== now.updates.query))) return;
    put(got.ok ? { loading: false, problem: null, value: got.value } : { loading: false, problem: got.problem, ...(shuts(got.problem) ? { value: undefined } : {}) });
    if (!got.ok && shuts(got.problem)) await recheck(got.problem);
  }

  // ── Writing ────────────────────────────────────────────────────────────────

  interface Act<T> {
    /** What it does, for "it isn't known whether …". */
    what: string;
    /** What it takes. Left out: `act`. */
    right?: "pin";
    /** Reads the thing again. Null: it is still what the person saw. Else why nothing is sent. */
    still(): Promise<string | null>;
    send(): Promise<ButlerResult<T>>;
    done(v: T): string | null | Promise<string | null>;
    /** After a lost reply or a refusal: reads, and says how it stands. */
    after?(p: ButlerProblem): Promise<string>;
    /** Its own first words for that. Null: the usual ones. */
    told?(p: ButlerProblem): string | null;
    /** How `done`'s words are to be read. */
    tone?(v: T): Notice["tone"];
  }
  async function act<T>(key: string, a: Act<T>): Promise<boolean> {
    const may = () => now.access[a.right ?? "act"];
    if (now.busy || now.link !== "online" || !may()) return false;
    const g = gen, gone = () => g !== gen;
    set({ busy: key, notice: null });
    doubt = null;
    unsent = (cut) => `${cut === "access" ? `This phone's access on ${name()} changed or was lost` : "The app left the screen"} before this was sent: ${a.what}. Nothing was sent.`;
    const stop = (text: string, tone: Notice["tone"] = "warn"): false => { unsent = out = null; set({ busy: null, notice: { text, tone } }); return false; };
    const who = await identify(true);
    if (gone()) return false;
    if (!who.ok) { failed(who.problem); return stop(`Nothing was sent. ${sayTrouble(who.problem, name())}`); }
    if (!take(who.value) || !may()) { return stop(`Nothing was sent. This phone's access on ${name()} has changed.`); }
    const why = await a.still();
    if (gone()) return false;
    if (why) return stop(why);
    if (!may()) return stop(`Nothing was sent. This phone's access on ${name()} has changed.`);
    out = (cut) => (cut === "access" ? `This phone's access on ${name()} changed or was lost while this was on its way: ${a.what}. It isn't known whether it arrived. Look there before you do it again.`
      : `The app left the screen while this was on its way: ${a.what}. It isn't known whether it arrived. This is how it stands now.`);
    unsent = null;
    const got = await a.send();
    if (gone()) return false;
    if (got.ok) {
      out = null;
      // The access went while this was on its way: what the desktop answered isn't ours to see any more.
      if (!now.access.read) { stop(`${name()} took it: ${a.what}. This phone can't read how it stands any more.`); return true; }
      const text = await a.done(got.value);
      if (gone()) return false;
      set({ busy: null, ...(text ? { notice: { text, tone: a.tone?.(got.value) ?? "plain" } } : {}) });
      return true;
    }
    const p = got.problem;
    const told = a.told?.(p) ?? (p.kind === "uncertain" ? lostWords(a.what) : p.kind === "unreachable" ? `Nothing was sent. ${sayTrouble(p, name())}`
      : p.kind === "not_found" && !key.startsWith("card:") ? `Not done. ${name()} turned it down: it isn't there, or this phone may not do that.` : `Not done. ${sayTrouble(p, name())}`);
    // Said again if the app leaves while this reads.
    out = () => told;
    // Turned down, so what this phone may do, or what this chat is, isn't what was read. That is asked anew, and nothing goes again.
    // A request's answer has its own way of finding out (checkCard).
    if (turnedDown(p) && !key.startsWith("card:")) {
      const who_ = await identify(true);
      if (gone()) return false;
      // Turned down and not known why: nothing of the Butler's stays up, not even as an older picture.
      if (!who_.ok) { failed(who_.problem); losses++; kept = []; set({ ...nothing(), access: NO_ACCESS }); return stop(told); }
      if (!take(who_.value) || !(await readBoard()).ok) return gone() ? false : stop(told);
      if (gone()) return false;
    }
    const more = p.kind === "unreachable" ? "" : a.after ? await a.after(p) : (await readBoard(), "");
    if (gone()) return false;
    return stop([told, more].filter(Boolean).join(" "));
  }
  /** The board again: null and the row when a task is still as it was seen. */
  async function taskNow(id: string): Promise<{ ok: true; task: Task | null } | { ok: false; why: string }> {
    const got = await readBoard();
    return got.ok ? { ok: true, task: got.value.tasks.find((t) => t.id === id) ?? null } : { ok: false, why: `Nothing was sent. ${sayTrouble(got.problem, name())}` };
  }
  /** One part read again, on screen too. */
  async function fresh<T>(p: PartName, read: () => Promise<ButlerResult<T>>): Promise<{ ok: true; value: T } | { ok: false; why: string }> {
    const g = gen, l = losses, got = await read();
    if (g === gen && (l !== losses || !now.access.read)) return { ok: false, why: `Nothing was sent. ${sayTrouble(now.problem ?? LOST, name())}` };
    if (got.ok) { if (g === gen) set({ [p]: { ...now[p], loading: false, problem: null, value: got.value } } as Partial<DeskSnapshot>); return got; }
    // What this phone may no longer read goes from the screen with the answer that says so.
    const p_ = got.problem;
    if (g === gen && shuts(p_)) set({ [p]: { ...now[p], loading: false, problem: p_, value: undefined } } as Partial<DeskSnapshot>);
    if (g === gen && shuts(p_)) await recheck(p_);
    return { ok: false, why: `Nothing was sent. ${sayTrouble(p_, name())}` };
  }
  const recsNow = () => fresh("recs", () => butler.recs(chatId));
  const followsNow = () => fresh("followups", () => butler.followups(chatId, skip()));
  /** The Retro read again, on screen too unless something newer is there already. */
  async function retroNow(id?: string): Promise<{ ok: true; value: RetroView } | { ok: false; why: string }> {
    const { got, newest } = await readRetro(id);
    if (newest && !got.ok && shuts(got.problem)) await recheck(got.problem);
    return got.ok ? got : { ok: false, why: `Nothing was sent. ${sayTrouble(got.problem, name())}` };
  }
  /** What a write answered with is newer than any read that is still out. */
  const adoptRetro = (value: RetroView) => { retroTaken = ++retrosAsked; set({ retro: { loading: false, problem: null, value } }); };

  /**
   * For a tap that can't be sent as it is, whoever may do it. No write says then whether what it was on is still ours to see, so
   * that is read, and what isn't goes. `why`: what to say if all is as it was.
   */
  async function refuse(key: string, why: string | null): Promise<false> {
    if (now.busy || now.link !== "online" || !now.access.read) { if (why) say(why, "warn"); return false; }
    const g = gen;
    set({ busy: key, notice: null });
    if (await prove() && g === gen) await readBoard();
    if (g !== gen) return false;
    const text = now.access.read ? why : `Nothing was sent. ${sayTrouble(now.problem ?? LOST, name())}`;
    set({ busy: null, ...(text ? { notice: { text, tone: "warn" as const } } : {}) });
    return false;
  }

  const recAct = (key: string, seen: Rec[], what: string, send: () => Promise<ButlerResult<Recs>>, done: (rows: Rec[]) => string, mode?: string | null) => act<Recs>(key, {
    what, send,
    async still() {
      const got = await recsNow();
      return !got.ok ? got.why : !seen.every((s) => recsIn(got.value).some((r) => same(recStamp(r), recStamp(s)))) ? CHANGED : mode !== undefined && now.mode !== mode ? OTHER_MODE : null;
    },
    async done(v) {
      set({ recs: { loading: false, problem: null, value: v } });
      await readBoard();
      return done(recsIn(v).filter((r) => seen.some((s) => s.id === r.id)));
    },
    async after() { const [got] = await Promise.all([recsNow(), readBoard()]); return stands(got); },
  });
  const followAct = (key: string, seen: FollowUp, what: string, send: () => Promise<ButlerResult<unknown>>, said: string) => act(key, {
    what, send,
    async still() {
      const got = await followsNow();
      return !got.ok ? got.why : got.value.items.some((f) => same(followStamp(f), followStamp(seen))) ? null : CHANGED;
    },
    async done() { await Promise.all([followsNow(), readBoard()]); return said; },
    async after() { return stands(await followsNow()); },
  });

  /** The Retro on screen, sent or dropped: once, by its exact name, and only while a new read shows the very same. */
  async function endRetro(seen: RetroView, did: "sent" | "dropped"): Promise<boolean> {
    const was = nameOf(seen), g = gen, { mode } = now, send = did === "sent", look = send ? reviewOf : looksOf, what = `${send ? "sending" : "dropping"} Retro ${seen.retro?.seq ?? ""}`;
    // Only what is on screen now, and only this Butler's.
    if (!now.retro.value || look(now.retro.value) !== look(seen) || !same(nameOf(now.retro.value), was) || (was && was.butler !== now.board?.butler.id)) return false;
    if (!was) return refuse("retro", null);
    const no = send ? whyNotSend(seen) : null;
    if (no) return refuse("retro", `Nothing was sent. ${no}`);
    const live = () => g === gen, UNREAD = "How it stands couldn't be read now.";
    const headOf = (p: ButlerProblem) => (p.kind === "retro" ? noWords(p.code, seen, p.items, did, name(), p.message) : p.kind === "uncertain" ? lostWords(what) : `Nothing was ${did}. ${sayTrouble(p, name())}`);
    let whole = false, tone: Notice["tone"] = "plain", mine: Trail | null = null, tells = false;
    /** The notice from here on, when no receipt says it: `head`, and how each later read finds that Retro. */
    const track = (head: string, lost: boolean, late: boolean) => (v: RetroView): ReturnType<Trail["words"]> => {
      const r = v.retro, d = r?.id === was.retro && r.state === "submitted" ? deliveryOf(r.delivery) : undefined, over = r?.state === "submitted";
      tells ||= d !== undefined;
      return { text: [head, fateWords(was, v, late), lost && send && over && r.id === was.retro ? picturesUnsaid(seen) : ""].filter(Boolean).join(" "), tone: "warn", more: r?.id === was.retro && (over ? tells && d?.state !== "delivered" : isOpen(v) && "apart") };
    };
    const ok = await act<Pick<RetroReceipt, "again"> | RetroReceipt>("retro", {
      what,
      async still() {
        const got = await retroNow();
        if (!got.ok) return got.why;
        if (!same(nameOf(got.value), was) || look(got.value) !== look(seen) || was.butler !== now.board?.butler.id) {
          const words = track(noWords("changed", seen, [], did, name()), false, false), { text, more } = words(got.value);
          mine = { id: was.retro, text, n: retroTaken, more, left: null, words };
          return text;
        }
        return send && now.mode !== mode ? "The Butler's permission mode changed since you read this, and it acts on your answers in it. Nothing was sent." : null;
      },
      async send() {
        return send ? butler.sendRetro(chatId, was, live) : butler.dropRetro(chatId, was, live);
      },
      async done(r) {
        const { got, n } = await retroSince(was.retro);
        // The board's own answer took the access away: nothing that was read, or that the receipt names, is said any more.
        if (!now.access.read) { tone = "warn"; return `${name()} took it: ${what}. This phone can't read how it stands any more.`; }
        if ("told" in r) {
          // The read is the newer of the two. Neither mends a receipt that doesn't add up.
          const own = outcomeOf(seen, r), later = got.ok && own !== "mismatch" ? laterOf(was.retro, r, got.value) : null, at = later?.outcome ?? own, text = receiptWords(seen, r, name(), later);
          const goesOn = (o: RetroOutcome) => o !== "delivered" && r.delivery !== undefined;
          whole = at === "delivered" && !lacks(seen, r);
          tone = receiptTone(seen, r, at);
          if (own !== "mismatch") mine = { id: was.retro, text, n, more: goesOn(at), left: null,
            words(v) { const to = laterOf(was.retro, r, v); return { text: receiptWords(seen, r, name(), to), tone: receiptTone(seen, r, to.outcome), more: goesOn(to.outcome) }; } };
          return text;
        }
        whole = true;
        return `Retro ${seen.retro?.seq ?? ""} ${r.again ? "had been dropped already" : "is dropped"}. Nothing in it was sent.`;
      },
      tone: () => tone,
      told: headOf,
      async after(p) {
        const { got, n } = await retroSince(was.retro), head = headOf(p), lost = p.kind === "uncertain", words = track(head, lost, lost || (p.kind === "retro" && isUnsure(p.code)));
        if (!now.access.read || (!got.ok && shuts(got.problem))) return UNREAD;
        const { text, more } = got.ok ? words(got.value) : { text: `${head} ${UNREAD}`, more: true };
        mine = { id: was.retro, text, n, more, left: lost ? head : null, words };
        return text.slice(head.length + 1);
      },
    });
    if (live() && mine) trail = mine;
    // An answer that came back is no success by itself.
    return ok && whole;
  }

  // ── Cards ──────────────────────────────────────────────────────────────────

  /**
   * The request as its own turn lists it, and what its chat is set to. The turn must be the
   * newest one of the very chat the task runs in, and still running: request ids come back
   * in later turns, and a task that was started again has another chat.
   */
  async function whole(session: string, jobId: string, like: Card): Promise<{ ok: true; card: Card; under: string; ran: Ran } | { ok: false; why: "over" | "changed" | "closed"; problem?: ButlerProblem }> {
    const page = await d.chat(session, { tail: 1, cursor: NO_EVENTS });
    if (!page.ok) return { ok: false, why: "closed", problem: page.problem };
    const { session: row, turns } = page.value, turn = turns.at(-1);
    if (row.id !== session || turn?.id !== jobId || turn.status !== "running") return { ok: false, why: "over" };
    const run = await d.run(jobId, NO_EVENTS);
    if (!run.ok) return { ok: false, why: "closed", problem: run.problem };
    const now_ = run.value.pending.filter((c) => isCard(c) && c.request_id === like.request_id);
    const card = now_.length === 1 && same(shows(now_[0]!), shows(like)) ? now_[0]! : null;
    return card ? { ok: true, card, under: JSON.stringify([row.permission_mode ?? null, row.profile_id ?? null]), ran: { runtime: turn.runtime, node: row.node } } : { ok: false, why: run.value.pending.length ? "changed" : "over" };
  }

  function show(task: OpenCard["task"], ref: CardRef, under: string, place: Place): void {
    // The same request id asking anything else: what was typed for the one before it goes.
    kept = kept.filter((k) => k.ref.jobId !== ref.jobId || k.ref.card.request_id !== ref.card.request_id || isOne(k, { task, ref }));
    set({ card: { key: `card-${++shown}`, task, ref, under, place, state: "open", ...(keptOf({ task, ref })?.sent ? { note: MAY_ARRIVE } : {}) } });
  }

  async function answer<T>(key: string, what: string, send: (ref: CardRef) => Promise<Result<T>>, wrong: (c: Card) => string | null, more: (v: T) => string | null = () => null): Promise<boolean> {
    const at = now.card;
    if (!at || at.key !== key || at.state !== "open" || now.busy || !now.access.answer) return false;
    const { ref, task } = at, no = wrong(ref.card);
    if (no) { say(`Nothing was sent. ${no}`, "warn"); return false; }
    const put = (state: OpenCard["state"]) => { if (now.card?.key === key) set({ card: { ...at, state } }); };
    let left = false;
    put("sending");
    const ok = await act<T>(`card:${task.id}`, {
      what: `your answer to #${task.seq} (${what})`,
      async still() {
        const got = await taskNow(task.id);
        if (!got.ok) return got.why;
        const t = got.task;
        if (!t) return `#${task.seq} isn't on the board now, so nothing was sent.`;
        if (t.session !== task.session) return `#${task.seq} was started again since, in another chat. Nothing was sent. What it asks now is a new request.`;
        const at_ = await whole(task.session, ref.jobId, ref.card);
        if (!at_.ok) return at_.problem ? `Nothing was sent. ${sayTrouble(at_.problem, name())}` : at_.why === "over" ? `#${task.seq}'s request is no longer open, so nothing was sent.` : `#${task.seq} asks something else now, so nothing was sent.`;
        if (!sameCard({ ...ref, card: at_.card }, ref) || !sameAsk(at_.card, ref.card)) return `#${task.seq}'s request changed, so nothing was sent. Read it again.`;
        if (!same(placeOf(at_.ran, task.id), at.place)) return `Nothing was sent. #${task.seq}'s request ${MOVED}`;
        return at_.under === at.under ? null : `#${task.seq}'s chat was set to another permission mode or profile since you read this, so nothing was sent. Read it again.`;
      },
      async send() {
        left = true;
        keep(at, { sent: true });
        const got = await send(ref);
        if (!got.ok && !unsure(got.problem)) keep(at, { sent: false });
        return got;
      },
      told: (p) => (p.kind === "conflict" ? `${name()} didn't confirm this: your answer to #${task.seq} (${what}). It isn't known whether it counted.` : null),
      async done(v) {
        keep(at, { draft: null, sent: false });
        set({ card: null });
        await readBoard();
        return [`${name()} took your answer to #${task.seq}: ${what}.`, more(v)].filter(Boolean).join(" ");
      },
      async after(p) {
        const g = gen;
        put("checking");
        const fate = await checkCard(d, ref);
        if (g !== gen) return "";
        if (fate.state === "recorded" || fate.state === "changed") keep(at, { draft: null, sent: false });
        await readBoard();
        switch (fate.state) {
          case "waiting": return unsure(p) ? `${name()} still lists it as waiting. The first answer may yet arrive, so read it again before you choose.` : "It still waits for an answer.";
          case "recorded": return "The chat shows that it was answered. It doesn't say by whom.";
          case "changed": return "It no longer waits. Something else does now.";
          default: return "It isn't known what became of it. Look in the task's chat.";
        }
      },
    });
    // Whatever happened, these buttons are spent. A request that still waits is opened again by a new tap.
    if (!ok && (left || now.card?.state !== "open") && now.card?.key === key) set({ card: null });
    return ok;
  }

  const desk: ButlerDesk = {
    nodeId: d.nodeId, chatId,
    getSnapshot: () => now,
    subscribe(f) { heard.add(f); return () => { heard.delete(f); }; },
    open,
    watch(everyMs = 4000) {
      let on = true;
      void (async () => {
        while (on) {
          await clock.sleep(everyMs);
          if (on && now.readAt !== null && clock.now() / 1000 - now.readAt < everyMs / 2000) continue; // another screen just read it
          if (!on || now.link === "away" || now.link === "opening" || now.busy) continue;
          const p = now.problem;
          // Not a Butler, not ours to see, switched off: asking again won't change that by itself.
          if (now.link === "online" || p?.kind === "desktop" || p?.kind === "unreachable" || (p?.kind === "unavailable" && p.why === "butler_offline")) await again();
        }
      })();
      return () => { on = false; };
    },
    suspend(cut = "left") {
      if (cut === "access") forgetTrail();
      if (now.link === "away") return;
      gen++;
      doubt = (out ?? unsent)?.(cut) ?? doubt;
      unsent = out = null;
      kept = [];
      // Whose this is gets asked anew on the way back, so until then none of it is kept or shown.
      set({ ...nothing(), access: NO_ACCESS, link: "away", busy: null });
    },
    load,
    async findUpdates(mode, query) {
      set({ updates: { loading: false, problem: null, mode, query } });
      await load("updates");
    },
    async olderUpdates() {
      const { value, mode, query, loading } = now.updates, g = gen;
      if (!value?.before || loading || now.link !== "online" || !await prove() || g !== gen || now.updates.value !== value) return;
      set({ updates: { ...now.updates, loading: true } });
      const got = await butler.updates(chatId, { mode, query, before: value.before });
      if (g !== gen || now.updates.value !== value) return;
      const have = new Set(value.items.map((u) => u.id));
      set({ updates: { ...now.updates, loading: false, ...(got.ok
        ? { problem: null, value: { items: [...value.items, ...got.value.items.filter((u) => !have.has(u.id))], ...(got.value.before ? { before: got.value.before } : {}) } }
        : { problem: got.problem, ...(shuts(got.problem) ? { value: undefined } : {}) }) } });
      if (!got.ok && shuts(got.problem)) await recheck(got.problem);
    },
    async pageFollowUps(at) {
      const { value, loading } = now.followups, g = gen;
      if (!value || loading || now.busy || now.link !== "online" || !await prove() || g !== gen || !now.access.private || now.followups.value !== value) return;
      set({ followups: { ...now.followups, loading: true } });
      const got = await butler.followups(chatId, at);
      if (g !== gen || !now.access.private || now.followups.value !== value) return;
      set({ followups: { ...now.followups, loading: false, ...(got.ok ? { problem: null, value: got.value } : { problem: got.problem, ...(shuts(got.problem) ? { value: undefined } : {}) }) } });
      if (!got.ok && shuts(got.problem)) await recheck(got.problem);
    },
    dismissNotice() { set({ notice: null }); },

    async openCard(task, card) {
      if (now.link !== "online" || now.busy || !now.access.answer || !task.session) return;
      const g = gen, session = task.session;
      set({ busy: `open:${cardId(task, card)}`, card: null, notice: null });
      const mine = await prove() && g === gen && now.access.answer;
      // A Butler that runs elsewhere: a chat of that id here would be a copy, which can be behind. It isn't asked.
      const got = !mine ? null : now.elsewhere ? { ok: false as const, why: "closed" as const, problem: { kind: "not_found" as const, message: "" } } : await whole(session, card.job_id, card);
      if (g !== gen) return;
      if (!got || got.ok) set({ busy: null });
      if (!got) return;
      if (got.ok) return show({ id: task.id, seq: task.seq, title: task.title, session }, { chatId: session, jobId: card.job_id, card: got.card }, got.under, placeOf(got.ran, task.id));
      if (got.problem && got.problem.kind !== "not_found") { set({ busy: null }); return say(sayTrouble(got.problem, name()), "warn"); }
      // Not found, or not that chat's running turn: only the board knows whether it still waits, so it is asked before a word is said.
      const board = await readBoard();
      if (g !== gen) return;
      set({ busy: null });
      if (!board.ok) return;
      const waits = board.value.tasks.some((t) => t.id === task.id && t.cards.some((c) => cardId(t, c) === cardId(task, card)));
      if (got.why === "changed") say(`#${task.seq} asks something else now.`);
      else if (!waits) say(`#${task.seq}'s request is no longer open.`);
      else say(got.problem ? answerThere(task.seq, name()) : `The board still lists #${task.seq}'s request, but its chat doesn't show it now. Try again in a moment.`, "warn");
    },
    closeCard() {
      const at = now.card;
      if (at?.state !== "open") return;
      keep(at, { draft: null });
      set({ card: null });
    },
    keepDraft(key, draft) {
      const at = now.card;
      if (at?.key !== key || at.state !== "open" || !now.access.answer) return;
      keep(at, { draft: draft.say || draft.picks.some((p) => p.labels.length || p.notes) ? draft : null });
    },
    draftOf(key) { const at = now.card; return at?.key === key && now.access.answer ? keptOf(at)?.draft ?? null : null; },
    async answerPermission(key, choice, more) {
      // The rules of the chat's own card (shared/cardDetails): what can't be allowed there can't be here.
      const words = choice === "deny" ? more?.trim() ?? "" : "", g = gen;
      return answer(key, choice === "deny" ? "deny" : "allow once", (ref) => d.answerPermission(ref, choice === "deny" ? "deny" : "allow", { still: () => g === gen, ...(words ? { say: words } : {}) }),
        (c) => (choice !== "deny" ? refuseAllow(c, name()) : words ? refuseWords(c) ?? refuseText(words) : null), (v) => (words ? sayNoted(v.noted, name()) : null));
    },
    answerQuestion: (key, answers) => ((g) => answer(key, answers.map((a) => [...a.labels, a.notes ?? ""].filter(Boolean).join(", ")).join("; ").slice(0, 120), (ref) => d.answerQuestion(ref, answers, undefined, () => g === gen), (c) => refuseAnswer(c, answers, name())))(gen),

    async setTask(seen, to) {
      if (!fits(seen, to) || !mayTask(now.access, seen, to) || now.busy || now.link !== "online") return false;
      const { attempt } = seen, no = `#${seen.seq}`;
      if (!attempt) return refuse(`task:${seen.id}`, `Nothing was sent. ${UNSUPPORTED.attempt}`);
      /** Another attempt is there after Run again, and also when a message to the task woke it after its end. The board doesn't say which, so the words fit both.
       *  How it stands after a try that wasn't confirmed. `late`: that one may still be on its way. It names its attempt, so a newer one is safe from it. */
      const how = (t: Task | null, late: boolean) => (!t ? "It isn't on the board now."
        : !t.attempt ? `The board shows ${no} as ${t.state} now, but not which attempt that is.`
        : t.attempt !== attempt ? `${no} was set to work again since you read it, and the board shows it as ${t.state} now. ${to === "queued" ? "It doesn't say from where." : "What you tapped was only for how it stood before."} Check the task again.`
        : t.state === to ? `The board shows ${no} as ${t.state} now. It doesn't say from where.` : `The board ${late ? "still shows" : "shows"} ${no} as ${t.state}.${late && fits(t, to) ? " The first try may yet arrive." : ""}`);
      const { mode } = now, g = gen;
      return act<Board>(`task:${seen.id}`, {
        what: `#${seen.seq} ${DID[to]}`,
        async still() {
          const got = await taskNow(seen.id);
          if (!got.ok) return got.why;
          if (!got.task) return `${no} isn't on the board now, so nothing was sent.`;
          if (!got.task.attempt) return `Nothing was sent. ${UNSUPPORTED.attempt}`;
          if (got.task.attempt !== attempt) return `${no} was set to work again since you read it, so nothing was sent. Check the task again.`;
          if (!fits(got.task, to)) return `${no} is ${got.task.state} now, so nothing was sent.`;
          if (!same(taskStamp(got.task, to), taskStamp(seen, to))) return got.task.title !== seen.title ? CHANGED : `${no} is still the same attempt, but it went on since you read it, so nothing was sent. This is how it stands now.`;
          if (!mayTask(now.access, got.task, to)) return `Nothing was sent. This phone's access on ${name()} has changed.`;
          return to === "queued" && now.mode !== mode ? OTHER_MODE : null;
        },
        send: () => butler.setTask(chatId, seen.id, attempt, to, () => g === gen && now.link === "online" && mayTask(now.access, seen, to)),
        async done(b) {
          adopted = ++reads;
          adopt(b);
          const t = b.tasks.find((x) => x.id === seen.id);
          // It was done to that attempt or refused. By the time the board is drawn, the task can have gone on from there.
          if (to === "queued" ? t && t.attempt !== attempt && !finished(t) : t?.attempt === attempt && t.state === to) return t!.cancel && t!.cancel.state !== "confirmed" ? `${no}: ${t!.cancel.line}.` : `${no} ${DID[to]}.`;
          return `${name()} took it: ${no} ${DID[to]}. ${!t ? "It isn't on the board now." : to !== "queued" && t.attempt && t.attempt !== attempt ? `It was set to work again since, and the board shows it as ${t.state} now. Check the task again.` : `The board shows it as ${t.state} now.`}`;
        },
        told: (p) => (p.kind === "stale" ? "Nothing was changed: it isn't what you saw any more, or this can't be done to it now." : null),
        async after(p) { const got = await taskNow(seen.id); return got.ok ? how(got.task, unsure(p)) : "How it stands couldn't be read now."; },
      });
    },

    // The ids name messages that never change, and marking only adds: nothing to compare.
    markRead: (seen) => act("read", {
      what: `${seen.length} marked read`, still: async () => null, send: () => butler.markRead(chatId, seen.map((u) => u.id)),
      async done() { await Promise.all([load("updates"), readBoard()]); return null; },
    }),
    async startRecs(seen) {
      if (!seen.length || seen.some((r) => r.state !== "open") || now.recs.value?.can_start === false || !seen.every((r) => mayStart(now.access, r))) return false;
      const n = seen.length === 1 ? `“${seen[0]!.title}”` : `${seen.length} tasks`;
      return recAct("recs", seen, `starting ${n}`, () => butler.startRecs(chatId, seen.map((r) => r.id)), (rows) => {
        const filed = rows.flatMap((r) => (r.task ? [`#${r.task.seq}`] : []));
        return filed.length ? `Filed as ${filed.join(", ")}.` : `${name()} answered, but shows no new task yet.`;
      }, now.mode);
    },
    dismissRec: (seen, on) => recAct("recs", [seen], `${on ? "dismissing" : "putting back"} “${seen.title}”`, () => butler.dismissRec(chatId, seen.id, on), (rows) => (rows[0]?.state !== (on ? "dismissed" : "open") ? stands({ ok: true }) : on ? "Dismissed. You can put it back." : "Put back.")),
    async noteRec(seen, note) {
      if (seen.state === "started") return false;
      return recAct("recs", [seen], `your note on “${seen.title}”`, () => butler.noteRec(chatId, seen.id, note, seen.note_rev), () => "Note saved. The agent gets it when the task starts.");
    },
    async saveFollowUp(seen, title, owes) {
      if (!title.trim()) return false;
      return act("follow", {
        what: `saving “${title.trim()}”`,
        async still() {
          const got = await butler.updates(chatId, { before: seen.id + 1 });
          if (!got.ok) return `Nothing was sent. ${sayTrouble(got.problem, name())}`;
          const u = got.value.items.find((x) => x.id === seen.id);
          return u && u.turn === seen.turn && u.seq === seen.seq && u.body === seen.body ? null : CHANGED;
        },
        send: () => butler.saveFollowUp(chatId, { source: sourceKey(seen), title: title.trim(), owes }),
        async done(v) { await Promise.all([load("followups"), readBoard()]); return v.added ? "Saved under Follow-ups." : "It is a follow-up already."; },
        async after() { await load("followups"); return "Look under Follow-ups before you save it again."; },
      });
    },
    async resolveFollowUp(seen, result) {
      return !!result.trim() && seen.state !== "resolved" && followAct("follow", seen, `resolving “${seen.title}”`, () => butler.resolveFollowUp(chatId, seen.id, result), "Resolved.");
    },
    async deferFollowUp(seen, until) {
      return seen.state !== "resolved" && followAct("follow", seen, `putting off “${seen.title}”`, () => butler.deferFollowUp(chatId, seen.id, until), "Put off.");
    },
    async reopenFollowUp(seen) {
      return seen.state !== "open" && followAct("follow", seen, `reopening “${seen.title}”`, () => butler.reopenFollowUp(chatId, seen.id), "Open again.");
    },
    startRetro: (scope) => act<RetroView>("retro", {
      what: "starting a Retro",
      async still() {
        const got = await retroNow();
        return !got.ok ? got.why : ["building", "ready"].includes(got.value.retro?.state ?? "") ? "A Retro is open already, so none was started." : null;
      },
      send: () => butler.startRetro(chatId, scope),
      async done(v) { adoptRetro(v); return "The Retro is being made. The Butler's own account does the work."; },
      async after() { return stands(await retroNow()); },
    }),
    stopRetro: (id) => act<RetroView>("retro", {
      what: "stopping the Retro",
      async still() {
        const got = await retroNow();
        return !got.ok ? got.why : got.value.retro?.id === id && got.value.retro.state === "building" ? null : CHANGED;
      },
      send: () => butler.stopRetro(chatId, id),
      async done(v) { adoptRetro(v); return "Stopped. What it found so far is here."; },
      async after() { return stands(await retroNow()); },
    }),
    async draftRetro(seen, draft) {
      // An answer kept for a live request could be sent days later, to another one.
      if (isRequest(seen)) return false;
      let before: RetroView | null = null;
      return act<RetroItem>("retro", {
        what: `your draft for “${seen.title}”`,
        async still() {
          const got = await retroNow();
          before = got.ok ? got.value : null;
          return !got.ok ? got.why : isOpen(got.value) && got.value.items.some((i) => same(retroStamp(i), retroStamp(seen))) ? null : CHANGED;
        },
        send: () => butler.draftRetro(chatId, seen.id, draft),
        // What is sent later is what was read: so it is read again, and anything but this one answer that moved is said.
        async done() {
          const got = await retroNow();
          if (!got.ok) return `${name()} took it, but this phone couldn't read it again. Look through the Retro before you send it.`;
          const rest = (v: RetroView | null) => v && [v.retro?.id, v.retro?.lede, v.items.filter((i) => i.id !== seen.id).map(itemLook)];
          const it = got.value.items.find((i) => i.id === seen.id);
          // A draft names no pictures, so the ones on the item must still be there.
          return keptSo(it, draft) && same(it?.images, seen.images) && same(rest(got.value), rest(before)) ? null : "This Retro changed on the desktop while your answer was kept. This is how it stands now: look through it before you send it.";
        },
        async after() { return (await retroNow()).ok ? "This is what is kept there now." : stands({ ok: false }); },
      });
    },
    sendRetro: (seen) => endRetro(seen, "sent"),
    dropRetro: (seen) => endRetro(seen, "dropped"),
    // The pins are the desktop's own row and sidebar: for full access, and for the phone that made a Butler that runs there.
    async setPinned(on) {
      if (!now.board) return false;
      let kept_ = false;
      const ok = await act("pin", {
        what: on ? "pinning this Butler" : "unpinning this Butler", right: "pin",
        // Of a chat here the row was just read. A copy's row can be behind, and at "run" there is none: their board says what it is now.
        async still() {
          if (isButler) return null;
          const got = await readBoard();
          return !got.ok ? `Nothing was sent. ${sayTrouble(got.problem, name())}` : now.access.pin ? null : `Nothing was sent. ${name()} doesn't show this chat as a Butler any more.`;
        },
        send: () => butler.setPinned(chatId, on),
        // An older desktop also says yes for a chat that stopped being a Butler meanwhile, and keeps nothing.
        async done() {
          const got = await readBoard();
          kept_ = got.ok && got.value.butler.pinned === on && now.access.pin;
          return kept_ ? `${on ? "Pinned" : "Unpinned"}, on ${now.desktop?.rights.level === "admin" ? "the desktop too" : name()}.${on ? "" : " The Butler goes on."}` : `${name()} took it, but ${got.ok ? `it shows this chat as ${!now.access.pin ? "no Butler any more" : got.value.butler.pinned ? "pinned" : "not pinned"}` : "how it stands couldn't be read now"}.`;
        },
        tone: () => (kept_ ? "plain" : "warn"),
        async after() { const got = await readBoard(); return got.ok ? `It ${got.value.butler.pinned ? "is" : "isn't"} pinned now.` : ""; },
      });
      return ok && kept_;
    },
  };
  return desk;
}
