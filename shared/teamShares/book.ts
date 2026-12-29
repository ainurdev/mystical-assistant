/**
 * The team shares of each paired desktop: what was read, whose it is, and when it stops counting.
 *
 * It reads and nothing else. Each read is one GET that a person asked for: opening a page, coming
 * back to the app and a desktop that answers again ask for nothing. No read is tried twice by
 * itself, none marks a share as opened, and none asks for a file or a picture.
 *
 * One of them isn't only a read on the desktop: its list of shares first deletes the copies that have
 * run out (team._prune), and may ask Rivendell. The screen says so at each button that asks for it
 * (words.ts, sayRead), and a lost answer isn't called harmless.
 *
 * Why nothing is sent from here (89bc66d1, contract/teamShares/README.md): the desktop's review
 * names no version of the chat, no person and no hash, and its send takes none. So a yes on the
 * phone could cover another content than the one that goes, and a send whose answer is lost can't
 * be told from one that never went.
 *
 * What is read is kept in memory, by desktop. It goes when the access or the way there changes,
 * and when the desktop is unpaired. The background takes the texts of chats and the review, and
 * leaves the list, with its time. An answer that comes after any of that is thrown away.
 */
import { linkCode, type Level, type NodeLink } from "../node/index.ts";
import { sha256 } from "../projectAppearance/picture.ts";
import { isChatId, isRow, isShareId, markOf, readBefore, readCopy, readOverview, readPreview, type Before, type Copy, type Overview, type Preview, type Received, type Sent } from "./wire.ts";

/** What the shell knows of a desktop. Null in its place: it isn't paired. */
export interface Gate {
  /** Null: the desktop hasn't said yet. */
  level: Level | null;
  online: boolean;
  /** Which way it is reached. Another one means another look. */
  route: string;
  /** It refused this phone, or another machine answers for it. Nothing it told stays, and nothing is asked, until it lets this phone in again. */
  ended?: boolean;
}
export type Why =
  | "offline" | "unpaired" | "network" | "refused" | "access" | "wrong_machine" | "address"
  /** The desktop answered with an error of its own. */
  | "desktop"
  /** It has no such route: older than team shares. */
  | "old"
  /** Rivendell isn't set up there. */
  | "not_installed"
  | "unreadable"
  /** The chat's copy isn't there, or is another share's by now. */
  | "gone" | "changed"
  /** The desktop doesn't name whose it is or when it was sent, so nothing can be held against it. */
  | "unsure"
  /** The app went away while it was read. */
  | "late"
  /** The desktop said no, in words. */
  | "said";
/** `n` is which read it waits for: only that one's answer may land there. */
export type Slot<T> = null | { k: "reading"; n: number } | { k: "no"; why: Why; said?: string } | { k: "got"; value: T; at: number };

