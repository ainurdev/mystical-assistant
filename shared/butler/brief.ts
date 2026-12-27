/**
 * What a task was asked, from its row on the board and nothing else.
 *
 * The desktop's row has the words the task was filed with (butler.add, and what butler.tell put behind them), at most
 * BOARD_BRIEF characters. What Mystical itself tells the agent, the orders, the machine or worktree line and the limits,
 * is put behind them only in the prompt (butler._start), so it isn't in here, and nobody's words are taken out for
 * looking like it. The whole prompt isn't asked for: who may read the task's chat reads the rest there.
 */
import { body } from "../eventRows/text.ts";
import type { Part } from "../eventRows/index.ts";
import type { Task } from "./wire.ts";

/** butler.BOARD_BRIEF. The row doesn't say that it was cut, only its length does. */
const BOARD_BRIEF = 400;
/** A key that the desktop's cut left too short to be known by its form. */
const HALF_KEY = /\b(?:(?:sk|rk|pk)[-_]|gh[pousr]_|github_pat_|glpat-|xox[a-z]-|A(?:KIA|SIA)|AIza|eyJ)[\w.-]*$/;

/** Safe to draw: keys hidden and no picture's address. Null: nothing was asked, or the row doesn't say. */
export function briefOf(t: Pick<Task, "brief">): Part | null {
  // The desktop counts whole characters.
  const cut = [...t.brief].length >= BOARD_BRIEF, { text } = body(cut ? t.brief.replace(HALF_KEY, "[hidden]") : t.brief);
  return text ? { text, ...(cut ? { cut: true as const } : {}) } : null;
}
