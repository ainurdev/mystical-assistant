/* The PROJECT pane's arithmetic (components/project, docs/superpowers/specs/right-rail-rework.md):
 * which page a rail id or a saved setting means, how a plan of hundreds of steps and a list of
 * hundreds of tasks fold into something you can read, the Docs page's Paths and Text searches,
 * and what the rail tile says. Pure, so projectpane.check.ts runs it without a page.
 *
 * Why fold rather than virtualise: a fold says what it hides ("99 more steps, by phase: Build
 * (41)"), and what you look for is the one step that's on, the next few and the one you search
 * for. A virtual list keeps every row a scroll away and says nothing about them. */

export type ProjectPage = "" | "plan" | "tasks" | "branches" | "docs" | "design" | "views";
export const PROJECT_PAGES: ProjectPage[] = ["", "plan", "tasks", "branches", "docs", "design", "views"];
export const PAGE_NAME: Record<ProjectPage, string> = {
  "": "Project", plan: "This chat's plan", tasks: "Project tasks", branches: "Branches", docs: "Docs", design: "Design", views: "Views",
};

/** The rail tiles PROJECT took in (2026-12-11), and the page each one is now. */
export const TOOK_IN: Record<string, ProjectPage> = { branches: "branches", docs: "docs", work: "tasks", design: "design", views: "views" };

/** A stored page that is still a page, else the overview. */
export const toPage = (v: unknown): ProjectPage => (PROJECT_PAGES.includes(v as ProjectPage) ? (v as ProjectPage) : "");

/** Where a rail id goes now: a tab PROJECT took in is PROJECT at its page; anything else, itself. */
export function railTarget(id: string): { tab: string; page?: ProjectPage } {
  return id in TOOK_IN ? { tab: "project", page: TOOK_IN[id] } : { tab: id };
}

/** The tile's badge and tooltip: what needs you, each count named. */
export function projectTile(needs: number, land: number): { badge: string | null; hint?: string } {
  const parts = [needs ? `${needs} ${needs === 1 ? "task needs" : "tasks need"} you` : "",
    land ? `${land} ${land === 1 ? "branch" : "branches"} ready to land` : ""].filter(Boolean);
  const n = needs + land;
  return { badge: n ? (n > 99 ? "99+" : String(n)) : null, hint: parts.join(" · ") || undefined };
}

const words = (q: string) => q.toLowerCase().split(/\s+/).filter(Boolean);
const hasAll = (hay: string, ws: string[]) => { const h = hay.toLowerCase(); return ws.every((w) => h.includes(w)); };

// ------- this chat's plan --------------------------------------------------------------------

export type PlanStatus = "pending" | "in_progress" | "completed" | "skipped";
export type PlanStep = {
  id: string; title: string; status: PlanStatus; detail?: string; note?: string; phase?: string;
  substeps?: { title: string; status: PlanStatus }[]; started_at?: number; done_at?: number;
};
export type PlanFilter = "open" | "done" | "all";
/** A row of the plan page: a step with its number, or a fold that stands for `steps`. */
export type PlanRow = { k: "step"; step: PlanStep; n: number } | { k: "fold"; id: string; label: string; steps: PlanStep[] };
export type PlanGroup = { key: "now" | "next" | "done"; label: string; count: number; rows: PlanRow[] };

export const settled = (s: PlanStatus) => s === "completed" || s === "skipped";

/** How far a plan got: done, total, the step that's on, the next one, and now / to do / done. */
export function planSummary(steps: PlanStep[]) {
  const done = steps.filter((s) => settled(s.status)).length;
  const now = steps.filter((s) => s.status === "in_progress");
  const cur = now[0] ?? null;
  const after = cur ? steps.indexOf(cur) : -1;
  const next = steps.find((s, i) => s.status === "pending" && i > after) ?? steps.find((s) => s.status === "pending") ?? null;
  return { done, total: steps.length, cur, next, now: now.length, todo: steps.filter((s) => s.status === "pending").length };
}

