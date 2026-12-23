/* A moved file in a Git list (bridge/git.py's docstring has the server's half).
 * Pure, for gitmoves.check.ts.
 *
 * `path` (`name` in a commit or comparison) is where the file is now, `old_path`
 * where it was, and add/del are the edits on top of the move. A staged rename, a
 * commit's and a branch's are one row. A move nobody staged is two: the new file
 * (`?`, with old_path) and the deleted one (`D`, with new_path and no lines of its
 * own). A list may draw those two as one row, and then its buttons act on both
 * paths, or half a move is left behind: discarding only the new file deletes it
 * without bringing the original back. */
import type { GitFile } from "../api.ts";

/** What a stage, unstage or discard of this one row sends: both paths where both are part of it. */
export function movePaths(f: GitFile, op: "stage" | "unstage" | "discard"): string[] {
  // `y` is R when the new file was added with intent-to-add (git add -N).
  const loose = f.y === "?" || f.y === "R";
  const both = !!f.old_path && (op === "unstage" ? f.x === "R" : loose);
  return both ? [f.old_path!, f.path] : [f.path];
}

/** Two paths apart: the folders they share in front, the part that differs, what they share at the end. */
export function pathDiff(from: string, to: string) {
  const a = from.split("/"), b = to.split("/");
  const most = Math.min(a.length, b.length);
  let i = 0, j = 0;
  while (i < most - 1 && a[i] === b[i]) i++;
  while (j < most - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  const cut = (s: string[]) => {
    const mid = s.slice(i, s.length - j).join("/");
    return mid && j ? mid + "/" : mid;
  };
  return { head: i ? a.slice(0, i).join("/") + "/" : "", from: cut(a), to: cut(b), tail: j ? a.slice(a.length - j).join("/") : "" };
}
