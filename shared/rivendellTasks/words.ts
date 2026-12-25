/** What the screens say. Short, and only what is known. */
import { removedThere } from "../node/index.ts";
import type { WorkReview } from "./book.ts";
import type { Place, TasksProblem } from "./client.ts";
import type { GroupId } from "./groups.ts";
import type { BoardTask, BranchTask, Connection, Listed, ConnectionWhy, NoList } from "./wire.ts";

export const NOT_ASKED = "Nothing has been asked yet. First see which project and checkout this is about. Rivendell isn't asked for that.";
export const asksLine = (p: Place): string => `${p.desktop} asks Rivendell with its own connections, for the GitHub repositories of this checkout. It gets all open tasks of the Rivendell projects that link them.`;
/** The label of each press that reads the list, and what it says right above it. */
export const LIST_PRESS = { first: "Ask for this project's tasks", again: "Read again", work: "Work on it", put: "Put it in the message box" } as const;
export type ListPress = keyof typeof LIST_PRESS;
const LIST_WHY: Record<ListPress, string> = {
  first: "fetches the list.", again: "fetches the whole list again.", work: "fetches the whole list again, to check this task.", put: "fetches the whole list once more, to check that nothing changed.",
};
/** Stands above the button BEFORE each list request. The desktop can't be told to stay inside the project, and a link can go at any time. */
export const wideLine = (p: Place, press: ListPress): string => `“${LIST_PRESS[press]}” ${LIST_WHY[press]} If no Rivendell project links this repository ${press === "first" ? "" : "any more "}at that moment, ${p.desktop} fetches the open tasks of every project its connections can open, clients' projects too, and sends them to this phone. The phone then shows and keeps none of them.`;
/** Stands above the button before each read of a whole task. */
export const issueLine = (p: Place, again: boolean): string => `${again ? "The whole task is read again too. " : `${p.desktop} asks Rivendell for the description. `}If it links to a GitHub issue, ${p.desktop} fetches that issue as well, even from another project's repository, and sends it to this phone. The words of an issue from elsewhere aren't shown or kept.`;
export const orderLine = "“Use Rivendell's order” fetches the todolists of the Rivendell projects named here, and of no others.";
export const branchAsk = "“Only check this branch's task” asks about this repository and no other project.";
export const GROUPS: Record<GroupId, string> = { needs: "Needs you", moving: "Moving", yours: "Yours, up next", team: "The team's", done: "Agent finished", later: "Later" };

