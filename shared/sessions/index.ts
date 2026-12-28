/**
 * Every open chat, on every paired desktop: what the app keeps one of.
 *
 *   const sessions = createSessions({ app, storage });
 *   sessions.session(nodeId, chatId)      one chat; a screen subscribes to it
 *   sessions.chats(nodeId)                what to list for a desktop
 *   sessions.start({nodeId, project, text})
 *   sessions.suspend() / resume()         from the app's own state
 *   sessions.forget(nodeId)               with every unpairing, and before a new pairing is used
 *
 * An id means nothing without its desktop, so everything here takes both. Nothing in this
 * folder imports a mock, React or a platform API.
 */
import { continuedName, madeHere, readOnly, receivedChat, removedThere, plainTitle, shownBranch, titleOf, type Chat, type Chats, type Desktop, type Mystical, type Problem, type Result, type Rights } from "../node/index.ts";
import { hostedEntry } from "../deviceRuns/index.ts";
import { createBetween, taskOf, type Between, type TaskOf } from "../butlerActivity/index.ts";
import { editorActivity, type EditorActivity } from "./elsewhere.ts";
import type { Row } from "./fold.ts";
import { createSession, type ChatSession, type Clock, type HeldSession, type KeptAnswer, type LinkState } from "./session.ts";
import { openShelf, pruneShelves, type KeyValue, type Shelf } from "./shelf.ts";
import { sayProblem } from "./words.ts";

export * from "./session.ts";
export type { Draft, KeyValue, OwnChat, Unsure } from "./shelf.ts";
export type { NoteTone, Row, Step } from "./fold.ts";
export { blocksOf, spansOf, type Block, type Span } from "./markdown.ts";
export { NOTHING, type Asked } from "./asked.ts";
export { asking, type Asking } from "./card.ts";
export { firstReview, sayElsewhere, type EditorActivity, type Elsewhere } from "./elsewhere.ts";
export { sayMode, type ModeWords } from "./mode.ts";
export { NOT_STARTED, sayPlace, sayUnsent, type Place } from "./place.ts";
export { emptyWords, placeWords, receivedWords, sayProblem } from "./words.ts";

export type Lane = "ask" | "work" | "wait" | "watch" | "parked" | "idle";
/** The desktop's own words for a state (dashboard lib/lanes.ts SV). */
const LANES: Record<string, Lane> = {
  working: "work", checking: "work", awaiting: "ask", asking: "ask", credits: "ask",
  waiting: "wait", parked: "parked", background: "watch", live: "idle", idle: "idle",
};

export interface ListedChat {
  nodeId: string;
  id: string;
  title: string;
  project: string;
  branch?: string;
  /** Epoch seconds: when it was last asked something. */
  at: number;
  /** The desktop's own workspace for it, when it says. */
  workspace?: string;
  /** ask: waits on you. Left out when this phone may not see what runs there, or doesn't know the desktop's word for it: not known, never "idle". */
  lane?: Lane;
  /** Its draft may have been sent: nobody knows. */
  unsure?: true;
  /** The machine whose chat this is a copy of. */
  copyOf?: string;
  /** The Butler's task it was made for, by the desktop's own list. */
  task?: TaskOf;
  /** It is a Butler, by the desktop's own list. `name`: the short one it was given there, or its title. */
  butler?: { name: string };
  /** How its newest turn ended, when not well, until its next one begins. Never told of a teammate's. */
  ended?: "failed" | "interrupted";
  /** The plugin whose job it is, by the desktop's own list. Only for grouping: it says nothing about how that runs. */
  plugin?: string;
  /** An editor or a terminal there was at it, as the desktop said at `read`, in epoch seconds by this phone's clock. Left out: it didn't say so, which doesn't mean that none is. */
  editor?: { state: EditorActivity; read: number };
  madeHere: boolean;
  /** Why this phone can't write in it, or null. */
  readOnly: ReturnType<typeof readOnly>;
}
export interface ChatList {
  rights: Rights;
  chats: ListedChat[];
  /** Task chats past the list's age, each of a Butler that is in `chats`. Never a part of a list, a count or a search:
   *  only for a way to one that something names. Without `lane`. */
  oldTasks: ListedChat[];
  /** all: the desktop's own list. own: only the chats this phone remembers making in this pairing; its access gives no list. */
  lists: "all" | "own";
  /** The desktop is still building its list. Ask again soon. */
  stale: boolean;
  /** The chats it says something runs in. Null: not read. */
  busy: ReadonlySet<string> | null;
  /** Of these, the ones it says wait for a usage limit or for credits, a teammate's left out. Null: not read. */
  limited: ReadonlySet<string> | null;
}
export interface StartInput {
  nodeId: string; project: string; text: string;
  /** The permission mode the person had before them when they tapped Start. Leave it out when none was shown, or it wasn't known. */
  shownMode?: string;
  /** In its place: asks the person, now that the chat exists and says its mode, and sends the draft on a yes. Resolves to whether it went. */
  confirm?(made: ChatSession): Promise<boolean>;
  /** Hands over the empty chat to start in, made just now for this. Without it the desktop makes one in the project's own folder. */
  make?(): Promise<Result<Chat>>;
}
/**
 * `sent` false: the chat exists and holds the text as a draft. Either the send failed, and its
 * notice says how, or `mode` isn't the one that was shown: then nothing was tried, and the
 * chat shows its mode for the person to send it there.
 */
