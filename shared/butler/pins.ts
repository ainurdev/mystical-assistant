/**
 * Which Butlers a desktop has, as far as it tells this phone.
 *
 * The pinned ones come from GET butlers, at admin only. Any other is found in the chat
 * list, whose rows say `butler: true` (_session_brief), from work up. At "run" the desktop
 * lists nothing, and this asks for nothing.
 *
 * Three things that look alike there, and here only the first is offered:
 *  - Pinned: a card at the top of that desktop's sidebar. Unpinning takes the card away and
 *    nothing else; the Butler, its tasks and chats go on, and it can be pinned again.
 *  - Dismissed: out of the shortcuts in its project's title row on the desktop, until
 *    somebody writes to it (butler/dismiss, admin). The phone has no such shortcuts.
 *  - Stepped down: the chat stops being a Butler (butler/step-down). Left to the desktop.
 */
import type { Chat, DesktopClient } from "../node/index.ts";
import type { ButlerClient, ButlerProblem } from "./client.ts";
import { isObject, type Pin } from "./wire.ts";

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

/** What a Butler's or a task's row in the chat list adds, from this bridge on (shared/node wire.ts doesn't name it). */
type ButlerRow = Chat & { butler?: boolean; butler_name?: string; butler_of?: { butler: string; task: string; seq: number } };
/** Whether a row of the chat list is a Butler. Null: an older desktop doesn't say, so its board has to be asked. */
export const isButlerRow = (c: Chat): boolean | null => ((c as ButlerRow).butler === undefined ? null : (c as ButlerRow).butler === true);
/**
 * The same of the chat's own stored row (GET sessions/<id>), another shape than the list's: what the desktop
 * keeps of a Butler, as JSON text, and null for any other chat. This one can let a button work, so only what says
 * since when it is a Butler counts (butler.elevate). A row without it, or one that can't be made out, says no.
 */
export function storedButler(row: object): boolean {
  let { butler: b } = row as { butler?: unknown };
  if (typeof b === "string") try { b = JSON.parse(b) as unknown; } catch { return false; }
  return isObject(b) && typeof b.since === "number" && b.since > 0;
}
/** Of that same row, for a copy of another machine's chat: whether the desktop marked it a Butler's when it last compared (node_mirror.py). It has no `since`, so it lets nothing work but a pin. */
export function copiedButler(row: { origin?: string | null; butler?: unknown }): boolean {
  let { butler: b } = row;
  if (typeof b === "string") try { b = JSON.parse(b) as unknown; } catch { return false; }
  return !!row.origin?.startsWith("mirror:") && isObject(b) && b.by === "mirror" && b.since === null;
}
/** The Butlers among chats this phone was let list, pinned or not. */
export const butlersIn = (chats: readonly Chat[]): { id: string; name: string; project: string }[] =>
  chats.filter((c) => isButlerRow(c) === true).map((c) => ({ id: c.id, name: (c as ButlerRow).butler_name || c.title || "Butler", project: c.project }));
/** The Butler whose task this chat is: a way back that needs no memory of having come from there. */
export function butlerOf(c: Chat): { chatId: string; seq: number } | null {
  const of = (c as ButlerRow).butler_of;
  return of && typeof of.butler === "string" && typeof of.seq === "number" ? { chatId: of.butler, seq: of.seq } : null;
}

/** One line under a pinned Butler's name. */
export const pinLine = (p: Pin): string =>
  p.offline ? "Its machine is offline" : p.needs ? `${p.needs} ${p.needs === 1 ? "needs" : "need"} you`
    : p.line || [p.working ? `${p.working} working` : "", p.waiting ? `${p.waiting} waiting` : ""].filter(Boolean).join(", ") || "Nothing running";
