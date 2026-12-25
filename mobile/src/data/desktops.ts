/* The app's data: every paired desktop read through the shared client, and turned into what the
   sidebar draws. No React and no storage of its own, so desktops.check.ts runs it against the mock.

   Each desktop is read by itself and written to its own record, so one that is slow, silent or
   refuses holds up and changes nothing of another. What a desktop lets this phone see is worked
   out again on every read: when its owner lowers the access, what it no longer covers goes.

   Chats belong to `sessions` (shared/sessions): it makes, sends, follows and remembers them, and is
   the only thing here that does. Starting one puts a person between "make a chat" and "send the
   message", because only the made chat says what it may do without asking. On a no the message is
   that chat's draft.

   `clear` ends an old pairing: its record goes at once, and nothing of that desktop is read or
   started until its drafts are erased. An answer to a question from before is dropped (`era`). */
import type { Mystical, Problem } from "../../../shared/node/index.ts";
import { createSessions, sayMode, type Clock, type KeyValue, type ModeWords, type Sessions } from "../../../shared/sessions/index.ts";
import type { ChatRef, Machine, SidebarData, StartRequest, Chat, Project } from "../sidebar/types";
import { aboutLink, chatsOf, projectsOf, troubleOf } from "./rows";

interface Read { machine: Machine; projects: Project[]; chats: Chat[] }

/** What a person is asked before a new chat's first message goes out. */
export interface Question {
  machine: string; project: string; mode: ModeWords;
}
export type Confirm = (q: Question) => Promise<"send" | "check" | "no">;

export interface Desktops {
  sessions: Sessions;
  data(): SidebarData;
  subscribe(changed: () => void): () => void;
  /** Read every desktop again. Resolves when each has answered or failed. */
  refresh(): Promise<void>;
  retry(machine: string): void;
  /** Makes the chat, asks, and sends once on a yes. Resolves with the chat, also when the message
   *  is still its draft; throws an Error to show when there is no chat. */
  start(r: StartRequest, confirm: Confirm): Promise<ChatRef>;
  /** Erases what this phone kept of a desktop, or of all with null: forgotten, or paired anew. */
  clear(machine: string | null): Promise<void>;
}

const FAILED: { ok: false; problem: Problem } = { ok: false, problem: { kind: "desktop", message: "this phone's storage" } };

