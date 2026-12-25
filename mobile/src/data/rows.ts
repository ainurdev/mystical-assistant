/* A desktop's answers as the sidebar's records. Pure, so desktops.check.ts runs it under Node.

   Nothing is guessed. A chat whose state this phone may not see has no lane, and the sidebar says
   "State not known". Workspaces: no route in contract/ gives a desktop's workspaces, so everything
   of one desktop lists under its "Default"; the picks are already kept per desktop. */
import type { Desktop, Problem } from "../../../shared/node/index.ts";
import type { Chat as WireChat, Projects, Running } from "../../../shared/node/index.ts";
import type { Chat, Lane, Project } from "../sidebar/types";

/** A chat this phone started. Below "work" the desktop won't list or show it, so this is all there is. */
export interface OwnChat {
  id: string;
  project: string;
  title: string;
  at: number;
  /** Its newest turn that this phone started. */
  job?: string;
  /** Its first message went out and no answer came: the desktop may or may not have it. Kept, with
   *  its words, until a read settles it. Nothing sends it again. */
  unsure?: { prompt: string; key: string; keyed?: boolean };
}

export const WORKSPACE = "default";

/** The desktop's own words for a state (dashboard lib/lanes.ts SV). One it adds later is not known. */
const LANES: Record<string, Lane> = {
  working: "work", checking: "work", awaiting: "ask", asking: "ask", credits: "ask",
  waiting: "wait", parked: "parked", background: "watch", live: "idle", idle: "idle",
};
export const laneIn = (running: Running, chatId: string): Lane | undefined => {
  const s = running.status[chatId];
  return s ? LANES[s.state] : "idle";
};

/** The projects you see there. A hidden one is left out, as its chats are. */
export const projectsOf = (machine: string, p: Projects): Project[] =>
  p.projects.filter((id) => !p.hidden.includes(id))
    .map((id) => ({ machine, workspace: WORKSPACE, id, name: p.names[id] || id.split("/").filter(Boolean).pop() || id }));

const UNSURE = "May not have been sent: ";
export const ownRow = (machine: string, o: OwnChat, lane?: Lane): Chat => ({
  machine, id: o.id, workspace: WORKSPACE, project: o.project, title: o.unsure ? UNSURE + o.title : o.title, at: o.at,
  ...(lane && !o.unsure ? { lane } : {}),
});

/** A copy of a third desktop's chat lists on that desktop once it is paired, not here as well. */
const copied = (c: WireChat) => !!c.mirror || !!c.origin?.startsWith("mirror:");

export function chatsOf(machine: string, list: WireChat[], hidden: string[], own: OwnChat[], lane: (id: string) => Lane | undefined): Chat[] {
  const mine = new Map(own.map((o) => [o.id, o]));
  const rows = list.filter((c) => !c.archived && !copied(c) && !hidden.includes(c.project)).map((c): Chat => {
    const o = mine.get(c.id), l = lane(c.id);
    mine.delete(c.id);
    if (o?.unsure) return ownRow(machine, o);
    return { machine, id: c.id, workspace: WORKSPACE, project: c.project, title: c.title || o?.title || "Untitled chat", at: c.asked ?? c.updated,
      ...(c.branch ? { branch: c.branch } : {}), ...(l ? { lane: l } : {}) };
  });
  // Not in the desktop's list yet, and nobody else would mention it.
  return [...rows, ...[...mine.values()].filter((o) => o.unsure).map((o) => ownRow(machine, o))];
}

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

/** A problem in a sentence, for a read or a write that was not done. */
export function sentence(p: Problem, name: string): string {
  switch (p.kind) {
    case "unreachable": return `Can't reach ${name}.`;
    case "uncertain": return `${name} didn't confirm it.`;
    case "access": return `This phone's access on ${name} doesn't include that.`;
    case "not_found": return `${name} doesn't have it, or doesn't show it to this phone.`;
    case "conflict": return `${name} is busy with that chat.`;
    case "wrong_machine": case "address": case "refused": case "not_paired": {
      const t = troubleOf(p);
      return t.state === "removed" ? `${name} removed this phone.` : `Can't use ${name}: ${t.trouble!.charAt(0).toLowerCase()}${t.trouble!.slice(1)}.`;
    }
    default: return `${name} couldn't do it: ${p.message}`;
  }
}

export const listsOf = (d: Desktop): "all" | "own" => (d.rights.readChats ? "all" : "own");
