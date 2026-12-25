/* A desktop's answers as the sidebar's records. Pure, so desktops.check.ts runs it under Node.

   Nothing is guessed. A chat whose state this phone may not see has no lane, and the sidebar says
   "State not known". Workspaces: no route in contract/ gives a desktop's workspaces, so everything
   of one desktop lists under its "Default"; the picks are already kept per desktop. */
import type { Problem, Projects } from "../../../shared/node/index.ts";
import type { ListedChat } from "../../../shared/sessions/index.ts";
import type { Chat, Project } from "../sidebar/types";

export const WORKSPACE = "default";

/** The projects you see there. A hidden one is left out, as its chats are. */
export const projectsOf = (machine: string, p: Projects): Project[] =>
  p.projects.filter((id) => !p.hidden.includes(id))
    .map((id) => ({ machine, workspace: WORKSPACE, id, name: p.names[id] || id.split("/").filter(Boolean).pop() || id }));

/** `paired`: a copy of another desktop's chat is left out when that desktop lists it here itself. */
export const chatsOf = (list: ListedChat[], hidden: readonly string[], paired: readonly string[]): Chat[] =>
  list.filter((c) => !hidden.includes(c.project) && !(c.copyOf && paired.includes(c.copyOf))).map((c) => ({
    machine: c.nodeId, id: c.id, workspace: WORKSPACE, project: c.project, at: c.at,
    title: c.unsure ? `May not have been sent: ${c.title}` : c.title,
    ...(c.branch ? { branch: c.branch } : {}), ...(c.lane && !c.unsure ? { lane: c.lane } : {}),
  }));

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
