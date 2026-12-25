/** What the release notes page says around the notes. Never a `message` from below. */
import type { Change, Update } from "./notes.ts";
import type { NotesProblem } from "./reader.ts";

/** Where a change is on the desktop: bridge/whatsnew.py PLACES at 89bc66d1. Another word gets no line. */
const PLACES: Record<string, string> = {
  "settings:appearance": "Settings, Appearance", "settings:transcript": "Settings, Transcript", "settings:notifications": "Settings, Notify",
  "settings:projects": "Settings, Projects", "settings:aimgmt": "Settings, AI management", "settings:integrations": "Settings, Integrations",
  "settings:system": "Settings, System", "settings:move": "Settings, Move",
  "rail:session": "Session in the right rail", "rail:files": "Files in the right rail", "rail:git": "Git in the right rail",
  "rail:rivendell": "Rivendell in the right rail", "rail:team": "Rivendell in the right rail, Team", "rail:usage": "Usage in the right rail",
};

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** By this phone's clock, with the year: notes stay for good. */
export function sayTime(ms: number): string {
  const d = new Date(ms), two = (n: number) => String(n).padStart(2, "0");
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${two(d.getHours())}:${two(d.getMinutes())}`;
}
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Under an update's title: what sort of record it is, and when it was made. */
export const sayKind = (u: Update): string => `${u.kind === "waiting" ? "Waiting when written" : "Recorded at a start"}, ${u.at === null ? "time not known" : sayTime(u.at * 1000)}`;

/** Under a change's words. */
export function sayChange(c: Change, desktop: string): string[] {
  const place = c.place !== null && Object.hasOwn(PLACES, c.place) ? PLACES[c.place] : null;
  return [c.when && `Shows when: ${c.when}`, place && `On ${desktop}: ${place}`, c.picture && `${desktop} has a picture of it`].filter((x): x is string => !!x);
}

/** Under an update's changes: which commits, who wrote it, and what is missing. */
export function sayFacts(u: Update, desktop: string): string[] {
  const span = u.from && u.to ? `From ${u.from} to ${u.to}` : u.to ? `Up to ${u.to}` : "Which commits isn't told";
  return [
    `${[span, u.commits !== null && many(u.commits, "commit"), u.branch && `branch ${u.branch}`].filter(Boolean).join(", ")}.`,
    u.rest > 0 && `${many(u.rest, "smaller commit")} not listed.`,
    u.kind === "waiting" && `${desktop} hadn't taken this update when it was written. It may have since.`,
    u.by === "model" && "A model summed up the commits, so it can be wrong.",
    u.by === "commits" && "These are the commits' own titles.",
    u.cut && "Some words are missing: long notes are cut.",
  ].filter((x): x is string => !!x);
}

/** Above the notes: whose they are, and what they don't show. */
export const about = (desktop: string): string[] => [
  `These are notes about Mystical on ${desktop}, not about this app. A change listed here may not be on the phone.`,
  `They show what was recorded, not which version ${desktop} runs now.`,
];
/** Below them: what only the desktop does. */
export const onDesktop = (desktop: string): string =>
  `Reading here marks nothing as read. To update, restart, or see pictures, open the changelog at the foot of the right rail on ${desktop}. Whole notes are in its Mystical folder, in docs/changes and docs/releases.`;

/** `trouble`: the app's own words for a desktop that isn't just silent (Machine.trouble). */
export const sayTrouble = (trouble: string, desktop: string): string => `${desktop}: ${trouble}. Its notes are put away until it answers as itself again.`;
export function sayProblem(p: NotesProblem, desktop: string): string {
  switch (p.kind) {
    case "access": return `${desktop} shows its release notes only to a device that may do everything there. You can raise this phone's access on ${desktop}, in Settings, Nodes.`;
    case "refused": return p.why === "unpaired" ? `${desktop} removed this phone. Pair it again to read its notes.` : p.why === "network" ? `${desktop} doesn't let this phone in over this network.`
      : p.why === "clock" ? `The clocks of ${desktop} and this phone are too far apart.` : `${desktop} didn't accept this phone's signature.`;
    case "not_paired": return `This phone isn't paired with ${desktop} any more.`;
    case "wrong_machine": return `Another machine answers at the address of ${desktop}. Its notes aren't shown.`;
    case "address": return `The address of ${desktop} needs checking.`;
    case "unavailable": return `The version of Mystical on ${desktop} has no release notes for the phone. Update it there.`;
    case "unreachable": return `${desktop} doesn't answer.`;
    case "left": return "You left the app before the notes came.";
    default: return `${desktop} couldn't give its release notes.`;
  }
}
