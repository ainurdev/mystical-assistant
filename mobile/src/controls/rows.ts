/**
 * A chat's queue on a desktop that lists `queue_rows` (docs/superpowers/specs/nodes.md there, bridge/queue_manager.py):
 * a prompt waits for the place this phone showed, a worktree too, and starts there once or not at all.
 *
 * - It goes by `send/queue` alone, with the target of the place that was on screen at the tap. Each gets an id of its own.
 *   After a lost answer nothing here asks for it again: not by its id, which that desktop forgets, and not by its words or a
 *   missing row, which prove nothing. The list is read again, and the draft stays, in doubt (shared/sessions).
 * - Only this phone's own rows can be changed, each as it was read (`rev`). "Send now" is for a chat where no turn is up. Whatever
 *   comes back, the list is read anew and nothing is tried again.
 * - Everything else in that queue, a Butler's updates above all, is read by the route it was always read by, and only read. Order,
 *   "first" and stopping a row's turn have no such route, so they aren't here. Pause and Resume are the whole queue's, as before.
 * - When this phone loses its access, or that pairing is over, `clear` empties it and an answer still on its way is thrown away.
 */
import type { Attachment, Chat, ControlProblem, ControlResult, Destination, Problem, QueueItem, QueueSnapshot, RowOp, SendTarget, SessionControls, UnsentWhy } from "../../../shared/node/index.ts";
import { sayPlace, sayUnsent } from "../../../shared/sessions/place.ts";
import type { QueueOutcome } from "../../../shared/sessions/index.ts";
import type { Edited, QueueOptions, QueueTarget, QueueView } from "./queue.ts";
import type { Store } from "./store.ts";
import { elsewhere, sayControl, shutOut } from "./words.ts";

export type Where = { ok: true; value: Destination } | { ok: false; problem: Problem; why?: UnsentWhy };
export interface RowsPort {
  nodeId: string;
  /** Whether that desktop lists them, by what it last said of itself. */
  on(): boolean;
  where(chatId: string): Promise<Where>;
  newId(): string;
}
/** Where a prompt would go, for a person to read. `key` goes back with the yes. */
export type Shown = { ok: true; key: string; words: string } | { ok: false; words: string };

const OPS: ReadonlySet<RowOp> = new Set<RowOp>(["steer", "rewrite", "remove", "retry", "move"]);
const FRESH_MS = 30_000;
export const EMPTY: QueueView = { list: null, held: null, fits: null, unfit: null, resumes: "yes", edits: true, problem: null, reading: false, busy: null, note: null, to: null };

