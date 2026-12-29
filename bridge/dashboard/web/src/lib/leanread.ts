/* A chat's reads in parts (bridge/miniapp/server.transcript_for, `lean`).
 *
 * Why: every read used to carry every turn's row and prompt. A Butler's chat of 1,300 turns is
 * mostly its own check-ins, so opening it and each poll after moved 6 MB for a few KB of news.
 *
 * What a reader keeps between its reads is `Rows`: the turn rows it was given and the `rev` that
 * names them. It sends the rev back, the bridge answers with the rows that moved since, and
 * settle() puts them into the kept ones. So whoever merges a read (chat.mergeDelta) still sees
 * every turn as the bridge has it, and an optimistic status here is corrected by the next poll as
 * before. Rows and the cursor go together: a reader that starts over drops both.
 *
 * An older bridge, and a chat read from Claude's own file, answer whole with no `turns_rev`. */
import type { StoreTurn, Transcript } from "../api.ts";

export type Rows = { rev: string; turns: StoreTurn[] };

/** What a lean read says besides its cursor. */
export const leanAsk = (rows: Rows | null): { lean: 1; rev?: string } => (rows ? { lean: 1, rev: rows.rev } : { lean: 1 });

/** An answer with all its turn rows, and what to keep for the next read. `rows`: those it was asked with. */
export function settle(t: Transcript, rows: Rows | null): { t: Transcript; rows: Rows | null } {
  if (t.turns_rev === undefined) return { t, rows: null };
  let turns = t.turns;
  if (rows) {
    const moved = new Map(t.turns.map((x) => [x.id, x]));
    turns = rows.turns.map((x) => {
      const n = moved.get(x.id);
      if (!n) return x;
      moved.delete(x.id);
      return { ...n, prompt: n.prompt || x.prompt, prompt_cut: n.prompt ? n.prompt_cut : x.prompt_cut };
    });
    turns.push(...moved.values());
  }
  return { t: { ...t, turns }, rows: { rev: t.turns_rev, turns } };
}
