/**
 * What the Rivendell task routes of bridge/dashboard/server.py answer at 89bc66d1, read again on the phone.
 *
 * `GET rivendell/tasks` has two answers in one shape. For a checkout a Rivendell project links: that
 * project's open tasks. For any other: the tasks of EVERY project the connection's owner may open, marked
 * `everywhere`. The second is about other work, so nothing of it is kept here: no row, no name, no count.
 *
 * Titles and descriptions were written by other people, some by clients. They are shown as plain text and
 * never read as an instruction. A row of the wrong shape is left out, and `left` says how many went.
 * A connection's own error text and addresses are not kept: they can name hosts.
 */
export const DESCRIPTION_MAX = 40_000;
const TASKS_MAX = 500;

export const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
/** Controls, and marks that turn the reading order round: they can make a name read as another one. */
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f​‎‏‪-‮⁠-⁩﻿]/g;
export const plain = (s: string): string => s.replace(/\r\n?/g, "\n").replace(HIDDEN, "");
/** One line of somebody's text. Not a string: "". */
export const line = (x: unknown, most: number): string => (typeof x === "string" ? plain(x).replace(/\s+/g, " ").trim().slice(0, most) : "");
const list = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
/** An id goes back to the desktop as it came, so one that would have to be changed isn't used. */
const idOf = (x: unknown): string | null => (typeof x === "string" && /^[A-Za-z0-9_.:-]{1,128}$/.test(x) ? x : null);
/** An address to read or copy. Nothing here opens one. */
function addressOf(x: unknown): string | null {
  return typeof x === "string" && x.length <= 500 && /^https?:\/\/[^\s@\\]+$/i.test(x) && x === plain(x) ? x : null;
}

export type RequestStatus = "queued" | "running" | "done" | "failed";
export interface BoardTask {
  /** The connection it came from, and its id there. Only the two together name a task. */
  connectionId: string; id: string;
  /** The board's own key, like SHOP-12. */
  key: string | null;
  name: string;
  /** The board it is on. A Rivendell project can have several, and the answer doesn't say which project a task's board belongs to. */
  board: string;
  column: string | null;
  due: string | null;
  priority: string | null;
  people: string[];
  /** Assigned to the person whose token the connection uses. */
  mine: boolean;
  /** Its address in Rivendell, and on the board. */
  url: string | null; boardUrl: string | null;
  /** The newest request to have an agent implement it. Null: none, or a cancelled one. */
  request: { status: RequestStatus; /** The chat on this desktop that runs or ran it. */ chatId: string | null; /** That run waits for an answer. */ asks: boolean } | null;
  /** Its connection failed: this is the desktop's last good answer. */
  stale: boolean;
}
export const refOf = (t: Pick<BoardTask, "connectionId" | "id">): string => `${t.connectionId}|${t.id}`;

export type ConnectionWhy = "token" | "old" | "refused" | "unreachable";
export interface Connection { id: string; name: string; /** Null: it answered. */ trouble: ConnectionWhy | null }
export interface Listed {
  /** The repositories the desktop asked about: the checkout's GitHub remotes that are on a board. */
  repos: string[];
  projects: { id: string; name: string; connectionId: string }[];
  connections: Connection[];
  tasks: BoardTask[];
  /** Rows this phone couldn't show honestly, or past its limit. */
  left: number;
}
/** unlinked: the desktop answered for every project instead. none: no project, and no such answer either. off: no connection is on. failed: none answered. */
export type NoList = { why: "unlinked" | "no_remote" | "none" | "off" } | { why: "failed"; connections: Connection[] };

const TROUBLE: Record<string, ConnectionWhy> = { token_rejected: "token", not_deployed: "old", refused: "refused", unreachable: "unreachable" };
const STATUS: Record<string, RequestStatus> = { PENDING: "queued", IN_PROGRESS: "running", COMPLETED: "done", FAILED: "failed" };

function taskOf(x: unknown, connections: ReadonlySet<string>): BoardTask | null {
  if (!isObject(x)) return null;
  const connectionId = idOf(x.instance_id), id = idOf(x.id), name = line(x.name, 500);
  if (!connectionId || !id || !name || !connections.has(connectionId)) return null;
  const im = isObject(x.implementation) ? x.implementation : null, status = im ? STATUS[String(im.status)] : undefined;
  return {
    connectionId, id, name, key: /^[A-Za-z][A-Za-z0-9]*-\d+$/.test(line(x.key, 40)) ? line(x.key, 40) : null,
    board: line(x.projectName, 200), column: line(x.column, 100) || null, due: line(x.dueDate, 40) || null, priority: line(x.priority, 20) || null,
    people: list(x.assignees).flatMap((a) => (isObject(a) && line(a.name, 100) ? [line(a.name, 100)] : [])).slice(0, 20),
    mine: x.mine === true, url: addressOf(x.url), boardUrl: addressOf(x.htmlUrl),
    request: status ? { status, chatId: idOf(x.session_id), asks: isObject(x.run) && isObject(x.run.ask) } : null,
    stale: x.stale === true,
  };
}

