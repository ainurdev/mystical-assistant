/* The app's data: every paired desktop read through the shared client, and turned into what the
   sidebar draws. No React and no storage of its own, so desktops.check.ts runs it against the mock.

   Each desktop is read by itself and written to its own record, so one that is slow, silent or
   refuses holds up and changes nothing of another. What a desktop lets this phone see is worked
   out again on every read: when its owner lowers the access, what it no longer covers goes.

   Chats belong to `sessions` (shared/sessions): it makes, sends, follows and remembers them, and is
   the only thing here that does. Starting one puts a person between "make a chat" and "send the
   message", because only the made chat says what it may do without asking. On a no the message is
   that chat's draft. Where the chat works is settled before it exists (projects/places.ts).

   `clear` ends an old pairing: its record goes at once, and nothing of that desktop is read or
   started until its drafts are erased. An answer to a question from before is dropped (`era`).

   Native holds a read on a dead connection for up to 45 seconds, and what reads a desktop joins the look under way. So Try again and
   another network put a new look in its place (`fresh`). It isn't cancelled: that would also cut a message on its way. It is left to
   end unheard, and no more than two are ever under way for one desktop. A look that a tap asked for is never replaced by a tap, so on
   a slow desktop one always gets to its end. Neither the timer nor an open chat does this: a chat says that it is online at each of
   its reloads, which tells nothing of a look that is only slow. */
import { removedThere, type Level, type Mystical, type NodeLink, type PairedNode, type Problem } from "../../../shared/node/index.ts";
import { endsAccess, type Contact } from "../../../shared/deviceRuns/index.ts";
import { tellApart } from "../../../shared/profiles/index.ts";
import { createProjectsClient, type PlacedChat, type ProjectsClient } from "../../../shared/projects/index.ts";
import { jobChat } from "../../../shared/rivendellJobs/index.ts";
import { createSessions, sayMode, type ChatList, type Clock, type KeyValue, type ModeWords, type Sessions } from "../../../shared/sessions/index.ts";
import { accessAt, type Listed } from "../shell/latest";
import { sidebarMachine, sidebarProjects } from "../projects/lists.ts";
import { createPlaces, nameOf, placeStart, type Places } from "../projects/places.ts";
import type { ButlerPin, ChatRef, Machine, SidebarData, StartRequest, Chat, Project } from "../sidebar/types";
import { aboutLink, chatsOf, troubleOf } from "./rows";

interface Read { machine: Machine; projects: Project[]; chats: Chat[]; /** Beside `chats`, and never in it. */ oldTasks?: Chat[]; butlers?: ButlerPin[]; /** The chats this phone made there. */ own?: ReadonlySet<string>; level?: Level; contact: Contact; /** What runs there now, by chat. Null: not read. */ busy: ReadonlySet<string> | null; /** Which wait for a usage limit there, as last said: silence leaves it. */ limited: ReadonlySet<string> | null }
const UNKNOWN: Contact = { desktop: null, problem: null, readAt: null };
/** What may put a new look in the place of one that hangs. */
type Signal = "tap" | "network";
interface Look { n: number; asked: boolean; done: Promise<void> }
/** One pairing's looks. `now`: the one that counts. `open`: how many have not ended, it included. `said`: the last that was taken in. */
interface Looks { now: Look | null; open: number; n: number; said: number }
const MOST = 2;

/** What a person is asked before a new chat's first message goes out. */
export interface Question {
  machine: string; project: string; mode: ModeWords;
  /** The worktree it works in. Null: the project's main checkout. */
  worktree: string | null;
  /** A place to talk: it works in that folder, which is no checkout of anything. */
  talk?: true;
}
export type Confirm = (q: Question) => Promise<"send" | "check" | "no">;

export interface Desktops {
  sessions: Sessions;
  /** Which checkout was picked for the next chat. */
  places: Places;
  /** A desktop's projects, worktrees and workspaces. The same one until it is cleared. */
  projects(machine: string): ProjectsClient;
  /** What that desktop last let this phone do. Null: not known yet. */
  level(machine: string): Level | null;
  data(): SidebarData;
  /** How that desktop answered last, and whether it said that something runs in a chat there. Null: not known. */
  contact(machine: string): Contact;
  busy(at: ChatRef): boolean | null;
  /** Whether it says that chat waits for a usage limit or for credits. False as well when that isn't known. */
  limited(at: ChatRef): boolean;
  /** Whether this phone remembers making that chat, in this pairing. */
  own(at: ChatRef): boolean;
  subscribe(changed: () => void): () => void;
  /** Read every desktop again. Resolves when each has answered or failed. `moved`: the phone is on another network, so a look from before it isn't waited for. */
  refresh(o?: { moved?: boolean }): Promise<void>;
  retry(machine: string): void;
  /** Makes the chat, asks, and sends once on a yes. Resolves with the chat, also when the message
   *  is still its draft; throws an Error to show when there is no chat. */
  start(r: StartRequest, confirm: Confirm): Promise<ChatRef>;
  /** Erases what this phone kept of a desktop, or of all with null: forgotten, or paired anew. */
  clear(machine: string | null): Promise<void>;
}

