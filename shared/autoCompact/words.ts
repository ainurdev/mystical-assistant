/** What the automatic compaction page says. Pure. */
import type { CompactOpen, CompactProblem, CompactReview, CompactSeen } from "./client.ts";
import { OFFERED, type Point } from "./wire.ts";

/** Why nothing is changed: the first five for a chat, the rest for a moment. */
export const WHY = {
  copy: "This is a copy of a chat on another machine. That machine compacts it, at a point of its own. Change it there.",
  teammate: "This is a teammate's chat. No turn of yours runs in it, so there is nothing to compact.",
  unplaced: "This desktop doesn't say plainly whose chat this is, where it runs or on which agent. Look at it on the desktop.",
  elsewhere: "This chat's turns run on another machine, which compacts it at a point of its own. A point set on this desktop doesn't go there. Change it on that machine.",
  agent: "This chat runs on another agent. The compact point is Claude's only, and the desktop refuses it here. One that was set before stays as it is.",
  pending: "The answer to an earlier change of this chat was lost. Look first whether it arrived.",
  hold: "This phone is changing this chat's agent or login, or a profile there, or doesn't know yet whether it did. Nothing was sent. Settle that in the chat first.",
  same: "It is set to this already. Nothing was sent.",
  left: "This review was left, so it doesn't count any more. Nothing was sent.",
  changed: "The chat, its login or what it does at a limit, its compact point or how full it is changed since you reviewed this. Nothing was sent. Look at it again.",
} as const;

export const ABOUT = "Compacting replaces a chat's long context with a summary Claude writes, so there is room to go on. Claude works from that summary afterwards, and details can be lost. What you read in the chat stays.";
export const SCOPE = "For this chat only. Mystical has no such point for a project, a profile or the whole desktop.";
export const WHEN = "It holds from this chat's next turn, waiting prompts included. A turn that runs now, and what is added to it, keeps the old point. Saving starts no turn and compacts nothing.";
export const COST = "Saving asks Claude nothing. Each compaction later is a request to Claude of its own: it reads the context and writes the summary, and counts against the login the chat is on then.";
export const LAST_WINS = "The desktop keeps the last change. One made elsewhere in the same moment as yours can be replaced by it, or replace it.";
export const MODEL = "This phone can't tell how much context this chat's model holds, so it doesn't check a point against that.";

export const tokens = (n: number): string => `${String(n).replace(/\B(?=(\d{3})+$)/g, ",")} tokens`;
export const pointName = (p: Point): string => (p === null ? "Not set" : p === "auto" ? "Auto" : `At ${tokens(p)}`);
export const pointSub = (p: Point): string | undefined =>
  p === null ? "As in a new chat. The desktop gives Claude no point, so Claude there goes by its version and its own settings"
    : p === "auto" ? "The desktop gives Claude the word auto, and Claude decides" : undefined;
export const pointWords = (p: Point): string => { const s = pointSub(p); return s ? `${pointName(p)}. ${s}.` : `${pointName(p)}.`; };
/** For a chat without a point of its own. The desktop's message field has three buttons only, and marks its largest for both kinds. */
export const NO_POINT = "Where Claude compacts then isn't something the desktop tells. Beside its message field it marks 1M all the same. And Usage counts such a chat's context against one number the desktop keeps for all chats, its Context window. That is for the meter only: Claude isn't told, and doesn't compact there because of it.";

/** The offered ones, what is set now and what was set before this visit, so that each can be gone back to. */
export function choices(...own: (Point | undefined)[]): Point[] {
  const all = new Set<Point>(OFFERED);
  for (const p of own) if (p !== undefined) all.add(p);
  return [...all].sort((a, b) => rank(a) - rank(b));
}
const rank = (p: Point): number => (p === null ? 0 : p === "auto" ? 1 : p);

export const contextWords = (n: number | null): string => (n === null ? "Not measured yet" : `${tokens(n)}, at its last request`);
export const loginWords = (n: number | null): string => (n === null ? "The desktop didn't say" : n === 1 ? "Claude, the default login" : `Claude, login ${n}`);
export const limitWords = (at: CompactOpen["atLimit"]): string =>
  at === "auto" ? "At a usage limit this chat goes on with another Claude login by itself. Compactions then count there."
    : at === "ask" ? "At a usage limit this chat stops and asks. If another login is picked there, compactions then count against that one."
      : at === "wait" ? "At a usage limit this chat waits for the reset, on the login it has."
        : "At a usage limit this chat does what the desktop does by default, which this phone doesn't read. It may go on with another Claude login, and compactions then count there.";
