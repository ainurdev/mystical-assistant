/** What the gallery says. No path and no error text of the system: a file's name is the most it shows. */
import type { Picture } from "./events.ts";
import type { Why } from "./store.ts";

export function sayWhy(why: Why, desktop: string, p?: Pick<Picture, "source">): { text: string; again: boolean } {
  const phone = p?.source.from === "phone", say = (text: string, again = false) => ({ text, again });
  switch (why) {
    case "unread": return say(`${desktop} hasn't said yet whether this phone may see it.`, true);
    case "level": return say(p?.source.from === "text"
      ? `${desktop} gives pictures written into a message only to a device that may manage it. Look at it there.`
      : `This phone's access on ${desktop} doesn't include the pictures of this chat.`);
    case "other_machine": return say(`This picture is on another machine. ${desktop} doesn't pass it on; look at it there.`);
    case "experimental": return say(`Pictures written into a message are one of ${desktop}'s Experimental features, and they are off there.`);
    case "app": return say("This version of the app can't fetch pictures yet.");
    case "web": return say("This picture is on the internet. The app doesn't load it, so that nobody can tell you looked.");
    case "elsewhere": return say(`This picture isn't in a place ${desktop} hands out to a phone. Look at it there.`);
    case "clip": return say(`This is a recording. The app doesn't play those yet; it is on ${desktop}.`);
    case "kind": return say(`The app opens PNG, JPEG, GIF and WebP pictures. This one is of another kind; it is on ${desktop}.`);
    case "ask": return say(`This message names a picture by its place in the project. ${desktop} follows links there, so it may send one from another project or chat, and this phone can't tell. Nothing was fetched. To be sure, look at the file on ${desktop} first.`, true);
    case "tap": return say("Too large for a small picture. Open it to see it.");
    case "too_big": return say(phone ? "This picture is too large to show on this phone. It can still be sent." : `This picture is too large to show on this phone. It is on ${desktop}.`);
    case "damaged": return say(phone ? "This picture is damaged, or of a kind the app doesn't open." : "This picture is damaged, or of a kind this phone can't show.", !phone);
    case "gone": return say(phone ? "This picture isn't on this phone any more." : p?.source.from === "text"
      ? `${desktop} doesn't give this picture. It may be gone, or Experimental may be off there.`
      : `${desktop} no longer has this picture, or doesn't give it to this phone. Pictures are kept there for about a week.`, !phone);
    case "removed": return say(`${desktop} removed this phone. Pair it again to go on.`);
    case "offline": return say(`Can't reach ${desktop}, so this picture can't be fetched now.`, true);
    case "wrong_machine": return say(`Another machine answers at ${desktop}'s address. Nothing was asked of it.`);
    case "not_paired": return say(`This phone isn't paired with ${desktop} any more.`);
    case "address": return say(`${desktop}'s saved address needs a look, under its connection.`);
    case "refused": return say(`${desktop} didn't let this phone in. Its connection page says why.`, true);
    case "desktop": return say(`${desktop} sent something this app can't show.`, true);
  }
}

/** The title full screen: what it is called, or what brought it. */
export const titleOf = (p: Picture): string => (p.kind === "looked" && p.tool ? `${p.tool}: ${p.name}` : p.name);

/** For a screen reader. */
export function labelOf(p: Picture, o: { i: number; n: number; isNew?: boolean }): string {
  return [o.n > 1 ? `Picture ${o.i + 1} of ${o.n}` : "Picture", titleOf(p), p.caption, o.isNew && "not seen yet"].filter(Boolean).join(", ");
}
