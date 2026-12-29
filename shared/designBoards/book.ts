/**
 * Boards as this phone knows them, comments on them, and feedback sent to a chat.
 *
 * In memory only. All of a desktop goes at once when it says this phone may no longer read it, when
 * another machine answers, or when the pairing ends, and an answer still on its way then is dropped.
 * Silence erases nothing: what is there stays, marked as the last known.
 *
 * Feedback has three steps, and no other way out of the phone.
 *  1. `review` reads the desktop, the chat, its turn, the board, each page's version and the comments,
 *     and builds the exact message with where it goes.
 *  2. A person reads that.
 *  3. `confirm` reads all of it again. Anything different, and nothing is sent: the new review comes
 *     back with what changed. Else the message goes once, by the one way the review named.
 * What went into a turn that ran, and isn't known to be in it, isn't reviewed again: the same comments, or the same added words, wait until
 * it is found or a person says that they looked (`dismiss`, which sends nothing). After a restart, or once this phone lost its access, nobody
 * can say which comments those were, so then no feedback for that chat is.
 * A lost reply is looked up and never repeated. Only what was found there is called arrived, and it is
 * known by the reference the message carries, never by its words (`arrived`). Arrived means that the chat
 * holds it. That the agent read it is nothing any route says.
 *
 * A new turn is held to the place the review shows, as a typed message is (shared/node/target.ts): the desktop starts it there or
 * refuses. A desktop that can't hold one gets none.
 *
 * Nothing goes through the desktop's queue: `send` starts a turn or answers "busy", and a queued prompt
 * would leave later, in whatever mode and folder the chat has then.
 *
 * "sent" on a comment is a mark. The desktop's own window sets it whether or not its message got
 * through (App.tsx designFeedback doesn't wait). Here it is set after the message was taken, on the
 * comments that still are what was sent, and `Outcome.marks` says when that didn't work.
 *
 * Reading a page isn't quite free: the desktop keeps a version whenever the file differs from the last
 * one in its version folder (design_board._read_page). Two pages that share a folder push each other's
 * versions out that way, so such a page is read when a person opens it, and never by the clock.
 *
 * A critique is reviewed and confirmed in the same way, for every request: each can start a run (critique.ts).
 * What came of it stays with the desktop here, so a reply that comes after the screen closed isn't lost.
 */
import { ASKS_NOTHING, continuedName, plainTitle, resume, type CardRef, type Chat, type Condition, type DesktopClient, type Level, type NodeLink, type Question, type SendTarget, type UnsentWhy } from "../node/index.ts";
import { sayRefused, sayUnsent } from "../sessions/place.ts";
import { WORK } from "../sessions/session.ts";
import { createBoardsClient, endsAccess, no, stop, type BoardProblem, type BoardResult, type BoardsClient } from "./client.ts";
import { kindFor, noCritique, type Critique, type CritiqueReview } from "./critique.ts";
import { askGuard, type FeedbackGate, type SendGuard, type Slip } from "./gate.ts";
import { feedbackText, refLine } from "./message.ts";
import { jobChat } from "../rivendellJobs/index.ts";
import { isChatId, isObject, line, MAX_COMMENTS, twinsOf, words, type Board, type BoardRead, type Comment, type ListedBoard } from "./wire.ts";

/** Where feedback goes. turn: a new one starts. steer: into the running one. answer: to the question that waits there. */
export type Way = { k: "turn" } | { k: "steer"; jobId: string; /** Approval cards that wait first. */ cards: number } | { k: "answer"; ref: CardRef };
export interface Target {
  nodeId: string; desktop: string; chatId: string; /** A job's chat goes by its job: its own title can be the prompt. */ title: string; project: string;
  archived: boolean;
  agent: string;
  /** What the message will run in as far as it can be known. Null: it can't. */
  mode: string;
  /** As that desktop's list named them just now. Null: it doesn't say. `account` "": its default login. */
  profile: string | null; account: string | null;
  /** The folder and branch the chat works in there. Null: the desktop doesn't say. */
  folder: string | null; branch: string | null;
  /** Its mode runs commands without asking. */
  free: boolean;
}
export interface Review {
  target: Target;
  board: Board;
  /** The chat that made the board isn't the one this goes to. */
  otherMaker: boolean;
  way: Way;
  comments: Comment[];
  /** Pages with comments in it, or on screen when something was added, and the version looked at. Null: a page at an address, a missing one, or one whose versions are mixed up with another's. */
  pages: { name: string; version: number | null; twins: string[]; /** Other pages of the board that are the same file: changing one changes them. */ sameFile: string[] }[];
  note: string;
  /** Exactly what leaves. */
  text: string;
  /** In its last line. Made for this message alone. */
  ref: string;
  /** What is different from the review before it. Empty for a first one. */
  changed: string[];
  /** The desktop asked whether this belongs in the chat, and started nothing. */
  held: string | null;
  /** A message from this board to this chat went before, and nobody knows whether it arrived. */
  again: boolean;
}
/**
 * What became of the marks. some: comments that had changed, or whose id isn't one comment's alone, were
 * left as they are. failed: nobody knows, or not all took. swept: one changed in the very moment, and its
 * new words read as sent now. unknown: a restart since, so nobody knows which comments were in it.
 */
export type Marks = "done" | "some" | "failed" | "swept" | "unknown";
/** All of a message that outlives the app: no words, no names, no board. `ref` is random. */
export interface UnsureNote { nodeId: string; chatId: string; at: number; ref: string }
/**
 * The phone's storage itself, as AsyncStorage names it, not a wrapper that turns a failed read into null.
 * `getItem` resolves null only when nothing was ever stored, and rejects when it can't tell. That null is
 * taken for a first use. A reject, any other answer, and words that aren't this file's own are "unreadable".
 */
export interface UnsureStore { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<unknown> }
export const UNSURE_KEY = "mystical.boards.unsure";
export type Outcome =
  /** The desktop took it. started: as a new turn. added: into the running one. answered: as the answer. */
  | { k: "taken"; how: "started" | "added" | "answered"; title: string; marks: Marks; /** The mode the turn got, when it isn't the one reviewed. */ ran: string | null }
  /** Its reply was lost, and the chat holds this very message. */
  | { k: "found"; title: string; marks: Marks }
  /** The desktop started it in another chat. */
  | { k: "astray" }
  /** Nobody knows. */
  | { k: "unsure"; title: string; at: number }
  /** The phone can't read what it noted before a restart, so nobody knows whether something is unsure. Nothing is sent. */
  | { k: "unread" };