export function createDesktops(app: Mystical, storage: KeyValue, o: { clock?: Clock; everyMs?: number } = {}): Desktops {
  const now = () => (o.clock?.now() ?? Date.now()) / 1000;
  let order: string[] = [], listed = false, seen: SidebarData, clearing: Promise<void> = Promise.resolve();
  const reads = new Map<string, Read>(), busy = new Map<string, Promise<void>>(), eras = new Map<string, number>();
  const listeners = new Set<() => void>();
  const era = (id: string) => eras.get(id) ?? 0;

  const publish = () => {
    const all = order.flatMap((id) => reads.get(id) ?? []);
    seen = { machines: all.map((r) => r.machine), projects: all.flatMap((r) => r.projects), chats: all.flatMap((r) => r.chats), butlers: [], loading: !listed };
    listeners.forEach((f) => f());
  };
  publish();
  const set = (id: string, part: Partial<Omit<Read, "machine">> & { machine?: Partial<Machine> }) => {
    const r = reads.get(id);
    if (!r) return;
    reads.set(id, { projects: part.projects ?? r.projects, chats: part.chats ?? r.chats, machine: { ...r.machine, ...part.machine } });
    publish();
  };

  /** Only its own word that this phone is off its list empties the lists. Drafts stay until you forget it. */
  function failed(id: string, p: Problem) {
    const { state, trouble } = troubleOf(p);
    set(id, state === "removed" ? { projects: [], chats: [], machine: { state, trouble, lists: undefined, canStart: false } } : { machine: { state, trouble } });
  }

  const sessions = createSessions({
    app, storage, ...o,
    onLink(id, state, problem) {
      const at = reads.get(id)?.machine;
      if (!at || state === "away" || state === "opening") return;
      if (state === "online") { if (at.state !== "online") void read(id); return; }
      // A chat that is gone or refused says nothing about its desktop.
      if (problem && aboutLink(problem)) { if (state === "retrying") set(id, { machine: { state: "connecting" } }); else failed(id, problem); }
    },
  });

  async function readOne(id: string): Promise<void> {
    const d = app.desktop(id), of = era(id), here = () => reads.has(id) && era(id) === of;
    const hello = await d.connect();
    if (!here()) return;
    if (!hello.ok) return failed(id, hello.problem);
    const [projects, chats] = await Promise.all([d.projects(), sessions.chats(id).catch(() => FAILED)]);
    if (!here()) return;
    for (const got of [projects, chats]) if (!got.ok && aboutLink(got.problem)) return failed(id, got.problem);
    const before = reads.get(id)!, hidden = projects.ok ? projects.value.hidden : [];
    set(id, {
      projects: projects.ok ? projectsOf(id, projects.value) : before.projects,
      // A read that failed at the desktop leaves the last list; one it refuses leaves nothing of it.
      chats: chats.ok ? chatsOf(chats.value.chats, hidden, order) : chats.problem.kind === "access" ? [] : before.chats,
      machine: {
        name: hello.value.info.name, state: "online", trouble: undefined, seen: now(),
        lists: chats.ok ? chats.value.lists : hello.value.rights.readChats ? "all" : "own",
        canStart: true, canWorktree: false,     // POST sessions takes no worktree
      },
    });
  }
  const read = (id: string): Promise<void> => {
    let p = busy.get(id);
    if (!p) {
      const mine: Promise<void> = readOne(id).finally(() => { if (busy.get(id) === mine) busy.delete(id); });
      busy.set(id, p = mine);
    }
    return p;
  };

  async function refresh(): Promise<void> {
    await clearing;
    const at = clearing;
    let paired;
    try { paired = await app.machines(); } catch { return; }     // the phone's own list; try again on the next read
    if (at !== clearing) return refresh();                       // forgotten or paired meanwhile: ask again
    order = paired.map((n) => n.id);
    for (const id of [...reads.keys()]) if (!order.includes(id)) reads.delete(id);
    for (const n of paired) {
      const had = reads.get(n.id);
      reads.set(n.id, had ? { ...had, machine: { ...had.machine, via: n.endpoint.transport } }
        : { projects: [], chats: [], machine: { id: n.id, name: n.name, state: "unknown", via: n.endpoint.transport, workspaces: [] } });
    }
    listed = true;
    publish();
    await Promise.all(order.map(read));
  }

  return {
    sessions,
    data: () => seen,
    subscribe(f) { listeners.add(f); return () => { listeners.delete(f); }; },
    refresh,
    retry(id) {
      if (!reads.has(id)) return;
      set(id, { machine: { state: "connecting", trouble: undefined } });
      sessions.retry(id);
      void read(id);
    },
    async start(r, confirm) {
      await clearing;
      const at = reads.get(r.machine)?.machine, of = era(r.machine);
      if (!at) throw new Error("That desktop isn't paired with this phone. Nothing was sent.");
      if (r.worktree) throw new Error("This app can't make a worktree yet. Nothing was sent.");
      const project = reads.get(r.machine)!.projects.find((p) => p.id === r.project)?.name ?? r.project;
      const got = await sessions.start({ nodeId: r.machine, project: r.project, text: r.text, async confirm(made) {
        for (;;) {
          const { link, mode } = made.getSnapshot();
          if (link !== "online" || era(r.machine) !== of) return false;
          const said = await confirm({ machine: at.name, project, mode: sayMode(mode.id, at.name, mode.failed) });
          if (said === "no" || era(r.machine) !== of) return false;
          if (said === "check") { await made.recheck(); continue; }
          if (await made.send({ shownMode: mode.id })) return true;
          // Another mode by now: that is another question. Anything else the chat itself says.
          const after = made.getSnapshot();
          if (after.link !== "online" || after.draft.unsure || after.mode.id === mode.id || !after.mode.id) return false;
        }
      } });
      if (!got.ok) throw new Error(got.message);
      void read(r.machine);
      return { machine: r.machine, id: got.chatId };
    },
    clear(id) {
      for (const x of id === null ? [...reads.keys()] : [id]) { eras.set(x, era(x) + 1); reads.delete(x); busy.delete(x); }
      publish();
      return (clearing = clearing.then(() => (id === null ? sessions.forgetAll() : sessions.forget(id))).catch(() => {}));
    },
  };
}