const FAILED: { ok: false; problem: Problem } = { ok: false, problem: { kind: "desktop", message: "this phone's storage" } };

export function createDesktops(app: Mystical, storage: KeyValue, o: {
  /** `pins.link`, never the bare one: it is what keeps a chat's prompts in its folder. */
  link: NodeLink;
  /** Why no chat may be started there now, and what to call when one was made. */
  guard?: { blocked(nodeId: string): string | null; born(nodeId: string, chat: PlacedChat, askedAt: number): void };
  /** The Butlers pinned there, with each project's workspace. Null: they couldn't be read this once. */
  butlers?(nodeId: string, workspaceOf: (project: string) => string): Promise<ButlerPin[] | null>;
  clock?: Clock; everyMs?: number;
}): Desktops {
  const now = () => (o.clock?.now() ?? Date.now()) / 1000;
  let order: string[] = [], listed = false, seen: SidebarData, clearing: Promise<void> = Promise.resolve();
  const reads = new Map<string, Read>(), looks = new Map<string, Looks>(), eras = new Map<string, number>();
  const listeners = new Set<() => void>();
  const clients = new Map<string, ProjectsClient>(), places = createPlaces();
  let nodes: PairedNode[] = [];
  const projectsAt = (id: string) => { let c = clients.get(id); if (!c) clients.set(id, c = createProjectsClient(o.link, id)); return c; };
  const era = (id: string) => eras.get(id) ?? 0;

  const publish = () => {
    const all = order.flatMap((id) => reads.get(id) ?? []);
    // Two of one name are told apart by a home address or an id, never by a Cloudflare one.
    const named = nodes.map((n) => ({ ...n, name: reads.get(n.id)?.machine.name ?? n.name }));
    seen = { machines: all.map((r) => ({ ...r.machine, name: tellApart(named, r.machine.id) })), projects: all.flatMap((r) => r.projects), chats: all.flatMap((r) => r.chats), butlers: all.flatMap((r) => r.butlers ?? []), oldTasks: all.flatMap((r) => r.oldTasks ?? []), loading: !listed };
    listeners.forEach((f) => f());
  };
  publish();
  const set = (id: string, part: Partial<Omit<Read, "machine">> & { machine?: Partial<Machine> }) => {
    const r = reads.get(id);
    if (!r) return;
    reads.set(id, { contact: part.contact ?? r.contact, busy: part.busy === undefined ? r.busy : part.busy, limited: part.limited === undefined ? r.limited : part.limited, level: part.level ?? r.level, projects: part.projects ?? r.projects, chats: part.chats ?? r.chats, oldTasks: part.oldTasks ?? r.oldTasks, butlers: part.butlers ?? r.butlers, own: part.own ?? r.own, machine: { ...r.machine, ...part.machine } });
    publish();
  };

  /** Only its own word that this phone is off its list empties the lists, and what its open chats show. Drafts stay until you forget it.
   *  A refusal, or another machine at its address, holds until that desktop answers: silence after it gives nothing back. */
  function failed(id: string, p: Problem) {
    const { state, trouble } = troubleOf(p);
    if (state === "removed") sessions.removed(id, p);
    const was = reads.get(id)?.contact ?? UNKNOWN, contact = { ...was, problem: was.problem && endsAccess(was.problem) && !endsAccess(p) ? was.problem : p, ...(state === "removed" ? { desktop: null } : {}) };
    set(id, state === "removed" ? { contact, busy: null, limited: null, projects: [], chats: [], oldTasks: [], butlers: [], own: new Set(), machine: { state, trouble, lists: undefined, canStart: false } } : { contact, busy: null, ...(endsAccess(p) ? { oldTasks: [] } : {}), machine: { state, trouble } });
  }

  const heard: Listed = { contact: (id) => reads.get(id)?.contact ?? UNKNOWN, level: (id) => reads.get(id)?.level ?? null, data: () => seen };
  const sessions = createSessions({
    // Before the phone's own list is read, nothing is known against a desktop.
    mayRead(id) { const now = listed ? accessAt(heard, id) : "unknown"; return now !== "ended" && now !== "run"; },
    app, storage, clock: o.clock, everyMs: o.everyMs, jobOf: jobChat,
    onLink(id, state, problem) {
      const at = reads.get(id)?.machine;
      if (!at || state === "away" || state === "opening") return;
      if (state === "online") { if (at.state !== "online") void read(id); return; }
      // A chat that is gone or refused says nothing about its desktop.
      if (problem && aboutLink(problem)) { if (state === "retrying") set(id, { machine: { state: "connecting" } }); else failed(id, problem); }
    },
  });

  async function readOne(id: string, at: Looks, me: Look): Promise<void> {
    const d = app.desktop(id), p = projectsAt(id), of = era(id), paired = () => reads.has(id) && era(id) === of, here = () => paired() && at.now === me;
    /** Nothing of a look whose place was taken counts, but that this phone is off the list: in one pairing that is never taken back. It voids the newer look too, which can have been let in just before. */
    const late = (...got: { ok: boolean; problem?: unknown }[]) => {
      const p = got.find((x) => !x.ok && removedThere(x.problem as Problem))?.problem as Problem | undefined;
      if (p && paired() && me.n > at.said) { at.now = null; failed(id, p); }
    };
    const recovered = sessions.recovery(id), hello = await d.connect();
    if (!here()) return late(hello);
    if (!hello.ok) { recovered(false); return failed(id, hello.problem); }
    const { level } = hello.value.rights;
    const [list, spaces, chats] = await Promise.all([p.projects(), level === "admin" ? p.workspaces() : null, sessions.chats(id, here).catch(() => FAILED)]);
    if (!here()) return late(list, chats);
    for (const got of [list, chats]) if (!got.ok && aboutLink(got.problem as Problem)) { recovered(false); return failed(id, got.problem as Problem); }
    const before = reads.get(id)!, spaced = spaces?.ok ? spaces.value : null;
    // Workspaces that couldn't be read this once leave the lists as they were, not all in Default.
    const keepAll = !list.ok || (!!spaces && !spaced && before.projects.length > 0);
    const projects = keepAll ? before.projects : sidebarProjects(list.value, spaced);
    const gone = list.ok ? list.value.projects.map((x) => x.key).filter((key) => !projects.some((x) => x.id === key)) : [];
    // Only full access lists them, so any other level has none, and at once.
    const pins = level === "admin" && o.butlers ? await o.butlers(id, (key) => projects.find((x) => x.id === key)?.workspace ?? "default").catch(() => null) : [];
    if (!here()) return;
    /** In one go, so that an older task finds its Butler; then apart, and only those that found it. */
    const sorted = ({ chats, oldTasks }: ChatList) => {
      const all = chatsOf([...chats, ...oldTasks], projects, gone, order, level === "admin"), aside = new Set(oldTasks.map((c) => c.id));
      return { chats: all.filter((c) => !aside.has(c.id)), oldTasks: all.filter((c) => aside.has(c.id) && c.task?.of) };
    };
    set(id, {
      // A list that wasn't read leaves the age of the last one.
      contact: { desktop: hello.value, problem: chats.ok ? null : chats.problem.kind === "access" ? chats.problem : null, readAt: chats.ok ? now() : before.contact.readAt, ...(chats.ok && chats.value.stale ? { saved: true } : {}) },
      busy: chats.ok ? chats.value.busy : null, ...(chats.ok ? { limited: chats.value.limited } : chats.problem.kind === "access" ? { limited: null } : {}), level, projects, ...(pins ? { butlers: pins } : {}), ...(chats.ok ? { own: new Set(chats.value.chats.filter((c) => c.madeHere).map((c) => c.id)) } : {}),
      // A read that failed at the desktop leaves the last list; one it refuses leaves nothing of it.
      ...(chats.ok ? sorted(chats.value) : chats.problem.kind === "access" ? { chats: [], oldTasks: [] } : { chats: before.chats, oldTasks: before.oldTasks }),
      machine: {
        name: hello.value.info.name, state: "online", trouble: undefined, seen: now(),
        lists: chats.ok ? chats.value.lists : hello.value.rights.readChats ? "all" : "own",
        canStart: true, ...(keepAll && spaces ? { canWorktree: sidebarMachine(level, null).canWorktree } : sidebarMachine(level, spaced)),
      },
    });
    // Last: what the lists just learned of this phone's access is told by now, and a chat that it reopens isn't read twice.
    recovered(chats.ok);
    at.said = me.n;
  }
  /** Whether a look starts now, or the one under way is joined. */
  function fresh(id: string, why?: Signal): boolean {
    const at = looks.get(id), now = at?.now;
    if (at && at.open >= MOST) return false;
    if (!now) return true;
    return why === "network" || (why === "tap" && !now.asked);
  }
  const read = (id: string, why?: Signal): Promise<void> => {
    if (!fresh(id, why)) return looks.get(id)?.now?.done ?? Promise.resolve();
    let at = looks.get(id);
    if (!at) looks.set(id, at = { now: null, open: 0, n: 0, said: 0 });
    const mine = at, me: Look = { n: ++at.n, asked: !!why, done: Promise.resolve() };
    at.now = me; at.open++;
    return (me.done = readOne(id, at, me).finally(() => { mine.open--; if (mine.now === me) mine.now = null; }));
  };

  async function refresh(o: { moved?: boolean } = {}): Promise<void> {
    await clearing;
    const at = clearing;
    let paired;
    try { paired = await app.machines(); } catch { return; }     // the phone's own list; try again on the next read
    if (at !== clearing) return refresh(o);                      // forgotten or paired meanwhile: ask again
    nodes = paired;
    order = paired.map((n) => n.id);
    for (const id of [...reads.keys()]) if (!order.includes(id)) reads.delete(id);
    for (const n of paired) {
      const had = reads.get(n.id);
      reads.set(n.id, had ? { ...had, machine: { ...had.machine, via: n.endpoint.transport } }
        : { projects: [], chats: [], contact: UNKNOWN, busy: null, limited: null, machine: { id: n.id, name: n.name, state: "unknown", via: n.endpoint.transport, workspaces: [] } });
    }
    listed = true;
    publish();
    await Promise.all(order.map((id) => read(id, o.moved ? "network" : undefined)));
  }

  return {
    sessions, places, projects: projectsAt,
    level: (id) => reads.get(id)?.level ?? null,
    data: () => seen,
    contact: (id) => reads.get(id)?.contact ?? UNKNOWN,
    busy: (at) => reads.get(at.machine)?.busy?.has(at.id) ?? null,
    limited: (at) => !!reads.get(at.machine)?.limited?.has(at.id),
    own: (at) => !!reads.get(at.machine)?.own?.has(at.id),
    subscribe(f) { listeners.add(f); return () => { listeners.delete(f); }; },
    refresh,
    retry(id) {
      if (!reads.has(id)) return;
      const again = fresh(id, "tap");
      if (again || looks.get(id)?.now) set(id, { machine: { state: "connecting", trouble: undefined } });
      if (!again) return; // the last tap's look and chats are still under way
      sessions.retry(id);
      void read(id, "tap");
    },
    async start(r, confirm) {
      await clearing;
      const at = seen.machines.find((m) => m.id === r.machine), of = era(r.machine);
      if (!at) throw new Error("That desktop isn't paired with this phone. Nothing was sent.");
      const held = o.guard?.blocked(r.machine);
      if (held) throw new Error(`Nothing was started. ${held}`);
      const known = reads.get(r.machine)!.projects.find((p) => p.id === r.project), project = known?.name ?? r.project;
      // A place to talk has one folder and no repository, whatever a sheet or an old pick says: no git is asked for it.
      if (known?.talk) places.clear(r.machine, r.project);
      // The empty chat first, in exactly the checkout that was meant, or an Error with why not.
      const askedAt = o.clock?.now() ?? Date.now(), placed = await placeStart(projectsAt(r.machine), places, at.name, known?.talk ? { ...r, worktree: false } : r);
      if (era(r.machine) !== of) throw new Error("That desktop isn't paired with this phone any more. Nothing was sent.");
      o.guard?.born(r.machine, placed.chat, askedAt);
      const worktree = placed.checkout && !placed.checkout.main ? nameOf(placed.checkout) : null;
      const got = await sessions.start({ nodeId: r.machine, project: r.project, text: r.text, make: async () => ({ ok: true, value: placed.chat }), async confirm(made) {
        for (;;) {
          const { link, mode } = made.getSnapshot();
          if (link !== "online" || era(r.machine) !== of) return false;
          const said = await confirm({ machine: at.name, project, worktree, ...(known?.talk ? { talk: true as const } : {}), mode: sayMode(mode.id, at.name, mode) });
          if (said === "no" || era(r.machine) !== of) return false;
          if (said === "check") { await made.recheck(); continue; }
          if (await made.send({ shown: mode.key })) return true;
          // Another mode by now: that is another question. Anything else the chat itself says.
          const after = made.getSnapshot();
          if (after.link !== "online" || after.draft.unsure || after.mode.key === mode.key || !after.mode.key) return false;
        }
      } });
      if (!got.ok) throw new Error(got.message);
      void read(r.machine);
      return { machine: r.machine, id: got.chatId };
    },
    clear(id) {
      for (const x of id === null ? [...reads.keys()] : [id]) { eras.set(x, era(x) + 1); reads.delete(x); looks.delete(x); clients.delete(x); places.clear(x); }
      publish();
      return (clearing = clearing.then(() => (id === null ? sessions.forgetAll() : sessions.forget(id))).catch(() => {}));
    },
  };
}