export interface BoardView {
  nodeId: string; chatId: string; boardId: string;
  level: Level | null;
  board: Board | null;
  page: string;
  /** What the page is now. */
  now: { version: number | null; versions: number[]; html: string | null; url: string | null; missing: boolean; /** What `save` compares: a version number can come again. */ hash: string | null } | null;
  /** An older version, while one is looked at. `html` null: on its way. */
  old: { version: number; html: string | null } | null;
  comments: Comment[];
  twins: { names: string[]; oneFile: boolean };
  /** The page that was on screen left the board, and this other one is here instead. */
  gonePage: string | null;
  /** The last look got through. */
  fresh: boolean;
  looking: boolean;
  problem: BoardProblem | null;
  busy: null | "comment" | "review" | "send";
  review: Review | null;
  outcome: Outcome | null;
  /** What this phone knows of a critique of the page on screen. */
  critique: Critique | null;
  critic: CritiqueReview | null;
}
export interface ListView { level: Level | null; boards: readonly ListedBoard[] | null; fresh: boolean; looking: boolean; problem: BoardProblem | null }
const NO_LIST: ListView = { level: null, boards: null, fresh: false, looking: false, problem: null };

export interface Picked { selector: string; about: string }
export interface BoardDesk {
  get(): BoardView;
  subscribe(changed: () => void): () => void;
  /** `auto`: by the clock. Leaves pages that share versions alone, and says nothing of a failure that is over by the next one. */
  refresh(auto?: boolean): Promise<void>;
  goTo(page: string): Promise<void>;
  /** Null: back to the newest. */
  look(version: number | null): Promise<void>;
  /**
   * A new comment on what is on screen (`hash`), or other words for one that is there (`was`, as it was read).
   * `id` belongs to the draft: keep it while trying again, and it can't become two.
   */
  save(c: { id: string; page: string; hash: string | null; at: Picked | null; text: string; was?: Comment }): Promise<BoardResult<true>>;
  drop(was: Comment): Promise<BoardResult<true>>;
  /** Step 1. Reads only. */
  review(ids: readonly string[], note: string): Promise<BoardResult<Review>>;
  closeReview(): void;
  /** Step 3, with the review that was on screen. `force`: a person said it belongs in this chat after `held`. `again`: one said to send what may have arrived. */
  confirm(r: Review, o?: { force?: boolean; again?: boolean }): Promise<BoardResult<Outcome>>;
  /** The first step of a critique of the page on screen. Reads the chat and the page, and never whether there is a critique. */
  reviewCritique(): Promise<BoardResult<CritiqueReview>>;
  /** The second, with the review that was on screen. Goes out once. What came of it is `critique`. */
  confirmCritique(r: CritiqueReview): Promise<BoardResult<true>>;
  /** Asks nothing. `warned`: a person read the warning about a lost reply, which ends it. */
  closeCritique(warned?: boolean): void;
  /** Looks once more for the messages to this chat whose reply was lost. Sends nothing. */
  check(): Promise<void>;
  /**
   * Puts the outcome away. After "unsure" that is a person's word that they looked: the warning ends.
   * After "unread" it reads once more, and only if that fails too it begins a new, empty note.
   */
  dismiss(): void;
  close(): void;
}
export interface Boards {
  list(nodeId: string, chatId: string): ListView;
  subscribe(changed: () => void): () => void;
  refresh(nodeId: string, chatId: string): Promise<void>;
  open(nodeId: string, chatId: string, boardId: string): BoardDesk;
  /** A new comment's id. */
  newId(): string;
  /** The app learned this phone's level there some other way. */
  saw(nodeId: string, level: Level | null): void;
  /** The app left the screen: reviews close, and a message not sent yet stays here. */
  suspend(): void;
  /** Null: every desktop. */
  forget(nodeId: string | null): void;
}
export interface BoardsOptions {
  link: NodeLink;
  /** The app's own clients: `app.desktop`. Messages go out through these only, and their link has to stand on `gate.link`: a client that doesn't sends nothing. */
  desktop(nodeId: string): DesktopClient;
  gate: FeedbackGate;
  guard: SendGuard;
  /** Keeps the warning about a lost reply over a restart. */
  keep: UnsureStore;
  newId?(): string;
  now?(): number;
}

type Sent = { way: Way; text: string; known: readonly string[]; ids: { id: string; is: string }[]; note: string; board: string; title: string; mode: string | null; /** Taken as this turn, which hadn't begun yet. */ job?: string };
/** A message that left, or is about to, and isn't known to have arrived. */
type Doubt = UnsureNote & { flying: boolean; sent: Sent | null };
interface Desk { client: BoardsClient; lists: Map<string, ListView>; open: Set<{ gone(p: BoardProblem | null, level: Level | null): void; leave(): void; late(): void; critique(): void }>; busy: boolean; asked: Map<string, number>; /** By chat, board and page. */ critiques: Map<string, Critique> }
const MOST = 60_000;
/** All of a comment as it came, whatever this app knows of it, but for its mark. */
const same = (c: Comment): string => JSON.stringify(Object.entries(c.raw).filter(([k]) => k !== "status").sort(([a], [b]) => (a < b ? -1 : 1)));
/** The desktop goes by the id: it would change the first of them, or remove both. */
const TWO = "Two comments on this board share one id. Change this one on the desktop.";
/** A chat of an editor is taken in at its first message, and only a mode picked by hand survives that. */
const EDITORS = new Set(["vscode", "terminal"]);
const textOf = (x: unknown): string | null => (typeof x === "string" && x ? x : null);
/** The mode a turn got, which its row says. */
const modeOf = (turn: unknown): string | null => (isObject(turn) ? textOf(turn.permission_mode) : null);
/** The board is on the machine the chat runs on, and one desktop doesn't pass a phone on to the next. */
const elsewhere = (chat: Chat, session: Chat, row: Chat | undefined): boolean => !!(chat.mirror || chat.origin?.startsWith("mirror:") || session.node || row?.node);
const nameOf = (chat: Chat): string => jobChat(chat)?.title ?? continuedName(chat) ?? (plainTitle(chat)?.trim() || "New chat");
const random = (): string => `p${Date.now().toString(36)}${Array.from({ length: 3 }, () => Math.floor(Math.random() * 2 ** 32).toString(36)).join("")}`.slice(0, 40);

