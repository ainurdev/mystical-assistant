/* What the sidebar lists, as data: no React, so `model.check.ts` runs it under Node.

   On one desktop the lists read as that desktop's own sidebar does, in the workspace you picked
   there. On All, nothing is merged: each lane, tab and search is split by desktop and workspace,
   since workspaces belong to a desktop and two of the same name are not the same one.

   A desktop that doesn't answer can't say what its chats are doing now, so its running ones move
   to "Last seen working" instead of claiming they still run. */
import type {
  ButlerPin, Chat, ChatRef, Lane, Machine, Project, Scope, SidebarData, SidebarPrefs, Target, TranscriptResult, Workspace,
} from "./types";

export type ShownLane = Lane | "lost" | "unknown";

export const LANES: { lane: ShownLane; label: string; say: string }[] = [
  { lane: "ask", label: "Needs you", say: "needs you" },
  { lane: "work", label: "Working", say: "working" },
  { lane: "watch", label: "Watching", say: "watching background tasks" },
  { lane: "wait", label: "Waiting", say: "waiting on another chat" },
  { lane: "parked", label: "Parked", say: "parked, resumes on its own" },
  { lane: "lost", label: "Last seen working", say: "last seen working" },
  { lane: "unknown", label: "State not known", say: "state not known" },
  { lane: "done", label: "Done, not opened", say: "done, not opened" },
  { lane: "idle", label: "Idle", say: "idle" },
];
export const laneSays = (l: ShownLane): string => LANES.find((x) => x.lane === l)!.say;

/** Whether a new chat gets a worktree of its own: it does unless you picked the main checkout, that
 *  desktop can't make one for this phone, or the project has no repository to make one from. */
export const ownWorktree = (m: Machine | null, p: Project | null, picked?: boolean): boolean => m?.canWorktree !== false && !p?.talk && picked !== false;

/** One string for an id on a machine. */
export const keyOf = (machine: string, id: string): string => `${machine}\n${id}`;
export const chatKey = (c: ChatRef): string => keyOf(c.machine, c.id);
export const sameChat = (a: ChatRef | null | undefined, b: ChatRef | null | undefined): boolean =>
  !!a && !!b && a.machine === b.machine && a.id === b.id;

export const DEFAULT_PREFS: SidebarPrefs = {
  machine: null, workspaces: {}, tab: "attention", order: "recent",
  showProject: true, showBranch: true, openLanes: [], shut: [],
};

/** Stored prefs, read back. Anything missing or unknown takes its default. */
export function toPrefs(v: unknown): SidebarPrefs {
  const p = (v && typeof v === "object" ? v : {}) as Partial<Record<keyof SidebarPrefs, unknown>>, d = DEFAULT_PREFS;
  const oneOf = <T extends string>(x: unknown, all: readonly T[], or: T): T => (all.includes(x as T) ? (x as T) : or);
  const flag = (x: unknown, or: boolean) => (typeof x === "boolean" ? x : or);
  return {
    machine: typeof p.machine === "string" ? p.machine : null,
    workspaces: p.workspaces && typeof p.workspaces === "object"
      ? Object.fromEntries(Object.entries(p.workspaces).filter((e): e is [string, string] => typeof e[1] === "string")) : {},
    tab: oneOf(p.tab, ["attention", "projects", "plugins", "recent"], d.tab),
    order: oneOf(p.order, ["recent", "alpha", "biggest"], d.order),
    showProject: flag(p.showProject, d.showProject), showBranch: flag(p.showBranch, d.showBranch),
    openLanes: (["idle", "unknown"] as const).filter((l) => Array.isArray(p.openLanes) && p.openLanes.includes(l)),
    shut: Array.isArray(p.shut) ? p.shut.filter((x): x is string => typeof x === "string") : [],
  };
}

const ONLY_DEFAULT: Workspace[] = [{ id: "default", name: "Default" }];
export const workspacesOf = (m: Machine): Workspace[] => (m.workspaces.length ? m.workspaces : ONLY_DEFAULT);

