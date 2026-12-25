/** A problem, and why a file is read only, as a person reads it. */
import type { FilesProblem, ReadOnlyWhy } from "./client.ts";

const sentence = (s: string): string => { const t = s.trim(); return t ? `${t[0]!.toUpperCase()}${t.slice(1)}${/[.!?…]$/.test(t) ? "" : "."}` : ""; };

export function sayFilesProblem(p: FilesProblem, desktop: string): string {
  switch (p.kind) {
    case "unreachable": return `Can't reach ${desktop}. Nothing was changed.`;
    case "uncertain": return `${desktop} didn't answer, so the save may or may not have been done. Check the file before anything else.`;
    case "wrong_machine": return `Another machine answers at ${desktop}'s address. Nothing was sent to it.`;
    case "address": return `Check ${desktop}'s address first.`;
    case "not_paired": return `This phone isn't paired with ${desktop}.`;
    case "refused": return p.why === "unpaired" ? `${desktop} removed this phone. Pair it again to go on.`
      : p.why === "network" ? `${desktop} doesn't let this phone in over this network.`
        : p.why === "clock" ? `The clocks of this phone and ${desktop} are too far apart.` : `${desktop} refused this phone's signature.`;
    case "access": return `This phone's access on ${desktop} doesn't include files. You can change that on ${desktop}, under Settings, Nodes.`;
    case "unavailable": return `${desktop} runs a Mystical that doesn't have this. Nothing was changed.`;
    case "desktop": return `${desktop} couldn't read that just now.`;
    case "changed": return "The file changed there since you opened it. Nothing was overwritten.";
    default: return sentence(p.message);
  }
}

export function sayReadOnly(why: ReadOnlyWhy, desktop: string): string {
  switch (why) {
    case "desktop": return `Read only. ${desktop} can't yet check that a save from a phone lands in this checkout and over this version.`;
    case "link": return "Read only. This is a link: open the file it leads to.";
    case "encoding": return "Read only. Some of this file isn't UTF-8, and saving would change those characters.";
    case "lines": return "Read only. This file mixes two kinds of line ends, and editing would change them.";
    case "long": return "Read only. This file is too long to edit on a phone.";
  }
}
