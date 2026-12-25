/**
 * Which Butlers a desktop has, as far as it tells this phone.
 *
 * Only the pinned ones, and only at admin: that is GET butlers, and there is no other way
 * to ask. A chat's row doesn't say that it is a Butler. So below admin, and for a Butler
 * that isn't pinned, a person opens the chat, and its board shows itself there.
 */
import type { DesktopClient } from "../node/index.ts";
import type { ButlerClient, ButlerProblem } from "./client.ts";
import type { Pin } from "./wire.ts";

export type Found =
  | { state: "listed"; pins: Pin[] }
  /** The level doesn't include the list. Nothing was asked for. */
  | { state: "not_granted" }
  | { state: "failed"; problem: ButlerProblem };

export async function findButlers(desktop: DesktopClient, butler: ButlerClient): Promise<Found> {
  const who = await desktop.connect();
  if (!who.ok) return { state: "failed", problem: who.problem };
  if (who.value.rights.level !== "admin") return { state: "not_granted" };
  const got = await butler.pins();
  return got.ok ? { state: "listed", pins: got.value } : { state: "failed", problem: got.problem };
}

/** One line under a pinned Butler's name. */
export const pinLine = (p: Pin): string =>
  p.offline ? "Its machine is offline" : p.needs ? `${p.needs} ${p.needs === 1 ? "needs" : "need"} you`
    : p.line || [p.working ? `${p.working} working` : "", p.waiting ? `${p.waiting} waiting` : ""].filter(Boolean).join(", ") || "Nothing running";