/** A chat to look at. The `id` alone picks it. `job`: a Rivendell job's chat, and `title` is what this phone calls it, not the title that desktop would send. */
export interface OwnChat { id: string; title: string; job?: boolean; /** Not itself a job's: one that has a share's messages, or may. `job` is set too, as its title stays away the same. */ continued?: boolean }
/** A chat as this app's own list of a desktop has it. `plugin`: a job's, and `title` is then what the lists call it. */
export interface ListedChat { machine: string; id: string; title: string; plugin?: string }
/** The chat a share's thread is, in that very desktop's list. `job`: what the lists call it, or null for an ordinary chat. */
export interface Source { job: string | null }
export interface Room {
  gate: Gate;
  /** By thread, of what was sent and what came. What isn't in here can't be told from a job's. */
  sources: ReadonlyMap<string, Source>;
  /** The thread that a chat of yours in a received share began, by its id. An id that isn't in here isn't worked out yet. */
  roots: ReadonlyMap<string, string>;
  /** Threads of yours: of what was sent, and what came "back", in any list read since this phone was let in. A later list can lack both. */
  mine: ReadonlySet<string>;
  /** The last list that came, and when. It stays while another is asked for, and when that fails. */
  list: { value: Overview; at: number } | null;
  /** How the last ask for the list stands. Null: it came, or nobody asked. */
  asked: Slot<never>;
  /** Only the one that was opened last. */
  copy: { share: string; slot: Slot<Copy>; more: Slot<never>; before: Slot<Before> } | null;
  review: { chat: OwnChat; slot: Slot<Preview> } | null;
}
export interface TeamShares {
  subscribe(f: () => void): () => void;
  room(nodeId: string): Room | null;
  /** All paired desktops, each time the shell hears something. One that isn't among them, or removed this phone, is forgotten.
   *  `chats`: the chats the app lists already. Without them neither a sent chat's own title nor a returned one's is shown. */
  sync(machines: readonly { id: string; state: string; via?: string }[], level: (id: string) => Level | "ended" | null, chats?: readonly ListedChat[]): void;
  /** One desktop, for `sync`. The same again changes nothing. */
  allow(nodeId: string, gate: Gate | null): void;
  /** The roster, what came and what went: all of the desktop's shares, in one answer. */
  read(nodeId: string): Promise<void>;
  /** The copy of a share that is in the list, its last turns. */
  openCopy(nodeId: string, shareId: string): Promise<void>;
  older(nodeId: string): Promise<void>;
  /** The chat a received one was continued from. */
  readBefore(nodeId: string): Promise<void>;
  closeCopy(nodeId: string): void;
  /** What sharing one of your chats would include, as the desktop counts it now. */
  review(nodeId: string, chat: OwnChat): Promise<void>;
  closeReview(nodeId: string): void;
  /** The app goes to the background. */
  pause(): void;
}

const TAIL = 5;
const NONE = { sources: new Map<string, Source>() as ReadonlyMap<string, Source>, roots: new Map<string, string>() as ReadonlyMap<string, string>, mine: new Set<string>() as ReadonlySet<string> };
/** The thread of a chat that wasn't continued from a share, by the desktop's own rule (team._thread_hash). */
export const threadOf = async (chatId: string): Promise<string> => (await sha256(Uint8Array.from(`team-thread:${chatId}`, (c) => c.charCodeAt(0)))).slice(0, 16);
/** Why this phone can't ask, or null. */
export function blocked(g: Gate): Why | null {
  if (g.ended) return "refused";
  if (g.level !== null && g.level !== "admin") return "access";
  return g.online && g.level !== null ? null : "offline";
}

/** After these nothing it told before is this phone's to show. */
const ENDS: readonly Why[] = ["unpaired", "access", "refused", "network", "wrong_machine", "address"];
type No = { k: "no"; why: Why; said?: string };
type Got = { ok: true; body: unknown } | { ok: false; why: Why; said?: string };

