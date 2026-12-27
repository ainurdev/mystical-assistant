/**
 * One open chat on one desktop: what it shows, and what a tap on it does.
 *
 * It holds the rules of the plan's "Suspension, retries and approvals", so no screen has to:
 *  - Every return is a fresh start. Going away drops the turn's cursor and every card; coming
 *    back asks who we are there, reads the chat on from its stored place, and the turn from
 *    its beginning.
 *  - A card exists only while a read lists it. Right before an answer leaves, the turn is
 *    read once more, and a card that isn't there word for word is not answered.
 *  - A write leaves once, for one tap. When its answer is lost this file only reads, says
 *    what it found or that it isn't known, and waits for a new tap.
 *  - A prompt is marked "may not have been sent" in storage before it leaves, so an app
 *    killed at that moment comes back with the warning and not with a fresh-looking draft.
 *
 * `gen` numbers the current picture. Whatever comes back for an older one is thrown away.
 * A desktop's refusal always wins over the rights worked out here.
 */
import {
  checkCard, checkSend, follow, madeHere, mergeEvents, readOnly, receivedChat, RECEIVED_REFUSAL, removedThere, resume, retryable, sameCard, titleOf, UNPLACED_REFUSAL,
  type AllowScope, type CardRef, type Chat, type ChatPage, type Desktop, type DesktopClient, type SendTarget, type Problem, type QuestionAnswer, type Received,
  type Run, type RunEvent, type StoredEvent, type Turn,
} from "../node/index.ts";
import { ACTIVITY, checkIns, hush, joinActivity } from "../butlerActivity/index.ts";
import { saidIn } from "../chatAside/said.ts";
import { sentRuns, withoutRunDetails, type TurnRead } from "../deviceRuns/index.ts";
import { explainMark, isCard, refuseAllow, refuseAnswer, refuseText, refuseWords, sameAsk, sayNoted } from "../cardDetails/index.ts";
import { mayBeLimit, saidLimit } from "../limitRecovery/state.ts";
import { cameBack, turnsOn } from "../projects/pins.ts";
import { withoutRunCommands } from "../eventRows/index.ts";
import { picturesOf, type Picture } from "../gallery/index.ts";
import { endingOf, withoutFailures } from "../turnOutcomes/index.ts";
import { activityIn, type EditorActivity, type Elsewhere } from "./elsewhere.ts";
import { foldTurn, joinLive, keepSame, type Row } from "./fold.ts";
import type { Draft, Shelf } from "./shelf.ts";
import { sayMode } from "./mode.ts";
import { sayUnsent, type Place } from "./place.ts";
import { sayProblem } from "./words.ts";

export interface Clock { now(): number; sleep(ms: number): Promise<void> }

/** The connection as this chat sees it. "away": the app is in the background. */
export type LinkState = "opening" | "online" | "retrying" | "offline" | "away";
/**
 * drive: send, answer and stop. read: a desktop chat this phone may only read. mirror: a copy
 * of another machine's chat, which this desktop lets no device drive. none: this phone may not
 * see it at all. received: a teammate's, of which only its name and kind are kept here.
 */
export type Access = "unknown" | "drive" | "read" | "mirror" | "none" | "received";

export interface CardView {
  /** New whenever the card is shown anew: a button must start over with it. */
  key: string;
  ref: CardRef;
  state: "open" | "sending" | "checking";
  /** Why it is here again after an answer. */
  note?: string;
}
export interface TurnView {
  id: string | null;
  /** unclear: the desktop's own reads disagree, as right after its restart. */
  state: "none" | "live" | "ended" | "unclear";
  /** The agent has answered, and only background work keeps the turn open. */
  lingering: boolean;
  /** Asked to stop, and not seen stopped yet. */
  stopping: boolean;
  /** "starting Claude", before the first event. */
  boot: string | null;
  /** Epoch seconds. */
  started: number | null;
}
export interface Notice { tone: "plain" | "warn" | "bad"; text: string }
/** The agent and the login a chat's next turn runs on. */
export interface Who { agent: string; account: string; profile: string | null }
export interface ModeView {
  /** The chat's permission mode; null when the desktop didn't say. */
  id: string | null;
  /** False: as it was when last said, and not asked again yet. */
  now: boolean;
  /** The desktop was asked and the look failed. Nothing is sent then, whatever is agreed to. */
  failed: boolean;
  /**
   * Started in an editor or a terminal, and never carried on by the desktop. Its first message from
   * here gives it that desktop's own mode, usually Bypass, unless one was picked by hand, and may move
   * it to its project's profile (runner._adopt_native). What the desktop says before that isn't what will run.
   */
  editor: boolean;
  /** Null when this phone's access doesn't show it: at "run" a desktop tells the mode and the model, and no more. */
  who: Who | null;
  /** All of the above, the model, and for an editor's chat `Snapshot.elsewhere`, as one word, for `send`. Two agents can use the same name for a mode. Null: not known. */
  key: string | null;
}
export interface Snapshot {
  nodeId: string;
  chatId: string;
  link: LinkState;
  /** Why it isn't online, or what stands in the way. */
  problem: Problem | null;
  desktop: Desktop | null;
  chat: Chat | null;
  title: string;
  project: string | null;
  access: Access;
  /** With access "received": sent by a teammate, or a teammate's run on that desktop. */
  received: Received | null;
  /** Made on this phone: its desktop won't ping for it, nor carry it on after a restart. */
  madeHere: boolean;
  /** last_turn: this phone's access doesn't include the chat's history, only its own newest turn. */
  history: "full" | "last_turn";
  rows: Row[];
  /** All that the turns in `rows` carry or name, in order, by the same events: `at` is a row's or a step's key. Nothing is fetched, and none is a permission (shared/gallery). */
  pictures: readonly Picture[];
  /** The turns that sent a device run or got one's report, as they came, for shared/deviceRuns sentRuns and never to be drawn. `partial`: earlier turns aren't loaded. Null: none. */
  runs: { turns: readonly TurnRead[]; partial: boolean } | null;
  /** When the chat was last read, epoch seconds by this phone's clock. */
  readAt: number | null;
  older: "none" | "more" | "loading";
  turn: TurnView;
  /** A usage limit is, or was, in the newest turn's way, so its desktop is worth asking (shared/limitRecovery). row: by the turn's row.
   *  words: by what this phone's own turn ended with, where it gets no row. Never the words themselves. */
  limit: "row" | "words" | null;
  cards: CardView[];
  draft: Draft;
  busy: null | "send" | "add" | "queue" | "stop" | "answer";
  mode: ModeView;
  /** Whether an editor or a terminal on that desktop was at this chat when it was last asked. Null: it didn't say so, which doesn't mean that none is. */
  elsewhere: Elsewhere | null;
  /** Why a prompt can't go to the desktop's queue from here, or null. other_machine: the chat's turns run on a third machine.
   *  returned: they did, and a queued prompt doesn't say which machine it is for. unclear: nobody can tell from what that desktop says. */
  noQueue: null | "level" | "other_machine" | "returned" | "unclear" | "not_ready";
  /** Where the next message runs, by its desktop. Null: it isn't held to a place, because a turn takes words now, or it is a new chat's first one, or it wasn't asked yet. */
  place: Place | null;
  /** The desktop thinks the prompt belongs in another chat. Nothing was started. */
  held: { reason: string; suggestedTitle: string } | null;
  notice: Notice | null;
}

/** What the queue's own client is given. `chat` is this chat on this desktop, never a copy from a third machine. `still`: to be asked after its
 *  last read, at the moment of the write. False: this phone's access changed since the tap, and nothing may be sent. */
export interface QueueRequest { nodeId: string; chat: Chat; text: string; still?(): boolean }
/** unsure: the reply was lost, or it can't be told. Say that rather than "refused"; a throw counts as unsure. */
export type QueueOutcome = { state: "queued" } | { state: "refused"; message: string } | { state: "unsure"; message?: string };
export type QueuePut = (req: QueueRequest) => Promise<QueueOutcome>;

/** `rows` is the very array of the snapshot that shows them. */
export interface Drawn { rows: readonly Row[]; turns: readonly Turn[]; stored: readonly StoredEvent[]; list(turn: string): readonly RunEvent[] }
const NOTHING: Drawn = { rows: [], turns: [], stored: [], list: () => [] };