/** The data as the rest of this file reads it: only what a paired desktop owns, and each desktop
 *  with every workspace its chats and projects name. One made since the last read, or on a
 *  desktop that doesn't let this phone read the set, could otherwise not be picked. */
export function tidy(data: SidebarData): SidebarData {
  const paired = new Set(data.machines.map((m) => m.id)), ours = (x: { machine: string }) => paired.has(x.machine);
  const chats = data.chats.filter(ours), projects = data.projects.filter(ours);
  const machines = data.machines.map((m) => {
    const all = [...workspacesOf(m)];
    for (const x of [...projects, ...chats]) if (x.machine === m.id && !all.some((w) => w.id === x.workspace)) all.push({ id: x.workspace, name: x.workspace });
    return { ...m, workspaces: all };
  });
  return { ...data, machines, chats, projects, butlers: data.butlers.filter(ours) };
}

/** The desktop and workspace the prefs mean, given what is paired now. One desktop is always
 *  picked: All of one is the same list with headings. A pick that is gone reads as All, a
 *  workspace that is gone as the one that desktop is on. */
export function scopeOf(machines: Machine[], prefs: SidebarPrefs): Scope {
  const m = machines.length === 1 ? machines[0] : machines.find((x) => x.id === prefs.machine);
  if (!m) return { machine: null, workspace: null };
  const all = workspacesOf(m), has = (id?: string) => all.some((w) => w.id === id);
  const picked = prefs.workspaces[m.id];
  return { machine: m.id, workspace: picked && has(picked) ? picked : has(m.workspace) ? m.workspace! : all[0]!.id };
}

const within = (x: { machine: string; workspace: string }, s: Scope): boolean =>
  s.machine === null || (x.machine === s.machine && x.workspace === s.workspace);

/** The lane a chat shows in, given whether its desktop answers. */
export function laneOf(c: Chat, m: Machine | undefined): ShownLane {
  if (!c.lane) return "unknown";
  const live = c.lane === "work" || c.lane === "watch" || c.lane === "wait" || c.lane === "parked";
  return live && m?.state !== "online" ? "lost" : c.lane;
}

/** What a row says of an editor or a terminal at its chat, or "". Only while its desktop answers, and never from an old
 *  list: a minute later nobody knows. "Recently" is as much as the desktop says: a program that is open, and wrote lately. */
export function editorLine(c: Chat, m: Machine | undefined, now: number): string {
  if (!c.editor || m?.state !== "online" || now - c.editor.read >= 60) return "";
  return c.editor.state === "working" ? "At work in an editor or terminal" : "Recently active in an editor or terminal";
}

/** A Butler's tasks as its row tells them: those that ask you, and those at work. Never a total: the list doesn't have them all. */
export interface Tasks { asks: number; runs: number }
/** "1 task asking you, 2 working" */
export const tasksLine = ({ asks, runs }: Tasks): string => {
  const n = (k: number) => `${k} task${k === 1 ? "" : "s"}`;
  return asks ? `${n(asks)} asking you${runs ? `, ${runs} working` : ""}` : runs ? `${n(runs)} working` : "";
};
interface Stand { lane: ShownLane; tasks?: Tasks; /** The tasks it stands there for. None: it does by itself. */ by: Chat[] }

/**
 * Where each chat stands, by its key. A Butler rests by design and its tasks do the work, so they lift its row as on the
 * desktop (dashboard lib/lanes.ts rowView): it wants you while one asks, and works while one does. Whatever it does itself goes first.
 * A task lifts only the Butler its own desktop names, which has to be in that desktop's list.
 */
