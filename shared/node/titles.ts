/**
 * What to call a chat whose title is no name, but the start of a message that Mystical wrote for the model.
 *
 * A chat nobody named gets the first 60 letters of its first message (store.py start_turn at cc07d702, and at 425b5740,
 * whose search alone knows better). In an empty chat made a Butler that is a check-in, which quotes its tasks, and after a
 * device run its report, with the device's name. On another machine it is a task's brief with the standing orders behind
 * it, or what a moved chat brings along.
 *
 * A row doesn't say who named its chat, so the words decide, and only how they begin: a quote further on is somebody's
 * own. A name that a person gave and that begins just so is held back too. That says nothing of whose chat it is or what
 * may be done in it. A name that a model made of such a message can't be told from another.
 */
interface Named { id: string; title: string | null; origin?: string | null; mirror?: { origin?: string | null } | null }

const flat = (s: string): string => s.split(/\s+/).filter(Boolean).join(" ");
/** Whether a title is the start of what Mystical wrote for the model. */
export const echoes = (title: string | null): boolean => /(?:^|--- )\[mystical\] |^⏮ |^The device run you sent finished/.test(flat(title ?? ""));
/** What the desktop puts in front of a message to a chat that moved there (node_run.py catch_up), and behind a brief for another machine (butler.py _start). */
const MOVED = "This chat also ran on another machine. What happened";
const REMOTE = "This runs on another machine than the Butler: if you change code, make your own branch first (never commit on the default branch).";

/** The title, or what to show and look through in its place. A task's chat got its name from its Butler, and never from a message. */
export function plainTitle(c: Named): string | null {
  const { title } = c, from = c.mirror?.origin ?? c.origin ?? "", held = `Chat, name not shown (id …${c.id.slice(-6)})`;
  if (!title || from === "butler") return title;
  if (echoes(title)) return held;
  if (!from.startsWith("node:")) return title;             // only what came from another machine can have these two
  if (title.startsWith(MOVED)) return held;
  const at = title.lastIndexOf("\n\n"), rest = title.slice(at + 2).replace(/ \(copy\)$/, "").trimEnd();
  return at > 0 && rest.length > 11 && REMOTE.startsWith(rest) ? title.slice(0, at).trimEnd() : title;
}
/** Whether a chat goes by another name here than at its desktop because of that. */
export const heldTitle = (c: Named): boolean => plainTitle(c) !== c.title;
