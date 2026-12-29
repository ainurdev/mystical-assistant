/**
 * What a desktop says about computer use in one chat, read field by field.
 *
 * From bridge/computer.py `status` at 89bc66d1, over GET sessions/<id>/computer. It comes from the bridge's
 * memory: reading it reaches no screen, no app and no agent. It says nothing of which turn drives, or since when.
 *
 * Three things in it are private and go no further than this file: `busy_with` is another chat's title,
 * `apps` are names an agent wrote, and `app.signed` is the name on a signing certificate. What is kept is
 * that another chat drives, and how many apps this one was given.
 */
export interface ComputerSeen {
  /**
   * - `driving`: this chat holds the desktop. Nobody else can at the same time.
   * - `other`: another chat holds it.
   * - `free`: no chat does.
   * - `not_mac`: that desktop can't be driven at all.
   */
  now: "driving" | "other" | "free" | "not_mac";
  /** The chat's own switch, under Tools. */
  on: boolean;
  /** Apps this chat was allowed. They stay allowed after the drive and its turn. */
  apps: number;
  /** What it asked of the desktop in this drive. A batch is one. 0 unless `driving`. */
  actions: number;
  /** Mystical.app, which does the clicking, asked for work in the last 30 seconds. */
  appHeard: boolean;
}

export const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isCount = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;

/** Null: not an answer this app knows, or one that contradicts itself. Then nothing of it is shown. */
export function readStatus(b: unknown): ComputerSeen | null {
  if (!isObject(b) || !isObject(b.app) || !Array.isArray(b.apps)) return null;
  const { available, on, driving, busy_with: other, actions } = b, appHeard = b.app.online, apps = b.apps.length;
  if (typeof available !== "boolean" || typeof on !== "boolean" || typeof driving !== "boolean" || typeof appHeard !== "boolean") return null;
  if (!isCount(actions) || (other !== null && typeof other !== "string") || !b.apps.every((a) => typeof a === "string")) return null;
  // One chat holds the desktop at a time, only a Mac's, with an app allowed and one thing done.
  // `on` may be false while it drives: switching off saves the switch first, and then stops.
  if (driving ? other !== null || !available || !apps || !actions : actions > 0) return null;
  if (!available) return other === null && !on ? { now: "not_mac", on, apps: 0, actions: 0, appHeard: false } : null;
  return { now: driving ? "driving" : other !== null ? "other" : "free", on, apps, actions, appHeard };
}