function standings(data: SidebarData): (c: Chat) => Stand {
  const machines = new Map(data.machines.map((m) => [m.id, m])), kids = new Map<string, Chat[]>();
  for (const c of data.chats) {
    if (!c.task || c.task.butler === c.id) continue;
    const key = keyOf(c.machine, c.task.butler);
    kids.set(key, [...(kids.get(key) ?? []), c]);
  }
  return (c) => {
    const m = machines.get(c.machine), own = laneOf(c, m), mine = c.butler ? kids.get(chatKey(c)) ?? [] : [];
    if (!mine.length) return { lane: own, by: [] };
    const asks = mine.filter((k) => k.lane === "ask"), runs = mine.filter((k) => k.lane === "work" || k.lane === "watch" || k.lane === "wait");
    // One that doesn't answer can't say what runs there now.
    const now = m?.state === "online" ? runs.length : 0, tasks = asks.length || now ? { tasks: { asks: asks.length, runs: now } } : {};
    if (asks.length && own !== "ask") return { lane: "ask", by: asks, ...tasks };
    if (runs.length && c.lane && c.lane !== "ask" && c.lane !== "work") return { lane: laneOf({ ...c, lane: "work" }, m), by: runs, ...tasks };
    return { lane: own, by: [], ...tasks };
  };
}
/** Whether a row adds to its lane's number. A Butler that stands there only for tasks doesn't where one of them is counted in that lane itself. */
const counts = (s: Stand, standing: (c: Chat) => Stand, here: (c: Chat) => boolean): boolean => !s.by.some((k) => here(k) && standing(k).lane === s.lane);

export interface Counts { ask: number; done: number; work: number }

/** The Attention tab's numbers, or a workspace's news. Plugin chats don't count: they list elsewhere. */
export function countsIn(data: SidebarData, scope: Scope): Counts {
  const standing = standings(data), n: Counts = { ask: 0, done: 0, work: 0 }, here = (c: Chat) => !c.plugin && within(c, scope);
  for (const c of data.chats) {
    if (!here(c)) continue;
    const s = standing(c), l = s.lane;
    if ((l === "ask" || l === "done" || l === "work") && counts(s, standing, here)) n[l]++;
  }
  return n;
}

/** Plugin chats that wait for you. The Plugins tab says how many, since no other tab lists them. */
export function pluginAsks(data: SidebarData, scope: Scope): number {
  return data.chats.filter((c) => c.plugin && c.lane === "ask" && within(c, scope)).length;
}
/** All that waits for you there, whichever tab it is under: for a mark on the way to it. */
export const asksIn = (data: SidebarData, scope: Scope): number => countsIn(data, scope).ask + pluginAsks(data, scope);

export type Item =
  | { t: "butlers"; key: string }
  | { t: "butler"; key: string; pin: ButlerPin; project: Project; machine?: Machine }
  | { t: "group"; key: string; machine: string; workspace: string; up: boolean; first: boolean }
  | { t: "lane"; key: string; lane: ShownLane; label: string; count: number; fold?: "open" | "shut" }
  | { t: "head"; key: string; label: string; count: number }
  | { t: "project"; key: string; project: Project; machine?: Machine; shut: boolean; count: number; lanes: ShownLane[] }
  | { t: "chat"; key: string; chat: Chat; project: Project; machine?: Machine; lane: ShownLane; /** A Butler's, while any of them asks or works. */ tasks?: Tasks;
      dot: boolean; named: boolean; inset: boolean; said?: string; target?: Target;
      /** It can't be told what it is, so a tap does nothing. */ dead?: true }
  /** This desktop lets the phone list only the chats it started. */
  | { t: "limit"; key: string; machine: Machine };

/** Chats of teammates, and those this phone can't place, belong to none of your projects: their rows name "", and nothing starts there. */
export const NO_PROJECT = "";
/** A project the list doesn't have, so a chat's row can still name it. */
const stray = (machine: string, workspace: string, id: string): Project =>
  ({ machine, workspace, id, name: id === NO_PROJECT ? "Read only here" : id.split("/").filter(Boolean).pop() ?? id });

interface Group { key: string; machine: string; workspace: string; up: boolean; has: (x: { machine: string; workspace: string }) => boolean }

