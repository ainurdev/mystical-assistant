/** What a control's problem means to the person holding the phone. */
import { turnsOn } from "../../../shared/projects/index.ts";
import { receivedChat, type Chat, type ControlProblem, type QueueItem, type RowOp } from "../../../shared/node/index.ts";
import { sayProblem } from "../../../shared/sessions/index.ts";

/** A desktop's own words can name a folder there. The last part says enough, on a screen others may see. */
export const noPaths = (s: string): string => s.replace(/(?:[A-Za-z]:)?(?:[\\/][^\s\\/:"'<>|]+){2,}[\\/]?/g, (p) => p.split(/[\\/]/).filter(Boolean).at(-1) ?? "");
/** The name at the end of a path. */
export const baseName = (path: string): string => path.split(/[\\/]/).filter(Boolean).at(-1) ?? "file";

/** Beside every list of models. Setting one makes the desktop look it up, and its own list can be old. */
export const askingModels = (desktop: string): string => `When you choose a model, ${desktop} may ask Anthropic which ones there are now.`;
/** What another agent can be set to comes only together with keys and command lines, so it isn't read. */
export const noLists = (agent: string, desktop: string): string => `This app doesn't read what ${agent} can be set to, because ${desktop} tells that only together with parts of saved keys. Open this chat on ${desktop} to change its mode, model or effort. Nothing is changed from here.`;

export function sayControl(p: ControlProblem, desktop: string): string {
  if (p.kind === "unavailable") {
    return p.why === "desktop" ? `${desktop} doesn't have this. A newer Mystical there may.`
      : p.why === "experimental_off" ? `This is one of ${desktop}'s Experimental features, and they are off there. Turn them on in its Settings.`
        : "This version of the app can't do that yet.";
  }
  if (p.kind === "queue") {
    switch (p.why) {
      case "gone": return "It isn't waiting any more: it started or was removed.";
      case "changed": return "It was changed there since you opened it.";
      case "automatic": return "Mystical queued that one itself, so it can't be changed.";
      case "paused": return "The queue is paused, so nothing was sent.";
      case "busy": return "The running turn can't take a message now. It stays in the queue.";
      case "folder_queue": case "folder_gone": case "folder_moved": case "folder_branch": case "folder_outside": case "folder_returned": case "folder_unverified":
        return `${folderWords(p.why.slice(7))} Nothing was sent.`;
      case "stale": return `It has changed on ${desktop} since this phone last read it. Nothing was done. Look at it again.`;
      case "turn_running": case "turn_changed": return "A turn runs in this chat, so nothing was sent. It keeps its place and runs after it.";
      case "launched": return "It may have run already, so it isn't sent again. Look at the chat first.";
      case "remote_queue": return "This chat runs on another machine, and no prompt can wait for that one. Nothing was queued.";
      case "target_changed": return "Where that chat runs has changed. Nothing was sent. Look at where it runs now.";
      case "unsaved": return `${desktop} couldn't save the change.`;
      default: return noPaths(p.message);
    }
  }
  return noPaths(sayProblem(p, desktop));
}

/** Whether what this phone shows of that desktop's chat has to go: it may no longer see it. */
export const shutOut = (p: ControlProblem): boolean => p.kind === "access" || p.kind === "refused" || p.kind === "not_paired" || p.kind === "wrong_machine";

/** Turns that run on a third machine, copies of its chats, and a teammate's. This app doesn't touch their queue. */
export const elsewhere = (c: Pick<Chat, "node" | "mirror" | "origin">): boolean => !!receivedChat(c) || turnsOn(c, "") !== "here";   // a page's `node` is there for a chat that came back too

/** What a person may do with a row. Mystical's own (a Butler update) is only ever read, whatever `can` says. */
export const takes = (item: QueueItem, op: RowOp): boolean => !item.automatic && !!item.can?.includes(op);
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
export function sizeOf(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
/** Why a queued prompt isn't sure of its folder, by the names shared/projects gives. Its own sentences hold whole paths. */
export function folderWords(why: string): string {
  switch (why) {
    case "queue": return "This chat works in a worktree of its own, or in a folder inside its project.";
    case "gone": return "This chat's worktree is gone.";
    case "moved": return "This chat works in another folder than before.";
    case "branch": return "This chat's worktree is on another branch than before.";
    case "outside": return "This chat works in a folder this phone may not use.";
    case "returned": return "This chat has worked on another machine before.";
    default: return "It couldn't be checked which folder this chat works in.";
  }
}
