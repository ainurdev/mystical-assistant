/**
 * One desktop change this app hopes for: a Git write that is checked and done in one step.
 * NO DESKTOP HAS IT. Every name and shape here was chosen here and can still change.
 *
 * At 89bc66d1 no write route takes what the phone looked at. It takes a folder, and at most some
 * paths, and does its work on whatever is there by then: contract/git/effects.json shows a commit
 * of one staged file taking every file, because the index was emptied a moment before. Reading
 * once more before sending only makes that moment shorter. So this client has no other way to
 * write than this one, and refuses (`unbound`) wherever it isn't there.
 *
 * It is a route of its own on purpose. A desktop without it answers 404, and can't take a checked
 * write for an ordinary one by overlooking the fields it doesn't know. It isn't guessed either,
 * from a version or from a read that worked: whoever makes the client hands it in. The app hands
 * in nothing; contract/git/mock.ts has the only one.
 *
 * GET  <route>?project=<the folder's key>  ->  CheckedMark
 * POST <route>  CheckedWrite  ->  200 CheckedDone, or 409 when anything `mark` covers has changed
 *
 * What the desktop would have to do, all while nothing else can move this checkout's refs or index:
 *  - work the mark out again from the folder itself and refuse on any difference. It covers the
 *    folder, its branch and newest commit, the index, the content of every changed file, the
 *    upstream's and the base's commit
 *  - commit exactly the reviewed index or files, and never `add -A` for an empty one
 *  - push the reviewed commit by its id to the reviewed branch, for a pull request too
 *  - merge the reviewed commit by its id, with no fetch before it
 *  - take paths as they are written: no patterns, and a link is the link
 *  - answer the same `id` with the same answer and do it once
 */
import type { Doing } from "./client.ts";

export interface ProposedChecked { route: string }
export interface CheckedMark { mark: string; branch: string; head: string }
export interface CheckedWrite {
  id: string; mark: string;
  /** The folder by its own key and by its path. `branch` "": on none. */
  project: string; path: string; branch: string; head: string;
  do: Exclude<Doing["do"], "draft">;
  paths?: string[]; what?: "staged" | "all"; message?: string; base?: string; title?: string; body?: string;
}
export interface CheckedDone { checked: true; id: string; ok: boolean; output: string; clash?: string[]; url?: string; number?: number | null }