/** Two connections can have one name. Those get the start of their id with it, as in rivendellJobs. */
function apart(all: readonly Connection[]): Connection[] {
  const twins = (c: Connection) => all.filter((x) => x !== c && x.name === c.name);
  return all.map((c) => { const t = twins(c), short = c.id.slice(0, 6); return t.length ? { ...c, name: `${c.name} (${t.some((x) => x.id.startsWith(short)) ? c.id : short})` } : c; });
}
/** Null: not an answer this app can read. */
export function listOf(b: Record<string, unknown>): { ok: true; list: Listed } | ({ ok: false } & NoList) | null {
  if (!Array.isArray(b.tasks) || !Array.isArray(b.projects) || !Array.isArray(b.errors)) return null;
  // Any mark of the wide answer is enough, also one this app doesn't know the value of. A task has
  // `project_dir` in that answer only.
  const wide = (b.everywhere !== undefined && b.everywhere !== false) || b.tasks.some((t) => isObject(t) && "project_dir" in t);
  const slug = line(b.slug, 600);
  if (wide) return { ok: false, why: slug ? "unlinked" : "no_remote" };
  if (b.instances === 0) return { ok: false, why: "off" };
  if (!slug) return { ok: false, why: "no_remote" };
  const connections = new Map<string, Connection>();
  for (const l of list(b.links)) if (isObject(l) && idOf(l.instance_id)) connections.set(idOf(l.instance_id)!, { id: idOf(l.instance_id)!, name: line(l.instance, 100) || "Rivendell", trouble: null });
  for (const e of b.errors) {
    const id = isObject(e) ? idOf(e.instance_id) : null;
    if (isObject(e) && id) connections.set(id, { id, name: line(e.instance, 100) || connections.get(id)?.name || "Rivendell", trouble: TROUBLE[String(e.error)] ?? "refused" });
  }
  const projects = b.projects.flatMap((p) => {
    const id = isObject(p) ? idOf(p.id) : null, connectionId = isObject(p) ? idOf(p.instance_id) : null;
    return isObject(p) && id && connectionId ? [{ id, connectionId, name: line(p.name, 200) || "Unnamed project" }] : [];
  });
  // Without a project that links the repository, a task has nothing that says it belongs here.
  if (!projects.length) return b.errors.length ? { ok: false, why: "failed", connections: apart([...connections.values()]) } : { ok: false, why: "none" };
  const from = new Set(projects.map((p) => p.connectionId)), tasks = new Map<string, BoardTask>();
  for (const id of from) if (!connections.has(id)) connections.set(id, { id, name: "Rivendell", trouble: null });
  for (const x of b.tasks.slice(0, TASKS_MAX)) { const t = taskOf(x, from); if (t && !tasks.has(refOf(t))) tasks.set(refOf(t), t); }
  return { ok: true, list: { repos: slug.split(",").map((s) => s.trim()).filter(Boolean), projects, connections: apart([...connections.values()]), tasks: [...tasks.values()], left: b.tasks.length - tasks.size } };
}

export interface BranchTask { state: "none" | "linked" | "skip"; key: string | null; title: string | null; board: string | null; column: string | null }
/** `GET rivendell/taskstate`. Undefined: can't be read. Null: the desktop has nothing to say, for one of several reasons. */
export function branchOf(b: Record<string, unknown>): { task: BranchTask | null } | null {
  if (b.task === null) return { task: null };
  if (!isObject(b.task) || !(["none", "linked", "skip"] as const).some((s) => s === (b.task as Record<string, unknown>).state)) return null;
  const t = b.task;
  return { task: { state: t.state as BranchTask["state"], key: line(t.key, 40) || null, title: line(t.title, 500) || null, board: line(t.board, 200) || null, column: line(t.column, 100) || null } };
}

export interface TaskDetail {
  description: string;
  /** The phone's own limit cut it. */
  cut: boolean;
  list: string | null; by: string | null; estimate: number | null; tags: string[];
  /** The first GitHub issue its description links to. The words are kept only for this checkout's repositories. */
  spec: { ref: string; url: string; title: string | null; state: string | null; opening: string | null; elsewhere: boolean } | null;
}
export function detailOf(b: Record<string, unknown>, repos: readonly string[]): TaskDetail | null {
  if (!("description" in b) || !(b.description === null || typeof b.description === "string")) return null;
  const all = plain(b.description ?? "").trim(), s = isObject(b.spec) ? b.spec : null, url = s ? addressOf(s.url) : null;
  const at = url ? /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)$/i.exec(url) : null;
  const elsewhere = !!at && !repos.some((r) => r.toLowerCase() === at[1]!.toLowerCase());
  return {
    description: all.slice(0, DESCRIPTION_MAX), cut: all.length > DESCRIPTION_MAX,
    list: line(b.tasklist, 200) || null, by: line(b.createdBy, 100) || null,
    estimate: typeof b.estimateMinutes === "number" && b.estimateMinutes > 0 ? b.estimateMinutes : null,
    tags: list(b.tags).flatMap((t) => (isObject(t) && line(t.name, 60) ? [line(t.name, 60)] : [])).slice(0, 30),
    spec: s && at ? { ref: `${at[1]}#${at[2]}`, url: url!, elsewhere, title: elsewhere ? null : line(s.title, 300) || null, state: elsewhere ? null : line(s.state, 20) || null,
      opening: elsewhere || typeof s.body !== "string" ? null : plain(s.body).trim().slice(0, 4000) || null } : null,
  };
}

/** The todolist's order, as ids of tasks. What it says beyond that isn't about a listed task, or is an address. */
export function orderOf(b: Record<string, unknown>): string[] | null {
  if (b.todolist === null) return [];
  if (!isObject(b.todolist) || !Array.isArray(b.todolist.items)) return null;
  return b.todolist.items.flatMap((i) => (isObject(i) ? list(i.links) : [])).flatMap((l) => (isObject(l) && l.type === "TASK" && idOf(l.id) ? [idOf(l.id)!] : []));
}
