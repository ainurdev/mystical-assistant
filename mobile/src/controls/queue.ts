/**
 * One chat's prompt queue on its desktop: the last list that was read, and one write at a time.
 *
 * Every write leaves once, for one tap. The desktop's own list is the answer to all of them;
 * when a reply is lost this reads that list once, says what it shows and leaves any repeat to
 * the person. A read that was under way during a write is thrown away: it may be older.
 *
 * A queued prompt doesn't say in which folder it belongs, so the desktop can run it in another
 * checkout than the person meant. What makes one run (queue it, send it now, resume, run again,
 * move it) therefore first asks the app's QueueGuard,
 * right before the write, and is refused unless that says "exact". Nothing is sent elsewhere
 * instead. Reading, editing, ordering, removing and pausing stay. So does stopping: the prompts
 * that wait can then start by themselves, which the screen says beside it. Only where a chat has
 * helpers, and its end could set off more than its own queue, `stopRoute` sends it to a review first.
 *
 * A desktop that lists `queue_rows` does hold a waiting prompt to its place. There all of it goes by rows.ts instead. On any other
 * nothing here makes a prompt run: the guard says "old", and the link under it refuses the same (shared/projects/pins.ts). What is in
 * its queue can still be read, ordered, removed, paused and stopped. Its words can't be changed: the new ones would go where the row goes.
 */
import { checkQueued, type Attachment, type Chat, type ControlProblem, type ControlResult, type QueueChat, type QueueItem, type QueueSnapshot, type SessionControls } from "../../../shared/node/index.ts";
import type { QueueOutcome } from "../../../shared/sessions/index.ts";
import { createRows, EMPTY, type RowsPort, type Shown } from "./rows.ts";
import { createStore, type Store } from "./store.ts";
import { elsewhere, folderWords, noPaths, sayControl, shutOut, takes } from "./words.ts";

export interface QueueNote { tone: "plain" | "warn"; text: string }
export interface QueueView {
  /** Null: never read, or this phone may not see it now. */
  list: QueueSnapshot | null;
  /** Why nothing here may be made to run now, or null. */
  held: string | null;
  /** Whether that desktop's queue can keep a prompt in this chat's own folder, when last asked. Null: not asked yet. */
  fits: boolean | null;
  /** With `fits` false: why, for beside the message box before anyone looks for the button. */
  unfit: string | null;
  /** Whether a paused queue could be resumed from here, as far as its folder goes. */
  resumes: "yes" | "no" | "maybe";
  /** Whether a waiting prompt's words may be changed from here. Not on a desktop that could send the new ones somewhere else. */
  edits: boolean;
  /** Why the last read failed. `list` is then older than it looks. */
  problem: string | null;
  reading: boolean;
  /** The row being changed. */
  busy: string | null;
  note: QueueNote | null;
  /** With `queue_rows`: where a prompt queued now would run. Null: not known, or that desktop can't say. */
  to: { key: string; words: string } | null;
}
/** Whether a prompt queued in a chat is sure to run in that chat's own folder. */
/** "old": its folder is the project's own, but that desktop can put the prompt into a turn that runs, or start it wherever the chat is by then. */
export type QueueTarget = { state: "exact" } | { state: "old"; why?: undefined } | { state: "worktree" | "unknown"; why?: string };
export type QueueGuard = (nodeId: string, chat: Chat) => QueueTarget | Promise<QueueTarget>;
/** What shared/projects' `Pins` has for this. Named here by its shape: that folder is another's. */
export interface FolderPins { mayQueue(nodeId: string, chatId: string): Promise<{ ok: true; folder: string | null } | { ok: false; why: string }>; holdsQueue(nodeId: string): Promise<boolean> }
/** The guard over `pinWorktrees(link)`. The same `pins.link` has to be under the client: it refuses again by itself. */
export function queueTargetFrom(pins: FolderPins): QueueGuard {
  return async (nodeId, chat) => {
    const t = await pins.mayQueue(nodeId, chat.id);
    if (t.ok) return t.folder !== null ? { state: "worktree" } : (await pins.holdsQueue(nodeId)) ? { state: "exact" } : { state: "old" };
    return { state: t.why === "queue" || t.why === "gone" || t.why === "outside" || t.why === "returned" ? "worktree" : "unknown", why: folderWords(t.why) };
  };
}

export type Edited =
  | { state: "saved" }
  /** Someone changed it first. `now` is the row as it is; nothing was saved. */
  | { state: "changed"; now: QueueItem }
  /** Said in the view's note. */
  | { state: "no" };

