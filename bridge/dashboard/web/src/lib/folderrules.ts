// Folder rules (bridge/workspaces.py `folders`): a repo outside your projects root is
// a project like any other (lib/outside), labelled with its ~-collapsed path. A rule
// names a folder and a workspace, so every repo under ~/Work goes to Work and every one
// under ~/Personal to Personal, including repos added later, without dragging each one.
// A project you drag to a workspace stays there whatever the rules say; the deepest
// matching rule wins, so a rule to DEFAULT carves a subfolder back out of a broader one.
// The bridge decides now (bridge/workspaces.resolve) and every session carries its
// answer; this matching is what an older bridge, which sends none, still gets.
// Pure, for lib/workspaces, the sidebar and its check.
//
// shortcut: rules match keys under your home ("~/...") only. A project in your projects
// root is keyed "/name" and one outside your home by its absolute path, and the two
// can't be told apart by key alone; extend this if a repo outside ~ ever needs a rule.

export const DEFAULT_WS = "default";
/** A rule's target for a folder that lists nowhere (bridge/workspaces.HIDDEN). */
export const HIDDEN_WS = "hidden";

export type FolderRule = { path: string; ws: string };
type RuleSet = { assign: Record<string, string>; folders?: FolderRule[]; projects?: Record<string, string> };

/** The workspace the deepest rule over `path` names, or null where none covers it. */
export function folderWorkspace(set: RuleSet | null, path: string): string | null {
  if (!path.startsWith("~/")) return null;
  let best: FolderRule | null = null;
  for (const r of set?.folders ?? []) {
    if ((path === r.path || path.startsWith(`${r.path}/`)) && (!best || r.path.length > best.path.length)) best = r;
  }
  return best?.ws ?? null;
}

/** The workspace a sidebar group (a project rel, or a group the sidebar makes) lists
 *  in: the bridge's answer for it (the listing's `projects`), else where you put it,
 *  else where its folder's rule says, else DEFAULT. */
export const groupWorkspace = (set: RuleSet | null, key: string): string =>
  set?.projects?.[key] ?? set?.assign[key] ?? folderWorkspace(set, key) ?? DEFAULT_WS;

/** The workspace a session lists in: the one the bridge sent with it, else its group's. */
export const sessionWorkspace = (set: RuleSet | null, s: { workspace?: string | null; project?: string }, key: string): string =>
  s.workspace || groupWorkspace(set, key);
