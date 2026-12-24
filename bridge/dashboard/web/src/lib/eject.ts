/** Run a queued prompt in a new session (the ↗ on its row): make the session, move the prompt in.
 *
 *  The move can fail two ways, and they need opposite care. A refusal is the bridge's own answer
 *  (409 with its `why`): nothing moved, so the session just made is put away, and only if the bridge
 *  finds it unused (archive-unused). Anything else, a lost reply, a 500, a body that didn't parse,
 *  says nothing about the move: the prompt may be running over there. So the session is never
 *  touched then; the two queues are read to see where the prompt is, and the words say what was found.
 */
import { may, type QueueRow } from "./queuerow.ts";

export interface EjectApi {
  rows: (session: string) => Promise<QueueRow[]>;
  create: () => Promise<{ id: string }>;
  move: (item: string, to: string) => Promise<unknown>;
  archiveUnused: (session: string) => Promise<unknown>;
}

/** The bridge read the request and said no, as opposed to an answer that never came or made no sense. */
export function refused(e: unknown): boolean {
  const x = e as { status?: number; data?: { why?: unknown } } | null;
  return x?.status === 409 && typeof x.data?.why === "string";
}

/** What to tell the user, or null when the prompt is in its new session. Short: a toast shows one line. */
export async function eject(api: EjectApi, from: string, item: string): Promise<string | null> {
  const row = (await api.rows(from)).find((q) => q.id === item);
  if (!row) return "That prompt isn't waiting here any more, so no new session was made.";
  if (!may(row, "move")) return row.automatic ? "That's a Butler update: it stays with its Butler."
    : "That prompt already started, or is a step of a batch, so it stays here.";
  const { id: to } = await api.create();
  try {
    await api.move(item, to);
    return null;
  } catch (e) {
    if (refused(e)) {
      await api.archiveUnused(to).catch(() => {});    // it says no when anything is in there: then it stays
      return (e as Error).message;
    }
  }
  const has = (sid: string) => api.rows(sid).then((q) => q.some((x) => x.id === item), () => null);
  const there = await has(to);
  if (there) return null;
  if (there === false && await has(from)) return "Not moved: your prompt is still queued here. The new session is empty.";
  return "Your prompt may be running in the new session. Look there before you send it again.";
}
