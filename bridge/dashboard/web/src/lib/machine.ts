/** The open chat's machine: where the right sidebar's files, git, branches and the chat's
 *  own docs, designs and views come from when the chat lives on, or runs on, another
 *  machine (a paired node, bridge/node_run.py, bridge/node_mirror.py).
 *
 *  Two ways a request names that machine, both rewritten here into the node proxy
 *  (/local/nodes/<id>/api/<route>, bridge/node_api.py), one choke point for every caller
 *  (api.ts `req`, which every read and write goes through):
 *  - A project key "@<node>/<path there>" (lib/nodes remoteKey). App hands the right
 *    sidebar that key for a chat on a node, so FILES, GIT, BRANCH, a file tab and the
 *    composer's completions ask that machine, with its own path, and nothing at their
 *    call sites changes: their cache keys carry the machine too, so two machines' copies
 *    of a project never share an answer.
 *  - A chat id registered here (`setChatRoute`) for the routes keyed by a chat (DOCS,
 *    DESIGN, VIEWS, WORK, COUNCIL, the SESSION meter, its Claude subagents (the agents
 *    pill, an agent's pane: Claude's files for them are on the machine the turns ran on), which file names in its messages are
 *    files, the pictures they name, and a picture pasted or attached into the message
 *    text, which is kept in that machine's project, where the turn reads it): its id
 *    there takes its place. Another
 *    machine's chat listed here has the same id there; a chat of this machine's that runs
 *    on a node has its own session there (the brief's `node_session`).
 *
 *  Only the routes below go. The transcript, the session list, the composer's run and
 *  everything else about this machine stay here, whatever is open.
 *
 *  Not here, on purpose: terminals and dev-server logs. A terminal names its machine
 *  itself: TERMINALS asks that machine's list through the node proxy by its id, and its
 *  socket carries ?node=, which this bridge relays to the node port's /node/term
 *  (bridge/term_stream.py). A dev server's log is an event stream the node port never
 *  forwards (bridge/node_peer.py _NEVER). The file window's terminal drawer stays this
 *  machine's, and says so for a project on another machine (isRemoteProject). */

import { splitRemoteKey } from "./nodes.ts";

/** Routes about a project, by its `project` parameter (query or body). */
const PROJECT_ROUTE = /^\/local\/(files|git|github|complete|commands|skills|project\/settings)(\/|$)/;
/** Routes about a chat, by its id: in the path, or as `session` / `session_id`. */
const CHAT_ROUTE = /^\/local\/(agents(\/activity)?|chat\/(docs|doc-comments|doc-read|design-boards|views|design-url|design-delete|design|design-critique|design-comments|design-version|design-references?|browser|file-refs)|chat-images\/(file|upload)|saved-views(\/delete)?|worklist(\/.*)?|flow|council\/[^/?]+|sessions\/[^/?]+\/meter)$/;

const chats = new Map<string, { node: string; id: string }>();

/** Designs on another machine whose chat no list here has (a Butler's old task there), by
 *  "<chat> <board>": the Butler's board says where they are when you open one. Kept by this
 *  browser, since the design's tab is. A chat a list does have is setChatRoute's alone. */
const boards = new Map<string, { node: string; id: string }>();
const BOARDS = "design-machines", BOARDS_MAX = 50;
const keepBoards = () => { try { localStorage.setItem(BOARDS, JSON.stringify([...boards].slice(-BOARDS_MAX))); } catch { /* this window only */ } };
try {
  for (const [k, v] of JSON.parse(localStorage.getItem(BOARDS) ?? "[]") as [string, { node: string; id: string }][])
    if (typeof k === "string" && typeof v?.node === "string" && typeof v.id === "string") boards.set(k, v);
} catch { /* none kept, or no storage */ }
export function setBoardRoute(local: string, board: string, node?: string, id?: string): void {
  if (!node || !id || chats.has(local)) return;
  boards.set(`${local} ${board}`, { node, id });
  keepBoards();
}

