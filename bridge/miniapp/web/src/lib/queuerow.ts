/** One row of a session's prompt queue, as both apps draw it (bridge/queue_manager.py). Same
 *  file in both apps.
 *  An automatic row is news the bridge queued for a Butler about its own tasks: it shows and
 *  counts like the rest, and nobody can change it. The server says which rows those are, by who
 *  sent them; never tell from the words, since a prompt you type may start with "[mystical]" too. */

/** What a person can do to one row. `can` lists what the server would take right now. */
export type RowOp = "steer" | "move" | "remove" | "rewrite" | "bump" | "reorder" | "cancel" | "retry";

export interface QueueRow {
  id: string;
  text: string;
  automatic?: boolean;     // none of these three from a bridge older than them: an ordinary row
  label?: string | null;   // an automatic row's one line: "#14 “Fix the login” stopped"
  can?: RowOp[];
  files?: number;          // how many pictures and files go with it
}

/** Offer this control on this row? A bridge that sends no `can` is asked, except to rewrite:
 *  new words are offered, and sent, only where the bridge says it can keep them (lib/queueedit). */
export const may = (q: QueueRow, op: RowOp): boolean => !q.automatic && (q.can?.includes(op) ?? op !== "rewrite");

/** An automatic row's whole message, without the tag it opens with: the row's own label says that. */
export const noticeText = (q: QueueRow): string => q.text.replace(/^\[mystical\]\s+/, "");

/** An automatic row's one line. */
export const noticeLine = (q: QueueRow): string => q.label || noticeText(q).split("\n")[0];

/** The rows in the order they run: automatic ones that wait go behind yours (PreviewQueue._advance). */
export function inRunOrder<T extends { automatic?: boolean; status?: string }>(rows: T[]): T[] {
  const behind = (q: T) => !!q.automatic && (q.status ?? "queued") === "queued";
  return [...rows.filter((q) => !behind(q)), ...rows.filter(behind)];
}
