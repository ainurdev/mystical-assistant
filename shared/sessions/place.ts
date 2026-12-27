/** Where the next message of an open chat runs, for the line above the message box, and why it can't go. See shared/node/target.ts. */
import type { SendWhere, UnsentWhy } from "../node/index.ts";

export type Place =
  | { state: "asking" }
  /** `key` is new with every other place, and goes back with the tap: ChatSession.send. */
  | { state: "known"; key: string; where: SendWhere; busy: boolean }
  /** Nothing can be sent. Another tap on Send only asks again. */
  | { state: "refused"; words: string };

/** `desktop`: the paired one. */
export function sayUnsent(why: UnsentWhy | undefined, desktop: string): string {
  switch (why) {
    case "target_changed": return "Where this chat runs has changed.";
    case "moved": case "branch": return "This chat moved since this phone last wrote in it. Agree to its new folder in the chat's Project tab first.";
    case "busy": return "This chat is at work there.";
    case "gone": return "This chat's folder is gone.";
    case "outside": return "This chat's folder is closed to Mystical now.";
    case "denied": return `This phone may not send in this chat on ${desktop} any more.`;
    case "no_chat": return "This chat isn't there any more.";
    case "copy": return "This is a copy of another machine's chat. Write to it on that machine.";
    case "read_only": return "This chat is read only.";
    case "one_hop": return "This chat runs on a third machine, further than a message from here may go.";
    case "unpaired": return `This chat runs on a machine that ${desktop} isn't paired with now.`;
    case "no_session_there": return `This chat hasn't worked on its machine yet. Send its first message there from ${desktop}.`;
    case "outdated": return `Update Mystical on ${desktop} to write in this chat from here. The version there can't promise where a message runs.`;
    case "unsupported": return `Update Mystical on the machine this chat runs on to write in it from here. The version there can't promise where a message runs.`;
    case "unreachable": return `The machine this chat runs on doesn't answer ${desktop}.`;
    case "not_butler": return "This chat is no Butler on the machine it runs on.";
    case "not_started": case "stopped": return "The turn didn't start.";
    case "unverified": return `${desktop} can't say for sure where this chat runs.`;
    default: return `${desktop} didn't take it.`;
  }
}

const COMMIT = /^[0-9a-f]{40,64}$/;
export function sayPlace(p: Place, desktop: string): string {
  if (p.state === "asking") return `Asking ${desktop} where this chat runs…`;
  if (p.state === "refused") return p.words;
  const { machine, project, folder, branch, butler } = p.where;
  return `${butler ? "This Butler runs" : "Runs"} on ${machine.name}, in ${project}${!branch ? "" : COMMIT.test(branch) ? ` at commit ${branch.slice(0, 7)}` : ` on ${branch}`}. Folder: ${folder}${p.busy ? ". It is at work there, so it may not take a message yet." : ""}`;
}
