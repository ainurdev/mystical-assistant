/* Tabs that aren't sessions: a file or a document opened from the rail (FILES,
 * DOCS) sits in the Main area's Tab strip beside the sessions, one tab each
 * (ADR 0008's strip; bridge/tabs.py keeps them like any tab).
 *
 * A tab is still `{session, pinned}`: an item's `session` is its id, a prefix
 * and the item as JSON, so every strip rule in lib/maintabs (where a tab
 * opens, which one comes forward, pin, drag, bulk close) works on it
 * unchanged, and the bridge only has to know not to prune it as a missing
 * session. Which item a window shows is that window's own, as with sessions.
 *
 * A file is its project, branch and path; a document is the chat its Docs tab
 * read it through (the bridge resolves the project from that chat) and its
 * key (project_docs._doc_key: path:<path> or page:<id>). A review report
 * (GIT ▸ Review's Full report) is only its chat: the run is the chat's. Pure,
 * for itemtabs.check.ts. */

export type FileItem = { kind: "file"; project: string; branch?: string; path: string };
/** An inspected file belongs to the checkout or ref that was on screen when opened.
 *  Never resolve it as an editable file in the current session's project. */
export type InspectItem = { kind: "inspect"; session: string; task?: string; path: string; sha?: string } & (
  | { tree: string; expected: string; ref?: never }
  | { ref: string; tree?: never; expected?: never }
);
export type DocItem = { kind: "doc"; session: string; key: string; name?: string };
/** A commit from GIT's lists or graph, read in its own worktree (branch). */
export type CommitItem = { kind: "commit"; project: string; branch?: string; sha: string };
/** A design board (show_design) of a chat: DesignPane, in a tab of its own. */
export type DesignItem = { kind: "design"; session: string; board: string };
/** A chart, table or diagram (show_data), by the saved view that holds it (bridge/saved_views), or
 *  `seq:<n>` for one the chat drew and nobody saved, by the seq that names it in the chat. */
export type ViewItem = { kind: "view"; session: string; id: string };
/** A picture from the chat, by the address it loads from. */
export type ImageItem = { kind: "image"; src: string; name?: string };
/** A terminal (bridge/terminals.py) by its id, on this machine (node "") or a paired one.
 *  The tab is a view of it: closing the tab leaves the shell running; TERMINALS ends it. */
export type TermItem = { kind: "term"; node: string; id: string };
/** One of Claude's own sub-agents of a chat (AgentRunPane), by its roster key (lib/subagents
 *  rosterSections: the agent id, or "<run>::<agent>" for a workflow's). */
export type AgentItem = { kind: "agent"; session: string; agent: string };
/** A chat's review run in full (CouncilPanel): GIT ▸ Review's "Full report ↗". */
export type CouncilItem = { kind: "council"; session: string };
/** An automation (bridge/automations.py) in its editor, or "new" for the New tab (lib/autos keeps their drafts). */
export type AutoItem = { kind: "auto"; id: string };
export type Item = FileItem | InspectItem | DocItem | CommitItem | DesignItem | ViewItem | ImageItem | TermItem | AgentItem | CouncilItem | AutoItem;
export type ItemKind = Item["kind"];

// bridge/tabs.py ITEM_PREFIXES knows these too: a tab under any other prefix is pruned as a missing session.
const PREFIX = { file: "file:", inspect: "inspect:", doc: "doc:", commit: "commit:", design: "design:", view: "view:", image: "image:", term: "term:", agent: "agent:", council: "council:", auto: "auto:" } as const;
const KINDS = Object.keys(PREFIX) as ItemKind[];

const parts = (it: Item): string[] => {
  switch (it.kind) {
    case "file": return [it.project, it.branch ?? "", it.path];
    case "inspect": return [it.session, it.task ?? "", it.path, it.tree ?? "", it.expected ?? "", it.ref ?? "", it.sha ?? ""];
    case "doc": return [it.session, it.key];
    case "commit": return [it.project, it.branch ?? "", it.sha];
    case "design": return [it.session, it.board];
    case "view": return [it.session, it.id];
    case "image": return [it.src, it.name ?? ""];
    case "term": return [it.node, it.id];
    case "agent": return [it.session, it.agent];
    case "council": return [it.session];
    case "auto": return [it.id];
  }
};

