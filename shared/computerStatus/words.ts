/** What the screen says about computer use. In one place, so nothing says more than the desktop did. */
import type { ComputerLook, ComputerProblem, Sighting } from "./look.ts";
import type { ComputerSeen } from "./read.ts";

const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function headline(s: ComputerSeen, desktop: string): string {
  switch (s.now) {
    case "driving": return s.appHeard ? `This chat is driving ${desktop}` : `This chat holds ${desktop}, but contact with the app is lost`;
    case "other": return `Another chat is driving ${desktop}`;
    case "free": return `No chat is driving ${desktop}`;
    case "not_mac": return `Chats can't drive ${desktop}`;
  }
}
export function explain(s: ComputerSeen): string[] {
  if (s.now === "not_mac") return ["Computer use works on a Mac only."];
  const out: string[] = [];
  if (s.now === "driving") out.push("It can see and use the apps it was allowed, until its turn ends or someone stops it.");
  if (s.now === "other") out.push("One chat at a time can. This phone doesn't show which one: a chat's title can be private.");
  if (!s.appHeard && (s.now !== "free" || s.on)) out.push(`Mystical.app, which does the clicking, hasn't been heard for 30 seconds or more. ${s.now === "free" ? "Nothing can be driven until it is back." : "Whether anything still moves there isn't known."}`);
  if (s.now !== "driving" && s.apps) out.push(`This chat may still use the ${many(s.apps, "app")} it was allowed, without asking again.`);
  else if (s.now !== "driving") out.push(s.on ? "Computer use is on for this chat, but no app is allowed yet. It has to ask first." : "Computer use is off for this chat.");
  return out;
}
/** What a status is about, and who says so. Names of apps, windows and other chats aren't in it. */
export function facts(s: ComputerSeen, desktop: string, chat: string): [name: string, value: string][] {
  return [
    ["Desktop", desktop], ["Chat", `“${chat}”`],
    ...(s.now === "not_mac" ? [] : [["Apps it may use", s.apps ? `${s.apps}. Their names are on the desktop.` : "None"] as [string, string]]),
    ...(s.now === "driving" ? [["Done in this drive", `${many(s.actions, "action")}. Several sent together count as one. The desktop doesn't say when it began.`] as [string, string]] : []),
    ["Source", `Mystical on ${desktop}. It is what Mystical knows, not a look at the screen.`],
  ];
}

/** After this long, a status is called old. */
export const OLD_MS = 30_000;
export const isOld = (at: number, now: number): boolean => now - at >= OLD_MS || now < at;
export function age(at: number, now: number): string {
  if (now < at) return "This phone's clock changed, so its age isn't known. Check again.";
  const min = Math.floor((now - at) / 60_000);
  return !isOld(at, now) ? "Checked less than 30 seconds ago." : `Checked ${min < 1 ? "more than 30 seconds" : min < 60 ? many(min, "minute") : "more than an hour"} ago. It may have changed. Check again.`;
}
/** Contact is lost: what it was, as the past. */
export function wasThen(b: Sighting, desktop: string, time: string): string {
  const s = b.seen;
  return s.now === "driving" ? `At ${time} this chat was driving ${desktop}. It may still be.`
    : s.now === "other" ? `At ${time} another chat was driving ${desktop}. It may still be.` : `At ${time} no chat was driving ${desktop}. That may have changed.`;
}

export interface StopWay { how: string; ends: string }
/**
 * Where a person can stop it, and what each really ends (computer.py `stop`, `stop_driver`, `set_enabled`;
 * ComputerUse.swift `stop`; ComputerPill and ToolsModal). Without a fresh status, all that may apply.
 * `spot`: how to say which chat to look for, where its name alone may not be found there.
 */
export function stopWays(look: ComputerLook, desktop: string, chat: string, spot = `“${chat}”`): StopWay[] {
  const s = look.now?.seen ?? null, out: StopWay[] = [];
  if (s?.now === "not_mac") return out;
  const ends = "Interrupts that chat's turn and takes away every app it was allowed.";
  if (!s || s.now !== "free") out.push({ how: `At ${desktop}, press Esc, or pick Stop Computer Use in Mystical's menu bar menu.`, ends: `Stops the chat that is driving at that moment, whichever it is. ${ends}${s && !s.appHeard ? " With contact lost it may not get through: then use Stop in the chat." : ""}` });
  if (!s || s.now === "driving") out.push({ how: `In Mystical on ${desktop}, open ${spot} and press Stop beside Driving, above the message box.`, ends: `Stops this chat only. ${ends}` });
  if (s?.now === "other") out.push({ how: `In Mystical on ${desktop}, open the chat that is driving and press Stop beside Driving, above the message box.`, ends: `Stops that chat only. ${ends}` });
  if (!s || s.on || s.apps) out.push({ how: `In Mystical on ${desktop}, open the menu of ${spot} in the chat list, then Tools & MCP, and switch Computer use off.`, ends: `Takes away every app this chat was allowed and keeps it from asking again. ${!s || s.now === "driving" ? "If it is driving, its turn is interrupted too." : "It doesn't stop another chat."}` });
  return out;
}
export const WHY_NO_STOP = "This phone has no Stop for computer use. The desktop's Stop names a chat, not the drive you see here. If that one ended and the chat began another, Stop would end the new one, and the answer wouldn't say so.";
export const TURN_STOP = "Where this phone can stop the chat's turn, that ends the drive with it. The chat keeps the apps it was allowed, so a later turn can drive again.";

export function sayProblem(p: ComputerProblem, desktop: string): string {
  switch (p.kind) {
    case "not_asked": return p.why === "level" ? sayAccess(desktop)
      : p.why === "elsewhere" ? "This chat runs on another machine, so it would drive that one. Pair this phone with that machine, or look there."
        : p.why === "received" ? "This chat is a teammate's, and only its page can be read here. Nothing was asked."
        : p.why === "unknown" ? `It isn't known yet what ${desktop} lets this phone do.` : "This chat can't be asked about.";
    case "access": return sayAccess(desktop);
    case "missing": return `${desktop} doesn't have this chat, or its Mystical is too old for computer use.`;
    case "wrong_machine": return `Another machine answers at ${desktop}'s address. Nothing was sent to it.`;
    case "not_paired": return `This phone isn't paired with ${desktop} any more.`;
    case "refused": return p.why === "unpaired" ? `${desktop} removed this phone. Pair it again.`
      : p.why === "clock" ? `The clocks of this phone and ${desktop} are more than two minutes apart. Set them right.`
        : p.why === "network" ? `${desktop} lets this phone in only over another network.` : `${desktop} didn't accept this phone's signature.`;
    case "unreachable": return `${desktop} doesn't answer, so it isn't known whether a chat is driving it.`;
    case "address": return `Check ${desktop}'s address in its connection settings.`;
    case "invalid": return `${desktop} didn't take this question.`;
    default: return `${desktop} answered with something this app can't use, so it isn't known whether a chat is driving it.`;
  }
}
const sayAccess = (desktop: string) => `Seeing this needs Work access or more. Someone can give it to this phone on ${desktop}, in Settings, Nodes, under Paired devices.`;
