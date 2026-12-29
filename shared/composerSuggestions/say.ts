/** What is said about suggestions. A reason tells what still works, or what to do at the desktop. */
import type { Ask, Found, Why } from "./look.ts";
import type { Option } from "./options.ts";

export function sayAsk(ask: Ask, project: string, desktop: string): string {
  if (ask.k === "commands") return `Show ${desktop}'s commands`;
  return ask.k === "folder" ? `Look in ${ask.head === "./" ? project : ask.head} on ${desktop}${ask.head === "./" ? "" : `, ${project}`}` : `Look for this name in ${project} on ${desktop}`;
}

export function sayWhy(why: Why, ask: Ask["k"] | null, project: string, desktop: string): string {
  switch (why) {
    case "outside": return `From here only ${project}'s own files can be looked up. Type the path out, or complete it in the composer on ${desktop}.`;
    case "odd": return "That path isn't clear enough to look up. You can still type it.";
    case "level": return ask === "commands" || ask === null
      ? `This phone's access doesn't include ${desktop}'s commands. You can still type one. To change that, raise its access on ${desktop}, under Settings, Nodes.`
      : `This phone's access doesn't include ${desktop}'s files. To change that, raise it on ${desktop}, under Settings, Nodes.`;
    case "agent": return "These commands are Claude's, and another agent runs this chat.";
    case "other_machine": return `This chat's work runs on another machine, so ${desktop} can't look in its folder.`;
    case "origin": return "This phone can't tell whose chat this is, so nothing is looked up for it.";
    case "no_folder": return `${desktop} doesn't say in which folder this chat works.`;
    case "gone": return "This chat's folder is no checkout of its project any more. The main one isn't used in its place.";
    case "shut": return `${desktop} lets no device look in this chat's folder.`;
    case "detached": return `This chat's worktree is on no branch, so ${desktop} can't be asked for its files. Complete the path in the composer there.`;
    case "no_list": return `${desktop} lists no checkout for ${project}, so its files can't be looked up from here.`;
    case "two": return "The agent went on in another checkout, so a path could mean either of two. Type it out.";
    case "moved": return "This chat works in another folder now. Open it again, then look once more.";
    case "wrong_folder": return `${desktop} read another folder than this chat's, so its answer wasn't used.`;
    case "big": return `That list on ${desktop} is too long to read here. Type it out, or complete it in the composer there.`;
    case "late": return "The answer came too late and wasn't used.";
    case "old": return `${desktop} is too old for this. Update Mystical there.`;
    case "unread": return `${desktop} gave no answer this app can read.`;
    case "offline": return `${desktop} isn't connected, so nothing can be looked up there now.`;
    case "wrong_machine": return `Another machine answers at ${desktop}'s address. Nothing was used.`;
    case "address": return `${desktop}'s saved address needs a look, under its connection.`;
    case "not_paired": case "removed": return `This phone isn't paired with ${desktop} any more.`;
    case "refused": return `${desktop} didn't let this phone in.`;
  }
}

/** Under an answer: that it holds nothing, or what it leaves out. "" when there is nothing to add. */
export function sayFound(found: Found, shown: number, project: string): string {
  const out: string[] = [];
  if (!shown) out.push(found.ask.k === "commands" ? "No command there fits." : found.ask.k === "folder" ? "Nothing there fits." : `Nothing in ${project} fits.`);
  if (found.left.includes("worktree")) out.push(found.ask.k === "commands" ? "Commands of the project and of plugins aren't listed: this chat isn't known to work in the main checkout." : "File names only: names in the code can't be looked up for a worktree.");
  if (found.left.includes("names")) out.push("File names only: the names in the code couldn't be read.");
  if (found.left.includes("cut")) out.push("The desktop doesn't list every name in code this large.");
  if (found.left.includes("most")) out.push("There are more. Type on, then look again.");
  return out.join(" ");
}

const KINDS = { command: "Command", word: "Used in this chat", name: "Name in the code", file: "File", folder: "Folder" } as const;
/** `label` for a screen reader, `about` beside the words. */
export const sayOption = (o: Option): { label: string; about: string } => {
  const about = o.about || KINDS[o.kind];
  return { label: `${KINDS[o.kind]}: ${o.put}${o.about ? `, ${o.about}` : ""}`, about };
};