export const itemId = (it: Item): string => PREFIX[it.kind] + JSON.stringify(parts(it));

const kindOf = (id: string | null | undefined): ItemKind | null => (id ? KINDS.find((k) => id.startsWith(PREFIX[k])) ?? null : null);
export const isItem = (id: string | null | undefined): boolean => kindOf(id) !== null;

const str = (v: unknown): v is string => typeof v === "string";

export function itemOf(id: string): Item | null {
  const kind = kindOf(id);
  if (!kind) return null;
  let a: unknown[];
  try { a = JSON.parse(id.slice(PREFIX[kind].length)) as unknown[]; } catch { return null; }
  if (!Array.isArray(a) || !a.every(str)) return null;
  const [x, y, z] = a as string[];
  switch (kind) {
    case "file": return x !== undefined && z ? { kind, project: x, branch: y || undefined, path: z } : null;
    case "inspect": {
      const [session, task, path, tree, expected, ref, sha] = a as string[];
      if (a.length !== 7 || !session || !path || (sha && !/^[0-9a-f]{7,40}$/.test(sha))) return null;
      const file = { kind, session, task: task || undefined, path, sha: sha || undefined } as const;
      if (tree && expected && !ref) return { ...file, tree, expected };
      return !tree && !expected && /^refs\/(heads|remotes)\/.+/.test(ref) ? { ...file, ref } : null;
    }
    case "doc": return x !== undefined && y ? { kind, session: x, key: y } : null;
    case "commit": return x !== undefined && z && /^[0-9a-f]{7,40}$/.test(z) ? { kind, project: x, branch: y || undefined, sha: z } : null;
    case "design": return x && y ? { kind, session: x, board: y } : null;
    case "view": return x && y ? { kind, session: x, id: y } : null;
    case "image": return x ? { kind, src: x, ...(y ? { name: y } : {}) } : null;
    // The ids bridge/terminals.py makes, on a node the dashboard's socket would take (server.py _terminal_ws).
    case "term": return x !== undefined && /^[0-9a-zA-Z]*$/.test(x) && y && /^[0-9a-f]{6,32}$/.test(y) ? { kind, node: x, id: y } : null;
    case "agent": return x && y ? { kind, session: x, agent: y } : null;
    case "council": return x ? { kind, session: x } : null;
    case "auto": return x && /^(?:new|[0-9a-f]{6,32})$/.test(x) ? { kind, id: x } : null;
  }
}

/** Anything in the window asks for an item tab with this event; App opens it. `label` is what
 *  the tab says (a commit's subject, a view's title), kept by this browser beside the id. */
export const OPEN_ITEM = "mystical:open-item";
export type OpenItem = { item: Item; label?: string };
export const openItemTab = (item: Item, label?: string) =>
  window.dispatchEvent(new CustomEvent<OpenItem>(OPEN_ITEM, { detail: { item, label } }));

/** What a file tab says: its name, then its folder (or the project when it sits at the top). */
export function fileLabel(it: FileItem | InspectItem): { name: string; sub: string } {
  const i = it.path.lastIndexOf("/");
  const name = i < 0 ? it.path : it.path.slice(i + 1);
  if (it.kind === "inspect") {
    const branch = it.ref !== undefined ? it.ref.replace(/^refs\/(heads|remotes)\//, "") : it.expected;
    return { name, sub: it.sha ? `${branch} · ${it.sha}` : branch };
  }
  const folder = i < 0 ? "" : it.path.slice(0, i);
  const proj = it.project.replace(/^\/+/, "").split("/").pop() || it.project;
  return { name, sub: folder ? `${folder} · ${proj}` : proj };
}