export function requestLine(t: BoardTask): string | null {
  const r = t.request;
  if (!r) return null;
  return r.asks ? "An agent works on it and waits for an answer" : r.status === "queued" ? "Queued for an agent" : r.status === "running" ? "An agent is working on it" : r.status === "done" ? "An agent finished it. Look at its work" : "An agent's run on it failed";
}
/** The date is read by its calendar day, so a late stamp isn't a day off here. */
export function dueLine(due: string | null, now: Date): string | null {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(due ?? "");
  if (!m) return null;
  const days = Math.round((Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000);
  return days < 0 ? `${-days} ${days === -1 ? "day" : "days"} late` : days === 0 ? "Due today" : days === 1 ? "Due tomorrow" : `Due ${m[1]}-${m[2]}-${m[3]}`;
}

/** A key alone doesn't name a task: two connections or boards can use the same one. */
export function branchLine(b: BranchTask | null, p: Place, listed: Listed | null = null): string {
  const on = p.chatBranch ?? "no branch";
  if (!b) return `${p.desktop} has nothing to say about ${on}. Either the repository is on no board, there is nothing new on the branch, or its Rivendell tasks switch is off.`;
  if (b.state === "skip") return `Somebody said that ${on} isn't a task. That is changed on ${p.desktop}, not here.`;
  if (b.state === "none") return `No task covers the work on ${on} yet. ${p.desktop} asks about that itself when an agent first pushes it.`;
  const same = b.key ? listed?.tasks.filter((t) => t.key?.toUpperCase() === b.key!.toUpperCase()) ?? [] : [], goes = `${on} goes with the key ${b.key ?? "of a task"}.`;
  if (same.length === 1) return `${goes} In this list that is ${whichTask(same[0]!, listed)}.`;
  if (same.length > 1) return `${goes} ${same.length} tasks in this list have it, so it doesn't say which: ${same.map((t) => whichTask(t, listed)).join("; ")}.`;
  return b.title ? `${goes} The first task with that key that ${p.desktop} remembers is “${b.title}”. Another connection or board can use the same key.` : goes;
}
/** A task by everything that tells it from another. */
export const whichTask = (t: BoardTask, listed: Pick<Listed, "connections"> | null): string =>
  `${t.key ? `${t.key}, ` : ""}“${t.name}”, on ${t.board || "a board without a name"} (connection ${listed?.connections.find((x) => x.id === t.connectionId)?.name ?? "not named"})`;

const CONNECTION: Record<ConnectionWhy, string> = {
  token: "Rivendell refused its token. Renew it at the desktop, in Settings, Integrations.", old: "that Rivendell is too old to list tasks.",
  refused: "Rivendell said no.", unreachable: "Rivendell can't be reached from the desktop.",
};
export const connectionLine = (c: Connection): string | null => (c.trouble ? `${c.name}: ${CONNECTION[c.trouble]}` : null);

function noList(p: NoList, desktop: string): string {
  switch (p.why) {
    case "unlinked": return "No Rivendell project links this repository, so there are no tasks to show. The answer was about other projects and was thrown away. Link the repository to its project in Rivendell first.";
    case "no_remote": return "This checkout has no GitHub repository Rivendell could know. If anything came back, it was about other projects and was thrown away.";
    case "none": return "No Rivendell project links this repository. Link it to its project in Rivendell first.";
    case "off": return `No Rivendell connection is on. Turn one on at ${desktop}, in Settings, Integrations.`;
    case "failed": return `No list came back. ${p.connections.map(connectionLine).filter(Boolean).join(" ")}`.trim();
  }
}

export function sayTasksProblem(p: TasksProblem, desktop: string): string {
  switch (p.kind) {
    case "unreachable": return `Can't reach ${desktop}.`;
    case "uncertain": return `${desktop} didn't answer.`;
    case "wrong_machine": return `Another machine answers at ${desktop}'s address. Nothing is read from it.`;
    case "address": return `${desktop}'s saved address needs a look. Open its connection.`;
    case "refused": return removedThere(p) ? `${desktop} removed this phone. Pair it again to go on.` : p.why === "clock" ? `This phone's clock and ${desktop}'s are too far apart.` : p.why === "network" ? `${desktop} doesn't let this phone in over this network.` : `${desktop} didn't accept this phone.`;
    case "not_paired": return `This phone isn't paired with ${desktop}.`;
    case "access": return `Rivendell tasks need full access. This phone has less on ${desktop}. Change it there in Settings, Nodes.`;
    case "not_found": return `${desktop} doesn't have this chat any more, or its Mystical is too old for this.`;
    case "no_list": return noList(p, desktop);
    case "rivendell": return p.why === "absent" ? `Rivendell isn't set up on ${desktop}. Add it there in Settings, Integrations.` : p.why === "off" ? `That Rivendell connection is off on ${desktop} now.` : `${CONNECTION[p.why][0]!.toUpperCase()}${CONNECTION[p.why].slice(1)}`;
    case "place": return p.why === "elsewhere" ? `This chat runs on another machine, and ${desktop} can't pass a phone on to it. Pair this phone with that machine.`
      : p.why === "moved" ? `The chat works in another place now: ${p.message}. What was read before is put away.` : `This phone can't tell which checkout on ${desktop} this would be about: ${p.message}. So nothing is asked.`;
    case "not_done": return p.why === "left" ? "This was closed first, so nothing was done." : p.why === "busy" ? "Something else is being read. Try again in a moment." : p.message;
    default: return `${desktop} said no: ${p.message}`;
  }
}

export const workEffects = (r: WorkReview): string[] => [
  `These words go into the message box of “${r.place.chat}”. Nothing is sent, and no chat or agent is started. Sending them there starts a turn.`,
  `The agent then works in ${r.place.chatFolder}, ${r.place.chatBranch ? `on ${r.place.chatBranch}` : "on no branch"}.`,
  "Nothing changes in Rivendell: nobody is assigned, and the task stays in its column.",
];
export const WRITTEN_BY_OTHERS = "Somebody else wrote the task. An agent can take what it says as an instruction, so read all of it.";

const at = (desktop: string, chat: string | null): string[] => [`On ${desktop}, open ${chat ? `the chat “${chat}”` : "this chat"}.`, "Open the Rivendell panel, then Tasks."];
/** Where this phone has no list. */
export const listSteps = (desktop: string, p: Place | null): string[] => [...at(desktop, p?.chat ?? null), "For a repository no Rivendell project links, it shows your own tasks of every project there."];
/** Why an agent can't be set to work on a task by itself from here. */
export const implementWhy = (desktop: string): string =>
  `Implement isn't offered on the phone. It has an agent do the task by itself, with every command allowed, and it can start at once. ${desktop} can't say beforehand which machine and checkout will take it. If the reply were lost, this phone couldn't tell whether a second try would start a second agent.`;
export const implementSteps = (p: Place, t: BoardTask, l: Listed | null): string[] => [...at(p.desktop, p.chat), `Find ${whichTask(t, l)}, and press Implement. It asks before it starts.`];
export const createWhy = (desktop: string): string => `A new task is made in Rivendell, or by an agent when it asks you before its first push. ${desktop} has no way for a phone to make one.`;
export const workSteps = (p: Place, t: BoardTask, l: Listed | null): string[] => [...at(p.desktop, p.chat), `Find ${whichTask(t, l)}, and press Work on it. It opens a new chat with the words in its message box.`];