export function createTeamShares({ link, now = Date.now }: { link: NodeLink; now?: () => number }): TeamShares {
  const rooms = new Map<string, Room>(), heard = new Set<() => void>();
  /** What the app lists of each desktop, and the thread of each chat id. */
  const listed = new Map<string, readonly ListedChat[]>(), threads = new Map<string, string>();
  let reads = 0;
  const tell = () => { for (const f of [...heard]) f(); };
  const put = (id: string, part: Partial<Room>) => {
    const r = rooms.get(id);
    if (!r) return;
    rooms.set(id, { ...r, ...part, ...(part.list === null ? NONE : {}) });
    tell();
  };
  const threadsIn = (id: string) => { const l = rooms.get(id)?.list?.value; return new Set(l ? [...l.sent, ...l.inbox].flatMap((s) => s.facts.thread ?? []) : []); };
  const ownIn = (id: string) => rooms.get(id)?.list?.value.inbox.flatMap((r) => r.own ?? []) ?? [];
  /** Whose the chats of the list are, by what is known this moment. */
  function match(id: string): void {
    const r = rooms.get(id), was = r?.sources, want = threadsIn(id), is = new Map<string, Source>(), roots = new Map(ownIn(id).flatMap((c) => { const t = threads.get(c); return t ? [[c, t] as const] : []; }));
    for (const c of listed.get(id) ?? []) {
      const t = threads.get(c.id);
      if (t && want.has(t) && !is.get(t)?.job) is.set(t, { job: c.plugin ? c.title || c.plugin : null });
    }
    if (was && (was.size !== is.size || [...is].some(([t, s]) => was.get(t)?.job !== s.job) || r!.roots.size !== roots.size || [...roots.keys()].some((c) => !r!.roots.has(c)))) put(id, { sources: is, roots });
  }
  /** The ids that are new are hashed only once something is there to name. shortcut: one after the other, a block of SHA-256 for each. */
  async function place(id: string): Promise<void> {
    match(id);
    const fresh = [...ownIn(id), ...(threadsIn(id).size ? (listed.get(id) ?? []).map((c) => c.id) : [])].filter((c) => !threads.has(c));
    if (!fresh.length) return;
    for (const c of fresh) threads.set(c, await threadOf(c));
    match(id);                                                                    // by the list and the access of now, not of when it began
  }

  async function ask(nodeId: string, sub: string): Promise<Got> {
    try {
      const { status, body } = await link.request({ nodeId, method: "GET", path: `/node/api/${sub}` });
      if (status === 200) return { ok: true, body };
      const said = isRow(body) && typeof body.error === "string" ? body.error : "", why = isRow(body) ? body.why : "";
      if (status === 401) return { ok: false, why: why === "unpaired" ? "unpaired" : why === "network" ? "network" : "refused" };
      if (status === 403) return { ok: false, why: "access" };
      if (status === 404) return { ok: false, why: said === "not installed" ? "not_installed" : "gone" };
      return status === 400 || status === 409 ? { ok: false, why: "said", said } : { ok: false, why: "desktop" };
    } catch (e) {
      const code = linkCode(e);
      return { ok: false, why: code === "wrong_machine" ? "wrong_machine" : code === "address" ? "address" : code === "not_paired" ? "unpaired" : "offline" };
    }
  }
  const no = (g: Extract<Got, { ok: false }>): No => ({ k: "no", why: g.why, ...(g.said ? { said: g.said } : {}) });
  const UNREADABLE: No = { k: "no", why: "unreadable" };

  /**
   * One read into one place. `at` is that place now, `start` puts "reading" there, or why it can't be
   * asked, and `land` the answer. Whatever empties the place meanwhile, or asks anew, has let go of
   * the answer: it is dropped.
   */
  async function into(id: string, sub: string, at: (r: Room) => Slot<unknown> | undefined, start: (r: Room, s: Slot<never>) => Partial<Room>, land: (r: Room, got: Got) => Partial<Room>): Promise<void> {
    const r = rooms.get(id);
    if (!r || at(r)?.k === "reading") return;
    const stop = blocked(r.gate), n = ++reads;
    put(id, start(r, stop ? { k: "no", why: stop } : { k: "reading", n }));
    if (stop) return;
    const got = await ask(id, sub), then = rooms.get(id), here = then && at(then);
    if (!then || here?.k !== "reading" || here.n !== n) return;
    // It let go of this phone, says that it may no longer read, or isn't who answers: nothing it told before stays.
    if (!got.ok && ENDS.includes(got.why)) return put(id, { list: null, asked: no(got), copy: null, review: null });
    put(id, land(then, got));
  }
  const rowOf = (r: Room | undefined, share: string): Received | null => r?.list?.value.inbox.find((x) => x.id === share) ?? null;

  /**
   * A page of a copy, only when the desktop says it is this very share's: its id, sender, time and
   * facts (project, thread, counts). A further page also has to come over the same Rivendell
   * connection and list the same turns, or it is another text than the one it would be put on.
   */
  function page(row: Received, body: unknown, had: Copy | null): Copy | Why {
    const s = isRow(body) ? body.session : null, mark = markOf(s);
    if (!isRow(s) || s.id !== row.chat || !mark || mark.share !== row.id || mark.from !== row.from.id || mark.sent !== row.sent || mark.about !== row.about) return "changed";
    const p = readCopy(body, mark, had);
    if (!p) return "unreadable";
    return had && (had.instance !== p.instance || had.turns.length !== p.turns.length || had.turns.some((t, i) => t.id !== p.turns[i]!.id)) ? "changed" : p;
  }

  const self: TeamShares = {
    sync(machines, level, chats = []) {
      const on = machines.filter((m) => m.state !== "removed");
      for (const id of [...rooms.keys()]) if (!on.some((m) => m.id === id)) self.allow(id, null);
      for (const m of on) { const may = level(m.id), ended = may === "ended"; self.allow(m.id, { level: ended ? null : may, online: !ended && m.state === "online", route: m.via ?? rooms.get(m.id)?.gate.route ?? "", ...(ended ? { ended } : {}) }); listed.set(m.id, chats.filter((c) => c.machine === m.id)); void place(m.id); }
    },
    subscribe(f) { heard.add(f); return () => { heard.delete(f); }; },
    room: (id) => rooms.get(id) ?? null,
    allow(id, gate) {
      const r = rooms.get(id);
      if (!gate) { listed.delete(id); if (rooms.delete(id)) tell(); return; }
      const g = r?.gate;
      if (g && g.level === gate.level && g.online === gate.online && g.route === gate.route && !g.ended === !gate.ended) return;
      // A desktop that doesn't answer says nothing about its access: what it said last stands until it speaks.
      const level = gate.level ?? (gate.online || gate.ended ? null : g?.level ?? null), next = { ...gate, level };
      if (!r || !g!.ended !== !gate.ended || (g!.level !== null && level !== g!.level) || gate.route !== g!.route) { rooms.set(id, { gate: next, ...NONE, list: null, asked: null, copy: null, review: null }); tell(); }
      else put(id, { gate: next });
    },
    read: (id) => into(id, "rivendell/team", (r) => r.asked, (_r, s) => ({ asked: s }), (r, got) => {
      // Here a 404 is about the route, not about a share.
      if (!got.ok) return got.why === "gone" || got.why === "not_installed" ? { list: null, copy: null, asked: { k: "no", why: got.why === "gone" ? "old" : got.why } } : { asked: no(got) };
      const value = readOverview(got.body);
      if (!value) return { asked: UNREADABLE };
      const was = r.copy && rowOf(r, r.copy.share), is = was && value.inbox.find((x) => x.id === was.id);
      // Replaced, taken away or run out: its text goes with it.
      const mine = new Set([...r.mine, ...[...value.sent, ...value.inbox.filter((x) => x.relation === "back")].flatMap((x) => x.facts.thread ?? [])]);
      return { list: { value, at: now() }, mine, asked: null, ...(r.copy && (!is || is.chat !== was?.chat || is.sent !== was.sent || is.from.id !== was.from.id || is.about !== was.about) ? { copy: null } : {}) };
    }).then(() => place(id)),
    openCopy(id, share) {
      const row = rowOf(rooms.get(id), share);
      if (!row?.chat) return Promise.resolve();
      if (!row.from.id || !row.sent) { put(id, { copy: { share, slot: { k: "no", why: "unsure" }, more: null, before: null } }); return Promise.resolve(); }
      return into(id, `sessions/${row.chat}?tail=${TAIL}`, (r) => (r.copy?.share === share ? r.copy.slot : undefined), (_r, slot) => ({ copy: { share, slot, more: null, before: null } }), (r, got) => {
        const p = got.ok ? page(row, got.body, null) : null;
        return { copy: { ...r.copy!, slot: !got.ok ? no(got) : typeof p === "string" ? { k: "no", why: p } : { k: "got", value: p!, at: now() } } };
      });
    },
    older(id) {
      const r0 = rooms.get(id), c0 = r0?.copy, row = c0 && rowOf(r0, c0.share), from = c0?.slot?.k === "got" ? c0.slot.value.older : null;
      if (!row || from === null) return Promise.resolve();
      return into(id, `sessions/${row.chat}?tail=${TAIL}&before=${from}`, (r) => r.copy?.more, (r, more) => ({ copy: { ...r.copy!, more } }), (r, got) => {
        const c = r.copy!, slot = c.slot;
        if (slot?.k !== "got") return { copy: { ...c, more: null } };
        if (!got.ok) return { copy: got.why === "gone" ? { ...c, slot: no(got), more: null, before: null } : { ...c, more: no(got) } };
        const p = page(row, got.body, slot.value);
        if (p === "changed") return { copy: { ...c, slot: { k: "no", why: p }, more: null, before: null } };
        return { copy: typeof p === "string" ? { ...c, more: { k: "no", why: p } } : { ...c, slot: { ...slot, value: p }, more: null } };
      });
    },
    readBefore(id) {
      const r0 = rooms.get(id), c0 = r0?.copy, want = c0?.slot?.k === "got" ? c0.slot.value.before : null;
      if (!c0 || !want || !isShareId(c0.share) || !rowOf(r0, c0.share)?.chat) return Promise.resolve();
      // The share's id in the signed path is what picks the text: the desktop looks up that id's record and
      // that id's own file, and answers 404 once it was replaced, dismissed or ran out. The answer doesn't
      // repeat the id, so whose, when and how many turns are held against the open copy too: a second check.
      if (!want.from.id || !want.sent) { put(id, { copy: { ...c0, before: { k: "no", why: "unsure" } } }); return Promise.resolve(); }
      return into(id, `rivendell/team/earlier?id=${c0.share}`, (r) => r.copy?.before, (r, before) => ({ copy: { ...r.copy!, before } }), (r, got) => {
        // The open copy said it has one. Gone now means that the share is, so its text goes as well.
        if (!got.ok && got.why === "gone") return { copy: { ...r.copy!, slot: no(got), more: null, before: null } };
        const b = got.ok ? readBefore(got.body) : null;
        return { copy: { ...r.copy!, before: !got.ok ? no(got) : !b ? UNREADABLE : b.from.id !== want.from.id || b.sent !== want.sent || b.turns.length !== want.turns ? { k: "no", why: "changed" } : { k: "got", value: b, at: now() } } };
      });
    },
    closeCopy(id) { if (rooms.get(id)?.copy) put(id, { copy: null }); },
    review(id, chat) {
      if (!isChatId(chat.id)) return Promise.resolve();
      return into(id, `rivendell/team/preview?session=${chat.id}`, (r) => (r.review?.chat.id === chat.id ? r.review.slot : undefined), (_r, slot) => ({ review: { chat, slot } }), (_r, got) => {
        const p = got.ok ? readPreview(got.body) : null;
        return { review: { chat, slot: !got.ok ? no(got.why === "gone" ? { ok: false, why: "old" } : got) : p ? { k: "got", value: p, at: now() } : UNREADABLE } };
      });
    },
    closeReview(id) { if (rooms.get(id)?.review) put(id, { review: null }); },
    pause() {
      const LATE: No = { k: "no", why: "late" };
      for (const [id, r] of [...rooms]) put(id, {
        asked: r.asked?.k === "reading" ? LATE : r.asked,
        copy: r.copy && { share: r.copy.share, slot: LATE, more: null, before: null },
        review: r.review && { chat: r.review.chat, slot: LATE },
      });
    },
  };
  return self;
}

/** Whether a chat is one this desktop could share as yours: not a teammate's, and not a copy of another machine's, which may be behind. */
export const mayReview = (c: { origin?: string | null; mirror?: unknown }): boolean => !c.mirror && !/^(team|device-run|device|mirror):/.test(c.origin ?? "");
/** Of a chat under review: what each person already has of it, as far as the desktop's list goes. */
export const sentOf = (list: Room["list"], thread: string | null): Sent[] => (thread && list ? list.value.sent.filter((s) => s.facts.thread === thread) : []);
