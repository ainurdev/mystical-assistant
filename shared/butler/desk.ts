/**
 * One open Butler: what its board shows, and what a tap on it does.
 *
 * It holds the rules, so no screen has to:
 *  - A tap names what the person was looking at. Right before a write leaves, the desktop
 *    is asked again who it is and what this phone may do there, and the thing itself is
 *    read again. If it isn't the same, nothing is sent and the new state is shown.
 *  - A write leaves once. When its answer is lost this file only reads, says what it found
 *    or that it isn't known, and waits for a new tap.
 *  - Leaving the screen drops every open card and stops a write that hasn't left. Coming
 *    back reads everything anew and sends nothing.
 *  - A card is answered on its own turn (run/<turn>/respond), never by task and request.
 *
 * What stays open: the board's own writes name a task, a recommendation or a follow-up and
 * take no version, so something changed at the desktop between the last read and the write,
 * a few milliseconds, isn't seen. For a card there is no such gap: its turn is in the path.
 *
 * `gen` numbers the current picture. Whatever comes back for an older one is thrown away.
 */
import { checkCard, sameCard, type Card, type CardRef, type Desktop, type DesktopClient, type QuestionAnswer, type Result } from "../node/index.ts";
import { butlerAccess, NO_ACCESS, type ButlerAccess } from "./access.ts";
import { finished, sourceKey } from "./board.ts";
import type { ButlerClient, ButlerProblem, ButlerResult } from "./client.ts";
import type { Board, BoardCard, FollowUp, FollowUps, Overlap, Rec, Recs, RetroDraft, RetroItem, RetroScope, RetroView, Task, Update, UpdateMode, Updates } from "./wire.ts";
import { sayTrouble } from "./words.ts";

export interface Clock { now(): number; sleep(ms: number): Promise<void> }
export type TaskAct = "done" | "cancelled" | "queued";

/** A request being looked at, whole, as its turn lists it. */
export interface OpenCard {
  /** New each time it is shown anew: its buttons must start over with it. */
  key: string;
  task: { id: string; seq: number; title: string; session: string };
  ref: CardRef;
  state: "open" | "sending" | "checking";
  /** Why it is here again after an answer. */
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

export interface ButlerDesk {
  readonly nodeId: string;
  readonly chatId: string;
  getSnapshot(): DeskSnapshot;
  subscribe(changed: () => void): () => void;
  /** Who we are there, then the board. On opening, and on "Try again". */
  open(): Promise<void>;
  /** Keeps the board fresh while a screen shows it. Returns the way to stop. */
  watch(everyMs?: number): () => void;
  /** The app left the screen. */
  suspend(): void;
  /** Reads one part. A screen calls it when it shows that part. */
  load(part: PartName): Promise<void>;
  findUpdates(mode: UpdateMode, query: string): Promise<void>;
  olderUpdates(): Promise<void>;
  dismissNotice(): void;

