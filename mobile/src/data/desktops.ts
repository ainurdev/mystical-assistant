/* The app's data: every paired desktop read through the shared client, and turned into what the
   sidebar draws. No React and no storage of its own, so desktops.check.ts runs it against the mock.

   Each desktop is read by itself and written to its own record, so one that is slow, silent or
   refuses holds up and changes nothing of another. What a desktop lets this phone see is worked
   out again on every read: when its owner lowers the access, what it no longer covers goes.

   Starting a chat is two writes, "make a chat" and "send the message", with a person between them:
   only the made chat says what it may do without asking, so that is shown before anything is sent
   (modes.ts). An empty chat does nothing, and the next try uses it. Either answer can get lost,
   and nothing here repeats a write. When the message's answer was lost, `start` throws a line that
   names the desktop to look at, so the draft stays too, and the chat is listed as unclear until a
   read shows its turn. The person decides about starting again; that is another chat. */
import { checkSend, removedThere, type Chat as WireChat, type DesktopClient, type Mystical, type Problem } from "../../../shared/node/index.ts";
import type { ChatRef, Lane, Machine, SidebarData, StartRequest, Chat, Project } from "../sidebar/types";
import type { Keep } from "./keep";
import { modeOf, type Mode } from "./modes";
import { chatsOf, laneIn, listsOf, ownRow, projectsOf, sentence, troubleOf, type OwnChat } from "./rows";

interface Read { machine: Machine; projects: Project[]; chats: Chat[] }
type Own = Record<string, OwnChat[]>;
type Turn = { cursor: number; lane: Lane; over: boolean };

/** What a person is asked before a new chat's first message goes out. */
export interface Question {
  machine: string; project: string; mode: Mode;
  /** This phone may ask the desktop once more; at "run" it can't. */
  canCheck: boolean;
}
export type Confirm = (q: Question) => Promise<"send" | "check" | "no">;

export interface Desktops {
  data(): SidebarData;
  subscribe(changed: () => void): () => void;
  /** Read every desktop again. Resolves when each has answered or failed. */
  refresh(): Promise<void>;
  retry(machine: string): void;
  /** Starts a chat, once, after `confirm` said "send". Throws an Error to show when it didn't
   *  start, or nobody knows. */
  start(r: StartRequest, confirm: Confirm): Promise<ChatRef>;
  /** What this phone knows of a chat it started. */
  own(ref: ChatRef): OwnChat | undefined;
  /** Looks whether an unclear message arrived. Only reads. */
  settle(ref: ChatRef): Promise<"started" | "not_seen" | "unknown">;
  client(machine: string): DesktopClient | null;
}

/** 32 hex digits. It names a draft and guards nothing, so Math.random will do. */
const draftKey = () => Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
const titled = (text: string) => text.split("\n")[0]!.slice(0, 80);

function toOwn(v: unknown): Own {
  if (!v || typeof v !== "object") return {};
  const ok = (o: unknown): o is OwnChat => { const c = o as Partial<OwnChat> | null; return !!c && [c.id, c.project, c.title].every((s) => typeof s === "string") && typeof c.at === "number"; };
  return Object.fromEntries(Object.entries(v).map(([id, l]) => [id, Array.isArray(l) ? l.filter(ok) : []]));
}

