/**
 * The folders of a project a dev server can run in, and what stays on screen when a read fails.
 *
 * The desktop runs one server per folder, so a folder is what names one. The list comes from
 * shared/projects: its `ProjectsClient` is a `PlaceReader` as it is. Nothing here asks a desktop.
 */

/** One checkout: shared/projects' `Checkout`, less what isn't used here. */
export interface Place {
  nodeId: string; project: string; path: string;
  /** Null: on no branch. */
  branch: string | null;
  /** The project's own folder. */
  main: boolean;
  /** Whether that desktop lets a device work there. */
  usable: boolean;
}
export interface Places { nodeId: string; project: string; repo: boolean; checkouts: readonly Place[] }
export interface PlaceProblem { kind: string; message: string; why?: string }
export type PlaceResult = { ok: true; value: Places } | { ok: false; problem: PlaceProblem };
export interface PlaceReader { readonly nodeId: string; checkouts(project: string): Promise<PlaceResult> }

export interface Held {
  read: { value: Places; at: number } | null;
  problem: PlaceProblem | null;
}
export const NOTHING: Held = { read: null, problem: null };

/** Only silence leaves an older list standing, dated. After a refusal this phone may no longer know it, and after any other answer it may be wrong. */
const SILENT = new Set(["unreachable", "desktop"]);

export function take(had: Held, got: PlaceResult, at: number, nodeId: string, project: string): Held {
  if (!got.ok) return { read: SILENT.has(got.problem.kind) ? had.read : null, problem: got.problem };
  const { value } = got;
  if (value.nodeId !== nodeId || value.project !== project || value.checkouts.some((c) => c.nodeId !== nodeId || c.project !== project)) {
    return { read: null, problem: { kind: "mismatch", message: "That answer was about another desktop or project, so it isn't shown." } };
  }
  return { read: { value, at }, problem: null };
}

/** A chat and the folder its turns run in (`cwd`), as its desktop said it. */
export interface ChatAt { machine: string; id: string; title: string; cwd: string | null }

const inside = (path: string, at: string): boolean => at === path || at.startsWith(`${path}/`);

/** The chats kept in each checkout or below it, by its path. To open one, not to reach a server through it. A worktree inside the main checkout keeps its own. */
export function chatsByPlace(places: Places, chats: readonly ChatAt[]): Map<string, ChatAt[]> {
  const out = new Map<string, ChatAt[]>();
  for (const chat of chats) {
    const { cwd } = chat;
    if (chat.machine !== places.nodeId || cwd === null) continue;
    let home: Place | null = null;
    for (const p of places.checkouts) if (inside(p.path, cwd) && (!home || p.path.length > home.path.length)) home = p;
    if (home) out.set(home.path, [...(out.get(home.path) ?? []), chat]);
  }
  return out;
}
