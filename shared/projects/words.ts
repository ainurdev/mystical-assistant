/** A problem as a person reads it. */
import type { ProjectProblem } from "./client.ts";

const sentence = (s: string): string => { const t = s.trim(); return t ? `${t[0]!.toUpperCase()}${t.slice(1)}${/[.!?…]$/.test(t) ? "" : "."}` : ""; };

export function sayProjectProblem(p: ProjectProblem, desktop: string): string {
  switch (p.kind) {
    case "unreachable": return `Can't reach ${desktop}. Nothing was changed.`;
    case "uncertain": return `${desktop} didn't answer, so it may or may not have been done. Look at the list before you try again.`;
    case "wrong_machine": return `Another machine answers at ${desktop}'s address. Nothing was sent to it.`;
    case "address": return `Check ${desktop}'s address first.`;
    case "not_paired": return `This phone isn't paired with ${desktop}.`;
    case "refused": return p.why === "unpaired" ? `${desktop} removed this phone. Pair it again to go on.`
      : p.why === "network" ? `${desktop} doesn't let this phone in over this network.`
        : p.why === "clock" ? `The clocks of this phone and ${desktop} are too far apart.` : `${desktop} refused this phone's signature.`;
    case "access": return `This phone's access on ${desktop} doesn't include that. Someone can change it there, under Paired devices.`;
    case "unavailable": return `${desktop} runs an older Mystical that doesn't have this.`;
    case "desktop": return `${desktop} couldn't read that just now.`;
    case "declined": return `${desktop} said no: ${sentence(p.message)}`;
    default: return sentence(p.message);
  }
}