/** `app` null: this build has no connection to desktops, so there are none. */
export function createDesktops(app: Mystical | null, keep: Keep, now: () => number = () => Date.now() / 1000): Desktops {
  let order: string[] = [], listed = !app, own: Own = {}, seen: SidebarData;
  const reads = new Map<string, Read>(), busy = new Map<string, Promise<void>>(), turns = new Map<string, Turn>();
  /** Chats made here that hold no message for certain, by desktop and project: the next try uses them. */
  const empty = new Map<string, WireChat>();
  const listeners = new Set<() => void>();
  const loaded = keep.load("chats").then((v) => { own = toOwn(v); });

  const publish = () => {
    const all = order.flatMap((id) => reads.get(id) ?? []);
    seen = { machines: all.map((r) => r.machine), projects: all.flatMap((r) => r.projects), chats: all.flatMap((r) => r.chats), butlers: [], loading: !listed };
    listeners.forEach((f) => f());
  };
  publish();
  const set = (id: string, part: Partial<Omit<Read, "machine">> & { machine?: Partial<Machine> }) => {
    const r = reads.get(id);
    if (r) reads.set(id, { projects: part.projects ?? r.projects, chats: part.chats ?? r.chats, machine: { ...r.machine, ...part.machine } });
    publish();
  };
  const mine = (id: string) => own[id] ?? [];
  const note = async (id: string, chat: OwnChat) => {
    own = { ...own, [id]: [chat, ...mine(id).filter((c) => c.id !== chat.id)] };
    await keep.save("chats", own);
  };

  function failed(id: string, p: Problem) {
    const { state, trouble } = troubleOf(p);
    if (removedThere(p)) {
      // The desktop's own word that this phone is off its list: the one answer that may erase.
      delete own[id];
      void keep.save("chats", own);
      return set(id, { projects: [], chats: [], machine: { state, trouble, lists: undefined, canStart: false } });
    }
    set(id, { machine: { state, trouble } });
  }

  /** The newest turn of a chat we started, where the desktop doesn't tell us who is busy. */
  async function turnLane(d: DesktopClient, job: string): Promise<Lane | undefined> {
    const had = turns.get(job);
    if (had?.over) return had.lane;
    const got = await d.run(job, had?.cursor ?? 0);
    if (!got.ok) return undefined;
    const lane: Lane = got.value.pending.length ? "ask" : got.value.exited ? "idle" : "work";
    turns.set(job, { cursor: got.value.next_cursor, lane, over: got.value.exited });
    return lane;
  }

  async function readOne(id: string): Promise<void> {
    const d = app!.desktop(id), here = () => reads.has(id);
    const hello = await d.connect();
    if (!here()) return;
    if (!hello.ok) return failed(id, hello.problem);
    const r = hello.value.rights;
    const [projects, chats, running] = await Promise.all([d.projects(), r.readChats ? d.chats() : null, r.seeRunning ? d.running() : null]);
    const lanes = new Map<string, Lane | undefined>();
    if (!running) for (const c of mine(id)) if (c.job) lanes.set(c.id, await turnLane(d, c.job));
    if (!here()) return;
    for (const got of [projects, chats, running]) if (got && !got.ok && (got.problem.kind === "unreachable" || removedThere(got.problem))) return failed(id, got.problem);
    const lane = (chat: string) => (running ? (running.ok ? laneIn(running.value, chat) : undefined) : lanes.get(chat));
    const before = reads.get(id)!, hidden = projects.ok ? projects.value.hidden : [];
    set(id, {
      projects: projects.ok ? projectsOf(id, projects.value) : before.projects,
      // A read that failed at the desktop leaves the last list; one it refuses leaves nothing of it.
      chats: chats?.ok ? chatsOf(id, chats.value.sessions, hidden, mine(id), lane)
        : chats && chats.problem.kind !== "access" ? before.chats
        : mine(id).filter((c) => !hidden.includes(c.project)).map((c) => ownRow(id, c, lane(c.id))),
      machine: {
        name: hello.value.info.name, state: "online", trouble: undefined, seen: now(), lists: chats && !chats.ok && chats.problem.kind === "access" ? "own" : listsOf(hello.value),
        canStart: true, canWorktree: false,     // POST sessions takes no worktree
      },
    });
  }
  const read = (id: string): Promise<void> => {
    let p = busy.get(id);
    if (!p) busy.set(id, p = readOne(id).finally(() => busy.delete(id)));
    return p;
  };

  async function refresh(): Promise<void> {
    if (!app) return;
    await loaded;
    let paired;
    try { paired = await app.machines(); } catch { return; }     // the phone's own list; try again on the next read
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

  /** The chat as its desktop has it now: its row, or "gone". Throws when that can't be read. */
  async function rowNow(d: DesktopClient, chat: WireChat, name: string): Promise<WireChat | "gone"> {
    const got = await d.chats(chat.project);
    if (!got.ok) throw new Error(`${sentence(got.problem, name)} Your message wasn't sent.`);
    const row = got.value.sessions.find((c) => c.id === chat.id);
    // Asked: someone used it at the desktop meanwhile, so it isn't an empty chat any more.
    return row && !row.archived && !row.asked ? row : got.value.stale ? chat : "gone";
  }

  async function start(r: StartRequest, confirm: Confirm): Promise<ChatRef> {
    const at = reads.get(r.machine)?.machine;
    if (!app || !at) throw new Error("That desktop isn't paired with this phone. Nothing was sent.");
    await loaded;
    const d = app.desktop(r.machine), slot = `${r.machine}\n${r.project}`, canCheck = at.lists === "all";
    let made = empty.get(slot);
    if (made && canCheck) {           // its mode may have been changed there since
      const now = await rowNow(d, made, at.name);
      if (now === "gone") { empty.delete(slot); made = undefined; } else empty.set(slot, made = now);
    }
    if (!made) {
      const got = await d.createChat({ project: r.project });
      if (!got.ok) {
        throw new Error(got.problem.kind === "uncertain"
          ? `${at.name} didn't confirm the new chat, so your message wasn't sent. It may have made an empty chat: check on ${at.name} before you start again.`
          : `${sentence(got.problem, at.name)} Nothing was sent.`);
      }
      empty.set(slot, made = got.value);
    }
    const project = reads.get(r.machine)?.projects.find((p) => p.id === r.project)?.name ?? r.project;
    for (;;) {
      const said = await confirm({ machine: at.name, project, mode: modeOf(made, at.name), canCheck });
      if (said === "send") break;
      if (said === "no") throw new Error(`Not sent. ${at.name} keeps the empty chat for when you start it.`);
      const now = await rowNow(d, made, at.name);
      if (now === "gone") { empty.delete(slot); throw new Error(`The new chat isn't empty or isn't there any more on ${at.name}. Your message wasn't sent.`); }
      empty.set(slot, made = now);
    }
    const id = made.id;
    // Marked before it goes out: if the app dies now, it comes back saying the message is unclear.
    const key = draftKey(), chat: OwnChat = { id, project: r.project, title: titled(r.text), at: now() };
    await note(r.machine, { ...chat, unsure: { prompt: r.text, key } });
    empty.delete(slot);
    const sent = await d.send({ chatId: id, project: r.project, prompt: r.text, key });
    if (sent.ok && sent.value.state === "started") await note(r.machine, { ...chat, job: sent.value.jobId });
    else if (!sent.ok && sent.problem.kind === "uncertain") {
      await note(r.machine, { ...chat, unsure: { prompt: r.text, key, ...(sent.problem.keyed ? { keyed: true } : {}) } });
    } else {
      // Certainly not started. The words stay in the draft, and the next try uses this same chat.
      own = { ...own, [r.machine]: mine(r.machine).filter((c) => c.id !== id) };
      await keep.save("chats", own);
      empty.set(slot, made);
      throw new Error(sent.ok ? `${at.name} asks whether this belongs in a new chat. Nothing was sent.` : `${sentence(sent.problem, at.name)} Your message wasn't sent.`);
    }
    // Listed at once; a read already on its way would bring the list from before.
    const kept = mine(r.machine).find((c) => c.id === id)!, had = reads.get(r.machine);
    if (had) set(r.machine, { chats: [ownRow(r.machine, kept, "work"), ...had.chats.filter((c) => c.id !== id)] });
    void (busy.get(r.machine) ?? Promise.resolve()).then(() => read(r.machine));
    if (kept.unsure) throw new Error(`This may have started on ${at.name}. Check there before you start it again.`);
    return { machine: r.machine, id };
  }

  return {
    data: () => seen,
    subscribe(f) { listeners.add(f); return () => { listeners.delete(f); }; },
    refresh,
    retry(id) { if (reads.has(id)) { set(id, { machine: { state: "connecting", trouble: undefined } }); void read(id); } },
    start,
    own: (ref) => mine(ref.machine).find((c) => c.id === ref.id),
    async settle(ref) {
      const c = mine(ref.machine).find((x) => x.id === ref.id);
      if (!app || !c?.unsure) return "started";
      // The chat was new, so any turn in it with these words is this one.
      const fate = await checkSend(app.desktop(ref.machine), { chatId: c.id, ...c.unsure }, []);
      if (fate.state === "unknown") return "unknown";
      if (fate.state === "not_seen") return "not_seen";
      const { unsure: _, ...rest } = c;
      await note(ref.machine, { ...rest, job: fate.jobId });
      await read(ref.machine);
      return "started";
    },
    client: (id) => (app && reads.has(id) ? app.desktop(id) : null),
  };
}