export type Started = { ok: true; chatId: string; sent: boolean; mode: string | null } | { ok: false; message: string };

export interface SessionsOptions {
  app: Mystical;
  storage: KeyValue;
  clock?: Clock;
  newKey?(): string;
  /** False: that desktop's chats may no longer be read here, by its latest word to any part of the app. Without it only the chat's own reads tell. */
  mayRead?(nodeId: string): boolean;
  /** A chat's reads and writes tell how its desktop is doing. `removed`: that desktop itself said it unpaired this phone. */
  onLink?(nodeId: string, state: LinkState | "removed", problem: Problem | null): void;
  everyMs?: number;
  /** Whose job a listed chat is, and what to call it there. Never asked about a teammate's. Without it no chat is grouped. */
  jobOf?(chat: Chat): { plugin: string; title: string } | null;
}
export interface Sessions {
  /** The same object for the same chat while it is open. Opens it. */
  session(nodeId: string, chatId: string): Promise<ChatSession>;
  /** Closes it once no screen shows it. Its draft stays. */
  release(session: ChatSession): void;
  /** `still`: asked after every wait. False: a newer look took this one's place, so nothing of its answer is taken in or told to an open chat. */
  chats(nodeId: string, still?: () => boolean): Promise<Result<ChatList>>;
  /** What a Butler did between turns on another machine this phone is paired with. */
  between: Pick<Between, "of">;
  /** Keeps an empty chat this phone just made without a message, so that "run", which lists nothing, still shows it. */
  remember(nodeId: string, chat: Chat): Promise<void>;
  /** What a chat that is open here shows now. Null: it isn't open. Opens and reads nothing. */
  seen(nodeId: string, chatId: string): readonly Row[] | null;
  /** Whether a chat that is open here is one this phone may not read now, or that is gone, so that its name isn't shown either. Silence, or another
   *  machine at the address, doesn't make it so. Opens and reads nothing. */
  barred(nodeId: string, chatId: string): boolean;
  /** `f` runs whenever `seen` or `barred` may say something else: an open chat changed or closed. */
  watch(f: () => void): () => void;
  start(input: StartInput): Promise<Started>;
  suspend(): Promise<void>;
  resume(): void;
  /** "Try again" on one desktop. */
  retry(nodeId: string): void;
  /** Before each look at a desktop. Call what it gives when the look is over and its news was told, with whether it answered whole. Of the
   *  chats a screen shows, those given up on before the look are then opened again: `HeldSession.recovery`. */
  recovery(nodeId: string): (answered: boolean) => void;
  /** This phone's access there changed, by what any part of the app heard. For its open chats: `HeldSession.heardAccess`. */
  heardAccess(nodeId: string, why: Problem | null, lowered: boolean, raised?: boolean): void;
  /** That desktop said, to whichever part of the app, that this phone is off its list. What its open chats show goes now; drafts stay until `forget`. */
  removed(nodeId: string, why: Problem): void;
  /** Erases all this phone kept of a desktop, and closes its chats. Doesn't unpair: that is app.forget. */
  forget(nodeId: string): Promise<void>;
  /** The same for all of them, and for the phone's own id: every pairing was erased. */
  forgetAll(): Promise<void>;
}

