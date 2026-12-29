/**
 * The task routes of one desktop, over the same `NodeLink` as shared/node. All are reads, each goes out once.
 *
 * What the desktop does for each (bridge/rivendell.py at 89bc66d1):
 *  - `branch`, GET rivendell/taskstate: asks Rivendell about this repository only, or answers from memory.
 *  - `list`, GET rivendell/tasks: asks about this repository, and when no project links it, about EVERY project
 *    the connection's owner may open. No parameter turns that off, and a link that was there a moment ago can be gone, so EVERY one needs a
 *    person's press beside those words (book.ts).
 *  - `detail`, GET rivendell/task: one task by its id, and the GitHub issue its description links to, read with
 *    the desktop's own `gh`. The desktop doesn't check the id against the project: only ids of `list` go in.
 *  - `order`, GET rivendell/todolist: one project's todolist, by an id of `list`.
 *
 * Not here on purpose: POST rivendell/implement (words.ts says why), POST rivendell/taskstate (it answers the
 * desktop's question about a push), POST rivendell/work (an agent's tool), and `GET rivendell`, whose answer
 * is about the connections and their tokens.
 *
 * No answer names a folder, so `look` works out which checkout the desktop will ask about, and `within` asks
 * for it again before and after each read. Where that is unclear, nothing is read.
 */
import { problemOf, removedThere, type ErrorBody, type NodeLink, type Problem } from "../node/index.ts";
import { branchOf, detailOf, isObject, line, listOf, orderOf, plain, type BoardTask, type BranchTask, type ConnectionWhy, type Listed, type NoList, type TaskDetail } from "./wire.ts";

export type TasksProblem =
  | Problem
  /** The desktop answered, and there is no list for this repository. */
  | ({ kind: "no_list" } & NoList)
  /** Rivendell, or the way to it, said no. off: that connection isn't on any more. absent: the desktop has no Rivendell integration on. */
  | { kind: "rivendell"; why: ConnectionWhy | "off" | "absent" }
  /** elsewhere: the chat runs on a machine behind this desktop. unclear: nothing says which checkout would be asked about. moved: it isn't the one on screen any more. */
  | { kind: "place"; why: "elsewhere" | "unclear" | "moved"; message: string }
  /** Stopped on this phone. */
  | { kind: "not_done"; why: "left" | "busy" | "changed" | "draft"; message: string };
export type TasksResult<T> = { ok: true; value: T } | { ok: false; problem: TasksProblem };

export const no = (problem: TasksProblem): { ok: false; problem: TasksProblem } => ({ ok: false, problem });
export const stop = (why: Extract<TasksProblem, { kind: "not_done" }>["why"], message = "") => no({ kind: "not_done", why, message });
/** What this phone holds of that desktop's tasks has to go. Silence isn't one of these. */
export const endsAccess = (p: TasksProblem): boolean =>
  p.kind === "access" || p.kind === "wrong_machine" || p.kind === "not_paired" || (p.kind === "refused" && removedThere(p));

/** Which checkout the desktop will ask Rivendell about, and where the chat works. */
export interface Place {
  nodeId: string; desktop: string;
  chatId: string; chat: string;
  project: string;
  /** The project's own folder: its GitHub remotes decide the repository. */
  folder: string;
  chatFolder: string;
  /** Null: on no branch. */
  chatBranch: string | null;
}
const PLACE = ["nodeId", "chatId", "project", "folder", "chatFolder", "chatBranch"] as const;
export const samePlace = (a: Place, b: Place): boolean => PLACE.every((k) => a[k] === b[k]);

interface Tree { path: string; branch: string; head: string; detached: boolean; is_main: boolean; rel: string | null }
const isTree = (x: unknown): x is Tree => isObject(x) && typeof x.path === "string" && typeof x.branch === "string" && typeof x.head === "string" && typeof x.is_main === "boolean";
const isChatId = (x: string) => /^[A-Za-z0-9_-]{1,64}$/.test(x);
const RIVENDELL: Record<string, ConnectionWhy | "off"> = { token_rejected: "token", not_deployed: "old", refused: "refused", unreachable: "unreachable", no_instance: "off" };

function refusal(status: number, body: unknown): TasksProblem {
  const b = (isObject(body) ? body : {}) as ErrorBody & { code?: unknown }, message = line(b.error, 300) || `HTTP ${status}`, code = RIVENDELL[String(b.code)];
  if (code) return { kind: "rivendell", why: code };
  if (status === 401) return { kind: "refused", why: (["unpaired", "network", "clock"] as const).find((w) => w === b.why) ?? "signature", message };
  if (status === 403) return { kind: "access", message };
  if (status === 404 && message === "not installed") return { kind: "rivendell", why: "absent" };
  if (status === 404) return { kind: "not_found", message };
  return status >= 400 && status < 500 ? { kind: "invalid", message } : { kind: "desktop", message };
}

/** list: can reach every project. task: one task or project that a list named. The others stay inside this repository. */
export type Reach = "place" | "branch" | "task" | "list";
export interface TasksClient {
  /** Who answers, whether this phone may read tasks there, and which checkout it is about. Asks Rivendell nothing. */
  look(chatId: string): Promise<TasksResult<Place>>;
  /** `act` between two looks. Its answer counts only when both show `want`. */
  within<T>(want: Place, act: () => Promise<TasksResult<T>>): Promise<TasksResult<T>>;
  branch(at: Place): Promise<TasksResult<BranchTask | null>>;
  list(at: Place): Promise<TasksResult<Listed>>;
  detail(t: Pick<BoardTask, "connectionId" | "id">, repos: readonly string[]): Promise<TasksResult<TaskDetail>>;
  order(p: Listed["projects"][number]): Promise<TasksResult<string[]>>;
}

