/**
 * What asks an agent for docs: the dashboard's own words (lib/docparts.ts at 89bc66d1). Nothing here
 * sends. The text goes into the chat's message box, and the composer sends it with its own checks of
 * mode, folder and turn. Only a folder a person typed and ids of pages go into it: never a title, a
 * summary or anything else that was read from a document.
 */
import { badPath, type DocPage } from "./wire.ts";

export type Ask =
  /** The table of contents, before any page. `folder` null: hidden, in .mystical. */
  | { k: "contents"; folder: string | null }
  | { k: "write" | "update"; ids: readonly string[] };

export const folderWrong = (folder: string): string | null =>
  !/^[A-Za-z0-9._ /-]+$/.test(folder) || badPath(folder) || folder.startsWith(".") ? "Use a folder inside the project, such as docs/wiki: letters, digits, dots, dashes and slashes." : null;

export function promptFor(a: Ask): string {
  if (a.k === "contents") {
    return `Read this project well enough to document it: its structure, main flows and the decisions behind them. Then use find_tools to get docs_outline, and call it with location "${a.folder ?? "hidden"}" and a table of contents: pages a new developer or an agent would really use, in groups, each with what it covers and the files it's about. Fewer good pages beat many thin ones. Don't write any pages yet: I'll look at the contents in the Docs tab first.`;
  }
  return `Write ${a.ids.length === 1 ? `the docs page "${a.ids[0]}"` : `these docs pages: ${a.ids.join(", ")}`} with doc_page (find_tools has it, and read_docs shows the outline). Read the real code first and don't guess: say which file things live in, and mark anything you're unsure of. Where something has a shape, use a fenced \`\`\`view block holding the same JSON as show_data's arguments: a flowchart for how a request moves, a table for options or settings, a chart for numbers. They draw live in the Docs tab.`;
}
export const unwritten = (pages: readonly DocPage[]): DocPage[] => pages.filter((p) => !p.written);
export const outdated = (pages: readonly DocPage[]): DocPage[] => pages.filter((p) => p.written && p.changed.length > 0);