/** How long a list's word on editors counts for a chat that is opened. The app reads its lists every 10 seconds. */
const FRESH_MS = 30_000;
const timer = globalThis as unknown as { setTimeout(f: () => void, ms: number): unknown };
const realClock: Clock = { now: () => Date.now(), sleep: (ms) => new Promise((done) => { timer.setTimeout(done, ms); }) };
/** Has to be new, not secret: it only tells one draft from another. */
const randomKey = (): string => Date.now().toString(36) + Array.from({ length: 3 }, () => Math.floor(Math.random() * 2 ** 32).toString(36)).join("");

export function createSessions(o: SessionsOptions): Sessions {
  const { app, storage } = o, clock = o.clock ?? realClock, newKey = o.newKey ?? randomKey;
  const open = new Map<string, { session: HeldSession; users: number }>();
  const shelves = new Map<string, Promise<Shelf>>();
  /** Unsent answers to questions, of chats on screen or not. Never stored: they go with the app, and with this phone's access. */
  const answers = new Map<string, KeptAnswer>();
  const forgetAnswers = (nodeId: string, but: (key: string) => boolean = () => false) => { for (const key of [...answers.keys()]) if (key.startsWith(`${nodeId}/`) && !but(key)) answers.delete(key); };
  /** Teammates' chats, and those that can't be placed, as a list named them, so that opening one is never a guess. */
  const theirs = new Map<string, Chat>(), watching = new Set<() => void>();
  const tell = () => { for (const f of [...watching]) f(); };
  const at = (nodeId: string, chatId: string) => `${nodeId}/${chatId}`;
  /** By desktop, what its last list said of editors and terminals. `era`: an answer from before an unpairing or a rest isn't taken in. */
  const elsewhere = new Map<string, { at: number; by: ReadonlyMap<string, EditorActivity> }>();
  let era = 0;
  function hear(nodeId: string, of: number, by: ReadonlyMap<string, EditorActivity> | null, less?: Desktop): void {
    if (of !== era) return;
    if (less) { forgetAnswers(nodeId, (key) => open.has(key)); for (const { session } of open.values()) if (session.nodeId === nodeId) session.shut(less, null); }
    if (by) elsewhere.set(nodeId, { at: clock.now(), by }); else elsewhere.delete(nodeId);
    for (const { session } of open.values()) if (session.nodeId === nodeId) session.heard(by ? by.get(session.chatId) ?? null : undefined);
  }
  const between = createBetween({ app, clock });
  let away = false, first: Promise<string> | null = null;

  /** This phone's id, once what is stored for others has been cleared away. */
  const self = (): Promise<string> => (first ??= (async () => {
    const [{ deviceId }, machines] = [await app.device(), await app.machines()];
    await pruneShelves(storage, deviceId, machines.map((m) => m.id));
    return deviceId;
  })().catch((e: unknown) => { first = null; throw e; }));
  const shelfOf = (nodeId: string): Promise<Shelf> => {
    let s = shelves.get(nodeId);
    if (!s) shelves.set(nodeId, s = self().then((id) => openShelf(storage, id, nodeId)).catch((e: unknown) => { shelves.delete(nodeId); throw e; }));
    return s;
  };

  async function make(nodeId: string, chatId: string): Promise<ChatSession> {
    const deviceId = await self(), shelf = await shelfOf(nodeId), key = at(nodeId, chatId);
    const had = open.get(key);
    if (had) { had.users++; return had.session; }
    const session = createSession({
      client: app.desktop(nodeId), deviceId, chatId, shelf, answers, clock, newKey, received: theirs.get(key), elsewhere: () => { const x = elsewhere.get(nodeId); return x && clock.now() - x.at < FRESH_MS ? x.by.get(chatId) ?? null : null; }, everyMs: o.everyMs,
      mayRead: () => o.mayRead?.(nodeId) ?? true, isJob: (chat) => !!o.jobOf?.(chat), machines: () => app.machines(),
      onLink: (state, problem) => o.onLink?.(nodeId, problem && removedThere(problem) ? "removed" : state, problem),
    });
    open.set(key, { session, users: 1 });
    session.subscribe(tell);
    if (away) await session.suspend(); else void session.open();
    return session;
  }

  const listed = (nodeId: string, deviceId: string, rights: Rights, shelf: Shelf, c: Chat & { workspace?: unknown }, lane: ListedChat["lane"]): ListedChat => {
    const kind = receivedChat(c), closed = kind === "device_run" || kind === "unplaced";
    if (kind) {
      theirs.set(at(nodeId, c.id), c); answers.delete(at(nodeId, c.id));
      open.get(at(nodeId, c.id))?.session.theirs(c);
      if (kind !== "unplaced") { shelf.putDraft(c.id, null); shelf.dropOwn(c.id); }
      if (lane === "ask") lane = "work"; // a card there is the desktop's to answer
    } else theirs.delete(at(nodeId, c.id));
    // What run it is, is for full access only.
    const run = kind === "device_run" && rights.level === "admin" ? hostedEntry(nodeId, c) : null, job = kind || !rights.readChats ? null : o.jobOf?.(c);
    // The branch of a chat that goes on with a share can be made from its title (team.continue_plan), and so can a flow's (paths.py _branch_off): it goes where the title goes.
    const branch = shownBranch(c);
    return {
    ...(!kind && shelf.draft(c.id)?.unsure ? { unsure: true as const } : {}),
    ...(c.mirror || c.origin?.startsWith("mirror:") ? { copyOf: c.mirror?.node ?? c.origin!.slice(7) } : {}),
    ...(!kind && taskOf(c) ? { task: taskOf(c)! } : {}), ...(kind ? {} : butlerFacts(c)),
    nodeId, id: c.id, ...(job ? { plugin: job.plugin } : {}), title: run?.title ?? job?.title ?? continuedName(c) ?? plainTitle({ ...c, title: titleOf(c) }) ?? "New chat", project: kind ? "" : c.project, ...(branch && !closed ? { branch } : {}),
    ...(typeof c.workspace === "string" ? { workspace: c.workspace } : {}), ...(lane ? { lane } : {}),
    at: c.asked ?? c.updated, madeHere: madeHere(c, deviceId), readOnly: readOnly(c, deviceId, rights),
    };
  };

  /** What an open chat itself shows, where the desktop's list doesn't say. */
  const laneOpen = (nodeId: string, chatId: string): ListedChat["lane"] => {
    const s = open.get(at(nodeId, chatId))?.session.getSnapshot();
    if (!s || s.link !== "online" || s.turn.state === "unclear") return undefined;
    return s.cards.length || s.asked ? "ask" : s.turn.state === "live" ? "work" : "idle";
  };
  const drop = (key: string) => { const x = open.get(key); open.delete(key); if (x) tell(); void x?.session.close(); };

  const own = (shelf: Shelf, chat: Chat) => shelf.putOwn({ id: chat.id, project: chat.project, title: chat.title, turn: null, prompt: "", updated: clock.now() / 1000, mode: chat.permission_mode ?? null });

  return {
    session: make, between,
    async remember(nodeId, chat) { own(await shelfOf(nodeId), chat); },
    release(session) {
      const key = at(session.nodeId, session.chatId), had = open.get(key);
      if (had?.session === session && --had.users <= 0) drop(key);
    },
    async chats(nodeId, still = () => true) {
      const of = era, deviceId = await self(), shelf = await shelfOf(nodeId), client = app.desktop(nodeId);
      const who = await client.connect(), late: Result<ChatList> = { ok: false, problem: { kind: "desktop", message: "a newer look took this one's place" } };
      if (!who.ok) { if (still()) hear(nodeId, of, null); return who; }
      if (!still()) return late;
      const { rights } = who.value;
      if (!rights.readChats) {
        if (of === era) between.learn(nodeId, null);
        hear(nodeId, of, null, who.value);
        return { ok: true, value: { rights, lists: "own", stale: false, busy: null, limited: null, oldTasks: [], chats: shelf.ownChats().map((c) =>
          listed(nodeId, deviceId, rights, shelf, { ...c, origin: `node:${deviceId}`, archived: 0 }, laneOpen(nodeId, c.id))) } };
      }
      const [got, running] = await Promise.all([client.chats(), rights.seeRunning ? client.running() : null]);
      if (!got.ok) { if (still()) hear(nodeId, of, null); return got; }
      if (!still()) return late;
      if (of === era && !got.value.stale) between.learn(nodeId, got.value.sessions);
      const states = running?.ok ? running.value.status : null; // the list is worth showing without its badges
      // Of another machine's chat this answer has only what this desktop runs in it itself (server.py /local/running, _via): nothing said isn't rest.
      const lane = (c: Chat): ListedChat["lane"] => { if (!states) return laneOpen(nodeId, c.id); const s = states[c.id]?.state; return s !== undefined ? LANES[s] : isCopy(c) ? undefined : "idle"; };
      const active = states && !got.value.stale ? editorActivity(states, got.value.sessions) : null, read = clock.now() / 1000;
      hear(nodeId, of, active);
      const editor = (id: string) => { const state = active?.get(id); return state ? { editor: { state, read } } : {}; };
      return { ok: true, value: { rights, lists: "all", stale: !!got.value.stale, busy: states && new Set(Object.keys(states)),
        limited: states && new Set(got.value.sessions.filter((c) => !receivedChat(c) && ["parked", "credits"].includes(states[c.id]?.state ?? "")).map((c) => c.id)),
        chats: got.value.sessions.filter((c) => !c.archived).map((c) => ({ ...listed(nodeId, deviceId, rights, shelf, c, lane(c)), ...editor(c.id) })),
        oldTasks: got.value.stale ? [] : oldTasksOf(got.value).map((c) => listed(nodeId, deviceId, rights, shelf, c, undefined)) } };
    },
    seen: (nodeId, chatId) => open.get(at(nodeId, chatId))?.session.getSnapshot().rows ?? null,
    barred: (nodeId, chatId) => open.get(at(nodeId, chatId))?.session.getSnapshot().access === "none",
    watch(f) { watching.add(f); return () => { watching.delete(f); }; },
    async start({ nodeId, project, text, shownMode, confirm, make: given }) {
      if (!text.trim()) return { ok: false, message: "Write what it should do first." };
      const client = app.desktop(nodeId), shelf = await shelfOf(nodeId);
      const name = (await app.machines()).find((m) => m.id === nodeId)?.name ?? "The desktop";
      const made = await (given ? given() : client.createChat({ project }));
      if (!made.ok) {
        return { ok: false, message: made.problem.kind === "uncertain"
          ? `No answer came back. ${name} may have made an empty chat, but your message wasn't sent.` : `Not started. ${sayProblem(made.problem, name)}` };
      }
      const chat = made.value;
      own(shelf, chat);
      for (const [key, x] of [...open]) if (!x.users) drop(key); // started, and never looked at
      const session = await make(nodeId, chat.id);
      session.setDraft(text);
      await settled(session);
      // The desktop picks a new chat's mode, often one that asks nothing. Only a mode that was seen may run a prompt.
      const mode = session.getSnapshot().mode.id ?? chat.permission_mode ?? null;
      const sent = confirm ? await confirm(session) : mode !== null && mode === shownMode && await session.send({ shown: session.getSnapshot().mode.key });
      const held = open.get(at(nodeId, chat.id));
      if (held) held.users--; // stays open for the screen that shows it next, with its notice
      return { ok: true, chatId: chat.id, sent, mode: session.getSnapshot().mode.id ?? mode };
    },
    async suspend() {
      away = true; era++; elsewhere.clear(); between.rest(true);
      await Promise.all([...open.values()].map((x) => x.session.suspend()));
    },
    resume() {
      if (!away) return;
      away = false; between.rest(false);
      for (const x of open.values()) void x.session.open();
    },
    retry(nodeId) {
      for (const x of open.values()) if (x.session.nodeId === nodeId) void x.session.open();
    },
    recovery(nodeId) {
      const chats = [...open.values()].filter((x) => x.session.nodeId === nodeId).map((x) => ({ x, over: x.session.recovery() }));
      return (answered) => { for (const { x, over } of chats) if (x.users > 0) over(answered); };
    },
    heardAccess(nodeId, why, lowered, raised) { between.lost(nodeId, !!why); if (why || lowered) forgetAnswers(nodeId); for (const x of open.values()) if (x.session.nodeId === nodeId) x.session.heardAccess(why, lowered, raised); },
    removed(nodeId, why) { between.lost(nodeId, true); forgetAnswers(nodeId); for (const x of open.values()) if (x.session.nodeId === nodeId) x.session.shut(null, why); },
    async forget(nodeId) {
      era++; elsewhere.delete(nodeId); between.lost(nodeId, true);
      for (const { session } of open.values()) if (session.nodeId !== nodeId) session.paired(nodeId);
      for (const key of [...theirs.keys()]) if (key.startsWith(`${nodeId}/`)) theirs.delete(key);
      forgetAnswers(nodeId);
      for (const [key, x] of open) if (x.session.nodeId === nodeId) { open.delete(key); tell(); await x.session.close(); }
      forgetAnswers(nodeId); // another of its chats could still be typed in while the first one closed
      const s = shelves.get(nodeId) ?? shelfOf(nodeId);
      shelves.delete(nodeId);
      await (await s).erase();
    },
    async forgetAll() {
      const was = [...open.values()], had = [...shelves.values()];
      era++; elsewhere.clear(); between.lost(null); open.clear(); shelves.clear(); theirs.clear(); answers.clear(); tell();
      first = null;                                    // the phone gets another id with its next pairing
      await Promise.all(was.map((x) => x.session.close()));
      for (const s of had) await s.then((x) => x.erase(), () => {});
      await pruneShelves(storage, "", []);             // also what couldn't be opened
    },
  };
}

