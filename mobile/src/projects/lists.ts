/* What a desktop's projects and workspaces are to the sidebar (sidebar/types.ts). Type imports only, so node can run the check beside it. */
import { projectRights, workspaceOf, type ProjectList, type Workspaces } from "../../../shared/projects/index.ts";
import type { Level } from "../../../shared/node/index.ts";
import type { Machine, Project } from "../sidebar";

/** `set` null: this phone may not read the workspaces (below admin), or hasn't yet. Everything then lists in Default. */
export function sidebarProjects(list: ProjectList, set: Workspaces | null): Project[] {
  const mine = set?.nodeId === list.nodeId ? set.raw : null;
  return list.projects.flatMap((p) => {
    const workspace = mine ? workspaceOf(mine, p.key) : "default";
    return p.hidden || workspace === null ? [] : [{ machine: list.nodeId, workspace, id: p.key, name: p.name, ...(p.color ? { color: p.color } : {}), ...(p.kind === "chat" ? { talk: true as const } : {}) }];
  });
}
/** `workspace` is where the desktop opens. The phone's own pick stays in SidebarPrefs and is never sent. */
export function sidebarMachine(level: Level, set: Workspaces | null): Pick<Machine, "canWorktree" | "workspaces" | "workspace"> {
  return { canWorktree: projectRights(level).worktrees, workspaces: set?.workspaces.map(({ id, name }) => ({ id, name })) ?? [], ...(set ? { workspace: set.opensOn } : {}) };
}