/** `may` is asked right before each request, and a no sends nothing. */
export function createTasksClient(link: NodeLink, nodeId: string, may: (reach: Reach) => boolean): TasksClient {
  async function get<T>(reach: Reach, path: string, take: (b: Record<string, unknown>) => T | null): Promise<TasksResult<T>> {
    if (!may(reach)) return stop("left");
    let got;
    try { got = await link.request({ nodeId, method: "GET", path }); } catch (e) { return no(problemOf(e, false)); }
    if (got.status !== 200) return no(refusal(got.status, got.body));
    const value = isObject(got.body) ? take(got.body) : null;
    return value === null ? no({ kind: "desktop", message: "an answer this app can't read" }) : { ok: true, value };
  }
  const query = (q: Record<string, string>) => Object.entries(q).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
  const unclear = (message: string) => no({ kind: "place", why: "unclear", message });

  async function look(chatId: string): Promise<TasksResult<Place>> {
    if (!isChatId(chatId)) return no({ kind: "invalid", message: "not a chat id" });
    const [info, page] = await Promise.all([
      get("place", "/node/info", (b) => (typeof b.id === "string" && typeof b.level === "string" ? { id: b.id, level: b.level, name: line(b.name, 80) } : null)),
      get("place", `/node/api/sessions/${chatId}?tail=1`, (b) => (isObject(b.session) && b.session.id === chatId ? b.session : null)),
    ]);
    if (!info.ok) return info;
    if (info.value.id !== nodeId) return no({ kind: "wrong_machine", message: "another desktop answered" });
    if (info.value.level !== "admin") return no({ kind: "access", message: info.value.level });
    if (!page.ok) return page;
    const s = page.value, project = typeof s.project === "string" ? s.project : "", cwd = typeof s.cwd === "string" ? s.cwd : "";
    // This desktop's checkout and connections say nothing about a chat that works on another machine.
    if ((typeof s.origin === "string" && s.origin.startsWith("mirror:")) || runsAway(s.node)) return no({ kind: "place", why: "elsewhere", message: "" });
    if (!project || !cwd) return unclear("the chat has no project folder");
    if (project !== plain(project) || /[\uD800-\uDFFF]/.test(project.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, ""))) return unclear("the project's name can't be shown as it is");
    const trees = await get("place", `/node/api/git/worktrees?${query({ project })}`, (b) => (Array.isArray(b.worktrees) && b.worktrees.every(isTree) ? b.worktrees : null));
    if (!trees.ok) return trees.problem.kind === "invalid" ? unclear("the desktop doesn't know the project's folder") : trees;
    const main = trees.value.find((t) => t.is_main);
    if (!main) return unclear("the project has no Git, or Git didn't answer");
    // The workspace's root, from any checkout that says where it is inside it.
    const known = trees.value.find((t) => t.rel && t.path.endsWith(t.rel));
    if (!known) return unclear("none of the project's checkouts is in the desktop's workspace");
    const folder = `${known.path.slice(0, -known.rel!.length)}${project}`;
    // A project can be a folder inside a repository. Its checkouts then hold it at the same place.
    const own = trees.value.find((t) => folder === t.path) ?? trees.value.find((t) => folder.startsWith(`${t.path}/`));
    if (!own) return unclear("the project's folder isn't in one of its checkouts");
    const inside = folder.slice(own.path.length), at = trees.value.find((t) => cwd === t.path || cwd === t.path + inside);
    if (!at) return unclear("the chat's folder isn't one of the project's checkouts");
    if (folder !== plain(folder) || at.path !== plain(at.path) || at.branch !== plain(at.branch)) return unclear("a folder or branch name can't be shown as it is");
    return { ok: true, value: { nodeId, desktop: info.value.name || "that desktop", chatId, chat: line(s.title, 120) || "New chat", project, folder, chatFolder: cwd, chatBranch: at.detached || !at.branch ? null : at.branch } };
  }

  return {
    look,
    async within(want, act) {
      const off = async () => {
        const now = await look(want.chatId);
        return !now.ok ? now : samePlace(now.value, want) ? null : no({ kind: "place", why: "moved", message: `${now.value.chatFolder}, ${now.value.chatBranch ? `on ${now.value.chatBranch}` : "on no branch"}` });
      };
      const before = await off();
      if (before) return before;
      const got = await act();
      return got.ok ? await off() ?? got : got;
    },
    async branch(at) {
      // Without a branch the desktop would answer for the project's own folder instead.
      if (at.chatBranch === null) return stop("changed", "The chat's folder is on no branch, so there is none to ask about.");
      const got = await get("branch", `/node/api/rivendell/taskstate?${query({ project: at.project, branch: at.chatBranch })}`, branchOf);
      return got.ok ? { ok: true, value: got.value.task } : got;
    },
    async list(at) {
      const got = await get("list", `/node/api/rivendell/tasks?${query({ project: at.project })}`, listOf);
      if (!got.ok) return got;
      if (got.value.ok) return { ok: true, value: got.value.list };
      const { ok: _, ...why } = got.value;
      return no({ kind: "no_list", ...why });
    },
    detail: (t, repos) => get("task", `/node/api/rivendell/task?${query({ instance_id: t.connectionId, task_id: t.id })}`, (b) => detailOf(b, repos)),
    order: (p) => get("task", `/node/api/rivendell/todolist?${query({ instance_id: p.connectionId, project_id: p.id })}`, orderOf),
  };
}

/** In a chat's page `node` is stored JSON text, whose `id` is "" for a chat that came back. */
function runsAway(node: unknown): boolean {
  if (!node) return false;
  if (typeof node !== "string") return true;
  try { const n: unknown = JSON.parse(node); return !isObject(n) || n.id !== ""; } catch { return true; }
}