/** The desktop and workspace pairs a scope covers, in the desktops' own order. */
function groupsOf(data: SidebarData, scope: Scope): Group[] {
  const all = data.machines.flatMap((m) => workspacesOf(m).map((w) => ({
    key: keyOf(m.id, w.id), machine: m.name, workspace: w.name, up: m.state === "online",
    has: (x: { machine: string; workspace: string }) => x.machine === m.id && x.workspace === w.id,
  })));
  return scope.machine === null ? all : all.filter((g) => g.key === keyOf(scope.machine!, scope.workspace!));
}

const byRank = (a: Chat, b: Chat) => Number(!!b.starred) - Number(!!a.starred) || b.at - a.at || a.id.localeCompare(b.id);

export interface ListInput {
  data: SidebarData; prefs: SidebarPrefs; scope: Scope;
  /** The search box, as typed. */
  find: string;
  transcripts?: TranscriptResult;
}

/** The list under the search box, top to bottom. Where a desktop holds chats back from this phone,
 *  it says so: first on that desktop, last on All. */
export function buildList(i: ListInput): Item[] {
  const rows = listOf(i), all = i.scope.machine === null;
  const limits = i.data.machines.filter((m) => m.lists === "own" && (all || m.id === i.scope.machine))
    .map((machine): Item => ({ t: "limit", key: `limit:${machine.id}`, machine }));
  return all ? [...rows, ...limits] : [...limits, ...rows];
}