export interface Queue extends Store<QueueView> {
  /** `anew`: the chat may stand elsewhere by now, so its folder is asked again whatever was known. */
  read(anew?: boolean): Promise<void>;
  /** `item`: the row as the person saw it when they began. */
  edit(item: QueueItem, text: string): Promise<Edited>;
  remove(item: QueueItem): Promise<void>;
  move(item: QueueItem, way: "up" | "down"): Promise<void>;
  /** Into the running turn, or as the next one. */
  sendNow(item: QueueItem): Promise<void>;
  /** Lets a paused queue run on. */
  resume(): Promise<void>;
  /** Holds what waits, Mystical's own rows too. The running turn goes on. */
  pause(): Promise<void>;
  /** Asks the guard again, for a question that depends on it. */
  recheck(): Promise<void>;
  /**
   * Takes these off the list, one write each, and stops at the first that doesn't go. Never the
   * desktop's own "clear": that takes a Butler's rows along, and no route says which chat has one.
   */
  clearOwn(ids: readonly string[]): Promise<void>;
  /** The first of those that wait. */
  first(item: QueueItem): Promise<void>;
  /**
   * Stops the turn it became, whatever its folder or mode. What waits can start after it. Or stops nothing and
   * answers that turn's id: then its end can set off a team's work, and that is looked at first.
   */
  stop(item: QueueItem): Promise<string | null>;
  /** Once more. `withoutFiles`: the person said it may go without the files it had. */
  again(item: QueueItem, o: { withoutFiles: boolean }): Promise<void>;
  /** Into another chat of that desktop. `to`: its row as the person saw it, its mode above all. */
  toChat(item: QueueItem, to: Chat, key?: string): Promise<void>;
  /** With `queue_rows`: where it would run in that chat, to be shown before the yes, whose `key` goes back with it. Null: that desktop can't say. */
  placeFor(to: Chat): Promise<Shown> | null;
  /** What `to` was on screen, by its key. `put` goes there or nowhere. */
  saw(key: string | null): void;
  /** Forgets all of it. An answer still on its way is thrown away. */
  clear(): void;
  /** Behind the composer's Queue button. Never called twice for one tap. */
  put(text: string, files: Attachment[], still?: () => boolean): Promise<QueueOutcome>;
  dismiss(): void;
}

const over = (i: QueueItem) => i.status === "done" || i.status === "failed";
/** Ended, and surely a person's: a row that doesn't say so isn't. */
export const ownEnded = (q: QueueSnapshot | null): QueueItem[] => q?.items.filter((i) => over(i) && i.automatic === false && takes(i, "remove")) ?? [];
export const waitingIn = (q: QueueSnapshot | null): QueueItem[] => q?.items.filter((i) => i.status === "queued") ?? [];
const GUARD_MS = 30_000;
const has = (q: QueueSnapshot, id: string) => q.items.find((i) => i.id === id);

