/** The panel's words. What can't be done from a phone says why, and where to do it. */
import type { Asked } from "./seen.ts";
import type { Place, PlaceProblem } from "./places.ts";

const two = (n: number): string => String(n).padStart(2, "0");
/** "14:05", with its date when that isn't today. */
export function clock(at: number, now: number): string {
  const d = new Date(at * 1000), time = `${two(d.getHours())}:${two(d.getMinutes())}`;
  return d.toDateString() === new Date(now * 1000).toDateString() ? time : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${time}`;
}

export function sayAsked(a: Asked, now: number): string {
  const when = a.turnAt === null ? "In a turn whose time isn't known" : `In the turn that began at ${clock(a.turnAt, now)}`;
  const what = a.what === "stop" ? "stop the dev server" : a.what === "start" ? "start the dev server" : "start or stop a dev server";
  const call = a.call === "running" ? "That request was still open when last read." : a.call === "failed" ? "That request failed or was refused."
    : a.call === "ended" ? "The desktop's answer isn't kept in the chat." : "How that request ended isn't known.";
  return `${when}, the agent asked Mystical to ${what}. ${call}`;
}
export function sayAskedShort(a: Asked, now: number): string {
  const what = a.what === "stop" ? "stop asked" : a.what === "start" ? "start asked" : "start or stop asked";
  return `Dev server: ${what}${a.call === "failed" ? ", failed" : ""}${a.turnAt === null ? "" : `, ${clock(a.turnAt, now)}`}`;
}

export const nameOfPlace = (p: Pick<Place, "main" | "branch">): string => (p.main ? "Main checkout" : p.branch ?? "On no branch");

/** The dashboard's RUN and ■ name the project, which is always the main checkout (TermDrawer.tsx). */
export function startHow(p: Place, desktop: string): string {
  if (p.main) return `On ${desktop}, open this project's terminal drawer. Check the command there, then press RUN.`;
  return `RUN in ${desktop}'s terminal drawer starts the main checkout, not this worktree. On ${desktop}, start this one in a terminal in this folder.`;
}
/** A chat's Run tool names its own folder. One in a folder the desktop keeps closed falls back to that desktop's active project (server.py _server_cwd). */
export function stopHow(p: Place, desktop: string): string {
  if (p.main) return `On ${desktop}, press the stop button beside the server in this project's terminal drawer.`;
  if (!p.usable) return `The stop button in ${desktop}'s terminal drawer doesn't reach this worktree, and a chat here could stop another project's server. End its process on ${desktop}.`;
  return `The stop button in ${desktop}'s terminal drawer doesn't reach this worktree. Ask the agent of a chat that works here, or end its process on ${desktop}.`;
}

export interface Reason { key: "status" | "start" | "stop" | "open"; title: string; text: string }
export const reasons = (desktop: string): Reason[] => [
  { key: "status", title: "See what runs now", text: `${desktop} only sends the status together with the command lines and recent output of every dev server on it, from all projects. Those can hold passwords, so this app doesn't ask for them.` },
  { key: "start", title: "Start or restart", text: `A server started by Mystical gets a copy of the environment Mystical itself runs in, and that can hold its secrets. The saved command may also have been replaced by a guess, and it can't be checked from here.` },
  { key: "stop", title: "Stop", text: `A stop names a folder, not one server. It would end whatever runs there by then, whoever started it. ${desktop}'s answer would also carry the commands and output of the others.` },
  { key: "open", title: "Open the page or read the log", text: `The page's address works only on ${desktop}, and a log can hold passwords. Look at both on ${desktop}.` },
];

const sentence = (s: string): string => { const t = s.trim(); return t ? `${t[0]!.toUpperCase()}${t.slice(1)}${/[.!?…]$/.test(t) ? "" : "."}` : ""; };
export function sayPlaceProblem(p: PlaceProblem, desktop: string): string {
  switch (p.kind) {
    case "unreachable": return `Can't reach ${desktop}.`;
    case "desktop": return `${desktop} couldn't read the project's folders just now.`;
    case "wrong_machine": return `Another machine answers at ${desktop}'s address. Nothing was sent to it.`;
    case "address": return `Check ${desktop}'s address first.`;
    case "not_paired": return `This phone isn't paired with ${desktop}.`;
    case "refused": return p.why === "unpaired" ? `${desktop} removed this phone. Pair it again to go on.`
      : p.why === "network" ? `${desktop} doesn't let this phone in over this network.`
        : p.why === "clock" ? `The clocks of this phone and ${desktop} are too far apart.` : `${desktop} refused this phone's signature.`;
    case "access": return `This phone's access on ${desktop} doesn't include a project's folders. You can change that on ${desktop}, under Settings, Nodes.`;
    case "unavailable": return `${desktop} runs an older Mystical that doesn't have this.`;
    case "not_found": return `This project isn't on ${desktop} any more.`;
    default: return sentence(p.message);
  }
}
/** Whether looking again can help. */
export const canRetry = (p: PlaceProblem): boolean => !["access", "unavailable", "refused", "not_paired", "wrong_machine", "address"].includes(p.kind);