function listOf({ data, prefs, scope, find, transcripts }: ListInput): Item[] {
  const machines = new Map(data.machines.map((m) => [m.id, m]));
  const projects = new Map(data.projects.map((p) => [keyOf(p.machine, p.id), p]));
  const projectOf = (x: { machine: string; workspace: string; project: string }) =>
    projects.get(keyOf(x.machine, x.project)) ?? stray(x.machine, x.workspace, x.project);
  const standing = standings(data), all = scope.machine === null, groups = groupsOf(data, scope), out: Item[] = [];
  const row = (chat: Chat, o: Partial<Extract<Item, { t: "chat" }>> = {}, { lane, tasks } = standing(chat)): Item => ({
    t: "chat", key: `chat:${chatKey(chat)}`, chat, project: projectOf(chat), machine: machines.get(chat.machine),
    lane, ...(tasks ? { tasks } : {}), dot: true, named: true, inset: false, ...o,
  });
  /** One part of the list, split by desktop and workspace on All. Empty groups leave no heading. */
  const split = (part: string, fill: (g: Group) => Item[]) => {
    let first = true;
    for (const g of groups) {
      const items = fill(g);
      if (!items.length) continue;
      if (all) out.push({ t: "group", key: `group:${part}:${g.key}`, machine: g.machine, workspace: g.workspace, up: g.up, first });
      out.push(...items);
      first = false;
    }
  };

  const q = find.trim().toLowerCase();
  if (q) {
    const hits = transcripts && transcripts.query.trim().toLowerCase() === q ? transcripts.hits : [];
    const known = new Map(data.chats.map((c) => [chatKey(c), c]));
    const has = (...parts: (string | undefined)[]) => parts.some((p) => p?.toLowerCase().includes(q));
    const projectHit = (p: Project) => has(p.name, p.id, machines.get(p.machine)?.name);
    split("find", (g) => {
      const items: Item[] = [], mine = data.chats.filter(g.has).sort(byRank);
      const found = mine.filter((c) => has(c.title, c.branch, c.butler?.name) || (c.task && q === `#${c.task.n}`) || projectHit(projectOf(c))), named = new Set(found.map(chatKey));
      const busy = new Set(mine.map((c) => c.project));
      const empty = data.projects.filter((p) => g.has(p) && !busy.has(p.id) && projectHit(p));
      if (found.length + empty.length) {
        items.push({ t: "head", key: `found:${g.key}`, label: "Chats and projects", count: found.length + empty.length });
        for (const c of found) items.push(row(c));
        for (const p of empty) items.push({ t: "project", key: `project:${g.key}:${p.id}`, project: p, machine: machines.get(p.machine), shut: true, count: 0, lanes: [] });
      }
      // One row per chat: the first message found in it.
      const said = new Map(hits.filter((h) => g.has(h) && !named.has(chatKey(h))).reverse().map((h) => [chatKey(h), h]));
      if (said.size) {
        items.push({ t: "head", key: `said:${g.key}`, label: "Said in a chat", count: said.size });
        for (const h of [...said.values()].reverse()) {
          const dead = h.opens === false, chat = (dead ? undefined : known.get(chatKey(h))) ?? { ...h, lane: "idle" as const };
          items.push(row(chat, { ...(dead ? { dead } : {}), said: h.snippet, target: h.turn ? { turn: h.turn, seq: h.seq ?? null, q: find.trim() } : undefined }));
        }
      }
      return items;
    });
    return out;
  }

  if (prefs.tab === "plugins") {
    split("plugins", (g) => {
      // The ones that wait come first: this is the only list they are in.
      const waits = (c: Chat) => Number(c.lane === "ask"), mine = data.chats.filter((c) => c.plugin && g.has(c)).sort((a, b) => waits(b) - waits(a) || byRank(a, b));
      return [...new Set(mine.map((c) => c.plugin!))].sort().flatMap((name) => {
        const rows = mine.filter((c) => c.plugin === name);
        return [{ t: "head" as const, key: `plugin:${g.key}:${name}`, label: name, count: rows.length }, ...rows.map((c) => row(c))];
      });
    });
    return out;
  }

  // A pinned Butler is one row, on top. Its own chat asking shows there, so nothing that waits is lost with the other row.
  const pinned = new Map(data.butlers.map((b) => [chatKey(b), b])), own = new Map(data.chats.filter((c) => pinned.has(chatKey(c))).map((c) => [chatKey(c), c]));
  // Where it is, its own row says; and what its tasks need doesn't include what it asks itself.
  const pins = data.butlers.filter((b, n) => pinned.get(chatKey(b)) === data.butlers[n]).map((b): ButlerPin => {
    const c = own.get(chatKey(b)), at = c ? { ...b, workspace: c.workspace } : b;
    return c?.lane === "ask" ? { ...at, state: "ask", line: "Waits for your answer", needs: b.needs + 1 } : at;
  }).filter((b) => within(b, scope));
  if (pins.length) {
    out.push({ t: "butlers", key: "butlers" });
    for (const pin of pins) out.push({ t: "butler", key: `butler:${chatKey(pin)}`, pin, project: projectOf(pin), machine: machines.get(pin.machine) });
  }
  const chats = data.chats.filter((c) => !c.plugin && !pinned.has(chatKey(c)) && within(c, scope)).sort(byRank), stands = new Map(chats.map((c) => [chatKey(c), standing(c)]));
  const standOf = (c: Chat) => stands.get(chatKey(c)) ?? standing(c), counted = (rows: Chat[]) => { const has = new Set(rows); return rows.filter((c) => counts(standOf(c), standOf, (k) => has.has(k))); };

  if (prefs.tab === "attention") {
    for (const { lane, label } of LANES) {
      const rows = chats.filter((c) => standOf(c).lane === lane);
      if (!rows.length) continue;
      const fold = lane === "idle" || lane === "unknown" ? (prefs.openLanes.includes(lane) ? "open" : "shut") : undefined;
      out.push({ t: "lane", key: `lane:${lane}`, lane, label, count: counted(rows).length, fold });
      if (fold !== "shut") split(lane, (g) => rows.filter(g.has).map((c) => row(c, { dot: false })));
    }
  } else if (prefs.tab === "recent") {
    split("recent", (g) => chats.filter(g.has).map((c) => row(c)));
  } else {
    const shut = new Set(prefs.shut);
    split("projects", (g) => {
      const mine = new Map<string, Chat[]>();
      for (const c of chats) if (g.has(c)) mine.set(c.project, [...(mine.get(c.project) ?? []), c]);
      const list = data.projects.filter(g.has);
      const listed = new Set(list.map((p) => p.id));
      for (const [id, [c]] of mine) if (c && !listed.has(id)) list.push(projectOf(c));
      const size = (p: Project) => mine.get(p.id)?.length ?? 0;
      const last = (p: Project) => Math.max(0, ...(mine.get(p.id) ?? []).map((c) => c.at));
      const name = (a: Project, b: Project) => a.name.localeCompare(b.name);
      list.sort((a, b) => (prefs.order === "alpha" ? 0 : prefs.order === "biggest" ? size(b) - size(a) : last(b) - last(a)) || name(a, b));
      return list.flatMap((p) => {
        const key = keyOf(p.machine, p.id), rows = mine.get(p.id) ?? [], closed = shut.has(key);
        const lanes = counted(rows).map((c) => standOf(c).lane);
        return [
          { t: "project" as const, key: `project:${g.key}:${p.id}`, project: p, machine: machines.get(p.machine), shut: closed, count: rows.length,
            lanes: closed ? lanes.filter((l) => l === "ask" || l === "work") : [] },
          ...(closed ? [] : rows.map((c) => row(c, { named: false, inset: true }))),
        ];
      });
    });
  }
  return out;
}