export interface ChatSession {
  readonly nodeId: string;
  readonly chatId: string;
  getSnapshot(): Snapshot;
  subscribe(changed: () => void): () => void;
  /** Read it, or read it again: on opening, on "Try again". */
  open(): Promise<void>;
  /** The app left the screen. Drops cards and cursor, keeps the draft. Sends nothing. */
  suspend(): Promise<void>;
  /** Stop for good. A write under way isn't taken back. */
  close(): Promise<void>;
  /** One page of older turns, if this phone may read the chat (`SessionDeps.mayRead`) when it is asked for and when it is here: access
   *  can go while it is on its way, and then it is dropped unread. `may`: a caller's own rule on top, asked when the page is here. */
  loadOlder(may?: () => boolean): Promise<void>;
  /**
   * What `rows` were made of when they were last drawn, for what has to name a stored event (shared/messagePins).
   * A row's key is "<turn>:<place in list(turn)>". `list` is a turn's events before any filter: they can hold an
   * error's or a report's words, so nothing of them is drawn, logged or kept. `stored` are the events of the turns that
   * were read, and not a late card's of one that wasn't. Empty for a teammate's chat.
   */
  record(): Drawn;
  setDraft(text: string): void;
  /**
   * Start a turn with the draft. `force` after "held", when the person said it belongs here.
   * `shown`: `mode.key` of what was on screen at the tap. The agent, login, model and mode are then
   * read once more, and when anything is different, or can't be read, nothing leaves.
   * `place`: `Snapshot.place.key` of what was on screen at the tap. Where the chat's messages are held to a place, nothing
   * leaves without it, and it never goes to another place, or as an ordinary run, instead.
   */
  send(o?: { force?: boolean; shown?: string | null; place?: string | null }): Promise<boolean>;
  /** Add the draft to the running turn. `shown` as for `send`. */
  add(o?: { shown?: string | null }): Promise<boolean>;
  /** Hand the draft to `put` once, for the desktop's queue. A draft in doubt is never queued. */
  queue(put: QueuePut, o?: { shown?: string | null }): Promise<boolean>;
  stop(): Promise<void>;
  /**
   * Its mode, or its profile, was changed or may have been: call it after `controls.choose` and
   * `chooseProfile`, whatever they answered, and after any send that says `refetchChat`. Forgets the
   * mode and every card, and reads both anew. It sends nothing and puts nothing back.
   * `decided`: a person here has just said yes to who runs it, so that isn't told again.
   */
  recheck(o?: { decided?: boolean }): Promise<void>;
  /** One tap on the card shown under `key`. `words` go with a deny, where the card's agent takes them. */
  answerPermission(key: string, choice: "allow" | "deny", scope?: AllowScope, words?: string): Promise<void>;
  answerQuestion(key: string, answers: QuestionAnswer[]): Promise<void>;
  dismissHeld(): void;
  dismissNotice(): void;
}

/** What only the app's list of sessions holds. */
export interface HeldSession extends ChatSession {
  /** What the desktop's list just said of an editor or a terminal in this chat. Undefined: it couldn't be read. */
  heard(now: EditorActivity | null | undefined): void;
  /**
   * The app's lists were just told that this phone may read no chats there any more: `now` is what the desktop said of its access,
   * or null when it took this phone off its list, with its answer. What was read goes at once, and not at this chat's own next look,
   * which can be a while off or, once it is offline, never comes. A draft, and whether it may have been sent, stays.
   */
  shut(now: Desktop | null, why: Problem | null): void;
  /**
   * The app's lists heard of this phone's access there. `why`: it ended, or another machine answers. Until they take that back nothing is sent
   * from here, and nothing is asked either. `lowered`: it is less now, so the chat asks once what it may still do, and sends nothing before it
   * knows. What is shown and the draft stay. `raised`: from Work it is full again, so a chat that may only be read asks once too, and says itself
   * what this phone may do. One whose text went, as at Run, is read again when it is opened again. A tap from before stays void: only the lowering counts for that.
   */
  heardAccess(why: Problem | null, lowered: boolean, raised?: boolean): void;
  /** The list's row says that this chat is a teammate's, or can't be placed. */
  theirs(row: Chat): void;
}

export interface SessionDeps {
  client: DesktopClient;
  deviceId: string;
  chatId: string;
  shelf: Shelf;
  clock: Clock;
  newKey(): string;
  /** Its row, when a list has already said that it is a teammate's. */
  received?: Chat;
  /** What the list said last of an editor or a terminal in this chat, if that was just now. */
  elsewhere?(): EditorActivity | null;
  /** False: the app has heard that this phone may no longer read this desktop's chats. An idle chat hears that later by itself. */
  mayRead?(): boolean;
  /** What a read or a write said about the connection, for the list of machines. */
  onLink?(state: LinkState, problem: Problem | null): void;
  /** Milliseconds between reads of a live turn on a desktop without waiting reads. */
  everyMs?: number;
}

const FIRST_TURNS = 12, OLDER_TURNS = 20;
/** Two quiet tries and no more: over Cloudflare a fourth refusal locks the address. */
const RETRIES_MS = [1500, 5000];
const UNCLEAR_MS = [700, 1500, 3000, 6000];
const WATCH_MS = 15_000, WATCH_LIVE_MS = 3000;
/** What only an agent that works leaves. */
export const WORK: ReadonlySet<string> = new Set(["text", "thinking", "tool", "tool_done", "result", "permission", "question", "background"]);
const ALIKE = "A message with these words is in the chat, but it can't be told whether it is yours. If it is, clear the text here. Sending again would be a second one.";
const EDITORS = new Set(["vscode", "terminal"]);
interface Choice { mode: string | null; model: string | null; editor: boolean; who: Who | null }
const IDLE: TurnView = { id: null, state: "none", lingering: false, stopping: false, boot: null, started: null };

