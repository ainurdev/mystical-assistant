/** A project's design system in a person's words. */
import type { SystemProblem } from "./client.ts";
import { handedDoc, line, mayUnlink, type Found, type LinkRow, type SystemRow } from "./wire.ts";

/** Where all of this is on the desktop's own window. */
export const DESKTOP_PAGE = "Project, then Design, beside a chat of this project";

export const KIND: Record<SystemRow["kind"], string> = {
  doc: "Written rules", tailwind: "Tailwind config", shadcn: "shadcn/ui", tokens: "Design tokens", storybook: "Storybook", skill: "Skill for agents",
  imported: "Imported copy", claude: "Claude Design link", other: "Of a kind this app doesn't know",
};

/** What an agent that looks up the design is given of it (design_audit.context). */
export function toAgents(s: SystemRow, f: Found): string {
  if (s.kind === "doc") return s.path === handedDoc(f) ? "Agents are given its first 6,000 characters." : "Agents aren't given this one by itself.";
  if (s.kind === "imported") return "Agents are told its name. Variables in its CSS can reach them too, once Git tracks it.";
  if (s.kind === "tailwind") return "Agents are told to read it, once Git tracks it.";
  if (s.kind === "claude") return "Used only by Claude Design's own pull and push, which are started on the desktop.";
  return "";
}
export const linkToAgents = (l: LinkRow, desktop: string): string =>
  (l.web ? `Agents are given parts of the copy ${desktop} saved when it was linked. It isn't refreshed.` : "Agents are given parts of it, read from where it is, so changes there reach them.");

export const none = (f: Found): boolean => !f.systems.length && !f.links.length && !f.left;

/** Said before anything on the page. */
export const scope = (desktop: string): string =>
  `This is what ${desktop} finds in the repository's main checkout, also when this chat works in a worktree. Other computers have their own.`;
export const PROMPTS = "Agents get it when they look up the project's design, not with every message. What they get counts towards that turn's usage. Looking at it here sends no message and uses no plan.";
export const NOT_THIS = "Design boards, the look of this app and the project's icon are separate. So is Bold, which belongs to the Design flow and its design pack.";

/** Everything that follows from a yes, before it is given. Only for a link that mayUnlink lets through. */
export const effects = (desktop: string): string[] => [
  `It goes off this repository's list on ${desktop}, for every chat in its main checkout and its worktrees. Other computers keep theirs.`,
  "Agents no longer get this link when they next look up the design. One that already read it keeps what it read, and another link to the same place stays. No message is sent.",
  "No file changes, here or where it points.",
  `If somebody links this very folder again on ${desktop} just before this arrives, that is taken off too.`,
  "This uses no plan. This phone can't link it again: that is done on the desktop.",
];
/** Why this one is taken off on the desktop, or null. */
export const onlyThere = (l: LinkRow, desktop: string): string | null => (mayUnlink(l) ? null
  : l.web ? `Unlink it on ${desktop}. That also deletes the copy saved there, and this phone can't make sure which copy that would be.`
    : `Unlink it on ${desktop}: this phone can't show all of where it points.`);

/** What isn't done from a phone, and why. */
export const AT_DESKTOP: readonly (readonly [what: string, why: string])[] = [
  ["Create or replace DESIGN.md", "It writes a file into the main checkout, and the desktop doesn't tell this phone which folder that is."],
  ["Link or import", "Both take any folder or web address, and importing copies up to 400 files into the project."],
  ["Unlink a web address", "It also deletes the copy the desktop saved, which may have changed since you looked."],
  ["Draft from code", "It sends a message to the chat and uses your plan."],
  ["Claude Design", "Pull and push are prompts for a Claude chat. They use your plan and can write files here or in Claude Design."],
];

export function sayProblem(p: SystemProblem, desktop: string): string {
  switch (p.kind) {
    case "unreachable": return `Can't reach ${desktop}. Nothing was changed.`;
    case "uncertain": return `${desktop} didn't confirm it, so the link may or may not be gone. Nothing is sent again. Look at the list first.`;
    case "wrong_machine": return "Another machine answers at that address. Nothing was changed.";
    case "address": return `Check ${desktop}'s address first.`;
    case "not_paired": return `This phone isn't paired with ${desktop}.`;
    case "refused": return p.why === "unpaired" ? `${desktop} removed this phone. Pair it again to go on.` : p.why === "network" ? `${desktop} doesn't let this phone in over this network.`
      : p.why === "clock" ? `The clocks of this phone and ${desktop} are too far apart.` : `${desktop} refused this phone's signature.`;
    case "access": return `This phone's access on ${desktop} doesn't include this. It needs "admin", which is given on ${desktop}.`;
    case "unavailable": return p.why === "off" ? `Experimental is off on ${desktop}, so there is nothing to show here. Agents can still read the project's files. It is switched in ${desktop}'s Settings.`
      : p.why === "folder" ? "This chat has no project folder there, so there is nothing to look through." : `${desktop} no longer has this chat, or runs an older Mystical without this.`;
    case "elsewhere": return "This chat's work runs on another machine. Its design system is there too, so open it on that machine.";
    case "changed": return p.what === "chat" ? "This chat works in another folder now. Close this and open it again." : "That link was changed or removed meanwhile. Nothing was removed from here.";
    case "desktop": return `${desktop} couldn't say, or gave an answer this app can't read.`;
    default: { const t = line(p.message, 200); return t ? `${t[0]!.toUpperCase()}${t.slice(1)}${/[.!?]$/.test(t) ? "" : "."}` : "That didn't work."; }
  }
}