export interface QueueOptions { controls: SessionControls; chat: QueueChat; desktop: () => string; row(chat: Chat): Promise<Chat | null>;
  /** Why nothing may run in this chat, or in that one, whatever its folder. */
  blocked(to?: Chat): string | null;
  /** The guard, for this chat or for the one a prompt goes to. */
  target(to?: Chat): QueueTarget | Promise<QueueTarget>;
  /** Asked before each stop: shared/team's own. Without it only a helper's row is held back. */
  stopRoute?(): Promise<"plain" | "review">;
}
export function createQueue(o: QueueOptions & { port?: RowsPort }): Queue {
  const { controls, chat } = o, name = o.desktop;
  const store = createStore<QueueView>(EMPTY), rows = o.port && createRows({ ...o, port: o.port }, store), on = () => (rows && o.port!.on() ? rows : null);
  /** Goes up with every write's start and end, and with every read. */
  let turn = 0;
  const put = (part: Partial<QueueView>) => store.set({ ...store.get(), ...part });
  let asked = -Infinity, folder: QueueTarget = { state: "unknown" };
  const third = () => `This chat's work runs on another machine, so its queue can't be used from this phone.`;

  /** Null: sure. A guard that fails is no yes. */
  async function whyHeld(to?: Chat, fresh = true): Promise<string | null> {
    let is = folder;
    if (fresh) try { is = await o.target(to); } catch { is = { state: "unknown" }; }
    if (!to && fresh) { asked = Date.now(); folder = is; put({ fits: is.state === "exact", unfit: is.state === "exact" ? null : words(is), resumes: is.state === "exact" ? "yes" : is.state === "unknown" ? "maybe" : "no" }); }
    const off = o.blocked(to);
    if (off) return to ? "It has to be clear first which mode that chat is in. Open it and look." : off;
    if (is.state === "exact") return null;
    return words(is, to);
  }
  function words(is: Exclude<QueueTarget, { state: "exact" }>, to?: Chat): string {
    if (is.state === "old") return `${name()} has an older Mystical. There a queued prompt can go into a turn that runs, or start in another folder than this chat's. Update Mystical on ${name()} to queue from this phone.`;
    const which = to ? "That chat" : "This chat", why = is.why && (to ? is.why.replace(/^This chat/, "That chat") : is.why);
    return `${why ? noPaths(why) : is.state === "worktree" ? `${which} works in a worktree of its own.` : `It isn't known which folder ${to ? "that" : "this"} chat works in.`} A queued prompt doesn't carry its folder, so it could run in another one.`;
  }

  async function fetch(): Promise<ControlResult<QueueSnapshot>> {
    const mine = ++turn;
    put({ reading: true });
    const got = await controls.queue(chat);
    if (mine !== turn) return got;
    put(got.ok ? { reading: false, list: got.value, problem: null }
      : { reading: false, problem: sayControl(got.problem, name()), ...(shutOut(got.problem) ? { list: null } : {}) });
    return got;
  }

  /** `seen`: what the list says about a write whose reply was lost. */
  async function write<T>(item: QueueItem | null, act: () => Promise<ControlResult<T>>, done: (v: T) => { list: QueueSnapshot; note: QueueNote | null }, seen: (q: QueueSnapshot) => string,
    /** It can make a prompt run, here and in `to`. */
    runs?: { to?: Chat }): Promise<ControlProblem | null | "busy"> {
    if (store.get().busy) return "busy";
    if (elsewhere(chat)) { put({ note: { tone: "warn", text: third() } }); return "busy"; }
    if (item?.automatic) { put({ note: { tone: "warn", text: "Mystical queued that one itself, so it can only be read. Stop beside your message still stops the turn that runs." } }); return "busy"; }
    turn++;
    put({ busy: item?.id ?? "queue", note: null, reading: false });
    if (runs) {
      const held = await whyHeld(), there = runs.to && !held ? await whyHeld(runs.to) : null;
      if (held || there) { put({ busy: null, held, note: { tone: "warn", text: `Nothing was sent. ${held ?? there}` } }); return "busy"; }
      put({ held: null });
    }
    const got = await act();
    turn++;
    if (got.ok) { put({ busy: null, problem: null, ...done(got.value) }); return null; }
    const p = got.problem;
    if (p.kind === "uncertain") {
      const look = await fetch();
      put({ busy: null, note: { tone: "warn", text: look.ok ? `No answer came back. ${seen(look.value)}` : `No answer came back, and it isn't known whether ${name()} did it. Read the queue again before you repeat it.` } });
      return p;
    }
    put({ busy: null, note: { tone: "warn", text: sayControl(p, name()) }, ...(p.kind === "queue" && p.queue ? { list: p.queue } : {}), ...(shutOut(p) ? { list: null } : {}) });
    // A refused "send now" still moves the row to the front there, and says nothing of it.
    if (p.kind === "queue" && !p.queue) await fetch();
    return p;
  }

  const old: Queue = {
    get: store.get, subscribe: store.subscribe,
    placeFor: () => null, saw() {}, clear() { turn++; store.set(EMPTY); },
    async read(anew = false) {
      if (store.get().busy) return;
      if (anew) put({ fits: null, unfit: null });
      if (elsewhere(chat)) return put({ list: null, problem: third() });
      // The guard may have to read a few things there. Every write asks it again anyway.
      const held = await whyHeld(undefined, anew || Date.now() - asked > GUARD_MS);
      if (store.get().busy) return;
      put({ held, edits: !o.port });
      await fetch();
    },
    async recheck() { if (!elsewhere(chat)) put({ held: await whyHeld() }); },
    async edit(item, text) {
      const p = await write(item, () => controls.editQueued(chat, item, text), (list) => ({ list, note: null }),
        (q) => { const now = has(q, item.id); return !now ? "It's no longer in the queue." : now.text.trim() === text.trim() ? "The queue has your new words." : "The queue still has the old words. The change may yet arrive."; });
      if (p === null) return { state: "saved" };
      const list = store.get().list, now = list ? has(list, item.id) : undefined;
      if (p !== "busy" && p.kind === "queue" && p.why === "changed" && now) return { state: "changed", now };
      if (p !== "busy" && p.kind === "uncertain" && now?.text.trim() === text.trim()) return { state: "saved" };
      return { state: "no" };
    },
    async remove(item) {
      if (over(item) && item.automatic !== false) return put({ note: { tone: "warn", text: `${name()} doesn't say that this one is yours, so it stays in the list.` } });
      await write(item, () => controls.removeQueued(chat, item),
        (v) => ({ list: v.queue, note: v.done ? null : { tone: "warn", text: "It's still there. It may have started." } }),
        (q) => (has(q, item.id) ? "It's still in the queue. The removal may yet arrive." : "It's no longer in the queue."));
    },
    async move(item, way) {
      const waiting = waitingIn(store.get().list), i = waiting.findIndex((x) => x.id === item.id);
      const other = waiting[way === "up" ? i - 1 : i + 1];
      if (i < 0 || !other) return;
      // The desktop only knows "put this in front of that", so down is the next one going up.
      const [from, before] = way === "up" ? [item, other] : [other, item];
      await write(item, () => controls.reorderQueued(chat, from, before),
        (v) => ({ list: v.queue, note: v.done ? null : { tone: "warn", text: "The order didn't change. One of them may have started." } }),
        () => "This is the order now. The move may yet arrive.");
    },
    async sendNow(item) {
      await write(item, () => controls.steerQueued(chat, item),
        (v) => ({ list: v.queue, note: { tone: "plain", text: v.sent === "steered" ? "Added to the running turn." : "Started as the next turn." } }),
        (q) => { const now = has(q, item.id); return now?.status === "queued" ? "It's still waiting. It may yet be sent." : now?.status === "running" ? "It's running now." : "It left the queue, so it was probably sent. Look in the chat before you send it again."; }, {});
    },
    async resume() {
      await write(null, () => controls.resumeQueue(chat), (v) => ({ list: v.queue, note: v.done ? null : { tone: "warn", text: "It's still paused." } }),
        (q) => (q.paused ? "It's still paused. That may yet change." : "It isn't paused now."), {});
    },
    async pause() {
      await write(null, () => controls.pauseQueue(chat), (v) => ({ list: v.queue, note: v.done ? null : { tone: "warn", text: "It isn't paused." } }),
        (q) => (q.paused ? "It's paused now." : "It isn't paused. That may yet change."));
    },
    async clearOwn(ids) {
      for (const id of ids) {
        // As the last answer has it: one that was run again meanwhile is no longer over.
        const item = ownEnded(store.get().list).find((i) => i.id === id);
        if (!item) continue;
        const p = await write(item, () => controls.removeQueued(chat, item),
          (v) => ({ list: v.queue, note: v.done ? null : { tone: "warn", text: "One of them is still there, so the rest was left alone." } }),
          (q) => (has(q, id) ? "One of them is still there. The rest was left alone." : "The last one is gone. The rest was left alone."));
        if (p !== null || store.get().note) return;
      }
    },
    async first(item) {
      await write(item, () => controls.bumpQueued(chat, item), (v) => ({ list: v.queue, note: v.done ? null : { tone: "warn", text: "It isn't the first. It may have started." } }),
        () => "This is the order now. The move may yet arrive.");
    },
    async stop(item) {
      if (store.get().busy) return null;
      if (!elsewhere(chat) && !item.automatic && (chat.origin === "helper" || o.stopRoute)) {
        put({ busy: item.id, note: null });
        const review = chat.origin === "helper" || (await o.stopRoute!().catch(() => "review" as const)) !== "plain";
        // The row as it is after that look: run again meanwhile, it is another turn.
        const q = review ? null : await controls.queue(chat), now = q?.ok ? has(q.value, item.id) : undefined;
        put({ busy: null });
        if (review) { put({ note: { tone: "warn", text: "Not stopped from here: its end can start other work. The Agents tab shows what, and stops it there." } }); return item.job_id; }
        if (q?.ok && (now?.status !== "running" || now.job_id !== item.job_id)) { put({ list: q.value, note: { tone: "plain", text: "That turn has ended already. Nothing was stopped." } }); return null; }
      }
      await write(item, () => controls.cancelQueued(chat, item), (v) => ({ list: v.queue, note: v.done ? { tone: "plain", text: v.queue.paused || !waitingIn(v.queue).length ? "Asked to stop." : "Asked to stop. What waits can start when it has ended." } : { tone: "warn", text: "It wasn't stopped. It may not have been running." } }),
        (q) => (has(q, item.id)?.status === "running" ? "It's still running. The stop may yet arrive." : "It isn't running now."));
      return null;
    },
    async again(item, { withoutFiles }) {
      await write(item, () => controls.retryQueued(chat, item, { withoutFiles }), (v) => ({ list: v.queue, note: v.done ? null : { tone: "warn", text: "It didn't start again." } }),
        (q) => { const is = has(q, item.id)?.status; return is === "queued" || is === "running" ? "It's in the queue again." : is ? "It doesn't wait now. It may yet start, or have run already: look in the chat before you repeat it." : "It's no longer in the queue."; }, {});
    },
    async toChat(item, to) {
      if (store.get().busy) return;
      put({ busy: item.id, note: null });
      const now = await o.row(to);
      put({ busy: null });
      if (!now) return put({ note: { tone: "warn", text: "Nothing was moved. That chat couldn't be read." } });
      if (now.permission_mode !== to.permission_mode || elsewhere(now)) return put({ note: { tone: "warn", text: "Nothing was moved. That chat changed while you looked. Choose again if you still want to." } });
      await write(item, () => controls.moveQueued(chat, item, now), (v) => ({ list: v.queue, note: v.done ? { tone: "plain", text: "Moved to the other chat." } : { tone: "warn", text: "It's still here. It may have started." } }),
        (q) => (has(q, item.id) ? "It's still in this queue. Look at the other chat too before you repeat it." : "It left this queue. Look for it in the other chat."), { to: now });
    },
    async put(text, files, still) {
      if (elsewhere(chat)) return { state: "refused", message: `Not queued. ${third()}` };
      if (store.get().busy) return { state: "refused", message: "Not queued. Another change to the queue is still under way." };
      turn++;
      put({ busy: "new", note: null, reading: false });
      const held = await whyHeld();
      put({ held });
      if (held) { put({ busy: null }); return { state: "refused", message: `Not queued. ${held} Your message stays here${o.blocked() ? "" : ": send it when the turn has ended"}.` }; }
      const end = (part: Partial<QueueView>, out: QueueOutcome): QueueOutcome => { put({ busy: null, ...part }); return out; };
      // Without the rows that were there before, a lost reply couldn't be looked up.
      const before = await controls.queue(chat);
      turn++;
      if (!before.ok) return end({}, { state: "refused", message: `Not queued. ${sayControl(before.problem, name())}` });
      if (still?.() === false) return end({ list: before.value }, { state: "refused", message: `Not queued: this phone's access on ${name()} changed first. Your text is kept.` });
      const got = await controls.enqueue(chat, { text, ...(files.length ? { files } : {}) });
      turn++;
      if (got.ok) return end({ list: got.value.queue, problem: null }, { state: "queued" });
      if (got.problem.kind !== "uncertain") return end({ list: before.value }, { state: "refused", message: `Not queued. ${sayControl(got.problem, name())}` });
      const fate = await checkQueued(controls, chat, text, before.value.items.map((i) => i.id));
      put({ busy: null });
      await fetch();
      // The same words in a new row is no proof that it is this one, so it stays the person's call.
      return { state: "unsure", message: fate.state === "looks_queued" ? `No answer came back, but ${name()}'s queue has a new prompt with these words. Look there before you send it again.`
        : fate.state === "not_seen" ? `No answer came back, and ${name()}'s queue doesn't show it. It may still arrive.`
          : `No answer came back, and ${name()}'s queue couldn't be read. It may have been queued.` };
    },
    dismiss() { put({ note: null }); },
  };
  if (!rows) return old;
  const none = async () => {};
  return { ...old,
    clear() { old.clear(); rows.clear(); }, saw: rows.saw, placeFor: (to) => on()?.placeFor(to) ?? null,
    read: (anew) => (on() ?? old).read(anew), recheck: () => (on() ?? old).recheck(), edit: (item, text) => (on() ?? old).edit(item, text), remove: (item) => (on() ?? old).remove(item),
    sendNow: (item) => (on() ?? old).sendNow(item), again: (item, how) => on()?.again(item) ?? old.again(item, how), toChat: (item, to, key) => (on() ?? old).toChat(item, to, key),
    pause: () => (on() ?? old).pause(), resume: () => (on() ?? old).resume(), clearOwn: (ids) => (on() ?? old).clearOwn(ids), put: (text, files, still) => (on() ?? old).put(text, files, still),
    // No route there names the row as it was read for these, so they aren't offered (`can`).
    move: (item, way) => (on() ? none() : old.move(item, way)), first: (item) => (on() ? none() : old.first(item)), stop: async (item) => (on() ? null : old.stop(item)),
  };
}