export const exactDesktop = (a: { desktop: string; nodeId: string }): string => `${a.desktop} (${a.nodeId.slice(0, 6)})`;
export const exactChat = (a: CompactSeen): string => `${a.title} (id …${a.chatId.slice(-6)})`;
export const projectWords = (a: CompactOpen): string => a.project ?? "In no project";

export function effectWords(from: Point, to: Point): string {
  if (typeof from === "number" && typeof to === "number") return to < from
    ? "Earlier than now: Claude summarises more often, and works from a shorter context in between."
    : "Later than now: Claude keeps more of the chat, and summarises less often. Each request then sends more context, which uses more of the login's limit.";
  if (typeof to === "number") return "A fixed point instead of Claude's own. Where Claude does it by itself, the desktop doesn't tell, so this phone can't say whether this is earlier or later.";
  if (typeof from === "number") return "The fixed point goes away, and Claude decides. Where that is, the desktop doesn't tell, so this phone can't say whether it is earlier or later.";
  return "Claude decides in both cases. This phone can't say whether anything changes for this chat.";
}
/** What a person has to see before the yes. */
export const cares = (r: CompactReview): string[] => (r.over && r.chat.tokens !== null && typeof r.to === "number"
  ? [`This chat held ${tokens(r.chat.tokens)} at its last request. That is at or past the new point, so Claude may compact it as early as its next turn.`] : []);

/** After a save that was answered. `now`: what a read since then shows, when there is one. */
export const savedWords = (to: Point, now: Point | undefined): string =>
  now === undefined || now === to ? `Saved. From the next turn on: ${pointName(to)}.` : `Saved as "${pointName(to)}", and changed again since. It is now "${pointName(now)}".`;
export const pendingWords = (p: { to: Point; looked: boolean; waiting: boolean }, desktop: string): string =>
  p.waiting ? `"${pointName(p.to)}" was sent to ${desktop}, and its answer hasn't come yet. Look again in a moment.`
    : p.looked ? `"${pointName(p.to)}" was sent and its answer was lost. ${desktop} doesn't show it now. It could still arrive late.`
      : `"${pointName(p.to)}" was sent and its answer was lost, so it may be saved or not. This phone doesn't send it again. Look what ${desktop} says now.`;

export function problemWords(p: CompactProblem, desktop: string): string {
  switch (p.kind) {
    case "unreachable": return `${desktop} can't be reached. Nothing was changed from here.`;
    case "access": return `This phone's access on ${desktop} doesn't include this. It takes full access, "Everything", on one of your own devices. Someone can raise it there, under Paired devices, or change the point on the desktop.`;
    case "wrong_machine": return `Another machine answered in place of ${desktop}. Nothing of it is shown, and nothing was changed.`;
    case "address": return `The address of ${desktop} needs a look, in its connection page.`;
    case "refused": return p.why === "unpaired" ? `${desktop} has removed this phone.` : p.why === "network" ? `${desktop} doesn't let this phone in over this network.` : p.why === "clock" ? `The clocks of this phone and ${desktop} are too far apart.` : `${desktop} didn't accept this phone's signature.`;
    case "not_paired": return `This phone isn't paired with ${desktop} any more.`;
    case "not_found": return `${desktop} doesn't have this chat any more, or its version of Mystical can't do this. Nothing was changed.`;
    case "unavailable": return `${desktop} doesn't say where this chat compacts in a way this app knows, so it isn't changed from here. Look at it on the desktop.`;
    case "conflict": return `${desktop} doesn't take a compact point for this chat now. It may have moved to another agent. Nothing was changed.`;
    case "invalid": return `${desktop} didn't take this. Nothing was changed.`;
    case "desktop": return `${desktop} gave no answer this app can read.`;
    case "uncertain": return "The answer was lost, so it may be saved or not. It isn't sent again by itself.";
    case "held": case "changed": return p.message;
  }
}
