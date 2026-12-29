/**
 * Whether what an agent said in a turn is on record as an answer, and not as an error's own words.
 *
 * A desktop from before 9e6a2f92 stored a failed result without `is_error`, and a turn read from an editor's or a
 * terminal's own record has no result at all: there an error of the command line comes as `text`. So a flag that
 * isn't there says nothing. Only `is_error: false` does, in every result of the turn, with no error and no stop
 * beside it. A stopped turn says `false` whatever happened (bridge/runner.py at 89bc66d1).
 *
 * This is about the `text` events of such a turn. The words of a `result` are never an answer here, whatever they say:
 * a good one was said as `text` before.
 */
export function answersIn(events: readonly { type: string }[]): boolean {
  let good = false;
  for (const e of events) {
    if (e.type === "error" || e.type === "stopped") return false;
    if (e.type !== "result") continue;
    if ((e as { is_error?: unknown }).is_error !== false) return false;
    good = true;
  }
  return good;
}