/** "by phase: Build (41) · Tests (22)" when the steps name phases, else "". */
function phases(steps: PlanStep[]): string {
  const m = new Map<string, number>();
  for (const s of steps) if (s.phase) m.set(s.phase, (m.get(s.phase) ?? 0) + 1);
  return m.size ? `by phase: ${[...m].map(([p, n]) => `${p} (${n})`).join(" · ")}` : "";
}

const NEXT_SHOWN = 5;
const DONE_SHOWN = 40;

/**
 * The plan as the page draws it: NOW, UP NEXT and DONE, filtered and searched. Up next shows its
 * first few and folds the rest into one line; Done is one line under Open/All and a list under
 * Done (itself folded past DONE_SHOWN). A search shows every match, folded nowhere. `open` holds
 * the folds you opened.
 */
export function planGroups(steps: PlanStep[], filter: PlanFilter, q: string, open: Set<string> = new Set()): PlanGroup[] {
  const ws = words(q);
  const num = new Map(steps.map((s, i) => [s.id, i + 1]));
  const hit = (s: PlanStep) => !ws.length || hasAll([s.title, s.detail ?? "", s.note ?? "", s.phase ?? "", ...(s.substeps ?? []).map((x) => x.title)].join(" "), ws);
  const row = (s: PlanStep): PlanRow => ({ k: "step", step: s, n: num.get(s.id)! });
  const fold = (key: string, list: PlanStep[], keep: number, say: (rest: PlanStep[]) => string): PlanRow[] => {
    if (ws.length || open.has(key) || list.length <= keep + 1) return list.map(row);
    const rest = list.slice(keep);
    return [...list.slice(0, keep).map(row), { k: "fold", id: key, label: say(rest), steps: rest }];
  };
  const now = steps.filter((s) => s.status === "in_progress" && hit(s));
  const next = steps.filter((s) => s.status === "pending" && hit(s));
  const done = steps.filter((s) => settled(s.status) && hit(s));
  const out: PlanGroup[] = [];
  if (filter !== "done") {
    if (now.length) out.push({ key: "now", label: "Now", count: now.length, rows: now.map(row) });
    if (next.length) out.push({ key: "next", label: "Up next", count: next.length, rows: fold("next", next, NEXT_SHOWN,
      (rest) => [`${rest.length} more ${rest.length === 1 ? "step" : "steps"}`, phases(rest)].filter(Boolean).join(", ")) });
  }
  if (filter !== "open" && done.length) {
    const last = [...done].sort((a, b) => (b.done_at ?? 0) - (a.done_at ?? 0))[0];
    const span = () => {
      const ns = done.map((s) => num.get(s.id)!);
      const lo = Math.min(...ns), hi = Math.max(...ns);
      return `${lo === hi ? `Step ${lo}` : `Steps ${lo}–${hi}`}${last ? ` · last: ${last.title}` : ""}`;
    };
    out.push({ key: "done", label: "Done", count: done.length, rows: filter === "all"
      ? fold("done", done, 0, span)
      : fold("done", [...done].reverse(), DONE_SHOWN, (rest) => `${rest.length} earlier`) });
  }
  return out;
}

// ------- the project's tasks -----------------------------------------------------------------

export type TaskFilter = "open" | "needs" | "mine" | "done";
export type TaskLike = { id: string; title: string; detail: string; note: string; group: string; added_in?: string; now?: string; done_at?: number; updated?: number };
export type TaskRow<T> = { k: "task"; item: T } | { k: "fold"; id: string; label: string; count: number };
export type TaskGroup<T> = { key: string; label: string; count: number; rows: TaskRow<T>[] };

const TASK_GROUPS = [["needs", "Needs you", "needing you"], ["building", "Building", "building"], ["next", "Up next", "up next"], ["done", "Done", "done"]] as const;
const TASKS_SHOWN: Record<string, number> = { needs: 50, building: 4, next: 6, done: 0 };

/** The tasks page's chips, with their counts. `groupOf` is the panel's (a task with an open Ask needs you). */
export function taskCounts<T extends TaskLike>(items: T[], groupOf: (i: T) => string, chat: string | null) {
  const g = (k: string) => items.filter((i) => groupOf(i) === k).length;
  return { open: items.length - g("done"), needs: g("needs"), building: g("building"), next: g("next"), done: g("done"),
    mine: chat ? items.filter((i) => i.added_in === chat).length : 0 };
}

