/**
 * C11, a save that can't land in the wrong place. NO DESKTOP HAS THIS.
 *
 * Today's POST files/write takes a project, a branch and the text. When the branch's worktree is
 * gone it writes in the main checkout, over whatever is there, and says ok (PRJ-F1, PRJ-F2;
 * recorded in contract/files/answers.json). No look beforehand closes that gap, so the app has no
 * call for that route at all: against today's desktops files are read only.
 *
 * What a desktop has to do before it lists "file_save" in /node/info's `features`:
 *
 *  1. files/read answers with `root`, the real folder it read in, `branch`, what that folder is
 *     on ("" for none), and `version`, a hash of the bytes it sent.
 *  2. POST files/save takes FileSave. It is a new route and not new fields on files/write,
 *     because an older desktop would skip fields it doesn't know and write all the same. A route
 *     it hasn't got is a 404, and nothing is written.
 *  3. It works in exactly `root`, never in a fallback. `root` has to be a checkout of `project`
 *     that is on `branch` now, in a folder this device may work in. If not: 409, `why: "checkout"`.
 *  4. `path` is a regular file in `root`, named by itself: no link on the way, nothing in .git, and
 *     it is there already. If not: 409, `why: "file"`.
 *  5. The bytes on disk still hash to `base`. If not: 409, `why: "version"`. Checked under one lock
 *     with the write, which goes to a side file first and is then renamed over the old one with
 *     its mode kept, so that a crash leaves the old file or the new one.
 *  6. It writes `content` as UTF-8, byte for byte, and answers with FileSaved.
 *
 * `base` also makes a repeat harmless: a save that did land has changed the version, so the same
 * one arriving again is refused.
 */
export const FILE_SAVE = "file_save";
export interface ProposedReadMarks { root: string; branch: string; version: string }
/** `branch` "" for a checkout on none. */
export interface FileSave { project: string; root: string; branch: string; path: string; base: string; content: string }
export interface FileSaved { ok: true; root: string; branch: string; path: string; version: string; size: number }
export type SaveRefusal = "checkout" | "file" | "version";

/** Whether the desktop itself lists it. shared/node's own list of features doesn't know this one. */
export function savesFiles(info: object): boolean {
  const f = (info as { features?: unknown }).features;
  return Array.isArray(f) && f.includes(FILE_SAVE);
}
