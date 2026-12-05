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
 * key (project_docs._doc_key: path:<path> or page:<id>). Pure, for
 * itemtabs.check.ts. */

export type FileItem = { kind: "file"; project: string; branch?: string; path: string };
export type DocItem = { kind: "doc"; session: string; key: string; name?: string };
export type Item = FileItem | DocItem;

const PREFIX = { file: "file:", doc: "doc:" } as const;

export function itemId(it: Item): string {
  return it.kind === "file"
    ? PREFIX.file + JSON.stringify([it.project, it.branch ?? "", it.path])
    : PREFIX.doc + JSON.stringify([it.session, it.key]);
}

export const isItem = (id: string | null | undefined): boolean => !!id && (id.startsWith(PREFIX.file) || id.startsWith(PREFIX.doc));

export function itemOf(id: string): Item | null {
  try {
    if (id.startsWith(PREFIX.file)) {
      const [project, branch, path] = JSON.parse(id.slice(PREFIX.file.length)) as string[];
      return typeof project === "string" && typeof path === "string" && path ? { kind: "file", project, branch: branch || undefined, path } : null;
    }
    if (id.startsWith(PREFIX.doc)) {
      const [session, key] = JSON.parse(id.slice(PREFIX.doc.length)) as string[];
      return typeof session === "string" && typeof key === "string" && key ? { kind: "doc", session, key } : null;
    }
  } catch { /* not ours */ }
  return null;
}

/** What a file tab says: its name, then its folder (or the project when it sits at the top). */
export function fileLabel(it: FileItem): { name: string; sub: string } {
  const i = it.path.lastIndexOf("/");
  const name = i < 0 ? it.path : it.path.slice(i + 1);
  const folder = i < 0 ? "" : it.path.slice(0, i);
  const proj = it.project.replace(/^\/+/, "").split("/").pop() || it.project;
  return { name, sub: folder ? `${folder} · ${proj}` : proj };
}
