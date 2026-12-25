/** The panel's words. What can't be done from a phone says why, and what to do at the desktop. */
import type { Look, MapProblem, OffWhy } from "./client.ts";
import { sameCommit, type MapPlace } from "./places.ts";
import type { MapStateWire } from "./wire.ts";
import type { Told } from "./view.ts";

const two = (n: number): string => String(n).padStart(2, "0");
/** "14:05", with its date when that isn't today. */
export function clock(at: number, now: number): string {
  const d = new Date(at * 1000), time = `${two(d.getHours())}:${two(d.getMinutes())}`;
  return d.toDateString() === new Date(now * 1000).toDateString() ? time : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${time}`;
}
const short = (commit: string): string => commit.slice(0, 8);
export const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

export function placeName(p: Pick<MapPlace, "kind" | "branch">): string {
  return p.kind === "folder" ? "Project folder" : p.kind === "main" ? `Main checkout, ${p.branch ? `on ${p.branch}` : "on no branch"}` : p.branch ? `Worktree ${p.branch}` : "Worktree on no branch";
}

/** The same, inside a sentence. */
export const placeWords = (p: Pick<MapPlace, "kind" | "branch">): string => (p.kind === "folder" ? "the project folder" : p.kind === "main" ? "the main checkout" : p.branch ? `the worktree ${p.branch}` : "a worktree on no branch");

/** Whether the map fits the commit that is checked out. "unknown": one of the two isn't known, which the desktop calls "not stale". */
export type Age = "none" | "same" | "other" | "unknown";
export const ageOf = (s: MapStateWire): Age => (!s.exists ? "none" : !s.built_commit || !s.head ? "unknown" : sameCommit(s.built_commit, s.head) ? "same" : "other");

/** Where the map comes from, and how it stands to the code. */
export function sayState(l: Look, now: number): { line: string; more: string; tone: "quiet" | "care" } {
  const s = l.state, at = s.built_at === null ? "" : ` at ${clock(s.built_at, now)}`;
  const edits = "Changes that aren't committed aren't counted.";
  switch (ageOf(s)) {
    case "none": return { line: "No map yet", more: "This folder has not been mapped.", tone: "quiet" };
    case "same": return { line: `From commit ${short(s.built_commit!)}`, more: `Made${at}, from the commit that is checked out now. ${edits}`, tone: "quiet" };
    case "other": return { line: `From another commit, ${short(s.built_commit!)}`, more: `Made${at}. The folder is at ${short(s.head!)} now, so the map may be out of date. A refresh that finds the same structure keeps the old commit. ${edits}`, tone: "care" };
    case "unknown": return { line: "From an unknown commit", more: `Made${at}. ${s.head ? "The map doesn't say which commit it was made from" : "This folder has no commit to compare with"}, so nobody can say whether it is out of date.`, tone: "care" };
  }
}

export function sayOff(why: OffWhy, desktop: string): string {
  const extras = "Settings, AI management, Extras", project = "Settings, Projects, this project, Project map";
  switch (why) {
    case "project": return `The map is off for this project. On ${desktop}, turn it on under ${project}. If it still doesn't show, look at PROJECT MAP under ${extras}.`;
    case "switch": return `PROJECT MAP is off for all of ${desktop}. Turn it on there, under ${extras}.`;
    case "missing": return `${desktop} doesn't have graphify, the program that makes maps. Install it there, under ${extras}. That downloads it, so this phone doesn't start it.`;
    case "installing": return `${desktop} is installing graphify. Look again in a minute.`;
    case "unknown": return `${desktop} can't use maps now, and didn't say why. Look there under ${extras}.`;
  }
}

const sentence = (s: string): string => { const t = s.trim(); return t ? `${t[0]!.toUpperCase()}${t.slice(1)}${/[.!?…]$/.test(t) ? "" : "."}` : "Something went wrong."; };
export function sayMapProblem(p: MapProblem, desktop: string): string {
  switch (p.kind) {
    case "unreachable": return `Can't reach ${desktop}.`;
    case "desktop": return `${desktop} couldn't answer just now.`;
    case "wrong_machine": return `Another machine answers at ${desktop}'s address. Nothing was sent to it.`;
    case "address": return `Check ${desktop}'s address first.`;
    case "not_paired": return `This phone isn't paired with ${desktop}.`;
    case "refused": return p.why === "unpaired" ? `${desktop} removed this phone. Pair it again to go on.` : p.why === "network" ? `${desktop} doesn't let this phone in over this network.`
      : p.why === "clock" ? `The clocks of this phone and ${desktop} are too far apart.` : `${desktop} refused this phone's signature.`;
    case "access": return sayAccess(null, desktop);
    case "unavailable": return `${desktop}'s Mystical or this app is too old for maps.`;
    case "not_found": return `This project isn't on ${desktop} any more, or is not open to this phone.`;
    case "no_page": return `${desktop} has a map here, but no page of it to read.`;
    case "too_big": return `This map is too large to open on a phone. Files, Map on ${desktop} shows the map of the project's own folder.`;
    case "unreadable": return `This map was written in a form this app doesn't know, so none of it is shown. Files, Map on ${desktop} shows the map of the project's own folder.`;
    default: return sentence(p.message);
  }
}
export function sayAccess(level: string | null, desktop: string): string {
  return `${level ? `This phone's access on ${desktop} is "${level}". ` : ""}The desktop shows maps only to a device that may manage it ("admin"), which also opens its settings and accounts. If you don't want that, look at the map on ${desktop}, under Files, Map.`;
}
/** Whether looking again can help. */
export const canLook = (p: MapProblem): boolean => !["access", "unavailable", "refused", "not_paired", "wrong_machine", "address"].includes(p.kind);

export function sayTold(t: Told, desktop: string, now: number): { text: string; tone: "quiet" | "care" } {
  return t.k === "made" ? { text: `There is a new map${t.at === null ? "" : `, made at ${clock(t.at, now)}`}.`, tone: "quiet" }
    : { tone: "care", text: `${desktop} isn't making a map now, and ${t.first ? "there still is none. It may have failed" : "the one here is the same as before. The code's structure may not have changed, or it failed"}: the desktop doesn't say which.` };
}

/** Why no map is made from here, and how to make one. A place that is old names no folder to go to. */
export function sayRefresh(l: Look, old: boolean, desktop: string): { title: string; lines: string[] } {
  const { place: p, state: s } = l, act = s.exists ? "refresh this map" : "make a map", press = s.exists ? "REFRESH" : "BUILD MAP";
  return {
    title: s.exists ? "Refresh it on the desktop" : "Make one on the desktop",
    lines: [
      `This phone can't ${act}. Mystical tells graphify to use no AI service, unless ${desktop} has a GRAPHIFY_BACKEND of its own. This phone can't see whether it has one, where code would go then, or what that would cost.`,
      ...(old ? ["Look again before you do it there: this folder may have changed."]
        : p.own ? [`Check that setting on ${desktop}. Then open this project there, go to Files, Map, and press ${press}. It writes to graphify-out in ${p.path}.`]
          : [`The Map tab on ${desktop} is for the project's own folder, not for this one. In a terminal there, in ${p.path}, run: GRAPHIFY_BACKEND=none graphify update .`, "It writes to graphify-out in that folder. If git then lists that folder as new, leave it out of your commit."]),
    ],
  };
}