/** Why the list is empty, or "" when it isn't. */
export function emptyLine(i: ListInput, items: Item[]): string {
  if (items.some((x) => x.t !== "butlers" && x.t !== "butler" && x.t !== "limit")) return "";
  const m = i.data.machines.find((x) => x.id === i.scope.machine);
  if (i.find.trim()) return i.transcripts?.loading ? "" : `Nothing matches "${i.find.trim()}" here.`;
  if (i.data.loading) return "Reading your chats…";
  if (m && m.state !== "online") {
    if (m.trouble) return `${m.trouble}.`;
    return m.state === "offline" ? `Can't reach ${m.name}, and this phone has no copy of its chats.`
      : m.state === "removed" ? `${m.name} removed this phone. Pair it again to see its chats.` : `Connecting to ${m.name}…`;
  }
  if (m?.lists === "own") return "This phone hasn't started a chat here yet.";
  return i.prefs.tab === "plugins" ? "No plugin has started a chat here." : "No chats here yet.";
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** How long ago, in the width a row has: "now", "4 min", "3 h", "Yesterday", "Tuesday", "12 Dec". */
export function ageOf(at: number, now: number): string {
  const s = Math.max(0, now - at);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  const d = new Date(at * 1000), n = new Date(now * 1000);
  const days = Math.round((new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime()
    - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86400000);
  if (days <= 1) return "Yesterday";
  if (days < 7) return DAYS[d.getDay()]!;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() === n.getFullYear() ? "" : ` ${d.getFullYear()}`}`;
}

/** "harbor-api" -> "HA", as the dashboard's tiles do (lib/surfaces projectInitials). */
export function initials(name: string): string {
  const [a = ["?"], b] = name.split(/[\s/_.-]+/).filter(Boolean).map((x) => [...x]);
  return (b ? `${a[0]}${b[0]}` : a.slice(0, 2).join("")).toUpperCase();
}

const ROUTE = { lan: "Local network", tailscale: "Tailscale", cloudflare: "Cloudflare Tunnel" } as const;
export const routeOf = (m: Machine): string => (m.via ? ROUTE[m.via] : "");

/** A desktop's connection in a line. */
export function connectionLine(m: Machine, now: number): string {
  const over = m.via ? `, ${routeOf(m)}` : "";
  if (m.state === "online") return `Connected${over}`;
  if (m.state === "connecting") return `Reconnecting${over}`;
  if (m.state === "removed") return "It removed this phone";
  if (m.state === "unknown") return "Connecting…";
  if (m.trouble) return m.trouble;
  const ago = m.seen ? ageOf(m.seen, now) : "";
  return `Can't reach it${ago ? `, last seen ${/^\d+ (min|h)$/.test(ago) ? `${ago} ago` : ago === "now" ? "just now" : ago}` : ""}`;
}