export function createBoards(o: BoardsOptions): Boards {
  const desks = new Map<string, Desk>(), heard = new Set<() => void>(), newId = o.newId ?? random, now = o.now ?? Date.now;
  const tell = () => { for (const f of [...heard]) f(); };
  const deskOf = (id: string): Desk => {
    let d = desks.get(id);
    if (!d) desks.set(id, d = { client: createBoardsClient(o.link, id), lists: new Map(), open: new Set(), busy: false, asked: new Map(), critiques: new Map() });
    return d;
  };
  let doubts: Doubt[] = [], broken = false, all = false, writing: Promise<unknown> = Promise.resolve();
  const gone = new Set<string>(), everyBoard = () => { for (const d of desks.values()) for (const b of [...d.open]) b.late(); };
  const isNote = (x: unknown): x is UnsureNote => isObject(x) && typeof x.nodeId === "string" && isChatId(x.chatId) && typeof x.at === "number" && typeof x.ref === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(x.ref);
  /** One row that can't be read may be the one that matters, so then none of them count as read. */
  async function load(): Promise<void> {
    try {
      const got: unknown = await o.keep.getItem(UNSURE_KEY), kept: unknown = got === null ? { v: 1, rows: [] } : typeof got === "string" ? JSON.parse(got) : null;
      if (!isObject(kept) || kept.v !== 1 || !Array.isArray(kept.rows) || !kept.rows.every(isNote)) throw new Error("not this app's note");
      const have = new Set(doubts.map((x) => x.ref));
      doubts = [...(kept.rows as UnsureNote[]).filter((x) => !all && !gone.has(x.nodeId) && !have.has(x.ref)).map(({ nodeId, chatId, at, ref }): Doubt => ({ nodeId, chatId, at, ref, flying: false, sent: null })), ...doubts];
      broken = false;
    } catch { broken = !all; }
    everyBoard();
  }
  const ready = load();
  /** Writes what is so when its turn comes, never what was so when it was asked: an unpairing in between stays. True: it is there to be read. */
  const save_ = async (): Promise<boolean> => {
    await ready;
    if (broken) return false;
    const mine = writing.then(async () => {
      const text = JSON.stringify({ v: 1, rows: doubts.map(({ nodeId, chatId, at, ref }) => ({ nodeId, chatId, at, ref })) });
      await o.keep.setItem(UNSURE_KEY, text);
      return await o.keep.getItem(UNSURE_KEY) === text;
    });
    writing = mine.catch(() => {});
    return mine.catch(() => false);
  };
  /** It is known what became of these. A store that fails now only warns once too often. */
  const settled = (...xs: Doubt[]) => { doubts = doubts.filter((x) => !xs.includes(x)); void save_(); };
  /** A person's word that they looked, where the note can't be read. */
  async function anew(): Promise<void> {
    await ready;
    if (broken) await load();
    if (!broken) return;
    broken = false;
    if (!await save_()) broken = true;
    everyBoard();
  }
  /** Everything of that desktop, and any answer still on its way. */
  function wipe(nodeId: string, level: Level | null, problem: BoardProblem | null) {
    const d = desks.get(nodeId);
    if (!d) return;
    desks.delete(nodeId);
    for (const x of doubts) if (x.nodeId === nodeId) x.sent = null;
    if (problem || level) deskOf(nodeId).lists = new Map([...d.lists.keys()].map((c) => [c, { ...NO_LIST, level, problem }]));
    for (const b of [...d.open]) b.gone(problem, level);
    tell();
  }
  const live = (nodeId: string, d: Desk) => desks.get(nodeId) === d;
  /** Who answers there, and whether this phone may do anything here. */
  async function who(nodeId: string, app = o.desktop(nodeId)): Promise<BoardResult<string>> {
    const got = await app.connect();
    if (!got.ok) return got;
    return got.value.info.level === "admin" ? { ok: true, value: got.value.info.name } : no({ kind: "access", message: got.value.info.level });
  }

  function open(nodeId: string, chatId: string, boardId: string): BoardDesk {
    const open_ = () => doubts.filter((x) => x.nodeId === nodeId && x.chatId === chatId && !x.flying);
    let d = deskOf(nodeId), closed = false, asked = 0, visit = 0, hash = "";
    const listeners = new Set<() => void>();
    const start = (): BoardView => ({ nodeId, chatId, boardId, level: null, board: null, page: "", now: null, old: null, comments: [], twins: { names: [], oneFile: false }, gonePage: null, fresh: false, looking: false, problem: null, busy: null, review: null, outcome: null, critique: null, critic: null });
    let v = start();
    const pageKey = (page: string) => `${chatId}\n${boardId}\n${page}`;
    const put = (more: Partial<BoardView>) => { v = { ...v, ...more }; v.critique = d.critiques.get(pageKey(v.page)) ?? null; for (const f of [...listeners]) f(); };
    /** Still this screen, on this pairing. */
    const here = (then: Desk) => !closed && d === then && live(nodeId, then);
    const me = {
      gone(problem: BoardProblem | null, level: Level | null) { visit++; asked++; hash = ""; d = deskOf(nodeId); d.open.add(me); v = { ...start(), level, problem }; put({}); me.late(); },
      leave() { visit++; if (v.review || v.critic || v.busy === "review") put({ review: null, critic: null, ...(v.busy === "review" ? { busy: null } : {}) }); },
      late() { const x = open_().at(-1); if (broken) put({ outcome: { k: "unread" } }); else if (v.outcome?.k === "unread") { put({ outcome: null }); me.late(); } else if (x && !v.outcome) put({ outcome: { k: "unsure", title: x.sent?.title ?? "", at: x.at } }); },
      critique() { put({}); },
    };
    d.open.add(me);
    me.late();

    /** Puts a failure where it belongs. */
    function failed(then: Desk, p: BoardProblem): BoardProblem {
      if (!here(then)) return p;
      if (endsAccess(p)) wipe(nodeId, p.kind === "access" && (p.message === "run" || p.message === "work") ? p.message : null, p);
      else if (p.kind === "gone" && p.what === "board") { hash = ""; put({ board: null, now: null, old: null, comments: [], review: null, critic: null, fresh: false, problem: p }); }
      else put({ fresh: false, problem: p });
      return p;
    }
    function took(r: BoardRead) {
      const has = (name: string) => r.board.pages.some((p) => p.name === name), page = has(v.page) ? v.page : r.page, moved = r.page !== page;
      const twins = twinsOf(r.board, page), had = page === v.page ? v.now : null;
      if (page !== v.page) put({ old: null, now: null, ...(v.page ? { gonePage: v.page } : {}) });          // the page on screen left the board: the desktop's first one is here instead
      if (!has(page)) { put({ level: "admin", board: r.board, comments: r.comments, page: "", now: null, twins, fresh: true, problem: null }); hash = ""; return; }
      if (!moved && (r.html !== null || r.url || r.missing)) hash = r.url || r.missing ? "" : r.hash;
      put({ level: "admin", board: r.board, comments: r.comments, page, twins, fresh: true, problem: null,
        ...(moved ? {} : { now: { version: r.version, versions: r.versions, hash: r.hash || null, url: r.url, missing: r.missing, html: r.url || r.missing ? null : r.html ?? had?.html ?? null } }) });
    }
    async function refresh(auto = false): Promise<void> {
      if (closed || (auto && (v.looking || v.busy || v.twins.names.length > 0 || !v.board))) return;
      const then = d, turn = ++asked;
      if (!auto) put({ looking: true });
      const at = await who(nodeId), got = at.ok ? await then.client.read(chatId, boardId, v.page || undefined, hash || undefined) : at;
      if (!here(then) || turn !== asked) return;
      put({ looking: false });
      if (got.ok) took(got.value); else failed(then, got.problem);
    }
    /** One thing at a time to a desktop, on this phone. `act` gets a way to ask whether it may still go on. */
    async function alone<T>(busy: "comment" | "review" | "send", act: (then: Desk, still: () => boolean) => Promise<BoardResult<T>>): Promise<BoardResult<T>> {
      const then = d, mine = visit;
      if (closed) return stop("left");
      if (then.busy) return stop("busy");
      then.busy = true;
      asked++;                                    // a look from before must not write over what this one finds
      put({ busy, looking: false });
      try {
        const got = await act(then, () => here(then) && visit === mine);
        if (!got.ok && got.problem.kind !== "not_done" && got.problem.kind !== "invalid" && got.problem.kind !== "conflict") failed(then, got.problem);
        return got;
      } finally {
        then.busy = false;
        if (here(then)) put({ busy: null });
      }
    }

    // ── Comments ───────────────────────────────────────────────────────────────

    const save: BoardDesk["save"] = (c) => alone("comment", async (then, still) => {
      const text = words(c.text).trim();
      if (!text) return no({ kind: "invalid", message: "Write something first." });
      const at = await who(nodeId);
      if (!at.ok) return at;
      const got = await then.client.read(chatId, boardId, c.page, c.page === v.page ? hash || undefined : undefined);
      if (!got.ok) return got;
      if (!still()) return stop("left");
      const r = got.value, there = r.comments.find((x) => x.id === c.id);
      if (r.comments.filter((x) => x.id === c.id).length > 1) return stop("changed", TWO);
      if (c.page === v.page) took(r);
      if (!r.board.pages.some((p) => p.name === c.page)) return stop("changed", "That page isn't on the board any more.");
      if (there && !there.marked && there.text === text) return { ok: true, value: true };      // the try before this one did arrive
      if (c.was && (!there || same(there) !== same(c.was) || there.marked !== c.was.marked)) return stop("changed", "That comment was changed or removed on the desktop.");
      if (!c.was && c.hash !== null && r.hash !== c.hash) return stop("changed", `The page is at version ${r.version ?? "?"} now. Look whether your comment still fits.`);
      if (!there && r.comments.length >= MAX_COMMENTS) return stop("full");
      const body = c.was ? { ...c.was.raw, text, status: "open" }
        : { id: c.id, kind: "comment", page: c.page, text, x: 0, y: 0, status: "open", selector: c.at?.selector ?? "", about: c.at?.about ?? "", path: "" };
      const sent = await then.client.put(chatId, boardId, body);
      return settle(then, sent, (rows) => rows.find((x) => x.id === c.id)?.text === text);
    });
    const drop: BoardDesk["drop"] = (was) => alone("comment", async (then, still) => {
      const at = await who(nodeId);
      if (!at.ok) return at;
      const got = await then.client.read(chatId, boardId, v.page || undefined, hash || undefined);
      if (!got.ok) return got;
      if (!still()) return stop("left");
      took(got.value);
      const there = got.value.comments.find((x) => x.id === was.id);
      if (got.value.comments.filter((x) => x.id === was.id).length > 1) return stop("changed", TWO);
      if (!there) return { ok: true, value: true };
      if (same(there) !== same(was)) return stop("changed", "That comment was changed on the desktop, so it is still there.");
      return settle(then, await then.client.drop(chatId, boardId, was.id), (rows) => !rows.some((x) => x.id === was.id));
    });
    /** What became of a write: off its answer, or with that lost, off one more read. */
    async function settle(then: Desk, sent: BoardResult<Comment[]>, done: (rows: Comment[]) => boolean): Promise<BoardResult<true>> {
      if (!sent.ok && sent.problem.kind !== "uncertain") return sent;
      let rows = sent.ok ? sent.value : null;
      if (!rows) { const again = await then.client.read(chatId, boardId, v.page || undefined, hash || undefined); rows = again.ok ? again.value.comments : null; }
      if (rows && here(then)) put({ comments: rows });
      return rows && done(rows) ? { ok: true, value: true } : no({ kind: "uncertain", message: "it isn't among the board's comments" });
    }

    // ── Feedback ───────────────────────────────────────────────────────────────

    type Gathered = { review: Review; /** For a new turn: where it may run, and what it depends on. Asked for before anything else here is read. */ to: { target: SendTarget; onlyIf: Condition } | null; known: string[]; parts: Record<string, string> };
    async function gather(then: Desk, ids: readonly string[], note: string, ref: string): Promise<BoardResult<Gathered>> {
      await ready;
      if (broken) return stop("store");
      const first_ = askGuard(o.guard, nodeId, chatId);
      if (first_) return stop(first_.why, first_.message);
      const app = o.desktop(nodeId), before = o.gate.passed(nodeId), at = await who(nodeId, app); // the very client that is asked for the word below: it goes by what that desktop lists
      if (!at.ok) return at;
      if (o.gate.passed(nodeId) === before) return stop("guard");
      // First: a change after this word is a refusal, there or here. Only a new turn needs it.
      const to = await app.sendTarget(chatId, { onlyIf: true }), there = `Nothing was sent. Your comments stay on the board.${note ? " What you added here is only on this phone, so type it again there." : ""} Send the feedback on ${at.value}.`;
      const [seen, rows, set] = [await resume(app, chatId, { tail: 1 }), await app.chats(), await app.controls.settings(chatId)];
      if (!seen.ok) return seen.problem.kind === "not_found" ? no({ kind: "unavailable", why: "missing", message: seen.problem.message }) : seen;
      if (!rows.ok) return rows;
      if (rows.value.stale) return stop("unclear", "the desktop's list of chats is an old one");
      if (!set.ok) return set.problem.kind === "unavailable" || set.problem.kind === "queue" ? stop("unclear", "its permission mode can't be read") : no(set.problem);
      const { page: p, run, state } = seen.value, row = rows.value.sessions.find((c) => c.id === chatId), chat: Chat = { ...p.session, ...row };
      if (elsewhere(chat, p.session, row)) return stop("elsewhere");
      if (state === "unclear") return stop("unclear", "the desktop's own reads disagree about the running turn");
      const ask = run?.pending.find((c) => c.kind === "question");
      // One that only waits for background work takes a new message as its next turn, as the composer does it.
      const way: Way = ask && run && seen.value.turn ? { k: "answer", ref: { chatId, jobId: seen.value.turn.id, card: ask } }
        : run && !run.exited && run.status === "running" && seen.value.turn ? { k: "steer", jobId: seen.value.turn.id, cards: run.pending.length } : { k: "turn" };

      let board: Board | null = null, all: Comment[] = [];
      const first = await then.client.read(chatId, boardId, v.page || undefined, hash || undefined);
      if (!first.ok) return first;
      board = first.value.board; all = first.value.comments;
      const chosen = ids.map((id) => all.find((c) => c.id === id)).filter((c) => c !== undefined && board!.pages.some((x) => x.name === c.page)) as Comment[];
      const doubt = open_().find(({ sent: s }) => !s || (s.way.k === "steer" && s.board === boardId && (chosen.some((c) => s.ids.some((x) => x.id === c.id && x.is === same(c))) || (!!note && note === s.note))));
      if (doubt) { if (here(then)) put({ review: null, outcome: { k: "unsure", title: doubt.sent?.title ?? "", at: doubt.at } }); return stop("doubt"); }
      // After that: "send it on the desktop" is no advice for what may be there already.
      if (way.k === "turn" && !to.ok && to.why === "unchecked") return stop("unchecked", `${at.value} can't check yet, as a message starts a turn there, that the page, the chat and its settings are still what you reviewed. ${there}`);
      const pages: Review["pages"] = [], versions = new Map<string, number>(), hashes: string[] = [];
      // What is added is about the page on screen too, though the message doesn't name it.
      const about = (name: string) => chosen.some((c) => c.page === name) || (way.k === "turn" && (!!note || !chosen.length) && name === first.value.page);
      const held: { name: string; version: number | null; hash: string }[] = [];
      for (const x of board.pages) {
        if (!about(x.name)) continue;
        const twins = twinsOf(board, x.name).names, sameFile = x.url ? [] : board.pages.filter((y) => y !== x && !y.url && y.file === x.file).map((y) => y.name), got = x.url || (twins.length && way.k !== "turn") ? null : x.name === first.value.page ? first : await then.client.read(chatId, boardId, x.name, x.name === v.page ? hash || undefined : undefined);
        if (got && !got.ok) return got;
        const version = got && !got.value.missing && !twins.length ? got.value.version : null;
        if (version !== null) versions.set(x.name, version);
        hashes.push(`${x.name}\n${x.file}\n${got?.value.hash ?? ""}\n${version}`);
        pages.push({ name: x.name, version, twins, sameFile });
        if (way.k !== "turn") continue;
        if (!got || got.value.missing || !got.value.hash) return stop("unchecked", `${x.url ? `The page “${x.name}” is at an address, so nobody can check that it still is what you saw.` : `The page “${x.name}” can't be read there now.`} ${there}`);
        held.push({ name: x.name, version, hash: got.value.hash });
      }
      // The desktop trims what it takes, and the words are what a lost reply is looked up by.
      const text = feedbackText(board, chosen, note, versions, ref).trim(), next = EDITORS.has(chat.origin ?? "") ? textOf(p.session.permission_mode) : set.value.permissionMode ?? null;
      // A running turn keeps the mode it began with, or was switched: only when both say the same is it known.
      // One that began in Plan leaves it when its plan is approved, and no route says so.
      const mode = way.k === "turn" ? next : modeOf(seen.value.turn) === next && next !== "plan" ? next : null, place = (k: "cwd" | "branch") => textOf((row as Record<string, unknown> | undefined)?.[k]) ?? textOf((p.session as unknown as Record<string, unknown>)[k]);
      if (way.k === "turn" && chat.missing) return stop("folder");
      if (mode === null) return stop("mode");
      // Its words say "around here", and what is around there is only on the board: nothing holds the marks.
      const drawn = way.k === "turn" ? chosen.find((c) => c.kind === "draw") : undefined;
      if (drawn) return stop("unchecked", `One of the chosen comments is a drawing on “${drawn.page}”. Its marks stay on the board and can change before the agent looks at them. Nothing was sent. Your comments stay on the board. Choose a plain comment in place of the drawing, or send the feedback on ${at.value}.${note ? " What you added here is only on this phone, so type it again there." : ""}`);
      const held_ = way.k === "turn" && to.ok ? to.value : null, where = held_?.where ?? null, onlyIf = held_?.onlyIf ?? null;
      if (way.k === "turn" && !to.ok) return to.why && to.why !== "denied" ? stop("place", `Nothing was sent. ${sayUnsent(to.why, at.value)}`) : no(to.problem);
      if (where && (!where.machine.here || where.folder === null)) return stop("place", `Nothing was sent. ${sayUnsent("unverified", at.value)}`);
      if (way.k === "turn" && (!onlyIf || onlyIf.turn !== (seen.value.turn?.id ?? null))) return stop("changed", "Something else happened in this chat just now. Nothing was sent. Look at it, then review again.");
      const target: Target = { nodeId, desktop: at.value, chatId, title: nameOf(chat), project: chat.project, archived: !!p.session.archived, agent: chat.agent ?? "", mode, profile: chat.profile_id ?? null, account: typeof chat.account === "string" ? chat.account : null, folder: where ? where.folder : place("cwd"), branch: where ? textOf(where.branch) : place("branch"), free: ASKS_NOTHING.has(mode) };
      const last = askGuard(o.guard, nodeId, chatId);
      if (last) return stop(last.why, last.message);
      return { ok: true, value: {
        known: p.turns.map((t) => t.id), to: held_ && onlyIf ? { target: held_.target, onlyIf: { ...onlyIf, design: { board: board.id, pages: held } } } : null,
        review: { target, board, otherMaker: !!board.maker && board.maker !== chatId, way, comments: chosen, pages, note, text, ref, changed: [], held: null, again: open_().length > 0 },
        parts: {
          "the chat": JSON.stringify([target.desktop, target.title, chat.title, target.project, target.archived]),
          "the folder or branch it works in": JSON.stringify([place("cwd"), place("branch"), target.folder, target.branch, held_?.target ?? null]), // the list's word too
          "the agent, account, profile, model or permission mode": JSON.stringify([target.agent, target.account, target.profile, p.session.profile_id ?? null, set.value.model, target.mode, onlyIf?.runs ?? null]),
          "the chat's last turn": JSON.stringify(onlyIf && [onlyIf.turn, onlyIf.at]),
          "what the chat is doing": way.k === "answer" ? JSON.stringify([way.k, way.ref.jobId, way.ref.card.request_id, way.ref.card.questions]) : way.k === "steer" ? JSON.stringify([way.k, way.jobId, way.cards]) : way.k,
          "the board": JSON.stringify([board.id, board.title, board.maker]),
          "a page": JSON.stringify(hashes),
          "a comment": JSON.stringify([ids.length, chosen.map((c) => [same(c), c.marked])]),
        } } };
    }
    let base: { of: Review; parts: Record<string, string>; ids: readonly string[]; to: Gathered["to"] } | null = null;
    const show = (g: Gathered, ids: readonly string[], changed: string[], held: string | null) => { const review = { ...g.review, changed, held }; base = { of: review, parts: g.parts, ids, to: g.to }; put({ review }); return review; };

    const review: BoardDesk["review"] = (ids, note) => alone("review", async (then, still) => {
      const got = await gather(then, ids, words(note).trim(), newId());
      if (!got.ok) return got;
      if (!still()) return stop("left");
      const r = got.value.review;
      if (r.comments.length < new Set(ids).size) return stop("changed", "Some of the chosen comments, or their pages, are gone from the board. Look at the list again.");
      if (!r.comments.length && !r.note) return stop("changed", "Nothing is left to send: the comments, or their pages, are gone.");
      if (r.text.length > MOST) return stop("too_long");
      return { ok: true, value: show(got.value, ids, [], null) };
    });

    const confirm: BoardDesk["confirm"] = (r, how = {}) => alone("send", async (then, still) => {
      const from = base;
      if (!from || from.of !== r || v.review !== r || (r.held !== null) !== !!how.force || (r.again && !how.again)) return stop("changed");
      const got = await gather(then, from.ids, r.note, r.ref);
      if (!got.ok) return got;
      if (!still()) return stop("left");
      const changed = Object.keys(from.parts).filter((k) => from.parts[k] !== got.value.parts[k]);
      if (r.text !== got.value.review.text && !changed.length) changed.push("the message");
      if (got.value.review.again && !r.again) changed.push("the last try, which nobody confirmed");
      if (changed.length) {
        const left = got.value.review.comments.length || got.value.review.note;
        if (left) show(got.value, from.ids, changed, null); else put({ review: null });
        return stop("changed");
      }
      // What was read just now could only stop it. What goes is what the person read.
      const { way, text, ref } = r, to = from.to;
      if (way.k === "turn" && !to) return stop("unchecked");
      const x: Doubt = { nodeId, chatId, at: now(), ref, flying: true, sent: { way, text, known: got.value.known, ids: r.comments.map((c) => ({ id: c.id, is: same(c) })), note: r.note, board: boardId, title: r.target.title, mode: r.target.mode } };
      // Noted before it leaves: a phone that dies on the way still knows that something may have gone.
      doubts.push(x);
      const noted = await save_(), may = () => (!still() ? { why: "left", message: "" } as const : askGuard(o.guard, nodeId, chatId));
      const off = may() ?? (noted ? null : { why: "store", message: "" } as const);
      if (off) { settled(x); return stop(off.why, off.message); }
      const slip: Slip = { nodeId, chatId, ref, text, used: false, off: null, may,
        way: way.k === "turn" ? { k: "turn", mode: r.target.mode, ...to! } : way.k === "steer" ? { k: "steer", jobId: way.jobId } : { k: "answer", jobId: way.ref.jobId, requestId: way.ref.card.request_id } };
      const back = o.gate.hand(slip);
      try { return await dispatch(then, still, x, slip, { ...got.value, to }, from.ids, r, !!how.force); } finally { back(); }
    });
    async function dispatch(then: Desk, still: () => boolean, x: Doubt, slip: Slip, got: Gathered, ids: readonly string[], r: Review, force: boolean): Promise<BoardResult<Outcome>> {
      const app = o.desktop(nodeId), { way, text, ref } = r;
      base = null;                                // whatever comes now, this review sends nothing more
      const refused = (problem: BoardProblem, why?: UnsentWhy) => { settled(x); if (here(then)) put({ review: null }); return slip.off ? stop(slip.off.why as "guard", slip.off.message) : why && why !== "denied" ? stop("place", `${sayRefused(why)} ${sayUnsent(why, r.target.desktop)}`) : no(problem); };
      if (way.k === "turn") {
        const a = await app.send({ chatId, project: r.target.project, prompt: text, key: ref, ...got.to!, permissionMode: r.target.mode, confirmed: r.target.free, ...(force ? { force: true } : {}) });
        if (a.ok && a.value.state === "held") {
          settled(x);
          if (still()) show(got, ids, [], a.value.reason || "It looks like another subject.");
          return stop("changed");
        }
        if (a.ok && a.value.state === "started" && a.value.unconfirmed) { x.sent!.job = a.value.jobId; return lost(then, x); }
        if (a.ok && a.value.state === "started") return a.value.chatId === chatId ? done(then, x, x.sent!, "started", a.value.jobId) : astray(then, x);
        if (a.ok) return lost(then, x);
        if (a.problem.kind !== "uncertain" || slip.off) return refused(a.problem, a.why);
        return lost(then, x);
      }
      const a = way.k === "steer" ? await app.steer(way.jobId, text, undefined, chatId)
        : await app.answerQuestion(way.ref, (way.ref.card.questions ?? []).map((q: Question, n) => ({ header: q.header, labels: [], ...(n === 0 ? { notes: text } : {}) })));
      if (a.ok) return done(then, x, x.sent!, way.k === "steer" ? "added" : "answered");
      return a.problem.kind === "uncertain" && !slip.off ? lost(then, x) : refused(a.problem);
    }

    /** `s` null: this phone was restarted since, and kept neither the words nor which comments were in it. */
    async function done(then: Desk, x: Doubt, s: Sent | null, how: "started" | "added" | "answered" | null, jobId?: string): Promise<BoardResult<Outcome>> {
      settled(x);
      const marks = s ? await mark(then, s) : "unknown", title = s?.title ?? "";
      let ran: string | null = null;
      if (s && jobId && live(nodeId, then)) {
        // The gate named the mode. Whether the turn got it is read off the turn.
        const page = await o.desktop(nodeId).chat(chatId, { tail: 1 }), mode = page.ok ? modeOf(page.value.turns.find((t) => t.id === jobId)) : null;
        if (mode !== null && mode !== s.mode) ran = mode;
      }
      const outcome: Outcome = how ? { k: "taken", how, title, marks, ran } : { k: "found", title, marks };
      if (here(then)) put({ review: null, outcome });
      return { ok: true, value: outcome };
    }
    /** The desktop runs a chat it can't find as the project's latest one (store.resolve_session). */
    function astray(then: Desk, x: Doubt): BoardResult<Outcome> {
      settled(x);
      const outcome: Outcome = { k: "astray" };
      if (here(then)) put({ review: null, outcome });
      return { ok: true, value: outcome };
    }
    /**
     * Marks what was sent, where it still is exactly that. The route goes by the id alone and answers with
     * the rows as they then are, so an edit in the moment between the look and the mark can't be kept out,
     * only seen in that answer: "swept". It isn't put back, since that could undo a still newer edit.
     */
    async function mark(then: Desk, s: Sent): Promise<Marks> {
      if (!s.ids.length) return "done";
      if (!live(nodeId, then)) return "failed";
      const shown = s.board === boardId;          // a lost one can be of another board of this chat
      const got = await then.client.read(chatId, s.board, (shown && v.page) || undefined, (shown && hash) || undefined);
      if (!got.ok || !live(nodeId, then)) return "failed";
      const alone_ = (rows: Comment[], id: string) => { const all = rows.filter((c) => c.id === id); return all.length === 1 ? all[0]! : null; };
      const mine = s.ids.filter(({ id, is }) => { const c = alone_(got.value.comments, id); return c !== null && same(c) === is; });
      if (!mine.length) { if (shown && here(then)) put({ comments: got.value.comments }); return "some"; }
      const set = await then.client.mark(chatId, s.board, mine.map((m) => m.id));
      if (!set.ok) return "failed";
      if (shown && here(then)) put({ comments: set.value });
      const now_ = mine.map(({ id, is }) => { const c = alone_(set.value, id); return !c ? "gone" : same(c) !== is ? "other" : c.marked ? "ok" : "not"; });
      return now_.includes("other") ? "swept" : now_.includes("not") ? "failed" : mine.length < s.ids.length || now_.includes("gone") ? "some" : "done";
    }
    async function lost(then: Desk, x: Doubt): Promise<BoardResult<Outcome>> {
      const { sent: s } = x;
      if (doubts.includes(x) && live(nodeId, then) && await arrived(x)) return done(then, x, s, null);
      x.flying = false;
      const outcome: Outcome = { k: "unsure", title: s?.title ?? "", at: x.at };
      if (here(then)) put({ review: null, outcome });
      return { ok: true, value: outcome };
    }
    /**
     * Reads only. True: this very message is in the chat, and a turn it began has worked: one the desktop refused at the last moment is on record too. The same words aren't enough: what ties it is the
     * reference in its last line, made for this one send, in a place that came after it left, with nobody
     * else named as its sender (a prompt typed at the desktop says "dashboard", a phone's names nobody).
     */
    async function arrived(x: Doubt): Promise<boolean> {
      const app = o.desktop(nodeId), s = x.sent, end = refLine(x.ref);
      const is = (text: unknown, by?: unknown) => !by && typeof text === "string" && (s ? text.trim() === s.text : text.trim().endsWith(end));
      const steered = (e: { type: string }) => e.type === "steer" && is((e as { text?: unknown }).text, (e as { sent_by?: unknown }).sent_by);
      if (s?.job) { const run = await app.run(s.job, 0); return run.ok && (run.value.status === "done" || run.value.events.some((e) => WORK.has(e.type))); }
      if (s?.way.k === "steer") { const run = await app.run(s.way.jobId, 0); if (run.ok && run.value.events.some(steered)) return true; }
      const page = await app.chat(chatId, { tail: 5 });
      if (!page.ok) return false;
      if ((!s || s.way.k === "turn") && page.value.turns.some((t) => !s?.known.includes(t.id) && is(t.prompt, t.sent_by) && (t.status === "done" || page.value.events.some((e) => e.turn_id === t.id && WORK.has(e.type))))) return true;
      return page.value.events.some((e) => {
        if (steered(e)) return !s || (s.way.k === "steer" && e.turn_id === s.way.jobId);
        const a = e as { type: string; request_id?: unknown; answers?: unknown };
        return a.type === "question_answered" && (!s || (s.way.k === "answer" && e.turn_id === s.way.ref.jobId && a.request_id === s.way.ref.card.request_id))
          && Array.isArray(a.answers) && a.answers.some((q) => isObject(q) && is(q.notes, (e as { sent_by?: unknown }).sent_by));
      });
    }

    // ── A critique ─────────────────────────────────────────────────────────────

    /** Why no request may leave now. Files in the composer don't go along with one, so they are no reason. */
    const kept = () => { const g = askGuard(o.guard, nodeId, chatId); return !g || g.why === "files" ? null : g.why === "held" ? stop("held", g.message) : stop("critique", "This app couldn't check whether a request may leave for this chat, so nothing was asked."); };
    async function look_(then: Desk, page: string): Promise<BoardResult<{ review: CritiqueReview; read: BoardRead; parts: Record<string, string> }>> {
      const off = kept();
      if (off) return off;
      const known = then.critiques.get(pageKey(page)) ?? null;
      if (known?.k === "unsure") return stop("critique", "The last reply was lost. Read that warning first. Nothing was asked.");
      const app = o.desktop(nodeId), at = await who(nodeId);
      if (!at.ok) return at;
      const [one, rows] = [await app.chat(chatId, { tail: 1 }), await app.chats()];
      if (!one.ok) return one.problem.kind === "not_found" ? no({ kind: "unavailable", why: "missing", message: one.problem.message }) : one;
      if (!rows.ok) return rows;
      if (rows.value.stale) return stop("critique", "The desktop's list of chats is an old one, so nothing was asked. Look again in a moment.");
      const row = rows.value.sessions.find((c) => c.id === chatId), chat: Chat = { ...one.value.session, ...row };
      if (elsewhere(chat, one.value.session, row)) return stop("critique", "This chat runs on another machine, and a phone can't pass through one desktop to the next. Nothing was asked.");
      const got = await then.client.read(chatId, boardId, page, hash || undefined);
      if (!got.ok) return got;
      const read = got.value, { board, version } = read, none = noCritique(board, page, read);
      if (none) return stop("critique", none);
      const cwd = (row as Record<string, unknown> | undefined)?.cwd ?? (one.value.session as unknown as Record<string, unknown>).cwd;
      return { ok: true, value: { read,
        review: { desktop: at.value, chat: line(nameOf(chat)), project: line(chat.project), board: board.title, page, version: version!, hash: read.hash, kind: kindFor(known), changed: [] },
        parts: {
          // The chat's own login. The one that pays is the desktop's default, which no safe read names (README).
          "the chat, its project or its own login": JSON.stringify([at.value, nameOf(chat), chat.title, chat.project, cwd ?? null, chat.account ?? null, chat.profile_id ?? null]),
          "the board": JSON.stringify([board.title, board.maker]),
          "the page": JSON.stringify([version, read.hash, board.pages.find((p) => p.name === page)]),
          "what is known of a critique": kindFor(known),
        } } };
    }
    let asking: { of: CritiqueReview; parts: Record<string, string> } | null = null;
    const reviewCritique: BoardDesk["reviewCritique"] = () => alone("review", async (then, still) => {
      const page = v.page, got = await look_(then, page);
      if (!got.ok) return got;
      if (!still() || v.page !== page) return stop("left");
      took(got.value.read);
      asking = { of: got.value.review, parts: got.value.parts };
      put({ critic: got.value.review });
      return { ok: true, value: got.value.review };
    });
    const confirmCritique: BoardDesk["confirmCritique"] = (r) => alone("send", async (then, still) => {
      const from = asking, on = () => v.critic === r && v.page === r.page;
      if (!from || from.of !== r || !on()) return stop("changed");
      const got = await look_(then, r.page);
      if (!got.ok) return got;
      if (!still() || !on()) return stop("left");
      took(got.value.read);
      const { review: next, parts } = got.value, changed = Object.keys(parts).filter((k) => parts[k] !== from.parts[k]);
      if (changed.length) {
        const review = { ...next, changed };
        asking = { of: review, parts };
        put({ critic: review });
        return stop("changed");
      }
      const off = kept();
      if (off) return off;
      asking = null;                              // whatever comes now, this review asks nothing more
      const key = pageKey(r.page), before = then.critiques.get(key), set = (c: Critique | undefined) => {
        if (!live(nodeId, then)) return;
        if (c) then.critiques.set(key, c); else then.critiques.delete(key);
        for (const b of [...then.open]) b.critique();
      };
      set({ k: "asking" });
      put({ critic: null });
      const a = await then.client.critique(chatId, boardId, r.page, r.kind === "new");
      if (!a.ok) {
        const lost_ = a.problem.kind === "uncertain";
        set(lost_ ? { k: "unsure" } : before);
        return lost_ ? { ok: true, value: true } : a;
      }
      const c = a.value, began = c.k === "running" && c.began, read = r.kind === "read";
      set({ ...c, asked: began ? { version: r.version, hash: r.hash } : read && before && "asked" in before ? before.asked : null, again: began && read });
      return { ok: true, value: true };
    });

    return {
      get: () => v,
      subscribe(f) { listeners.add(f); return () => { listeners.delete(f); }; },
      refresh,
      async goTo(page) {
        if (closed || page === v.page) return;
        hash = "";
        put({ page, gonePage: null, now: null, old: null, twins: v.board ? twinsOf(v.board, page) : v.twins });
        await refresh();
      },
      async look(version) {
        const then = d, page = v.page;
        if (closed || version === null || version === v.now?.version) { put({ old: null }); return; }
        put({ old: { version, html: null } });
        const at = await who(nodeId), got = at.ok ? await then.client.version(chatId, boardId, page, version) : at;
        if (!here(then) || v.page !== page || v.old?.version !== version) return;
        if (got.ok) put({ old: { version, html: got.value } }); else { put({ old: null }); failed(then, got.problem); }
      },
      save, drop, review, reviewCritique, confirmCritique,
      closeCritique(warned) {
        asking = null; visit++;
        if (warned && v.critique?.k === "unsure") { d.critiques.delete(pageKey(v.page)); for (const b of [...d.open]) b.critique(); }
        put({ critic: null });
      },
      closeReview() { base = null; visit++; put({ review: null }); },
      confirm,
      async check() {
        if (!open_().length) return;
        await alone("review", async (then) => {
          const at = await who(nodeId);
          if (!at.ok) return at;
          for (const x of open_()) if (await arrived(x)) await done(then, x, x.sent, null);
          const left = open_().at(-1);
          if (left && here(then)) put({ outcome: { k: "unsure", title: left.sent?.title ?? "", at: left.at } });
          return left ? stop("unclear") : { ok: true, value: true };
        });
      },
      dismiss() { const was = v.outcome; if (was?.k === "unsure") settled(...open_().filter((x) => x.at === was.at)); if (was?.k === "unread") void anew(); else { put({ outcome: null }); me.late(); } },
      close() { closed = true; visit++; d.open.delete(me); listeners.clear(); },
    };
  }

  return {
    list: (nodeId, chatId) => desks.get(nodeId)?.lists.get(chatId) ?? NO_LIST,
    subscribe(f) { heard.add(f); return () => { heard.delete(f); }; },
    async refresh(nodeId, chatId) {
      const d = deskOf(nodeId), turn = (d.asked.get(chatId) ?? 0) + 1, set = (more: Partial<ListView>) => { d.lists.set(chatId, { ...(d.lists.get(chatId) ?? NO_LIST), ...more }); tell(); };
      d.asked.set(chatId, turn);
      set({ looking: true });
      const at = await who(nodeId), got = at.ok ? await d.client.list(chatId) : at;
      if (!live(nodeId, d) || d.asked.get(chatId) !== turn) return;
      if (got.ok) set({ level: "admin", boards: got.value, fresh: true, looking: false, problem: null });
      else if (endsAccess(got.problem)) wipe(nodeId, null, got.problem);
      else set({ fresh: false, looking: false, problem: got.problem });
    },
    open, newId,
    saw(nodeId, level) { if (level !== "admin" && desks.has(nodeId)) wipe(nodeId, level, level ? { kind: "access", message: level } : null); },
    suspend() { for (const d of desks.values()) for (const b of [...d.open]) b.leave(); },
    forget(nodeId) {
      if (nodeId === null) all = true; else gone.add(nodeId);     // also of what is still being loaded
      if (nodeId === null) broken = false;                         // every pairing is erased, and every note with it, also one nobody can read
      settled(...doubts.filter((x) => nodeId === null || x.nodeId === nodeId));
      for (const id of nodeId === null ? [...desks.keys()] : [nodeId]) wipe(id, null, null);
    },
  };
}