export function createSession(o: SessionDeps): HeldSession {
  const { client, chatId, deviceId, shelf, clock } = o;
  const listeners = new Set<() => void>();
  let gen = 0, closed = false;
  let halt: () => void = () => {};

  let link: LinkState = "opening", problem: Problem | null = null, desktop: Desktop | null = null;
  let chat: Chat | null = null, access: Access = "unknown";
  let turns: Turn[] = [], stored: StoredEvent[] = [], cursor: number | undefined, oldest: number | null = null;
  let older: Snapshot["older"] = "none";
  /** Which older page is waited for. One asked for before a `wipe` is of another reading. */
  let page = 0;
  /** The followed turn's own list, and how far it was read. */
  let live: { id: string; events: RunEvent[]; next: number } | null = null;
  /** At "run": the lists of our earlier turns, which the desktop won't give a second time. */
  const past = new Map<string, readonly RunEvent[]>();
  /** The mode was asked for since this phone last read the chat, so it isn't only remembered. */
  let modeRead = false, modeFailed = false, choice: Choice | null = null;
  let elsewhere: Elsewhere | null = null;
  /** Who ran it when a person was last told or decided it here. A chat that is watched takes a change in by
   *  itself, and only its mode stands on the screen, so another agent or login is told at the next send. */
  let toldWho: Who | null = null;
  /** What the chat's own row said of it when `choice` was read. */
  let rowThen = "";
  let turn: TurnView = IDLE, cards: CardView[] = [], shown = 0;
  let busy: Snapshot["busy"] = null, held: Snapshot["held"] = null, notice: Notice | null = null;
  /** Where the next message runs, with what the desktop wants back. Good for this one picture: `drop` takes it away. */
  let place: Place | null = null, target: SendTarget | null = null, asks = 0;
  let draft: Draft = shelf.draft(chatId) ?? { text: "", key: o.newKey() };
  let rows: Row[] = [], pictures: readonly Picture[] = [];
  const folded = new Map<string, { of: string; rows: Row[]; run: TurnRead | null; pictures: readonly Picture[] }>();
  let runs: readonly TurnRead[] = [], readAt: number | null = null;
  /** How often the app has told of this phone's access there, and how often it had when the write now going on was tapped. */
  let told = 0, tapped = 0;
  /** Why the lists say that this phone has no access there now. */
  let halted: Problem | null = null;
  let snap: Snapshot | null = null;
  /** Once a teammate's, always: no later read makes it ours. */
  let sealed: Received | null = null, summary: Chat | null = null;

  const changed = () => { snap = null; for (const l of [...listeners]) l(); };
  const say = (tone: Notice["tone"], text: string) => { notice = { tone, text }; };
  const setLink = (s: LinkState, p: Problem | null = null) => { link = s; problem = p; if (s !== "online") { elsewhere = null; unplace(); } o.onLink?.(s, p); };
  function unplace(): void { place = null; target = null; asks++; }
  const readsChats = () => !!desktop?.rights.readChats;
  const knownTurns = () => [...new Set([...turns.map((t) => t.id), ...(live ? [live.id] : []), ...(shelf.own(chatId)?.turn ? [shelf.own(chatId)!.turn!] : [])])];

  // ── What is drawn ──────────────────────────────────────────────────────────

  let drawn: Drawn = NOTHING;
  function draw(): void {
    const by = new Map<string, StoredEvent[]>();
    for (const e of stored) { const l = by.get(e.turn_id); if (l) l.push(e); else by.set(e.turn_id, [e]); }
    const first = older === "none" ? 0 : turns.find((t) => by.get(t.id)?.some((e) => e.type !== ACTIVITY))?.seq ?? 0; // a late card can join a turn that isn't read yet
    const auto = checkIns(turns);
    const out: Row[] = [], sent: TurnRead[] = [], seen: Picture[] = [], lists = new Map<string, () => readonly RunEvent[]>();
    for (const [i, t] of turns.entries()) {
      if (t.seq < first) continue;
      const own = by.get(t.id) ?? [], now = live?.id === t.id ? live.events : past.get(t.id) ?? [];
      const going = t.id === turn.id ? turn.state === "live" || turn.state === "unclear" : false;
      const state = !going ? "over" : turn.state === "live" && turn.lingering ? "lingering" : "live", row = readsChats() ? "desktop" : "phone", next = turns[i + 1];
      // A status or a reason can change without a new event, and with it what is an answer.
      const of = `${own.length}/${own.at(-1)?.seq}/${now.length}/${live?.id === t.id ? live.next : ""}/${state}/${t.prompt.length}/${t.status}/${t.runtime}/${JSON.stringify(t.outcome)}/${row}/${next?.id}/${t.attachments?.length ?? 0}`;
      let have = folded.get(t.id);
      if (have?.of !== of) {
        // Joined first, since that tells two events apart by words the next step takes out.
        const all = joinActivity(own, now, joinLive), run = { turn: t, events: all, live: going }, { turn: shown, events: clean } = withoutRunDetails(t, all);
        // Judged by the row and the events as they came. Only then are the errors' own words taken out.
        const ending = endingOf(t, clean, { state, row, next }), told = withoutFailures(t, clean);
        const { quiet, events } = auto.has(t.id) ? hush(shown, told) : { quiet: false, events: told };
        const made = quiet ? [] : foldTurn(shown, events, { live: going, ending });
        // From the stored events as they came: the live list has no numbers, and its turn isn't on record as finished.
        if (!going) for (const r of made) if (r.k === "text" && r.answer) { const said = saidIn(t, own, r.text); if (said) r.said = said; }
        folded.set(t.id, have = { of, rows: keepSame(have?.rows ?? [], made),
          pictures: quiet ? [] : keepSame(have?.pictures ?? [], picturesOf(shown, withoutRunCommands(events, shown.runtime))), run: sentRuns({ nodeId: client.nodeId, chatId }, [run]).marks.length ? run : null });
      }
      out.push(...have.rows);
      seen.push(...have.pictures);
      if (have.run) sent.push(have.run);
      lists.set(t.id, () => joinActivity(own, now, joinLive));
    }
    rows = out; runs = sent;
    const had = new Map<string, readonly RunEvent[]>();
    drawn = { rows, turns, stored: first ? stored.filter((e) => lists.has(e.turn_id)) : stored, list(id) { let l = had.get(id); if (!l) had.set(id, l = lists.get(id)?.() ?? []); return l; } };
    // The same list while it says the same, or each event would draw every picture again.
    if (seen.length !== pictures.length || seen.some((p, i) => p !== pictures[i])) pictures = seen;
  }

  function limitNow(): Snapshot["limit"] {
    if (sealed || !chat) return null;
    if (readsChats()) return mayBeLimit(turns.at(-1)) ? "row" : null;
    return turn.state === "ended" && live?.id === turn.id && saidLimit(live.events) ? "words" : null;
  }

  function wipe(): void {
    page++;
    unplace();
    chat = null; turns = []; stored = []; cursor = undefined; oldest = null; older = "none"; live = null; turn = IDLE; cards = []; elsewhere = null;
    folded.clear();
    past.clear();
    rows = []; runs = []; pictures = []; readAt = null; drawn = { ...NOTHING, rows };
  }

  function setCards(jobId: string, run: Pick<Run, "pending">): void {
    cards = run.pending.filter(isCard).map((card) => {
      const ref: CardRef = { chatId, jobId, card };
      const had = cards.find((c) => sameCard(c.ref, ref));
      return had ? { ...had, ref } : { key: `${jobId}/${card.request_id}/${++shown}`, ref, state: "open" };
    });
  }

  /** Whether a row says it is a teammate's. Then all but its name goes, a draft too, and stays gone. One that can't be
   *  placed may yet turn out to be this person's: it closes the same way, and what is stored of it stays, unseen. */
  function seal(row: Chat): boolean {
    const kind = sealed ?? receivedChat(row);
    if (!kind) return false;
    halt(); halt = () => {};
    wipe();
    sealed = kind; access = "received";
    const { id, project, updated, archived, origin, mirror } = row;
    summary = { id, title: titleOf(row), project: kind === "team" ? project : "", updated, archived, origin, ...(mirror ? { mirror } : {}) };
    choice = null; toldWho = null; modeRead = false; modeFailed = false; held = null; notice = null;
    draft = { text: "", key: o.newKey() };
    if (kind !== "unplaced") { shelf.putDraft(chatId, null); shelf.dropOwn(chatId); }
    return true;
  }
  if (o.received) seal(o.received);

  // ── Reading ────────────────────────────────────────────────────────────────

  function drop(): number {
    halt();
    halt = () => {};
    cards = [];
    unplace();
    return ++gen;
  }

  /** Stop following, ask who we are, read the chat, then the turn. `quiet`: we believe we are online. */
  async function load(quiet = false, tries = 0): Promise<void> {
    if (closed) return;
    const g = drop();
    if (!quiet && link !== "retrying") setLink(desktop ? "retrying" : "opening");
    changed();
    const who = await client.connect();
    if (g !== gen) return;
    if (!who.ok) return lost(who.problem, g, tries);
    desktop = who.value;
    if (desktop.appTooOld) {
      setLink("offline", { kind: "invalid", message: `${desktop.info.name} is newer than this app. Update the app.` });
      return changed();
    }
    const got = readsChats() ? await readChat(g) : await readOwn(g);
    if (g !== gen) return;
    if (got) return lost(got, g, tries);
    setLink("online");
    // A quiet read keeps it: a send may have asked since the list did.
    elsewhere = access !== "drive" || !desktop.rights.seeRunning ? null : quiet ? elsewhere : o.elsewhere?.() ?? null;
    readAt = clock.now() / 1000;
    draw();
    changed();
    if (draft.unsure && !busy) await settleDraft();
    if (g === gen) void seek();
  }

  async function lost(p: Problem, g: number, tries: number): Promise<void> {
    if (p.kind === "not_found" || p.kind === "access") cards = [];
    if (removedThere(p) && !sealed) { access = "none"; wipe(); }
    if (p.kind === "not_found") { access = "none"; shelf.dropOwn(chatId); wipe(); }
    if (p.kind === "access" && access !== "drive") { access = "none"; wipe(); }
    const wait = retryable(p) ? RETRIES_MS[tries] : undefined;
    setLink(wait === undefined ? "offline" : "retrying", p);
    changed();
    if (wait === undefined) return;
    await clock.sleep(wait);
    if (g === gen) await load(false, tries + 1);
  }

  /** What the next turn would run as, asked anew. Saves nothing. */
  async function choiceNow(project = chat?.project ?? ""): Promise<{ ok: true; value: Choice } | { ok: false; problem: Problem }> {
    const set = await client.controls.settings(chatId);
    let mode: string | null = null, model: string | null = null;
    if (set.ok) { mode = set.value.permissionMode; model = set.value.model; }
    // A 404 is the chat being gone or not ours: a desktop too old for the route says 403. Both are failed
    // looks, and nobody's yes to "not known" covers those.
    else if (set.problem.kind !== "unavailable" && set.problem.kind !== "queue") return { ok: false, problem: set.problem };
    if (!readsChats()) return { ok: true, value: { mode, model, editor: false, who: null } };
    // Only the list works out the agent and its login.
    const list = await client.chats(project || undefined);
    if (!list.ok) return list;
    if (list.value.stale) return { ok: false, problem: { kind: "desktop", message: "it is still reading its chats" } };
    let row = list.value.sessions.find((c) => c.id === chatId);
    if (row && seal(row)) return { ok: false, problem: { kind: "invalid", message: RECEIVED_REFUSAL } };
    if (!row) { // unused for 30 days: the chat itself and its profile say the same (profiles.effective)
      const [page, all] = await Promise.all([client.chat(chatId, { tail: 1 }), client.controls.profiles()]);
      if (!page.ok) return page;
      const { session } = page.value, own = session.profile_id ? all.ok && all.value.profiles.find((p) => p.id === session.profile_id) : null;
      if (own === false || own === undefined || session.profile_id === undefined) return { ok: false, problem: { kind: "desktop", message: "it doesn't list this chat, nor say which agent runs it" } };
      row = { ...session, agent: own?.agent ?? "claude", account: own?.account ?? "" };
    }
    const who = { agent: row.agent ?? "", account: row.account ?? "", profile: row.profile_id ?? null };
    const editor = EDITORS.has(row.origin ?? "");
    if (editor) { // the row as stored: only a mode picked by hand survives the first message
      const page = await client.chat(chatId, { tail: 1 });
      if (!page.ok) return page;
      mode = page.value.session.permission_mode ?? null;
    }
    return { ok: true, value: { mode, model, editor, who } };
  }
  /** At work and lately active are one here: they change by the second, and ask the same of a person. */
  const keyOf = (x: Choice, seen = elsewhere) => JSON.stringify([client.nodeId, chatId, x.mode, x.model, x.editor, x.who && [x.who.agent, x.who.account, x.who.profile], ...(x.editor && seen ? [seen === "unread" ? seen : "active"] : [])]);
  /** Take in what was just asked. A failed look leaves it not known: never the one from before. */
  function takeChoice(got: Awaited<ReturnType<typeof choiceNow>>): void {
    modeRead = true; modeFailed = !got.ok;
    choice = got.ok ? got.value : null;
    toldWho ??= choice?.who ?? null;
    if (chat) chat = { ...chat, permission_mode: choice?.mode ?? null };
    const own = shelf.own(chatId);
    if (own) shelf.putOwn({ ...own, mode: choice?.mode ?? null });
  }
  const forgetChoice = () => { choice = null; if (chat) chat = { ...chat, permission_mode: null }; };

  /** Asked once, for a message about to leave. Without an answer it isn't known, never "no". */
  async function lookElsewhere(): Promise<Elsewhere | null> {
    const got = desktop?.rights.seeRunning ? await client.running() : null;
    return got?.ok ? activityIn(got.value.status, chatId) : "unread";
  }
  /** What may have been on screen for a message to go now: the same, or a warning that says more. */
  const covering = (now: Elsewhere | null): (Elsewhere | null)[] => (now === null ? ["recent", "unread", null] : now === "unread" ? ["recent", "unread"] : ["recent"]);

  /** Asked again after every wait before a message leaves: the access it was tapped with can be gone by then, or gone and given anew. */
  const mayLeave = () => link === "online" && access === "drive" && !halted && !closed && tapped === told;
  function cutShort(): false {
    busy = null;
    if (!closed && link !== "away" && (tapped !== told || access !== "drive")) say("warn", access === "read" ? "Not sent: this phone may only read this chat now. Your text is kept." : `Not sent: this phone's access on ${name()} changed first. Your text is kept.`);
    changed();
    return false;
  }

  /** Whether what was on screen at the tap is still what would run. Else it says so, and `busy` is over. */
  async function agreed(shown: string | null | undefined, reread: boolean): Promise<boolean> {
    if (shown === undefined) return true;
    const was = choice, got = await choiceNow();
    // Its first message from here, and the last thing asked before it. Later ones are the desktop's own chat's.
    if (got.ok && got.value.editor && link === "online" && !closed) { const seen = await lookElsewhere(); if (link === "online") elsewhere = seen; }
    if (!mayLeave()) return cutShort();
    const unlike = (a: Who | null | undefined, b: Who | null) => !!a && !!b && JSON.stringify(a) !== JSON.stringify(b);
    const untold = got.ok && unlike(toldWho, got.value.who);
    if (got.ok && !untold && covering(elsewhere).some((e) => keyOf(got.value, e) === shown)) return true;
    takeChoice(got);
    if (!got.ok) {
      say("warn", `Not sent, because its permission mode couldn't be read. ${sayProblem(got.problem, name())}`);
      after(got.problem);
      return false;
    }
    const now = got.value, other = untold || unlike(was?.who, now.who);
    toldWho = now.who ?? toldWho;
    const only = !other && elsewhere && covering(null).some((e) => keyOf(now, e) === shown);
    say("warn", only ? `Not sent: ${elsewhere === "unread" ? `${name()} didn't say whether an editor or a terminal is at work in this chat` : `this chat was just active in an editor or a terminal on ${name()}`}. Send it again if that is what you want.`
      : other ? `Not sent: this chat now runs on another agent, login or profile on ${name()}. Look at it, then send again if that is what you want.`
      : was && was.mode === now.mode && was.model !== now.model ? `Not sent: this chat's model is now ${now.model ?? "the desktop's own"}. Send it again if that is what you want.`
      : `Not sent: the permission mode here is now ${sayMode(now.mode, name(), now).label}. Send it again if that is what you want.`);
    if (reread) after(null); // its cards are from before
    else { busy = null; changed(); }
    return false;
  }

  /** The chat with its history. Returns a problem, or null when it was read. */
  async function readChat(g: number): Promise<Problem | null> {
    const rights = desktop!.rights;
    if (sealed) { access = "received"; void watch(g); return null; } // its page is never asked for: a hosted run's holds its secrets
    const guess = chat ? readOnly(chat, deviceId, rights) !== null : !rights.driveDesktopChats && !shelf.own(chatId);
    const at = cursor === undefined ? { tail: FIRST_TURNS } : { cursor };
    let got = await resume(client, chatId, { ...at, readOnly: guess });
    if (g !== gen) return null;
    if (!got.ok) return got.problem;
    if (got.value.page.session.id !== chatId) return { kind: "desktop", message: "the desktop answered with another chat" };
    if (seal(got.value.page.session)) { void watch(g); return null; }
    const why = readOnly(got.value.page.session, deviceId, rights);
    let mode = got.value.page.session.permission_mode ?? null, said: Awaited<ReturnType<typeof choiceNow>> | null = null;
    if (!why) {
      said = await choiceNow(got.value.page.session.project);
      if (g !== gen) return null;
      if (sealed) { void watch(g); return null; } // the page didn't say so, the list does
      mode = said.ok ? said.value.mode : null;
    } else if (!mode) { // not ours to ask about: the desktop's list says it
      const list = await client.chats(got.value.page.session.project), row = list.ok && list.value.sessions.find((c) => c.id === chatId);
      if (g !== gen) return null;
      if (row && seal(row)) { void watch(g); return null; }
      mode = row ? row.permission_mode ?? null : null;
    }
    modeRead = true; modeFailed = !!said && !said.ok;
    choice = said?.ok ? said.value : null;
    toldWho ??= choice?.who ?? null;
    rowThen = rowOf(got.value.page);
    if (guess && !why) { // ours after all
      got = await resume(client, chatId, { ...at, readOnly: false });
      if (g !== gen) return null;
      if (!got.ok) return got.problem;
    }
    const { page, run } = got.value, newest = got.value.turn;
    access = why === null ? "drive" : why === "level" ? "read" : "mirror";
    take(page, mode);
    // A turn of a chat we only read is a 404 to us, which says nothing about it.
    const state = why ? (newest?.status === "running" ? "live" : "ended") : got.value.state;
    turn = newest ? { ...IDLE, id: newest.id, state, started: newest.started, stopping: turn.id === newest.id && state === "live" && turn.stopping } : IDLE;
    if (why) { live = null; void watch(g); return null; }
    if (state === "unclear") { void askAgain(g); return null; }
    if (state === "live" && run && newest) { adopt(newest.id, run, true); track(newest.id); } else void watch(g);
    return null;
  }

  /** At "run" the desktop refuses the chat itself. Only a chat we made, and only its newest turn. */
  async function readOwn(g: number): Promise<Problem | null> {
    const own = sealed ? null : shelf.own(chatId);
    if (stored.length || !own) wipe(); // read with wider access than we have now
    if (!own) { access = "none"; return null; }
    access = "drive";
    chat ??= { id: chatId, title: own.title, project: own.project, origin: `node:${deviceId}`, updated: own.updated, archived: 0, permission_mode: own.mode ?? null };
    const said = await choiceNow();
    if (g !== gen) return null;
    takeChoice(said);
    if (!own.turn) { turn = IDLE; return null; }
    if (!turns.some((t) => t.id === own.turn)) turns = [...turns, { id: own.turn, seq: (turns.at(-1)?.seq ?? 0) + 1, prompt: own.prompt, status: "running", started: own.updated, elapsed: null, cost: null }];
    const run = await client.run(own.turn, 0);
    if (g !== gen) return null;
    turn = { ...IDLE, id: own.turn, state: "ended", started: own.updated };
    if (!run.ok) {
      if (run.problem.kind !== "not_found") return run.problem;
      say("plain", `${name()} no longer has this chat's last turn. How it ended isn't known, and this phone's access doesn't include the chat's history.`);
      return null;
    }
    turn.state = run.value.exited ? "ended" : "live";
    adopt(own.turn, run.value, true);
    if (turn.state === "live") track(own.turn);
    return null;
  }

  const rowOf = ({ session: x }: ChatPage) => JSON.stringify([x.permission_mode ?? null, x.profile_id ?? null, x.model ?? null, x.origin ?? null, x.node ?? null, x.project, (x as { cwd?: unknown }).cwd ?? null]);
  /** `mode`: as asked for apart. Without it a page that names none leaves the one we had. */
  function take(page: ChatPage, mode = page.session.permission_mode ?? chat?.permission_mode ?? null): void {
    chat = { ...page.session, permission_mode: mode };
    turns = page.turns;
    if (cursor === undefined) { older = page.has_older ? "more" : "none"; oldest = page.oldest_seq ?? null; }
    stored = mergeEvents(stored, page);
    cursor = page.next_cursor;
    const newest = turns.at(-1);
    if (madeHere(page.session, deviceId)) {
      shelf.putOwn({ id: chatId, project: page.session.project, title: page.session.title, turn: newest?.id ?? null, prompt: (newest?.prompt ?? "").slice(0, 4000), updated: page.session.updated, mode });
    } else shelf.dropOwn(chatId);
  }

  function adopt(jobId: string, run: Run, fresh: boolean): void {
    if (fresh || live?.id !== jobId) live = { id: jobId, events: run.events, next: run.next_cursor };
    else if (run.events.length) live = { id: jobId, events: [...live.events, ...run.events], next: run.next_cursor };
    if (run.exited) cards = [];
    else setCards(jobId, run);
    turn = { ...turn, id: jobId, state: run.exited ? "ended" : "live", lingering: !run.exited && run.status !== "running", boot: run.boot, stopping: !run.exited && turn.stopping };
  }

  function track(jobId: string): void {
    const g = gen;
    halt = follow(client, jobId, {
      everyMs: o.everyMs ?? 1000, sleep: clock.sleep,
      onRun(run, fresh) {
        if (g !== gen) return;
        // An explanation comes to the same card, with no event of its own.
        const mark = () => [live?.next, turn.state, turn.lingering, turn.boot, cards.map((c) => c.key + explainMark(c.ref.card)).join()].join("|"), was = mark();
        adopt(jobId, run, fresh);
        if (!busy && draft.unsure?.job === jobId && worked(run)) { emptyDraft(); notice = null; }
        if (turn.lingering && !place) void seek();
        if (was === mark()) return;
        readAt = clock.now() / 1000;
        draw();
        changed();
      },
      onEnd(end) {
        if (g !== gen) return;
        if (!end.ended) return void load(end.problem.kind === "not_found");
        // Its rows in the chat now say how it ended. At "run" there are none to read.
        if (readsChats()) void load(true); else void seek();
      },
    });
  }

  /** The two reads disagreed. An empty list right after a restart isn't proof that nothing waits. */
  async function askAgain(g: number): Promise<void> {
    for (const ms of UNCLEAR_MS) {
      await clock.sleep(ms);
      if (g !== gen) return;
      const got = await resume(client, chatId, { cursor });
      if (g !== gen) return;
      if (!got.ok) return lost(got.problem, g, 0);
      if (got.value.state !== "unclear") return load(true);
      take(got.value.page);
      draw();
      changed();
    }
    say("warn", `${name()} doesn't say what became of the last turn. It may have restarted.`);
    changed();
    void watch(g);
  }

  /** Between turns, and in a chat we only read: see what others do there. */
  async function watch(g: number): Promise<void> {
    while (g === gen) {
      await clock.sleep(access !== "drive" && turn.state === "live" ? WATCH_LIVE_MS : WATCH_MS);
      if (g !== gen) return;
      if (sealed) return load(true);
      if (cursor === undefined) return;
      const got = await client.chat(chatId, { cursor });
      if (g !== gen) return;
      // Refused where it was read a moment ago: this phone's access was lowered, and what it may still show is asked anew.
      if (!got.ok) return retryable(got.problem) || got.problem.kind === "access" ? load() : lost(got.problem, g, 0);
      if (seal(got.value.session)) { changed(); continue; }
      const newest = got.value.turns.at(-1);
      if (access === "drive" && newest && (newest.id !== turn.id || (newest.status === "running") !== (turn.state !== "ended"))) return load(true);
      if (access === "drive" && rowOf(got.value) !== rowThen) return load(true); // its mode or profile was changed there
      const before = `${cursor}/${turns.length}/${turn.state}/${chat?.title}/${chat?.permission_mode}`;
      take(got.value);
      readAt = clock.now() / 1000;
      if (access !== "drive") turn = newest ? { ...IDLE, id: newest.id, state: newest.status === "running" ? "live" : "ended", started: newest.started } : IDLE;
      if (before === `${cursor}/${turns.length}/${turn.state}/${chat?.title}/${chat?.permission_mode}`) { if (runs.length) changed(); continue; }
      draw();
      changed();
    }
  }

  // ── Writing ────────────────────────────────────────────────────────────────

  const name = () => desktop?.info.name ?? "The desktop";
  /** Whether a tap may send something now. Says why not. */
  function ready(): boolean {
    if (busy || closed) return false;
    if (link !== "online" || halted) say("warn", `Not connected to ${desktop?.info.name ?? "the desktop"}. Nothing was sent.`);
    else if (sealed) say("warn", sealed === "unplaced" ? UNPLACED_REFUSAL : RECEIVED_REFUSAL);
    else if (access !== "drive") say("warn", "This phone may only read this chat.");
    else { tapped = told; return true; }
    changed();
    return false;
  }
  const putDraft = (d: Draft) => { draft = d; shelf.putDraft(chatId, d); };
  const emptyDraft = () => { putDraft({ text: "", key: o.newKey() }); held = null; };
  /** True once the draft, marked as possibly sent, is stored. Without that nothing may leave. */
  async function mark(unsure: Draft["unsure"]): Promise<boolean> {
    const before = draft;
    putDraft({ ...draft, unsure });
    try {
      await shelf.flush();
      return true;
    } catch {
      putDraft(before);
      say("bad", "This phone couldn't save the message, so nothing was sent.");
      return false;
    }
  }
  /** Nothing left after all. A doubt from an earlier try stays. */
  const unmark = (was: Draft["unsure"]) => putDraft({ text: draft.text, key: draft.key, ...(was ? { unsure: was } : {}) });

  /** A turn of ours began: draw it at once, remember it, follow it. */
  function began(jobId: string, prompt: string): void {
    const now = clock.now() / 1000;
    const own = shelf.own(chatId);
    if (own) shelf.putOwn({ ...own, title: own.title ?? prompt.slice(0, 60), turn: jobId, prompt: prompt.slice(0, 4000), updated: now });
    if (!turns.some((t) => t.id === jobId)) turns = [...turns, { id: jobId, seq: (turns.at(-1)?.seq ?? 0) + 1, prompt, status: "running", started: now, elapsed: null, cost: null }];
    turn = { ...IDLE, id: jobId, state: "live", started: now };
    if (live && live.id !== jobId && !readsChats()) past.set(live.id, live.events);
    live = { id: jobId, events: [], next: 0 };
    emptyDraft();
    drop();
    draw();
    if (link === "online") track(jobId);
  }

  /** Whether messages to this chat are held to a place. A chat this phone just made, whose first message was reviewed with its checkout, isn't:
   *  unless it was put on another machine since. A desktop that can't hold one is no way round it: nothing goes then (`seek`). */
  function placed(): boolean {
    if (!chat || !desktop) return false;
    if (turnsOn(chat, client.nodeId) !== "here") return true;
    return !(madeHere(chat, deviceId) && !turns.length && older === "none");
  }
  /** The machine a row names, "" for the desktop itself. */
  function machineOf(row: Chat): string {
    const { node } = row;
    if (!node || turnsOn(row, client.nodeId) === "here") return client.nodeId;
    try { return String((JSON.parse(node) as { id?: unknown }).id); } catch { return node; }
  }
  /** Asks where the next message runs. Reads only, and an answer for an older picture is thrown away. */
  async function seek(): Promise<void> {
    if (closed || link !== "online" || halted || access !== "drive" || !placed() || turn.state === "unclear" || (turn.state === "live" && !turn.lingering)) return;
    unplace();
    const mine = asks, heard = told, no = (words: string): Place => ({ state: "refused", words });
    place = { state: "asking" };
    changed();
    const got = await client.sendTarget(chatId);
    if (mine !== asks || heard !== told || closed || halted || !chat) return;
    if (!got.ok) place = no(got.why ? sayUnsent(got.why, name()) : `It isn't known where this chat runs. ${sayProblem(got.problem, name())}`);
    else {
      // Without the chat's row there is nothing to hold it against: this phone's memory of the chat is no word on where it is now.
      const { where } = got.value, id = readsChats() ? machineOf(chat) : where.machine.id;
      // A folder that is left out is one this phone may not know. Where it may, the answer makes no sense.
      if (where.machine.id !== id || where.machine.here !== (id === client.nodeId) || (where.folder === null && where.machine.here && readsChats())) place = no(sayUnsent("unverified", name()));
      else { target = got.value.target; place = { state: "known", key: JSON.stringify([target, where]), where, busy: got.value.busy }; }
    }
    changed();
  }

  /** An agent has worked in it. A turn that is only on record, or ended with an error alone, may never have reached its machine. */
  const worked = (run: Pick<Run, "events" | "status">) => run.status === "done" || run.events.some((e) => WORK.has(e.type));

  /** These words may wait in the desktop's queue, held to one place, and nothing can prove that they don't. So they go nowhere again. */
  function inLine(): boolean {
    if (!draft.unsure?.queue || !draft.unsure.held) return false;
    say("warn", `Nothing was sent. ${name()} may have queued this message already, and that can't be ruled out. Look at its queue and at the chat. To write another one, change the words here.`);
    changed();
    return true;
  }

  /** What became of a prompt that may have been sent. Reads only. True: it is there. */
  async function lookForDraft(): Promise<"there" | "not_seen" | "unknown" | "alike"> {
    const u = draft.unsure;
    if (!u) return "not_seen";
    const text = draft.text;
    if (u.steer) {
      const run = await client.run(u.steer.turn, 0);
      if (!run.ok) return "unknown";
      if (added(run.value.events, text) <= u.steer.had) return "not_seen";
      emptyDraft();
      return "there";
    }
    if (u.job) return lookForWork(u.job);
    const fate = await checkSend(client, { chatId, prompt: text, key: draft.key, keyed: u.keyed }, u.known);
    if (fate.state === "unknown") return "unknown";
    if (fate.state === "not_seen") return u.queue ? "unknown" : "not_seen"; // it may still wait in the queue
    // The same words, but no id of ours: somebody else may have written them. The text stays, and that turn is asked about once.
    if (u.held) { if (draft.text === text && draft.unsure) putDraft({ ...draft, unsure: { ...draft.unsure, known: [...draft.unsure.known, fate.jobId] } }); return "alike"; }
    began(fate.jobId, text);
    return "there";
  }
  async function lookForWork(jobId: string): Promise<"there" | "unknown"> {
    const { text, unsure } = draft, run = await client.run(jobId, 0);
    if (draft.text !== text || !draft.unsure) return "unknown";
    if (run.ok && worked(run.value)) { began(jobId, text); return "there"; }
    putDraft({ ...draft, unsure: { ...unsure!, job: jobId } });
    return "unknown";
  }
  const added = (events: readonly RunEvent[], text: string) => events.filter((e) => e.type === "steer" && String((e as { text?: unknown }).text).trim() === text.trim()).length;

  async function settleDraft(): Promise<void> {
    busy = "send";
    changed();
    const fate = await lookForDraft();
    busy = null;
    if (fate === "there") say("plain", "Your last message had arrived.");
    else if (fate === "alike") say("warn", ALIKE);
    changed();
  }

  function setDraft(text: string): void {
    if (sealed || busy === "send" || busy === "add" || busy === "queue" || text === draft.text) return;
    putDraft({ text, key: o.newKey() }); // other words are another prompt
    held = null;
    changed();
  }

  /** A write is done with. Take in what it says about the connection, and read again. */
  function after(p: Problem | null): void {
    busy = null;
    changed();
    if (closed || link === "away") return;
    void load(!p || !["unreachable", "uncertain", "refused", "wrong_machine", "address", "not_paired"].includes(p.kind));
  }

  /** Whether the place on screen at the tap is still the one. Else it says so, and nothing leaves. */
  function sameplace(key: string | null | undefined): boolean {
    if (target && place?.state === "known" && place.key === key) return true;
    const was = place;
    busy = null;
    say("warn", was?.state === "refused" ? `Not sent. ${was.words} Your text is kept.` : was?.state === "known" && key ? "Not sent: where this chat runs has changed. Look at where it runs now, then send again."
      : "Not sent: it isn't known yet where this chat runs. Look at the line above your message, then send again.");
    changed();
    if (was?.state === "refused" || !was) void seek();
    return false;
  }

  async function send(how: { force?: boolean; shown?: string | null; place?: string | null } = {}): Promise<boolean> {
    const text = draft.text;
    if (!text.trim() || !ready() || inLine()) return false;
    const bound = placed();
    if (bound && !sameplace(how.place)) return false;
    busy = "send"; notice = null; held = null;
    changed();
    if (draft.unsure) { // sent before, perhaps: look before a second one leaves
      const fate = await lookForDraft();
      if (fate === "there") { say("plain", "Your message had already arrived, so it wasn't sent again."); busy = null; changed(); return true; }
      if (fate === "alike") { say("warn", ALIKE); busy = null; changed(); return false; }
      if (link !== "online" || closed) { busy = null; changed(); return false; }
    }
    if (!(await agreed(how.shown, false))) return false;
    const was = draft.unsure;
    if (placed() !== bound || (bound && !sameplace(how.place))) { busy = null; changed(); return false; }
    if (!(await mark({ at: clock.now(), known: [...(was?.known ?? knownTurns()), ...(was?.job ? [was.job] : [])], ...(bound ? { held: true as const } : {}) })) || !mayLeave() || (bound && !sameplace(how.place))) {
      unmark(was);
      busy = null;
      changed();
      return false;
    }
    const got = await client.send({ chatId, project: chat?.project ?? "", prompt: text, key: draft.key, ...(how.force ? { force: true } : {}), ...(bound ? { target: target! } : {}) });
    if (got.refetchChat) forgetChoice(); // nothing shown before counts now
    if (got.ok && got.value.state === "started" && got.value.unconfirmed) {
      putDraft({ ...draft, unsure: { ...draft.unsure!, job: got.value.jobId } });
      say("warn", `${name()} took your message, but doesn't say yet that the work began. Your text stays here until it does.`);
      after(null);
      return false;
    }
    if (got.ok && got.value.state === "started") {
      busy = null;
      if (got.value.chatId !== chatId) { emptyDraft(); say("warn", "The desktop started it in another chat."); after(null); return true; }
      const first = choice?.editor;
      if (first) { forgetChoice(); elsewhere = null; }
      began(got.value.jobId, text);
      changed();
      if (first) void choiceNow().then((said) => { if (!closed && !choice) { takeChoice(said); changed(); } }); // the desktop has made it its own now
      return true;
    }
    if (got.ok) {
      unmark(was);
      if (got.value.state === "held") held = { reason: got.value.reason, suggestedTitle: got.value.suggestedTitle };
      busy = null;
      if (got.refetchChat) void recheck(); else changed();
      return false;
    }
    const p = got.problem;
    if (p.kind !== "uncertain") {
      unmark(was);
      say("warn", got.why && got.why !== "busy" ? `Not sent. ${sayUnsent(got.why, name())} Your text is kept.`
        : p.kind === "conflict" ? `Not sent: ${name()} is still busy in this chat. Your text is kept.` : `Not sent. ${sayProblem(p, name())}`);
      after(p);
      return false;
    }
    putDraft({ ...draft, unsure: { ...draft.unsure!, keyed: p.keyed } });
    if (link !== "online") { busy = null; changed(); return false; } // left meanwhile: the return looks for it
    const fate = await lookForDraft();
    if (fate === "there") { busy = null; changed(); return true; }
    say("warn", fate === "alike" ? `No answer came back. ${ALIKE}` : fate === "unknown" ? "No answer came back, and it isn't known whether your message arrived." : `No answer came back, and ${name()} shows no such message yet.`);
    after(p);
    return false;
  }

  async function add(how: { shown?: string | null } = {}): Promise<boolean> {
    const text = draft.text, jobId = turn.id;
    if (!text.trim() || !ready() || inLine()) return false;
    if (turn.state !== "live" || turn.lingering || !jobId || !live) { say("warn", "That turn has ended. Send it as a new message."); changed(); return false; }
    busy = "add"; notice = null;
    changed();
    if (draft.unsure && (await lookForDraft()) === "there") { say("plain", "Your message had already arrived, so it wasn't sent again."); busy = null; changed(); return true; }
    if (!(await agreed(how.shown, true))) return false;
    const was = draft.unsure, had = added(live?.id === jobId ? live.events : [], text);
    if (!(await mark({ at: clock.now(), known: knownTurns(), steer: { turn: jobId, had } })) || !mayLeave()) {
      unmark(was);
      busy = null;
      changed();
      return false;
    }
    const got = await client.steer(jobId, text);
    if (got.ok) { emptyDraft(); again(jobId); return true; }
    const p = got.problem;
    if (p.kind === "uncertain") {
      if (link === "online" && (await lookForDraft()) === "there") { again(jobId); return true; }
      say("warn", "No answer came back, and it isn't known whether your message arrived.");
    } else {
      unmark(was);
      say("warn", p.kind === "conflict" ? "That turn can't take a message now. Your text is kept: send it when the turn has ended." : `Not sent. ${sayProblem(p, name())}`);
    }
    after(p);
    return false;
  }

  /** The desktop's queue takes prompts for a third machine's chat too. Not from here. */
  function noQueue(): Snapshot["noQueue"] {
    if (link !== "online" || halted || access === "unknown" || !chat || !desktop) return "not_ready";
    const on = turnsOn(chat, client.nodeId);
    if (on === "away" || on === "copy" || access === "mirror") return "other_machine";
    if (on === "unclear") return "unclear";
    if (cameBack(chat, client.nodeId)) return "returned";
    return desktop.rights.level === "admin" && access === "drive" ? null : "level";
  }

  async function queue(put: QueuePut, how: { shown?: string | null } = {}): Promise<boolean> {
    const text = draft.text;
    if (!text.trim() || !ready()) return false;
    const no = noQueue();
    if (no || draft.unsure) {
      say("warn", draft.unsure ? "Not queued. This message may already have arrived." : no === "other_machine" ? "Not queued. This chat's work runs on another machine."
        : no === "returned" ? "Not queued. This chat has worked on another machine before, and a queued message doesn't say which machine it is for. Send it when the turn has ended."
        : no === "unclear" ? `Not queued. ${name()} doesn't say clearly which machine this chat works on.` : `Not queued. This phone's access on ${name()} doesn't include the queue.`);
      changed();
      return false;
    }
    busy = "queue"; notice = null;
    changed();
    if (!(await agreed(how.shown, true))) return false;
    if (!(await mark({ at: clock.now(), known: knownTurns(), queue: true, ...(desktop?.features.has("queue_rows") ? { held: true as const } : {}) })) || noQueue() || !mayLeave()) {
      unmark(undefined);
      busy = null;
      changed();
      return false;
    }
    const got = await put({ nodeId: client.nodeId, chat: chat!, text, still: mayLeave }).catch((): QueueOutcome => ({ state: "unsure" }));
    busy = null;
    if (got.state === "queued") { emptyDraft(); say("plain", `Queued on ${name()}.`); }
    else if (got.state === "refused") { unmark(undefined); say("warn", got.message); }
    else say("warn", got.message ?? `No answer came back, and it isn't known whether ${name()} queued it.`);
    changed();
    return got.state === "queued";
  }

  /** Follow the same turn anew, so no read from before the write can put anything back. */
  function again(jobId: string): void {
    busy = null;
    if (link !== "online" || closed) return changed();
    drop();
    changed();
    track(jobId);
  }

  async function stop(): Promise<void> {
    const jobId = turn.id;
    if (!ready()) return;
    if (turn.state !== "live" || !jobId) return;
    busy = "stop"; notice = null;
    changed();
    const got = await client.stop(jobId);
    if (got.ok) { turn = { ...turn, stopping: true }; return again(jobId); }
    const p = got.problem;
    say("warn", p.kind === "uncertain" ? "No answer came back, and it isn't known whether the stop arrived. Look at the turn before you stop it again."
      : p.kind === "conflict" ? "Nothing was running any more." : `Not stopped. ${sayProblem(p, name())}`);
    after(p);
  }

  async function recheck({ decided = false }: { decided?: boolean } = {}): Promise<void> {
    forgetChoice();
    if (decided) toldWho = null;
    if (busy || link === "away" || closed) return changed(); // that write reads again when it is done
    await load(true);
  }

  /** `refuse`: why this answer can't go. `worded`: it carries a reason, so say when nobody confirms that. */
  async function answer(key: string, act: (ref: CardRef) => ReturnType<DesktopClient["answerQuestion"]>, refuse: (ref: CardRef) => string | null, worded = false): Promise<void> {
    const view = cards.find((c) => c.key === key);
    if (!view) { say("warn", "That card is no longer there. Nothing was sent."); return changed(); }
    if (view.state !== "open" || !ready()) return;
    const no = refuse(view.ref);
    if (no) { say("warn", `Nothing was sent. ${no}`); return changed(); }
    const { ref } = view, g = gen;
    const show = (state: CardView["state"]) => { cards = cards.map((c) => (c.key === key ? { ...c, state } : c)); changed(); };
    busy = "answer"; notice = null;
    show("sending");
    // The last look: the same card, on the same turn, asking the same thing.
    const look = await client.run(ref.jobId, live?.id === ref.jobId ? live.next : 0);
    if (!look.ok) { say("warn", `Nothing was sent. ${sayProblem(look.problem, name())}`); return after(look.problem); }
    // `gen` moved: the app was away or the picture was read anew, so this tap was for another one.
    if (g !== gen || closed) { busy = null; say("warn", "The chat was read again before your answer left. Nothing was sent."); return changed(); }
    // The same picture still, so nothing else would open this card again.
    if (tapped !== told) { busy = null; say("warn", `Nothing was sent: this phone's access on ${name()} changed first.`); return show("open"); }
    const now = look.value.pending.filter((card) => isCard(card) && card.request_id === ref.card.request_id); // two under one id: which one is meant can't be told
    if (look.value.exited || now.length !== 1 || !sameCard({ ...ref, card: now[0]! }, ref) || !sameAsk(now[0]!, ref.card)) {
      say("warn", "The card changed or went away before your answer. Nothing was sent.");
      return after(null);
    }
    // Whatever breaks here, the card is looked up afterwards and the chat is never left busy.
    const got = await act(ref).catch(() => ({ ok: false, problem: { kind: "uncertain", message: "this app couldn't finish the answer" } }) as const);
    if (got.ok) {
      const unheard = worded ? sayNoted(got.value.noted, name()) : null;
      if (unheard) say("warn", unheard);
      return again(ref.jobId);
    }
    const p = got.problem;
    if (p.kind !== "conflict" && p.kind !== "uncertain") {
      say("warn", `Nothing was sent. ${sayProblem(p, name())}`);
      return after(p);
    }
    if (g !== gen) { busy = null; return changed(); }
    show("checking");
    const fate = await became(ref);
    if (g !== gen) { busy = null; return changed(); }
    if (fate.state === "waiting") {
      busy = null;
      drop();
      cards = [{ key: `${ref.jobId}/${ref.card.request_id}/${++shown}`, ref: fate.ref, state: "open",
        note: "No answer came back, and the card still waits. Your choice may yet arrive. Choose again only if you still mean it." }];
      changed();
      return track(ref.jobId);
    }
    say(fate.state === "recorded" ? "plain" : "warn", fate.state === "recorded" ? `The chat has an answer on record: ${fate.text}.`
      : fate.state === "changed" ? "Another card waits now. What became of your answer isn't known." : "The card is gone. What became of your answer isn't known.");
    after(p.kind === "conflict" ? null : p);
  }

  async function became(ref: CardRef): Promise<{ state: "waiting"; ref: CardRef } | { state: "recorded"; text: string } | { state: "changed" | "unknown" }> {
    const word = (e: RunEvent) => (e.type === "permission_resolved" ? ((e as { behavior?: unknown }).behavior === "deny" ? "denied" : "allowed") : "answered");
    const fate = await checkCard(client, ref);
    if (fate.state === "recorded") return { state: "recorded", text: word(fate.event) };
    // At "run" the chat is refused, but the turn's own list has it.
    if (fate.state === "unknown" && fate.problem?.kind === "access") {
      const run = await client.run(ref.jobId, 0);
      const e = run.ok && run.value.events.find((x) => (x.type === "permission_resolved" || x.type === "question_answered") && (x as { request_id?: unknown }).request_id === ref.card.request_id);
      if (e) return { state: "recorded", text: word(e) };
    }
    return fate.state === "waiting" ? fate : { state: fate.state };
  }

  return {
    nodeId: client.nodeId, chatId,
    getSnapshot: () => (snap ??= {
      nodeId: client.nodeId, chatId, ...(halted && link === "online" ? { link: "offline" as const, problem: halted } : { link, problem }), desktop, chat: chat ?? summary,
      title: chat?.title ?? summary?.title ?? (access === "none" ? null : shelf.own(chatId)?.title) ?? "New chat", project: chat?.project ?? summary?.project ?? null, access, received: sealed,
      madeHere: !!chat && madeHere(chat, deviceId), history: desktop && !desktop.rights.readChats ? "last_turn" : "full",
      rows, pictures, runs: runs.length ? { turns: runs, partial: older !== "none" } : null, readAt, older, turn, limit: limitNow(), cards, draft, busy, place, held, notice,
      mode: { id: chat?.permission_mode ?? null, now: modeRead, failed: modeFailed, editor: !!choice?.editor, who: choice?.who ?? null, key: choice && keyOf(choice) }, elsewhere, noQueue: noQueue(),
    }),
    subscribe(l) { listeners.add(l); return () => { listeners.delete(l); }; },
    open: () => load(),
    heard(now) {
      if (link !== "online" || closed || access !== "drive" || !desktop?.rights.seeRunning) return;
      const next = now === undefined ? (elsewhere === "unread" ? elsewhere : null) : now;
      if (next === elsewhere) return;
      elsewhere = next;
      changed();
    },
    shut(now, why) {
      if (closed || sealed || (now ? !readsChats() : access === "none" && link === "offline")) return; // it knows
      told++;
      drop();
      wipe();
      choice = null; modeRead = false;
      if (now) desktop = now;
      const own = !!now && !!shelf.own(chatId);
      if (!own) access = "none";
      link = own ? "opening" : now ? "online" : "offline"; problem = why; // whoever tells has heard it already
      changed();
      if (own) void load(true); // at "run" a chat this phone made still has its newest turn
    },
    heardAccess(why, lowered, raised = false) {
      if (raised && !why && !halted) { if (!closed && !sealed && link !== "away" && (access === "read" || link === "opening")) void load(true); return; }
      if (!why && !halted && !lowered) return;
      told++;
      halted = why;
      unplace();
      // Offline it has found out by itself, and has a reason to ask only once that desktop may be read again.
      if (closed || sealed || link === "away" || why || !(lowered || (link === "offline" && (o.mayRead?.() ?? true)))) { void seek(); return changed(); }
      link = "opening"; problem = null; // not told to the lists: they are who said it
      void load(true);
    },
    theirs(row) { if (!closed && !sealed && seal(row)) changed(); },
    async suspend() {
      drop();
      if (!closed) setLink("away");
      changed();
      await shelf.flush().catch(() => {});
    },
    async close() {
      drop();
      closed = true;
      await shelf.flush().catch(() => {});
    },
    record: () => drawn,
    async loadOlder(may) {
      const readable = () => !closed && !sealed && readsChats() && (o.mayRead?.() ?? true);
      if (older !== "more" || link !== "online" || oldest === null || !readable()) return;
      const mine = ++page;
      older = "loading";
      changed();
      const got = await client.chat(chatId, { tail: OLDER_TURNS, before: oldest });
      if (mine !== page || closed) return; // wiped or left meanwhile
      if (!readable() || (may && !may())) { older = "more"; return changed(); }
      if (got.ok && got.value.session.id === chatId && seal(got.value.session)) return changed();
      if (got.ok && got.value.session.id === chatId) {
        stored = mergeEvents(stored, got.value);
        oldest = got.value.oldest_seq ?? oldest;
        older = got.value.has_older ? "more" : "none";
        draw();
      } else if (!got.ok && (removedThere(got.problem) || got.problem.kind === "access")) {
        older = "more"; // the refusal itself says what `watch` would hear later: the same way out
        return removedThere(got.problem) ? lost(got.problem, drop(), 0) : load();
      } else {
        older = "more";
        say("warn", `Earlier messages weren't read. ${sayProblem(got.ok ? { kind: "desktop", message: "the desktop answered with another chat" } : got.problem, name())}`);
      }
      changed();
    },
    setDraft, send, add, queue, stop, recheck,
    answerPermission: (key, choice, scope, words) => answer(key, (ref) => client.answerPermission(ref, choice, { still: mayLeave, ...(scope ? { scope } : {}), ...(words?.trim() ? { say: words.trim() } : {}) }),
      ({ card }) => (choice !== "deny" ? refuseAllow(card, name()) : words?.trim() ? refuseWords(card) ?? refuseText(words) : null), !!words?.trim()),
    answerQuestion: (key, answers) => answer(key, (ref) => client.answerQuestion(ref, answers, undefined, mayLeave), ({ card }) => refuseAnswer(card, answers, name())),
    dismissHeld() { held = null; changed(); },
    dismissNotice() { notice = null; changed(); },
  };
}
