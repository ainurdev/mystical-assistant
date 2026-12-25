/** What the screen says. Never a desktop's own words about a failure. */
import type { Level } from "../node/index.ts";
import type { LessonsProblem } from "./client.ts";

export const NOT_ASKED = "Lessons are read on the desktop. This phone can say which project this chat belongs to, and whether lessons are on there.";

/**
 * Why nothing may be asked or stay on screen, by what the app itself last heard of that desktop, or null.
 * `trouble` is the app's own words for a connection that isn't fine, such as another machine at that address.
 * Plain silence has none, and takes nothing away.
 */
export function whyAway(m: { name: string; state?: string; trouble?: string }, level: Level | null): string | null {
  if (m.state === "removed") return `This phone isn't paired with ${m.name} now, so there is nothing to ask it.`;
  if (m.trouble) return `${m.trouble}, so nothing is asked.`;
  return level === null ? `${m.name} hasn't said yet what this phone may do there.` : level === "admin" ? null : sayLessonsProblem({ kind: "access" }, m.name);
}
export function sayLessonsProblem(p: LessonsProblem, desktop: string): string {
  switch (p.kind) {
    case "unreachable": return `Can't reach ${desktop}.`;
    case "wrong_machine": return `Another machine answers at ${desktop}'s address. Nothing is asked of it.`;
    case "not_paired": return `This phone isn't paired with ${desktop}.`;
    case "address": return `${desktop}'s saved address needs a look. Open its connection.`;
    case "access": return `Lessons need full access, and this phone has less on ${desktop}. Change it there in Settings, Nodes.`;
    case "desktop": return `${desktop} sent an answer this phone can't use. The lessons are there, in the Learn tab.`;
    case "off": return `Lessons are off on ${desktop}, and its own Learn tab is hidden too. The ones it has stay there. The switch is in its Settings, AI management, Extras.`;
    case "old": return `Mystical on ${desktop} doesn't say whether it has lessons. It may need an update.`;
    case "left": return "This was closed first, so nothing was asked.";
    case "refused": return p.why === "unpaired" ? `${desktop} removed this phone. Pair it again to go on.` : p.why === "clock" ? `This phone's clock and ${desktop}'s are too far apart.`
      : p.why === "network" ? `${desktop} doesn't let this phone in over this network.` : `${desktop} didn't accept this phone.`;
  }
}