export function createRows(o: QueueOptions & { port: RowsPort }, store: Store<QueueView> & { set(v: QueueView): void }) {
  const { controls, chat, port } = o, name = o.desktop;
  const put = (part: Partial<QueueView>) => store.set({ ...store.get(), ...part });
  /** Goes up when this phone may no longer know any of it. An answer from before then says nothing. */
  let life = 0;
  let reads = 0, place: { key: string; target: SendTarget } | null = null, seen: string | null = null, placedAt = -Infinity, folderAt = -Infinity;
  /** The chat a row may move to, as its place was shown. */
  let offered: { id: string; key: string; target: SendTarget } | null = null;
  const warn = (text: string) => put({ note: { tone: "warn", text } });
  const stale = () => `It has changed on ${name()} since this phone last read it. Nothing was done. Look at it again.`;
  /** `read`: whether the list was read after it. A phone shut out meanwhile, or cut off, has nothing newer to look at. */
  const lost = (read: boolean) => `No answer came back, so it isn't known whether ${name()} did it. ${read ? "The list was read again, but it can't prove that, and nothing is sent again by itself. Look here and in the chat before you go on." : `The list couldn't be read after that, and nothing is sent again by itself. Look on ${name()} before you go on.`}`;
  /** None of that queue may stay on screen. That desktop answers 404 for a chat this phone may not queue in. */
  const shut = (p: ControlProblem) => shutOut(p) || p.kind === "not_found" || p.kind === "unavailable";

  function merge(all: QueueSnapshot, own: QueueSnapshot): QueueSnapshot {
    const mine = new Map(own.items.map((i) => [i.id, { ...i, mine: true, can: i.automatic ? [] : (i.can ?? []).filter((x) => OPS.has(x)) }]));
    const items = all.items.map((i): QueueItem => { const m = mine.get(i.id); mine.delete(i.id); return m ?? { ...i, mine: false, can: [] }; });
    return { ...own, items: [...items, ...mine.values()] };
  }
  async function both(): Promise<ControlResult<QueueSnapshot>> {
    for (let n = 0; ; n++) {
      const all = await controls.queue(chat);
      if (!all.ok) return all;
      const own = await controls.line(chat);
      if (!own.ok) return own;
      if (all.value.seq === own.value.seq || n === 1) return { ok: true, value: merge(all.value, own.value) }; // changed in between: once more
    }
  }
  /** True when this very reading came through. */
  async function fetch(): Promise<boolean> {
    const mine = ++reads, age = life;
    put({ reading: true });
    const got = await both();
    if (mine !== reads || age !== life) return false;
    put(got.ok ? { reading: false, list: got.value, problem: null } : { reading: false, problem: sayControl(got.problem, name()), ...(shut(got.problem) ? { list: null } : {}) });
    return got.ok;
  }

  async function ask(to: Pick<Chat, "id">): Promise<Shown & { target?: SendTarget }> {
    const got = await port.where(to.id);
    if (!got.ok) return { ok: false, words: got.why ? sayUnsent(got.why, name()) : `It isn't known where that would run. ${sayControl(got.problem, name())}` };
    const { where, target } = got.value;
    if (!where.machine.here || where.machine.id !== port.nodeId) return { ok: false, words: "Its work runs on another machine, and no prompt can wait for that one." };
    if (where.folder === null) return { ok: false, words: sayUnsent("unverified", name()) };
    return { ok: true, key: JSON.stringify([target, where]), words: sayPlace({ state: "known", key: "", where, busy: false }, name()), target };
  }
  /** Asks where a prompt queued now would run, for the line beside Queue. */
  async function look(anew: boolean): Promise<void> {
    if (!anew && place && Date.now() - placedAt < FRESH_MS) return;
    const age = life, got = await ask(chat);
    if (age !== life) return;
    placedAt = Date.now();
    place = got.ok ? { key: got.key, target: got.target! } : null;
    put({ fits: got.ok, unfit: got.ok ? null : got.words, to: got.ok ? { key: got.key, words: got.words } : null });
  }
  /** Resume names no place, so it stays under the folder's own guard. */
  async function folder(): Promise<QueueTarget> { try { return await o.target(); } catch { return { state: "unknown" }; } }
  async function resumes(): Promise<void> {
    if (Date.now() - folderAt < FRESH_MS) return;
    const age = life, is = await folder();
    if (age !== life) return;
    folderAt = Date.now();
    put({ resumes: is.state === "exact" ? "yes" : is.state === "unknown" ? "maybe" : "no" });
  }

  /** One write, then the list anew, whatever came of it. Null: done. "over": nobody may be told any more. */
  async function write<T>(busy: string, act: () => Promise<ControlResult<T>>, done: (v: T) => string | null): Promise<ControlProblem | null | "over"> {
    const age = life;
    reads++; // a read under way may be older than this
    put({ busy, note: null, reading: false });
    const got = await act();
    if (age !== life) return "over";
    const p = got.ok ? null : got.problem;
    if (p && shut(p)) { put({ busy: null, list: null, problem: sayControl(p, name()) }); return p; }
    const read = await fetch();
    if (age !== life) return "over";
    const text = got.ok ? done(got.value) : p!.kind === "uncertain" ? lost(read) : sayControl(p!, name());
    put({ busy: null, note: text === null ? null : { tone: got.ok ? "plain" : "warn", text } });
    return p;
  }
  /** `item` is the row as it was on screen. "yes" holds the queue for the one write that follows. "no" and "stale" said why. */
  async function mayTouch(item: QueueItem, runs?: { to?: Chat }): Promise<"yes" | "no" | "stale"> {
    if (store.get().busy) return "no";
    if (elsewhere(chat)) { warn("This chat's work runs on another machine, so its queue can't be used from this phone."); return "no"; }
    if (item.automatic) { warn("Mystical queued that one itself, so it can only be read."); return "no"; }
    if (!item.mine || !item.rev) { warn(`This phone didn't queue that one, so it can only be read here. Change it on ${name()}.`); return "no"; }
    const held = runs && (o.blocked() ?? (runs.to && o.blocked(runs.to) ? "It has to be clear first which mode that chat is in. Open it and look." : null));
    if (held) { warn(`Nothing was sent. ${held}`); return "no"; }
    const now = store.get().list?.items.find((i) => i.id === item.id);
    if (now?.mine && now.rev === item.rev) { put({ busy: item.id, note: null }); return "yes"; } // taken here, or a second tap would get in before the write
    const age = life;
    put({ busy: item.id, note: null });
    await fetch();
    if (age === life) { put({ busy: null }); warn(stale()); }
    return "stale";
  }
  const row = async <T>(item: QueueItem, act: () => Promise<ControlResult<T>>, done: string | null, runs?: { to?: Chat }): Promise<void> => {
    if ((await mayTouch(item, runs)) === "yes") await write(item.id, act, () => done);
  };

  return {
    clear() { life++; reads++; place = null; offered = null; seen = null; placedAt = folderAt = -Infinity; store.set(EMPTY); },
    saw(key: string | null) { seen = key; },
    async read(anew = false): Promise<void> {
      if (store.get().busy) return;
      if (elsewhere(chat)) return put({ list: null, to: null, fits: false, unfit: null, problem: "This chat's work runs on another machine, so its queue can't be used from this phone." });
      if (anew) { place = null; folderAt = -Infinity; put({ fits: null, unfit: null, to: null }); }
      put({ held: o.blocked(), edits: true });
      const age = life;
      await look(anew);
      await resumes();
      if (age === life && !store.get().busy) await fetch();
    },
    async recheck(): Promise<void> { folderAt = -Infinity; put({ held: o.blocked() }); await resumes(); },
    async edit(item: QueueItem, text: string): Promise<Edited> {
      const may = await mayTouch(item), p = may === "yes" ? await write(item.id, () => controls.lineEdit(chat, item, text), () => null) : null;
      if (may === "yes" && p === null) return { state: "saved" };
      const now = store.get().list?.items.find((i) => i.id === item.id);
      const other = may === "stale" || (p !== null && p !== "over" && p.kind === "queue" && (p.why === "stale" || p.why === "changed"));
      // The words typed stay in the editor, over the row as it is now. Only another press puts them there.
      return other && now?.mine && now.status === "queued" ? { state: "changed", now } : { state: "no" };
    },
    remove: (item: QueueItem) => row(item, () => controls.lineRemove(chat, item), null),
    async sendNow(item: QueueItem): Promise<void> {
      const { list } = store.get();
      if (!store.get().busy && item.mine && list?.turn !== null) return warn("A turn runs in this chat, so nothing was sent. It keeps its place and runs after it.");
      await row(item, () => controls.lineStart(chat, item), `${name()} started it as the next turn.`, {});
    },
    again: (item: QueueItem) => row(item, () => controls.lineRetry(chat, item), "It's in line again.", {}),
    /** Where a row would go in that chat. Asked before the question, which shows it. */
    async placeFor(to: Chat): Promise<Shown> {
      const age = life, got: Shown & { target?: SendTarget } = elsewhere(to) ? { ok: false, words: "Its work runs on another machine, and no prompt can wait for that one." } : await ask(to);
      if (age !== life) return { ok: false, words: "This phone's access changed first." };
      offered = got.ok ? { id: to.id, key: got.key, target: got.target! } : null;
      return got.ok ? { ok: true, key: got.key, words: got.words } : { ok: false, words: got.words };
    },
    async toChat(item: QueueItem, to: Chat, key?: string): Promise<void> {
      const at = offered;
      if (!at || at.id !== to.id || at.key !== key) return warn("Nothing was moved. It isn't known where it would run there. Choose the chat again.");
      if ((await mayTouch(item, { to })) !== "yes") return;
      const age = life;
      put({ busy: item.id, note: null });
      const now = await o.row(to);
      if (age !== life) return;
      put({ busy: null });
      if (!now) return warn("Nothing was moved. That chat couldn't be read.");
      if (now.permission_mode !== to.permission_mode || elsewhere(now)) return warn("Nothing was moved. That chat changed while you looked. Choose again if you still want to.");
      offered = null;
      await row(item, () => controls.lineMove(chat, item, now, at.target), "Moved to the other chat.", { to: now });
    },
    async pause(): Promise<void> { if (!store.get().busy) await write("queue", () => controls.pauseQueue(chat), (v) => (v.done ? null : "It isn't paused.")); },
    async resume(): Promise<void> {
      if (store.get().busy) return;
      const age = life;
      put({ busy: "queue", note: null });
      const is = await folder(), held = o.blocked();
      if (age !== life) return;
      put({ busy: null });
      if (held || is.state !== "exact") return warn(`Nothing was sent. ${held ?? `Resume can start prompts that name no folder. Do it on ${name()}.`}`);
      await write("queue", () => controls.resumeQueue(chat), (v) => (v.done ? null : "It's still paused."));
    },
    async clearOwn(ids: readonly string[]): Promise<void> {
      for (const id of ids) {
        const item = store.get().list?.items.find((i) => i.id === id && i.mine && (i.status === "done" || i.status === "failed"));
        if (!item || (await mayTouch(item)) !== "yes") continue;
        if ((await write(id, () => controls.lineRemove(chat, item), () => null)) !== null) return;
      }
    },
    async put(text: string, files: Attachment[], still?: () => boolean): Promise<QueueOutcome> {
      const no = (why: string): QueueOutcome => ({ state: "refused", message: `Not queued. ${why}` });
      if (elsewhere(chat)) return no("This chat's work runs on another machine, so its queue can't be used from this phone.");
      if (store.get().busy) return no("Another change to the queue is still under way.");
      const held = o.blocked(), at = place;
      if (held) return no(held);
      if (!at || at.key !== seen) { void look(true); return no("Where it would run has changed, or isn't known yet. Look at the line above your message, then press Queue again."); }
      if (still?.() === false) return no(`This phone's access on ${name()} changed first. Your text is kept.`);
      const age = life;
      reads++;
      put({ busy: "new", note: null, reading: false });
      const got = await controls.lineAdd(chat, { text, target: at.target, requestId: port.newId(), ...(files.length ? { files } : {}), ...(still ? { still } : {}) });
      const p = got.ok ? null : got.problem;
      // It may have arrived all the same, so that is said also after this phone was shut out. Nothing else is.
      const out: QueueOutcome = !p ? { state: "queued" } : p.kind === "uncertain"
        ? { state: "unsure", message: `No answer came back, so it isn't known whether ${name()} queued this. Your text stays here, and nothing is sent again by itself. Look at the queue and at the chat. The same words there don't prove that they are this message.` }
        : no(still?.() === false ? `This phone's access on ${name()} changed first. Your text is kept.` : sayControl(p, name()));
      if (age !== life) return out;
      if (p && shut(p)) { put({ busy: null, list: null, problem: sayControl(p, name()) }); return out; }
      put({ busy: null });
      void fetch();
      if (p) void look(true);
      return out;
    },
  };
}