/**
 * The tasks as the page draws them: grouped, filtered by a chip, searched. A long group shows its
 * first few and folds the rest ("19 more up next"); Done is one folded line under Open. A search,
 * and a chip that is one group (Needs you, Done), shows everything it holds.
 */
export function taskGroups<T extends TaskLike>(items: T[], groupOf: (i: T) => string, filter: TaskFilter, q: string,
  chat: string | null, open: Set<string> = new Set()): TaskGroup<T>[] {
  const ws = words(q);
  const hit = (i: T) => !ws.length || hasAll(`${i.id} ${i.title} ${i.detail} ${i.note} ${i.now ?? ""}`, ws);
  const keep = (i: T) => hit(i) && (filter === "mine" ? !!chat && i.added_in === chat
    : filter === "needs" ? groupOf(i) === "needs" : filter === "done" ? groupOf(i) === "done" : true);
  const out: TaskGroup<T>[] = [];
  for (const [g, label, say] of TASK_GROUPS) {
    let list = items.filter((i) => groupOf(i) === g && keep(i));
    if (!list.length) continue;
    if (g === "done") list = [...list].sort((a, b) => (b.done_at ?? b.updated ?? 0) - (a.done_at ?? a.updated ?? 0));
    const whole = ws.length > 0 || filter === "needs" || filter === "done" || open.has(g);
    const shown = whole ? list.length : TASKS_SHOWN[g];
    const rows: TaskRow<T>[] = list.slice(0, shown).map((item) => ({ k: "task", item }));
    if (list.length > shown) {
      const rest = list.length - shown;
      rows.push({ k: "fold", id: g, count: rest, label: shown ? `${rest} more ${say}` : `${rest} done${list[0] ? ` · last: ${list[0].title}` : ""}` });
    }
    out.push({ key: g, label, count: list.length, rows });
  }
  return out;
}

// ------- docs: paths and text ----------------------------------------------------------------

/** Paths: every word of the query in the doc's folder and file name, nearest first. */
export function searchPaths<D extends { path?: string; file: string; folder: string }>(docs: D[], q: string): D[] {
  const ws = words(q);
  if (!ws.length) return [];
  const where = (d: D) => (d.path ?? (d.folder ? `${d.folder}/${d.file}` : d.file));
  return docs.filter((d) => hasAll(where(d), ws))
    .sort((a, b) => where(a).split("/").length - where(b).split("/").length || where(a).localeCompare(where(b)));
}

export type GrepHit = { path: string; line: number; text: string };
export type DocHits<D> = { doc: D; path: string; hits: { line: number; text: string }[] };

/** Text: the grep's hits under the doc each is in, in the order the docs list, lines in order. */
export function hitsByDoc<D extends { path?: string }>(hits: GrepHit[], docs: D[]): DocHits<D>[] {
  const byPath = new Map<string, DocHits<D>>();
  for (const d of docs) if (d.path && !byPath.has(d.path)) byPath.set(d.path, { doc: d, path: d.path, hits: [] });
  for (const h of hits) byPath.get(h.path)?.hits.push({ line: h.line, text: h.text });
  return [...byPath.values()].filter((g) => g.hits.length).map((g) => ({ ...g, hits: [...g.hits].sort((a, b) => a.line - b.line) }));
}

/** `text` cut around each case-blind match of `q`: odd parts are the matches. */
export function marks(text: string, q: string): string[] {
  const k = q.trim();
  if (!k) return [text];
  return text.split(new RegExp(`(${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "ig"));
}

/** Views: every word of the query in the name or the description (and the kind filter). */
export function searchViews<V extends { view: { title?: string; caption?: string; view?: string } }>(views: V[], q: string, kind = ""): V[] {
  const ws = words(q);
  return views.filter((v) => (!kind || v.view.view === kind) && (!ws.length || hasAll(`${v.view.title ?? ""} ${v.view.caption ?? ""}`, ws)));
}