/** A chat whose turns run on `node`, where it is `id` (null: back on this machine). */
export function setChatRoute(local: string, node: string | null, id?: string | null): void {
  for (const k of [...boards.keys()]) if (k.startsWith(`${local} `)) { boards.delete(k); keepBoards(); }
  if (node && id) chats.set(local, { node, id });
  else chats.delete(local);
}

/** The paired machine a chat's files are on, or null for this machine's. */
export const chatMachine = (local: string | null | undefined): string | null => (local && chats.get(local)?.node) || null;

/** The paired machine a design is on, or null for this one. */
export const boardMachine = (local: string | null | undefined, board: string): string | null =>
  chatMachine(local) ?? ((local && boards.get(`${local} ${board}`)?.node) || null);

/** Is `project` a key for a project on another machine? */
export const isRemoteProject = (project: string | null | undefined): boolean => !!project && project.startsWith("@");

/** The path a remote key names there. "@n/~" and "@n/~/x" are a node's labels for its home
 *  and the folders under it (outside its projects root), not paths under it. */
function relOf(key: string): { node: string; rel: string } | null {
  const r = splitRemoteKey(key);
  if (!r) return null;
  return { node: r.node, rel: r.rel.startsWith("/~") ? r.rel.slice(1) : r.rel };
}

type Body = Record<string, unknown>;
const isBody = (b: unknown): b is Body => !!b && typeof b === "object" && !Array.isArray(b);

/** Where a request for `path` (with `body`) goes: unchanged, or through the node proxy with
 *  that machine's own path or chat id in place of this machine's key. */
export function routeFor(path: string, body?: unknown): { path: string; body?: unknown } {
  if (!path.startsWith("/local/") || path.startsWith("/local/nodes/")) return { path, body };
  const qi = path.indexOf("?");
  const bare = qi < 0 ? path : path.slice(0, qi);
  const q = new URLSearchParams(qi < 0 ? "" : path.slice(qi + 1));
  const to = (node: string, sub: string, nb: unknown) => {
    const qs = q.toString();
    return { path: `/local/nodes/${encodeURIComponent(node)}/api/${sub.slice("/local/".length)}${qs ? `?${qs}` : ""}`, body: nb };
  };
  // The project's key, swapped for its path there: in the query, or the body's `project`.
  const swapProject = (node: string, nb: unknown): unknown => {
    const qp = q.get("project");
    const r = qp ? relOf(qp) : null;
    if (r && r.node === node) q.set("project", r.rel);
    if (isBody(nb) && typeof nb.project === "string") {
      const b = relOf(nb.project);
      if (b && b.node === node) return { ...nb, project: b.rel };
    }
    return nb;
  };

  if (PROJECT_ROUTE.test(bare)) {
    const key = q.get("project") ?? (isBody(body) && typeof body.project === "string" ? body.project : null);
    const r = key ? relOf(key) : null;
    if (!r) return { path, body };
    return to(r.node, bare, swapProject(r.node, body));
  }

  if (CHAT_ROUTE.test(bare)) {
    // The chat's id: a path segment (sessions/<id>/meter, council/<id>), else a parameter.
    const seg = bare.match(/^\/local\/(?:sessions|council)\/([^/?]+)/);
    const id = seg ? decodeURIComponent(seg[1])
      : q.get("session") ?? (isBody(body) ? String(body.session_id ?? body.session ?? "") : "");
    const c = !id ? undefined : chats.get(id)
      ?? (bare.startsWith("/local/chat/design") && isBody(body) ? boards.get(`${id} ${String(body.board ?? "")}`) : undefined);
    if (!c || id === "settings") return { path, body };
    let sub = bare;
    if (seg) sub = bare.replace(seg[1], encodeURIComponent(c.id));
    if (q.get("session") === id) q.set("session", c.id);
    let nb: unknown = body;
    if (isBody(nb)) {
      if (nb.session_id === id) nb = { ...nb, session_id: c.id };
      if (isBody(nb) && nb.session === id) nb = { ...nb, session: c.id };
    }
    return to(c.node, sub, swapProject(c.node, nb));
  }
  return { path, body };
}
