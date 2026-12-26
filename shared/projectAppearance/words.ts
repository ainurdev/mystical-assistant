/** What a change does and what went wrong, as a person reads it. */
import type { NoPicture } from "./book.ts";
import type { EditProblem, Review } from "./edit.ts";

const sentence = (s: string): string => { const t = s.trim(); return t ? `${t[0]!.toUpperCase()}${t.slice(1)}${/[.!?…]$/.test(t) ? "" : "."}` : ""; };

/** Where a change shows, and what it leaves alone. */
export const SCOPE = (desktop: string): string =>
  `${desktop} keeps this and shows it to everyone who uses it: its dashboard, its Telegram Mini App, and every phone and computer paired with it. The Telegram bot goes by the folder. The folder, its files, its chats and its other settings stay as they are.`;

/** What else to know before a yes to this one. */
export function effects(r: Review, desktop: string): string[] {
  const out: string[] = [];
  if (r.twin) out.push(`Another project on ${desktop} is called ${r.to} too. They stay two projects.`);
  if (r.dropsLogo) out.push(`${desktop} then deletes its copy of the logo that is there now, unless another project uses it. This phone can't bring it back.`);
  if (r.endsAuto) out.push("Until now the desktop showed the repository's own icon by itself. After this it no longer picks one, and there is no way back to that. You can still choose the picture from the repository.");
  else if (r.takesOver) out.push(`${desktop} chose what is there now. After this it counts as your choice, so its own logo picks leave it alone.`);
  return out;
}

export function sayEditProblem(p: EditProblem, desktop: string): string {
  switch (p.kind) {
    case "unreachable": return `Can't reach ${desktop}. Nothing was changed.`;
    case "uncertain": return `${desktop} didn't answer, so it may or may not have been changed. Nothing is sent again by itself. Look at it first.`;
    case "wrong_machine": return `Another machine answers at ${desktop}'s address. Nothing was changed.`;
    case "address": return `Check ${desktop}'s address first.`;
    case "not_paired": return `This phone isn't paired with ${desktop} any more.`;
    case "refused": return p.why === "unpaired" ? `${desktop} removed this phone. Pair it again to go on.`
      : p.why === "network" ? `${desktop} doesn't let this phone in over this network.`
        : p.why === "clock" ? `The clocks of this phone and ${desktop} are too far apart.` : `${desktop} refused this phone's signature.`;
    case "access": return `This phone's access on ${desktop} doesn't include that. Do it on ${desktop}, under Settings, Projects.`;
    case "unavailable": case "not_found": return `${desktop} runs an older Mystical that doesn't have this. Nothing was changed.`;
    case "changed": return p.now ? `This project was changed on ${desktop} meanwhile, so nothing was sent. Here is how it is now.` : `Nothing was sent: ${sentence(p.message).replace(/^./, (c) => c.toLowerCase())}`;
    case "conflict": return `Not now: ${sentence(p.message).replace(/^./, (c) => c.toLowerCase())}`;
    case "invalid": return `Nothing was changed. ${sentence(p.message)}`;
    case "desktop": return `${desktop} couldn't say just now.`;
  }
}

/** Why letters stand in for a picture. */
export function sayNoPicture(why: NoPicture, desktop: string): string {
  switch (why) {
    case "level": return `This phone's access on ${desktop} doesn't include pictures, so it shows letters.`;
    case "app": return "This app can't load pictures yet, so it shows letters.";
    case "svg": return "This is an SVG, which phones don't open here. Desktops show it; this phone shows letters.";
    case "gone": return `${desktop} doesn't have this picture any more.`;
    case "too_big": return "This picture is too large for a phone's list, so it shows letters. Desktops still show it.";
    case "damaged": return "This isn't the picture the desktop named, so it isn't opened.";
    case "full": return "This phone keeps enough pictures already, so it shows letters.";
    case "offline": return `${desktop} didn't send the picture.`;
  }
}
