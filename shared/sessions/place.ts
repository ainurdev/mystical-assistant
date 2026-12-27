/** Where the next message of an open chat runs, for the line above the message box, and why it can't go. See shared/node/target.ts. */
import type { SendWhere, UnsentWhy } from "../node/index.ts";

export type Place =
  | { state: "asking" }
  /** `key` is new with every other place, and goes back with the tap: ChatSession.send. */
  | { state: "known"; key: string; where: SendWhere; busy: boolean }
  /** Nothing can be sent. Another tap on Send only asks again. */
  | { state: "refused"; words: string };

/** The desktop may have written the message down before it looked once more, and its no doesn't say which. */
export const NOT_STARTED = "The agent didn't start, but the message can show in the chat with an error.";
/** This phone's own no, or one to the message's form: nothing of it was written down there. */
const BEFORE: ReadonlySet<UnsentWhy> = new Set<UnsentWhy>(["outdated", "unchecked", "moved", "branch", "not_plain", "bad_target", "bad_condition"]);
/** How a refused send begins, in place of "Nothing was sent.". `early`: what to say when that is sure. */
export const sayRefused = (why: UnsentWhy, early = "Nothing was sent."): string => (BEFORE.has(why) ? early : NOT_STARTED);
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
    case "settings_changed": return `This chat's profile or Git level was changed on ${desktop}, and isn't in force yet on the machine it runs on. Send its next message from ${desktop}.`;
    case "not_started": case "stopped": return "The turn didn't start.";
    case "unverified": return `${desktop} can't say for sure where this chat runs.`;
    case "turn_changed": return "Something else happened in this chat since you looked.";
    case "run_changed": return `This chat's mode, model, profile, login or tools changed since you looked, or Mystical was restarted on ${desktop}.`;
    case "page_changed": return "The design, or a page of it, changed since you looked.";
    case "elsewhere": return `This chat runs on another machine, which can't check what you reviewed. Do it on ${desktop}.`;
    case "unverifiable": return `${desktop} can't check everything you reviewed here: this chat's agent, its login, where it was started or a page at an address rules that out. Do it on ${desktop}.`;
    case "unchecked": return `${desktop} can't check yet that what you reviewed is still so when it starts. Do it on ${desktop}.`;
    default: return `${desktop} didn't take it.`;
  }
}

/** A message passed on to another machine: that one can't ask whether this phone may still send, so it starts nothing by itself for it. */
export const WAITS = "When a check it waits for ends, it may need a message from you to go on.";
const COMMIT = /^[0-9a-f]{40,64}$/;
export function sayPlace(p: Place, desktop: string): string {
  if (p.state === "asking") return `Asking ${desktop} where this chat runs…`;
  if (p.state === "refused") return p.words;
  const { machine, project, folder, branch, butler } = p.where;
  return `${butler ? "This Butler runs" : "Runs"} on ${machine.name}, in ${folder === null && !project.startsWith("/") ? `a folder named ${project} outside its projects` : project}${!branch ? "" : COMMIT.test(branch) ? ` at commit ${branch.slice(0, 7)}` : ` on ${branch}`}. ${folder === null ? "Its folder isn't shown to this phone." : `Folder: ${folder}`}${p.busy ? `${folder === null ? "" : "."} It is at work there, so it may not take a message yet.` : ""}${butler && !machine.here ? `${folder === null || p.busy ? "" : "."} ${WAITS}` : ""}`;
}
