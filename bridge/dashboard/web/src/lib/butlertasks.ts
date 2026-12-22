/** A Butler's task chats, nested under its row in PROJECTS (components/hud/ButlerTasks): who
 *  nests under whom, and what an opened list shows of hundreds (search, order, one page).
 *
 *  Only PROJECTS and its folded rail ask. ATTENTION and RECENT list a task chat as the chat of
 *  its own it is, because there its state or its age is what you look for.
 *
 *  A chat nests only under a Butler that is itself on this list. One whose Butler is archived,
 *  in another workspace, on a machine out of scope or cut by the filter keeps its own row, in
 *  its own project: nesting must never be how a chat disappears.
 *
 *  Pure: the panel and its check read the same functions. */

export interface TaskRow {
  id: string;
  title?: string | null;
  project: string;
  created?: number;
  updated: number;
  butler?: boolean;
  butler_of?: { butler: string; seq: number } | null;
}

export type TaskSort = "changed" | "created" | "task" | "project";
export type TaskOrder = { by: TaskSort; desc: boolean };

/** The orders a list offers, each with the way round it starts and what its two ways are called. */
export const TASK_SORTS: { id: TaskSort; label: string; desc: boolean; up: string; down: string }[] = [
  { id: "changed", label: "last change", desc: true, up: "oldest first", down: "newest first" },
  { id: "created", label: "created", desc: true, up: "oldest first", down: "newest first" },
  { id: "task", label: "task ID", desc: false, up: "lowest first", down: "highest first" },
  { id: "project", label: "project", desc: false, up: "A to Z", down: "Z to A" },
];

export const TASK_PAGE = 10;

/** A stored order ("task:asc"); anything else is the default, last changed first. */
export function asOrder(saved: string): TaskOrder {
  const [by, way] = saved.split(":");
  const o = TASK_SORTS.find((x) => x.id === by);
  return o ? { by: o.id, desc: way === "asc" ? false : way === "desc" ? true : o.desc } : { by: "changed", desc: true };
}
export const orderKey = (o: TaskOrder): string => `${o.by}:${o.desc ? "desc" : "asc"}`;

/** Each Butler's task chats among `rows`, by the Butler's id. `owns`: may this row carry a list
 *  here; `nests`: may this one leave the top level. A chain of Butlers that loops back on itself
 *  has no top row to hang from, so nothing in it nests. */
export function nestTasks<T extends TaskRow>(rows: readonly T[], owns: (s: T) => boolean, nests: (s: T) => boolean): Map<string, T[]> {
  const byId = new Map(rows.map((s) => [s.id, s]));
  const parent = new Map<string, string>();
  for (const s of rows) {
    const b = s.butler_of?.butler;
    const p = b ? byId.get(b) : undefined;
    if (p?.butler && owns(p) && nests(s)) parent.set(s.id, p.id);
  }
  const loops = (id: string) => {
    const seen = new Set<string>();
    for (let at: string | undefined = id; at; at = parent.get(at)) {
      if (seen.has(at)) return true;
      seen.add(at);
    }
    return false;
  };
  const out = new Map<string, T[]>();
  for (const s of byId.values()) {
    const p = parent.get(s.id);
    if (!p || loops(s.id)) continue;
    const kids = out.get(p);
    if (kids) kids.push(s); else out.set(p, [s]);
  }
  return out;
}

/** The task chats a sidebar search is about, by Butler: those `hit` says match, and a Butler
 *  among them whose own tasks do. What a search finds is on show, whatever page it was on. */
export function taskHits<T extends TaskRow>(kids: Map<string, T[]>, hit: (s: T, butler: string) => boolean): Map<string, T[]> {
  const out = new Map<string, T[]>();
  const walk = (butler: string): boolean => {
    const got = (kids.get(butler) ?? []).filter((s) => { const under = kids.has(s.id) && walk(s.id); return hit(s, butler) || under; });
    if (got.length) out.set(butler, got);
    return got.length > 0;
  };
  for (const b of kids.keys()) if (!out.has(b)) walk(b);
  return out;
}

/** PROJECTS' chats as its tree draws them: `rows`, the ones with a place of their own, in the
 *  order of `all`, and `kids`, what nests under whom. `old` are the task chats too old for the
 *  list itself (bridge old_tasks): each nests or isn't shown, never a row of its own. With a
 *  search, `hits` are the tasks it found, and a Butler stands for them without matching itself. */
export function projectTree<T extends TaskRow>(all: readonly T[], old: readonly T[], o: {
  owns: (s: T) => boolean; nests: (s: T) => boolean;
  found: (s: T) => boolean;                                    // the row itself matches the search, or there is none
  hit: ((s: T, butler: T) => boolean) | null;                  // a task matches by itself; null: no search
}): { rows: T[]; kids: Map<string, T[]>; hits: Map<string, T[]> | null } {
  const have = new Map(all.map((s) => [s.id, s]));
  const pool = [...all, ...old.filter((s) => !have.has(s.id))];
  const kids = nestTasks(pool, o.owns, o.nests);
  const byId = new Map(pool.map((s) => [s.id, s]));
  const nested = new Set([...kids.values()].flat().map((s) => s.id));
  const { hit } = o;
  const hits = hit && taskHits(kids, (s, butler) => hit(s, byId.get(butler)!));
  return { rows: all.filter((s) => !nested.has(s.id) && (o.found(s) || !!hits?.has(s.id))), kids, hits };
}

/** Whether `q` finds a task: every word of it in `hay` (the panel's: title, branch, project,
 *  machine), or a bare number or "#12" that is its task ID. */
export function taskMatches(q: string, s: TaskRow, hay: string): boolean {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const text = `${s.title ?? ""}\n${hay}`.toLowerCase();
  const seq = s.butler_of?.seq;
  return words.every((w) => text.includes(w) || (seq != null && w.replace(/^#/, "") === String(seq)));
}

/** `rows` in `order`. Equal rows, and those missing what it sorts by (always last, either way
 *  round), keep one order of their own: newest change, then id. So a poll never swaps two. */
export function sortTasks<T extends TaskRow>(rows: readonly T[], order: TaskOrder, nameOf: (s: T) => string, changedAt: (s: T) => number = (s) => s.updated): T[] {
  const num = (s: T): number | undefined => (order.by === "changed" ? changedAt(s) : order.by === "created" ? s.created : s.butler_of?.seq);
  const way = order.desc ? -1 : 1;
  const cmp = (a: T, b: T): number => {
    if (order.by === "project") return way * nameOf(a).localeCompare(nameOf(b), undefined, { numeric: true, sensitivity: "base" });
    const x = num(a), y = num(b);
    return x == null || y == null ? Number(x == null) - Number(y == null) : way * (x - y);
  };
  return [...rows].sort((a, b) => cmp(a, b) || changedAt(b) - changedAt(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** One page of `rows`. `page` is where you were: a list that got shorter shows its last page. */
export function pageOf<T>(rows: readonly T[], page: number, size = TASK_PAGE): { rows: T[]; page: number; pages: number; from: number; to: number; total: number } {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const at = Math.min(Math.max(0, Math.floor(page) || 0), pages - 1);
  const cut = rows.slice(at * size, (at + 1) * size);
  return { rows: cut, page: at, pages, from: rows.length ? at * size + 1 : 0, to: at * size + cut.length, total: rows.length };
}
