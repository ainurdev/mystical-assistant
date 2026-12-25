/**
 * The docs routes of one desktop, over the same `NodeLink` as shared/node. Each call goes out once.
 *
 * The desktop always answers from the MAIN CHECKOUT of the repository the chat's folder is in, also for a
 * chat in a worktree, and no answer names a folder (bridge/chat_images.py root_of). So `look` works the
 * folder out from what the desktop does say, the chat's own folder and git's list of checkouts, and
 * `within` asks for it again before and after each read. Where that gives no clear answer, nothing is
 * read. It is worked out and not confirmed: only the desktop could say it in the answer itself.
 *
 * `may` is asked right before each request, and a no sends nothing. Even the list isn't a harmless read: the
 * desktop looks through the project for it, which needs a person's yes (book.ts).
 *
 * All docs routes are POST, the reads too, and need admin and Experimental. chat/doc-comments with nothing to
 * do is a read. A comment has no key there: the same `put` twice is two comments.
 */
import { problemOf, removedThere, type ErrorBody, type Method, type NodeLink, type Problem } from "../node/index.ts";
import { commentsOf, isObject, line, listedOf, plain, type DocComment, type Listed } from "./wire.ts";
import type { Doc } from "./shelf.ts";

export type DocsProblem =
  | Problem
  /** off: Experimental is off there. missing: the chat is gone or the desktop is too old, it answers both alike. folder: the chat's folder is gone. */
  | { kind: "unavailable"; why: "off" | "missing" | "folder"; message: string }
  /** The document isn't there now. */
  | { kind: "gone"; message: string }
  /** elsewhere: the chat runs on a machine behind this desktop. unclear: nothing says which folder the docs would come from. moved: it isn't the one on screen any more. */
  | { kind: "source"; why: "elsewhere" | "unclear" | "moved"; message: string }
  /** Stopped on this phone: nothing was sent. */
  | { kind: "not_done"; why: "left" | "busy" | "changed" | "waiting" | "words"; message: string };
export type DocsResult<T> = { ok: true; value: T } | { ok: false; problem: DocsProblem };

export const no = (problem: DocsProblem): { ok: false; problem: DocsProblem } => ({ ok: false, problem });
export const stop = (why: Extract<DocsProblem, { kind: "not_done" }>["why"], message = "") => no({ kind: "not_done", why, message });
/** What this phone holds of that desktop's docs has to go. Silence isn't one of these. */
export const endsAccess = (p: DocsProblem): boolean =>
  p.kind === "access" || p.kind === "wrong_machine" || p.kind === "not_paired" || (p.kind === "unavailable" && p.why === "off") || (p.kind === "refused" && removedThere(p));

/** Where the docs of a chat come from, as it was at one moment. */
export interface Source {
  nodeId: string; desktop: string;
  chatId: string; chat: string;
  project: string;
  /** The main checkout's folder. Documents are read, and comments and pages written, here. */
  folder: string;
  /** Null: on no branch. */
  branch: string | null;
  /** Where the chat works. */
  chatFolder: string; chatBranch: string | null;
  /** The chat works in another checkout, so its own documents may differ from these. */
  apart: boolean;
}
export const sameSource = (a: Source, b: Source): boolean => a.nodeId === b.nodeId && a.chatId === b.chatId && a.project === b.project && a.folder === b.folder && a.branch === b.branch;

interface Tree { path: string; branch: string; head: string; detached: boolean; is_main: boolean; rel: string | null }
const isTree = (x: unknown): x is Tree => isObject(x) && typeof x.path === "string" && typeof x.branch === "string" && typeof x.head === "string" && typeof x.is_main === "boolean";
const isChatId = (x: string) => /^[A-Za-z0-9_-]{1,64}$/.test(x);

function refusal(status: number, body: unknown, write: boolean): DocsProblem {
  const b = (isObject(body) ? body : {}) as ErrorBody, message = line(b.error, 300) || `HTTP ${status}`;
  if (status === 401) return { kind: "refused", why: (["unpaired", "network", "clock"] as const).find((w) => w === b.why) ?? "signature", message };
  if (status === 403) return { kind: "access", message };
  if (status === 404) return /page/i.test(message) ? { kind: "gone", message } : { kind: "unavailable", why: "missing", message };
  if (status === 409) return { kind: "unavailable", why: "off", message };
  if (status === 400 && /no project folder/i.test(message)) return { kind: "unavailable", why: "folder", message };
  if (status >= 400 && status < 500) return { kind: "invalid", message };
  return { kind: write ? "uncertain" : "desktop", message };
}

export interface DocsClient {
  /** Who answers, whether this phone may read docs there, and which folder they come from. Reads no document. */
  look(chatId: string): Promise<DocsResult<Source>>;
  /** `act` between two looks. Its answer counts only when both show `want`. */
  within<T>(want: Source, act: () => Promise<DocsResult<T>>): Promise<DocsResult<T>>;
  list(chatId: string): Promise<DocsResult<Listed>>;
  /** `doc` has to come from `list`: the desktop would open any Markdown file in the checkout. */
  read(chatId: string, doc: Doc): Promise<DocsResult<string>>;
  comments(chatId: string): Promise<DocsResult<DocComment[]>>;
  /** These write, once. All of the project's comments come back. */
  put(chatId: string, doc: Doc, text: string, quote: string): Promise<DocsResult<DocComment[]>>;
  edit(chatId: string, id: string, text: string): Promise<DocsResult<DocComment[]>>;
  drop(chatId: string, id: string): Promise<DocsResult<DocComment[]>>;
}

