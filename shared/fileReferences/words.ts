/** What a person reads before a file is opened, and why one isn't. */
import type { Choice, Why } from "./look.ts";
import { written, type Mention } from "./mention.ts";

export const checkoutName = ({ place: { main, branch } }: Choice): string => `${main ? "Main checkout" : "Worktree"}, on ${branch ?? "no branch"}`;

export function factsOf(c: Choice, m: Mention, desktop: string, project: string): [name: string, value: string][] {
  return [["Desktop", desktop], ["Project", project], ["Checkout", checkoutName(c)], ["Folder", c.place.path], ["File", c.path], ...(m.line === null ? [] : [["Line", String(m.line)] as [string, string]])];
}

/** What isn't known, said before the press. */
export function doubtOf(m: Mention, choices: number): string {
  return [
    choices > 1 ? "This chat's own folder and the worktree its agent went on in are two checkouts. The answer doesn't say which one it means." : "The answer doesn't say in which checkout it was written. This is where the chat works now.",
    m.bare ? "It names no folder either, so this is the file at the top of the checkout. Others can have the same name." : "",
  ].filter(Boolean).join(" ");
}

export const sayNames = (m: readonly Mention[]): string => (m.length === 1 ? written(m[0]!) : `${m.length} files named here`);

/** `again`: looking once more can help. */
export function sayWhy(why: Why, desktop: string): { text: string; again: boolean } {
  const say = (text: string, again = false) => ({ text, again });
  switch (why) {
    case "climbs": return say("This path climbs out of a folder, so it isn't opened from here.");
    case "home": return say(`This path starts in a home folder. Which one can't be told from an answer. Look for the file on ${desktop}.`);
    case "git": return say("Git's own files aren't opened from here.");
    case "odd": return say("This path can be read in more than one way, so it isn't opened.");
    case "outside": return say("This file isn't in the checkout this chat works in, so it isn't opened from here.");
    case "elsewhere": return say("This path leads into another checkout than the one this chat works in. An answer can't choose that. Open that checkout in Files yourself.");
    case "level": return say(`This phone's access on ${desktop} doesn't include files. You can change that on ${desktop}, under Settings, Nodes.`);
    case "other_machine": return say(`This chat's work runs on another machine, so its files aren't ${desktop}'s.`);
    case "origin": return say("This app doesn't know where this chat comes from, so the files it names aren't opened.");
    case "no_folder": return say(`${desktop} doesn't say which folder this chat works in.`);
    case "gone": return say("The folder this chat works in is no checkout of its project any more. The main checkout can hold another version, so it isn't opened instead.", true);
    case "shut": return say(`${desktop} doesn't let this phone work in that folder.`);
    case "detached": return say(`That worktree is on no branch, and ${desktop} can't be asked for its files then.`, true);
    case "no_list": return say(`${desktop} lists no checkouts for this project. It has no git, or git didn't answer.`, true);
    case "moved": return say("This chat works in another folder than this phone last saw. Go back to the chat and press the name again.");
    case "changed": return say("The chat or its checkout changed since you looked. Nothing was opened. Look again first.", true);
    case "no_chat": return say(`${desktop} couldn't show this chat just now. It may be gone.`, true);
    case "late": return say("The app was away, or its access changed. Look again first.", true);
    case "unread": return say(`${desktop} gave an answer this app can't read.`, true);
    case "offline": return say(`Can't reach ${desktop}.`, true);
    case "wrong_machine": return say(`Another machine answers at ${desktop}'s address.`);
    case "not_paired": return say(`This phone isn't paired with ${desktop}.`);
    case "address": return say(`Check ${desktop}'s address first.`);
    case "refused": return say(`${desktop} didn't let this phone in just now.`, true);
    case "removed": return say(`${desktop} removed this phone. Pair it again to go on.`);
  }
}