const isCopy = (c: Chat): boolean => !!c.mirror || !!c.origin?.startsWith("mirror:");
/** What a row says beyond shared/node's Chat (_session_brief, _butler_brief at cc07d702). */
function butlerFacts(c: Chat): Pick<ListedChat, "butler" | "ended"> {
  const { butler, butler_name: short, ended } = c as { butler?: unknown; butler_name?: unknown; ended?: unknown };
  return {
    ...(butler === true ? { butler: { name: (typeof short === "string" && short.trim()) || continuedName(c) || plainTitle(c)?.trim() || "Butler" } } : {}),
    ...(ended === "failed" || ended === "interrupted" ? { ended } : {}),
  };
}
/** The older task chats that are what they say, by this one answer alone: each once, in no other list of it, and the task of a Butler that is in it. */
function oldTasksOf({ sessions, old_tasks }: Chats): Chat[] {
  if (!Array.isArray(old_tasks)) return [];
  const listed = new Set(sessions.map((c) => c.id)), times = new Map<string, number>();
  const butlers = new Set(sessions.filter((c) => !c.archived && !isCopy(c) && !receivedChat(c) && butlerFacts(c).butler).map((c) => c.id));
  for (const c of old_tasks) times.set(c.id, (times.get(c.id) ?? 0) + 1);
  return old_tasks.filter((c) => { const of = receivedChat(c) ? undefined : taskOf(c); return !!of && butlers.has(of.butler) && !c.archived && !listed.has(c.id) && times.get(c.id) === 1; });
}

/** Resolves when the first read is over, well or not. */
function settled(s: ChatSession): Promise<void> {
  const over = () => !["opening", "retrying"].includes(s.getSnapshot().link);
  if (over()) return Promise.resolve();
  return new Promise((done) => { const off = s.subscribe(() => { if (over()) { off(); done(); } }); });
}
