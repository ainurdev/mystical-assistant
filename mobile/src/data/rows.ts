/* A desktop's answers as the sidebar's records. Pure, so desktops.check.ts runs it under Node.

   Nothing is guessed. A chat whose state this phone may not see has no lane, and the sidebar says
   "State not known". A row says which workspace it is in, but only at full access a desktop tells what
   its workspaces are called. Below that everything of it lists under "Default". */
import type { Problem } from "../../../shared/node/index.ts";
import type { ListedChat } from "../../../shared/sessions/index.ts";
import type { Chat, Project } from "../sidebar/types";

/** One desktop's chats. `gone`: projects hidden there, whose chats are left out too. `paired`: a copy of another desktop's chat is left out when that desktop
 *  lists it here itself. `named`: it tells what its workspaces are called. A task names its Butler only if that is one of these chats. */
export function chatsOf(list: readonly ListedChat[], projects: readonly Project[], gone: readonly string[], paired: readonly string[], named = false): Chat[] {
  // A workspace of that name is the desktop's word for hidden. A plugin's runs list under Plugins all the same, as there.
  const shown = list.filter((c) => !gone.includes(c.project) && !(c.workspace === "hidden" && !c.plugin) && !(c.copyOf && paired.includes(c.copyOf)));
  const butlers = new Map(shown.flatMap((c) => (c.butler && !c.copyOf ? [[c.id, c.butler.name]] : [])));
  const placeOf = (c: ListedChat) => (named && c.workspace && c.workspace !== "hidden" ? c.workspace : projects.find((p) => p.id === c.project)?.workspace ?? "default");
  return shown.map((c) => ({
    machine: c.nodeId, id: c.id, workspace: placeOf(c), project: c.project, at: c.at,
    title: c.unsure ? `May not have been sent: ${c.title}` : c.title,
    ...(c.branch ? { branch: c.branch } : {}), ...(c.task ? { task: { ...c.task, ...(butlers.has(c.task.butler) ? { of: butlers.get(c.task.butler)! } : {}) } } : {}), ...(c.butler ? { butler: c.butler } : {}), ...(c.ended ? { ended: c.ended } : {}), ...(c.plugin ? { plugin: c.plugin } : {}), ...(c.editor ? { editor: c.editor } : {}), ...(c.lane && !c.unsure ? { lane: c.lane } : {}),
  }));
}

/** The kinds that say something about the connection, and not about one chat or one call. */
const LINK = ["unreachable", "wrong_machine", "address", "refused", "not_paired"] as const;
export const aboutLink = (p: Problem): boolean => (LINK as readonly string[]).includes(p.kind);

/** What a desktop's connection is, when it isn't fine. No `trouble` means plain silence. */
export function troubleOf(p: Problem): { state: "offline" | "removed"; trouble?: string } {
  switch (p.kind) {
    case "wrong_machine": return { state: "offline", trouble: "Another machine answers at its address" };
    case "address": return { state: "offline", trouble: "Its address needs checking" };
    case "not_paired": return { state: "removed" };
    case "refused": return p.why === "unpaired" ? { state: "removed" }
      : { state: "offline", trouble: p.why === "network" ? "It doesn't let this phone in over this network"
        : p.why === "clock" ? "Its clock and this phone's are too far apart" : "It didn't accept this phone's signature" };
    default: return { state: "offline" };
  }
}