  /** Reads a request whole from its turn. Only then can it be answered. */
  openCard(task: Task, card: BoardCard): Promise<void>;
  closeCard(): void;
  /** One tap on the card shown under `key`. No "for this turn" or "in this chat" from the board. */
  answerPermission(key: string, choice: "allow" | "deny", say?: string): Promise<boolean>;
  answerQuestion(key: string, answers: QuestionAnswer[]): Promise<boolean>;
  /** `seen`: the row as the person had it before them. */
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
  setPinned(on: boolean): Promise<boolean>;
}

export interface DeskDeps {
  desktop: DesktopClient;
  butler: ButlerClient;
  deviceId: string;
  chatId: string;
  /** This phone remembers making this chat. At "run" the desktop tells nobody, so without it nothing is asked for there. */
  madeHere?: boolean;
  clock: Clock;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const cardId = (t: Pick<Task, "id" | "session">, c: Pick<BoardCard, "job_id" | "request_id">): string => [t.id, t.session, c.job_id, c.request_id].join("/");
/** What the board shows of a card. Its `input` is cut there, so the whole one is compared on the turn. */
const shows = (c: Card) => [c.request_id, c.kind, c.tool_name ?? null, c.summary ?? null, c.questions ?? null, c.cmd?.digest ?? null, c.at ?? null];
/** What must not have changed under a tap on a task. A cancel stands whatever its chat does meanwhile. */
const taskStamp = (t: Task, to: TaskAct) => [t.id, t.seq, t.title, t.session, t.state, ...(to === "cancelled" ? [] : [t.live, t.updated, t.cards.map((c) => cardId(t, c))])];
const recStamp = (r: Rec) => [r.id, r.title, r.brief, r.why, r.flow, r.project, r.node_name, r.after, r.state, r.note, r.note_rev];
const followStamp = (f: FollowUp) => [f.id, f.kind, f.owes, f.state, f.title, f.until, f.at, f.result, f.asks.length];
const retroStamp = (i: RetroItem) => [i.id, i.retro, i.title, i.body, i.presets, i.state, i.picks, i.none, i.reply, i.updated];
const recsIn = (r: Recs): Rec[] => r.cards.flatMap((c) => c.rows);
/** Past every event: a turn's cards without its transcript. */
const NO_EVENTS = 1_000_000_000;
const CHANGED = "It changed before this left, so nothing was sent. This is how it stands now.";
const DID: Record<TaskAct, string> = { done: "marked done", cancelled: "cancelled", queued: "queued to run again" };

export function createButlerDesk({ desktop: d, butler, deviceId, chatId, madeHere, clock }: DeskDeps): ButlerDesk {
  const part = { loading: false, problem: null };
  let now: DeskSnapshot = {
    nodeId: d.nodeId, chatId, link: "opening", problem: null, desktop: null, access: NO_ACCESS, mode: null, board: null, readAt: null, card: null, busy: null, notice: null,
    updates: { ...part, mode: "", query: "" }, recs: part, followups: part, overlap: part, retro: part,
  };
  const heard = new Set<() => void>();
  let gen = 0, reads = 0, adopted = 0, shown = 0, origin: { origin?: string | null } | null = null;
  /** A write that may be out. What to say if the app leaves before its answer. */
  let out: string | null = null, doubt: string | null = null;

  const set = (p: Partial<DeskSnapshot>) => { now = { ...now, ...p }; for (const f of [...heard]) f(); };
  const say = (text: string, tone: Notice["tone"] = "plain") => set({ notice: { text, tone } });
  const name = () => now.desktop?.info.name ?? "the desktop";

  // ── Reading ────────────────────────────────────────────────────────────────

  function adopt(board: Board): void {
    const { card } = now;
    const gone = card?.state === "open" && !board.tasks.some((t) => t.id === card.task.id && t.session === card.task.session
      && t.cards.some((c) => c.job_id === card.ref.jobId && same(shows(c), shows(card.ref.card))));
    set({ board, readAt: clock.now() / 1000, link: "online", problem: null,
      ...(gone ? { card: null, notice: { tone: "plain" as const, text: `#${card.task.seq}'s request is no longer open.` } } : {}) });
  }
  function failed(problem: ButlerProblem): void {
    // A card can't be trusted without the board behind it. One on its way keeps its place until its fate is read.
    set({ link: "offline", problem, ...(now.card?.state === "open" ? { card: null } : {}),
      // Not ours to see any more: what was read goes too.
      ...(problem.kind === "access" || problem.kind === "refused" || problem.kind === "not_paired" ? { board: null, readAt: null } : {}) });
  }
  async function readBoard(): Promise<ButlerResult<Board>> {
    const g = gen, n = ++reads, got = await butler.board(chatId);
    // An older read that comes in late says nothing about now.
    if (g === gen && n > adopted) { adopted = n; if (got.ok) adopt(got.value); else failed(got.problem); }
    return got;
  }
  /** Who answers there, and what this phone may do with this Butler now. */
  async function identify(): Promise<Result<{ desktop: Desktop; access: ButlerAccess }>> {
    const who = await d.connect();
    if (!who.ok) return who;
    const { rights } = who.value;
    if (madeHere) origin = { origin: `node:${deviceId}` };
    else if (!rights.readChats) origin = null;
    else if (!origin) {
      const page = await d.chat(chatId, { tail: 1 });
      if (!page.ok) return page;
      origin = page.value.session;
      now = { ...now, mode: page.value.session.permission_mode ?? null };
    }
    return { ok: true, value: { desktop: who.value, access: butlerAccess(origin, deviceId, rights) } };
  }

  async function open(): Promise<void> {
    const g = ++gen, said = doubt;
    doubt = null;
    origin = null;
    // A part that was being read when the app left has no answer coming.
    const still = Object.fromEntries((["updates", "recs", "followups", "overlap", "retro"] as const).map((p) => [p, { ...now[p], loading: false }]));
    set({ ...still, mode: null, link: "opening", problem: null, card: null, busy: null, ...(said ? { notice: { tone: "warn" as const, text: said } } : {}) });
    const who = await identify();
    if (g !== gen) return;
    if (!who.ok) { failed(who.problem); return; }
    set(who.value);
    if (!who.value.access.read) { failed({ kind: "access", message: "this phone may not read that chat" }); return; }
    await readBoard();
  }

  /** Reads only, and leaves what is on screen alone until it knows better. */
  async function comeBack(): Promise<void> {
    const g = gen, who = await identify();
    if (g !== gen) return;
    if (!who.ok) { failed(who.problem); return; }
    set(who.value);
    if (who.value.access.read) await readBoard();
    else failed({ kind: "access", message: "this phone may not read that chat" });
  }

  async function load(p: PartName): Promise<void> {
    if (now.link !== "online" || !now.access.read || ((p === "followups" || p === "overlap") && !now.access.private)) return;
    const g = gen, { mode, query } = now.updates;
    const put = (v: object) => set({ [p]: { ...now[p], ...v } } as Partial<DeskSnapshot>);
    put({ loading: true });
    const got = p === "updates" ? await butler.updates(chatId, { mode, query }) : p === "recs" ? await butler.recs(chatId)
      : p === "followups" ? await butler.followups(chatId) : p === "overlap" ? await butler.overlap(chatId) : await butler.retro(chatId);
    // A search typed since then has its own answer on the way.
    if (g !== gen || (p === "updates" && (mode !== now.updates.mode || query !== now.updates.query))) return;
    put(got.ok ? { loading: false, problem: null, value: got.value } : { loading: false, problem: got.problem });
  }

  // ── Writing ────────────────────────────────────────────────────────────────

  interface Act<T> {
    /** What it does, for "it isn't known whether …". */
    what: string;
    /** Reads the thing again. Null: it is still what the person saw. Else why nothing is sent. */
    still(): Promise<string | null>;
    send(): Promise<ButlerResult<T>>;
    done(v: T): string | null | Promise<string | null>;
    /** After a lost reply or a refusal: reads, and says how it stands. */
    after?(p: ButlerProblem): Promise<string>;
  }
  async function act<T>(key: string, a: Act<T>): Promise<boolean> {
    if (now.busy || now.link !== "online" || !now.access.act) return false;
    const g = gen, gone = () => g !== gen;
    set({ busy: key, notice: null });
    doubt = `The app left the screen before this was sent: ${a.what}. Nothing was sent.`;
    const stop = (text: string, tone: Notice["tone"] = "warn"): false => { doubt = out = null; set({ busy: null, notice: { text, tone } }); return false; };
    const who = await identify();
    if (gone()) return false;
    if (!who.ok) { failed(who.problem); return stop(`Nothing was sent. ${sayTrouble(who.problem, name())}`); }
    set(who.value);
    if (!who.value.access.act) { return stop(`Nothing was sent. This phone's access on ${name()} has changed.`); }
    const why = await a.still();
    if (gone()) return false;
    if (why) return stop(why);
    doubt = null;
    out = `The app left the screen while this was on its way: ${a.what}. It isn't known whether it arrived. This is how it stands now.`;
    const got = await a.send();
    if (gone()) return false;
    if (got.ok) {
      out = null;
      const text = await a.done(got.value);
      if (gone()) return false;
      set({ busy: null, ...(text ? { notice: { text, tone: "plain" as const } } : {}) });
      return true;
    }
    const p = got.problem;
    const told = p.kind === "uncertain" ? `No answer came back. It isn't known whether this arrived: ${a.what}.` : p.kind === "unreachable" ? `Nothing was sent. ${sayTrouble(p, name())}` : `Not done. ${sayTrouble(p, name())}`;
    // Said again if the app leaves while this reads.
    out = told;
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
    const g = gen, got = await read();
    if (got.ok) { if (g === gen) set({ [p]: { ...now[p], loading: false, problem: null, value: got.value } } as Partial<DeskSnapshot>); return got; }
    return { ok: false, why: `Nothing was sent. ${sayTrouble(got.problem, name())}` };
  }
  const recsNow = () => fresh("recs", () => butler.recs(chatId));
  const followsNow = () => fresh("followups", () => butler.followups(chatId));
  const retroNow = () => fresh("retro", () => butler.retro(chatId));

  const recAct = (key: string, seen: Rec[], what: string, send: () => Promise<ButlerResult<Recs>>, done: (rows: Rec[]) => string) => act<Recs>(key, {
    what, send,
    async still() {
      const got = await recsNow();
      return !got.ok ? got.why : seen.every((s) => recsIn(got.value).some((r) => same(recStamp(r), recStamp(s)))) ? null : CHANGED;
    },
    async done(v) {
      set({ recs: { loading: false, problem: null, value: v } });
      await readBoard();
      return done(recsIn(v).filter((r) => seen.some((s) => s.id === r.id)));
    },
    async after() { await Promise.all([recsNow(), readBoard()]); return "This is how it stands now."; },
  });
  const followAct = (key: string, seen: FollowUp, what: string, send: () => Promise<ButlerResult<unknown>>, said: string) => act(key, {
    what, send,
    async still() {
      const got = await followsNow();
      return !got.ok ? got.why : got.value.items.some((f) => same(followStamp(f), followStamp(seen))) ? null : CHANGED;
    },
    async done() { await Promise.all([followsNow(), readBoard()]); return said; },
    async after() { await followsNow(); return "This is how it stands now."; },
  });

  // ── Cards ──────────────────────────────────────────────────────────────────

  const show = (task: OpenCard["task"], ref: CardRef, note?: string) => set({ card: { key: `card-${++shown}`, task, ref, state: "open", ...(note ? { note } : {}) } });

  async function answer(key: string, what: string, send: (ref: CardRef) => Promise<Result<unknown>>): Promise<boolean> {
    const at = now.card;
    if (!at || at.key !== key || at.state !== "open" || now.busy) return false;
    const { ref, task } = at;
    const put = (state: OpenCard["state"]) => { if (now.card?.key === key) set({ card: { ...at, state } }); };
    let left = false;
    put("sending");
    const ok = await act(`card:${task.id}`, {
      what: `your answer to #${task.seq} (${what})`,
      async still() {
        const got = await taskNow(task.id);
        if (!got.ok) return got.why;
        const t = got.task, listed = t?.session === task.session && t.cards.some((c) => c.job_id === ref.jobId && same(shows(c), shows(ref.card)));
        if (!listed) return `#${task.seq}'s request is no longer open, so nothing was sent.`;
        const run = await d.run(ref.jobId, NO_EVENTS);
        if (!run.ok) return `Nothing was sent. ${sayTrouble(run.problem, name())}`;
        return run.value.pending.some((c) => sameCard({ ...ref, card: c }, ref)) ? null : `#${task.seq}'s request changed, so nothing was sent. Read it again.`;
      },
      send() { left = true; return send(ref); },
      async done() {
        set({ card: null });
        await readBoard();
        return `${name()} took your answer to #${task.seq}: ${what}.`;
      },
      async after() {
        put("checking");
        const fate = await checkCard(d, ref);
        await readBoard();
        switch (fate.state) {
          case "waiting": return "It still waits for an answer. The first one may yet arrive, so read it again before you choose.";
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
          if (now.link === "online" || p?.kind === "desktop") await readBoard();
          // Gone quiet: ask who is there first, as on opening. Anything else (not a Butler, not ours to see) asking again won't change.
          else if (p?.kind === "unreachable" || (p?.kind === "unavailable" && p.why === "butler_offline")) await comeBack();
        }
      })();
      return () => { on = false; };
    },
    suspend() {
      if (now.link === "away") return;
      gen++;
      doubt = out ?? doubt;
      out = null;
      set({ link: "away", card: null, busy: null });
    },
    load,
    async findUpdates(mode, query) {
      set({ updates: { loading: false, problem: null, mode, query } });
      await load("updates");
    },
    async olderUpdates() {
      const { value, mode, query, loading } = now.updates, g = gen;
      if (!value?.before || loading || now.link !== "online") return;
      set({ updates: { ...now.updates, loading: true } });
      const got = await butler.updates(chatId, { mode, query, before: value.before });
      if (g !== gen || now.updates.value !== value) return;
      const have = new Set(value.items.map((u) => u.id));
      set({ updates: { ...now.updates, loading: false, ...(got.ok
        ? { problem: null, value: { items: [...value.items, ...got.value.items.filter((u) => !have.has(u.id))], ...(got.value.before ? { before: got.value.before } : {}) } }
        : { problem: got.problem }) } });
    },
    dismissNotice() { set({ notice: null }); },

    async openCard(task, card) {
      if (now.link !== "online" || now.busy || !now.access.act || !task.session) return;
      const g = gen, session = task.session;
      set({ busy: `open:${cardId(task, card)}`, card: null, notice: null });
      const run = await d.run(card.job_id, NO_EVENTS);
      if (g !== gen) return;
      set({ busy: null });
      const whole = run.ok ? run.value.pending.find((c) => same(shows(c), shows(card))) : undefined;
      if (whole) show({ id: task.id, seq: task.seq, title: task.title, session }, { chatId: session, jobId: card.job_id, card: whole });
      // A 404: its turn runs through another machine, or it is over.
      else if (!run.ok) say(run.problem.kind === "not_found" ? `This request can't be answered from here. Open the task's chat, or answer it on ${name()}.` : sayTrouble(run.problem, name()), "warn");
      else { say(`#${task.seq}'s request is no longer open.`); await readBoard(); }
    },
    closeCard() { if (now.card?.state === "open") set({ card: null }); },
    async answerPermission(key, choice, more) {
      // Never an Allow for a command that isn't shown whole.
      if (choice !== "deny" && (choice !== "allow" || now.card?.ref.card.cmd?.complete === false)) return false;
      return answer(key, choice === "allow" ? "allow once" : "deny", (ref) => d.answerPermission(ref, choice, choice === "deny" && more?.trim() ? { say: more } : {}));
    },
    answerQuestion: (key, answers) => answer(key, answers.map((a) => [...a.labels, a.notes ?? ""].filter(Boolean).join(", ")).join("; ").slice(0, 120), (ref) => d.answerQuestion(ref, answers)),

    async setTask(seen, to) {
      if (to === "queued" ? seen.state !== "failed" && seen.state !== "cancelled" : finished(seen)) return false;
      const how = async (t: Task | null) => (!t ? "It isn't on the board now." : t.state === to ? `The board shows #${seen.seq} as ${t.state} now.` : `The board still shows #${seen.seq} as ${t.state}. The first try may yet arrive.`);
      return act<Board>(`task:${seen.id}`, {
        what: `#${seen.seq} ${DID[to]}`,
        async still() {
          const got = await taskNow(seen.id);
          return !got.ok ? got.why : got.task && same(taskStamp(got.task, to), taskStamp(seen, to)) ? null : CHANGED;
        },
        send: () => butler.setTask(chatId, seen.id, to),
        async done(b) {
          adopted = ++reads;
          adopt(b);
          const t = b.tasks.find((x) => x.id === seen.id);
          // A task that is queued can have started by the time the board is drawn.
          return t && (t.state === to || (to === "queued" && !finished(t))) ? (t.cancel && t.cancel.state !== "confirmed" ? `#${seen.seq}: ${t.cancel.line}.` : `#${seen.seq} ${DID[to]}.`) : await how(t ?? null);
        },
        async after() { const got = await taskNow(seen.id); return got.ok ? how(got.task) : ""; },
      });
    },

    // The ids name messages that never change, and marking only adds: nothing to compare.
    markRead: (seen) => act("read", {
      what: `${seen.length} marked read`, still: async () => null, send: () => butler.markRead(chatId, seen.map((u) => u.id)),
      async done() { await Promise.all([load("updates"), readBoard()]); return null; },
    }),
    async startRecs(seen) {
      if (!seen.length || seen.some((r) => r.state !== "open") || now.recs.value?.can_start === false) return false;
      const n = seen.length === 1 ? `“${seen[0]!.title}”` : `${seen.length} tasks`;
      return recAct("recs", seen, `starting ${n}`, () => butler.startRecs(chatId, seen.map((r) => r.id)), (rows) => {
        const filed = rows.flatMap((r) => (r.task ? [`#${r.task.seq}`] : []));
        return filed.length ? `Filed as ${filed.join(", ")}.` : `${name()} answered, but shows no new task yet.`;
      });
    },
    dismissRec: (seen, on) => recAct("recs", [seen], `${on ? "dismissing" : "putting back"} “${seen.title}”`, () => butler.dismissRec(chatId, seen.id, on), () => (on ? "Dismissed. You can put it back." : "Put back.")),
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
      async done(v) { set({ retro: { loading: false, problem: null, value: v } }); return "The Retro is being made. The Butler's own account does the work."; },
      async after() { await retroNow(); return "This is how it stands now."; },
    }),
    stopRetro: (id) => act<RetroView>("retro", {
      what: "stopping the Retro",
      async still() {
        const got = await retroNow();
        return !got.ok ? got.why : got.value.retro?.id === id && got.value.retro.state === "building" ? null : CHANGED;
      },
      send: () => butler.stopRetro(chatId, id),
      async done(v) { set({ retro: { loading: false, problem: null, value: v } }); return "Stopped. What it found so far is here."; },
      async after() { await retroNow(); return ""; },
    }),
    async draftRetro(seen, draft) {
      // An answer kept for a live request could be sent days later, to another one.
      if (seen.ref.request_id || seen.kind === "permission") return false;
      return act<RetroItem>("retro", {
        what: `your draft for “${seen.title}”`,
        async still() {
          const got = await retroNow();
          return !got.ok ? got.why : ["building", "ready"].includes(got.value.retro?.state ?? "") && got.value.items.some((i) => same(retroStamp(i), retroStamp(seen))) ? null : CHANGED;
        },
        send: () => butler.draftRetro(chatId, seen.id, draft),
        async done() { await retroNow(); return null; },
        async after() { await retroNow(); return "This is what is kept there now."; },
      });
    },
    // The pins are the desktop's sidebar, so they take "admin" there.
    setPinned: async (on) => now.desktop?.rights.level === "admin" && act("pin", {
      what: on ? "pinning this Butler" : "unpinning this Butler", still: async () => null, send: () => butler.setPinned(chatId, on),
      async done() { await readBoard(); return on ? "Pinned, on the desktop too." : "Unpinned, on the desktop too."; },
    }),
  };
  return desk;
}