/** `docs`: a request to a docs route, and not one that only tells where the docs would come from. */
export function createDocsClient(link: NodeLink, nodeId: string, may: (docs: boolean) => boolean): DocsClient {
  async function ask<T>(method: Method, path: string, body: unknown, write: boolean, take: (b: Record<string, unknown>) => T | null): Promise<DocsResult<T>> {
    if (!may(path.startsWith("/node/api/chat/doc"))) return stop("left");
    let got;
    try {
      got = await link.request({ nodeId, method, path, ...(body === undefined ? {} : { body }) });
    } catch (e) {
      return no(problemOf(e, write));
    }
    if (got.status !== 200) return no(refusal(got.status, got.body, write));
    const value = isObject(got.body) ? take(got.body) : null;
    return value === null ? no({ kind: write ? "uncertain" : "desktop", message: "an answer this app can't read" }) : { ok: true, value };
  }
  const docs = <T,>(sub: string, chatId: string, body: object, write: boolean, take: (b: Record<string, unknown>) => T | null): Promise<DocsResult<T>> =>
    isChatId(chatId) ? ask("POST", `/node/api/chat/${sub}`, { session_id: chatId, ...body }, write, take) : Promise.resolve(no({ kind: "invalid", message: "not a chat id" }));
  const change = (chatId: string, body: object) => docs("doc-comments", chatId, body, true, commentsOf);
  const unclear = (message: string) => no({ kind: "source", why: "unclear", message });

  async function look(chatId: string): Promise<DocsResult<Source>> {
    if (!isChatId(chatId)) return no({ kind: "invalid", message: "not a chat id" });
    const [info, page] = await Promise.all([
      ask("GET", "/node/info", undefined, false, (b) => (typeof b.id === "string" && typeof b.level === "string" ? { id: b.id, level: b.level, name: line(b.name, 80) } : null)),
      ask("GET", `/node/api/sessions/${chatId}?tail=1`, undefined, false, (b) => (isObject(b.session) && b.session.id === chatId ? b.session : null)),
    ]);
    if (!info.ok) return info;
    if (info.value.id !== nodeId) return no({ kind: "wrong_machine", message: "another desktop answered" });
    if (info.value.level !== "admin") return no({ kind: "access", message: info.value.level });
    if (!page.ok) return page;
    const s = page.value, project = typeof s.project === "string" ? s.project : "", cwd = typeof s.cwd === "string" ? s.cwd : "";
    // The documents are on the machine the chat runs on, and one desktop doesn't pass a phone on to the next.
    if (typeof s.origin === "string" && s.origin.startsWith("mirror:")) return no({ kind: "source", why: "elsewhere", message: "a copy of another machine's chat" });
    if (runsAway(s.node)) return no({ kind: "source", why: "elsewhere", message: "its turns run on another machine" });
    if (!project || !cwd) return unclear("the chat has no project folder");
    let query: string;
    try { query = encodeURIComponent(project); } catch { return unclear("the project's name can't be sent"); }
    const trees = await ask("GET", `/node/api/git/worktrees?project=${query}`, undefined, false, (b) => (Array.isArray(b.worktrees) && b.worktrees.every(isTree) ? b.worktrees : null));
    if (!trees.ok) return trees.problem.kind === "invalid" ? unclear("the desktop doesn't know the project's folder") : trees;
    const main = trees.value.find((t) => t.is_main);
    if (!main) return unclear("the project has no Git, or Git didn't answer");
    if (!main.head) return unclear("its repository has no main checkout with files in it");
    // A project can be a folder inside a repository. Its checkouts then hold it at the same place.
    const base = main.rel && main.path.endsWith(main.rel) ? main.path.slice(0, -main.rel.length) : null, own = base === null ? "" : `${base}${project}`;
    const inside = own.startsWith(`${main.path}/`) ? own.slice(main.path.length) : "";
    const at = trees.value.find((t) => cwd === t.path || (inside && cwd === t.path + inside));
    if (!at) return unclear("the chat's folder isn't one of the project's checkouts");
    if (main.path !== plain(main.path) || at.path !== plain(at.path)) return unclear("the folder's name can't be shown as it is");
    const branch = (t: Tree) => (t.detached || !t.branch ? null : line(t.branch, 200));
    return { ok: true, value: { nodeId, desktop: info.value.name || "that desktop", chatId, chat: line(s.title, 120) || "New chat", project, folder: main.path, branch: branch(main), chatFolder: at.path, chatBranch: branch(at), apart: at !== main } };
  }

  return {
    look,
    async within(want, act) {
      const off = async () => {
        const now = await look(want.chatId);
        return !now.ok ? now : sameSource(now.value, want) && now.value.apart === want.apart ? null : no({ kind: "source", why: "moved", message: `${now.value.folder}, on ${now.value.branch ?? "no branch"}` });
      };
      const before = await off();
      if (before) return before;
      const got = await act();
      return got.ok ? await off() ?? got : got;
    },
    list: (chatId) => docs("docs", chatId, {}, false, listedOf),
    read: (chatId, doc) => docs("doc-read", chatId, doc.page ? { id: doc.page.id } : { path: doc.path }, false, (b) => (typeof b.text === "string" ? b.text : null)),
    comments: (chatId) => docs("doc-comments", chatId, {}, false, commentsOf),
    put: (chatId, doc, text, quote) => change(chatId, { put: { ...(doc.page ? { page: doc.page.id } : { path: doc.path }), text, quote } }),
    edit: (chatId, id, text) => change(chatId, { edit: { id, text } }),
    drop: (chatId, id) => change(chatId, { drop: id }),
  };
}

/** In a chat's page `node` is stored JSON text, whose `id` is "" for a chat that came back. */
function runsAway(node: unknown): boolean {
  if (!node) return false;
  if (typeof node !== "string") return true;
  try { const n: unknown = JSON.parse(node); return !isObject(n) || n.id !== ""; } catch { return true; }
}
