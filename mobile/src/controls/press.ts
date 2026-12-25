/**
 * Whether a press on a row that changes how a chat runs still means what was on screen.
 *
 * A handler can outlive its drawing: a second tap in the same frame, a tap that lands while a new
 * state is being drawn, a sheet that was closed and opened again, another desktop's chat with the
 * same id. So a press carries the `Ticket` of the drawing it belongs to, and counts only when that
 * is the one on screen (`createPress`), when what the phone knows by now is what the drawing said
 * (`standOf`), and when nothing speaks against it. `controls.pick` asks the last two once more
 * right before its write, whoever called it.
 *
 * `standOf` reads the stores themselves, not the last drawing. What nobody told this phone yet it
 * can't know: then the desktop decides, as it does on every write.
 */
import { readOnly, type Chat, type Desktop } from "../../../shared/node/index.ts";
import type { Snapshot } from "../../../shared/sessions/index.ts";
import { shownRun, UNCONFIRMED, type ModeView } from "./mode.ts";

/** Why this phone may not change how that chat runs, by what its desktop last said, or null. `desk` null: gone, or it never answered. */
export function barredBy(desk: Desktop | null, chat: Pick<Chat, "origin" | "mirror" | "node"> | null, deviceId: string | null, name: string): string | null {
  if (!desk) return `${name} isn't connected to this phone now.`;
  if (!chat || deviceId === null) return "It isn't known yet whether this phone may change this chat.";
  const why = readOnly(chat, deviceId, desk.rights);
  return why === null ? null : why === "level" ? `This phone's access on ${name} doesn't include changing this chat.` : "This phone may only read this chat, so it can't change how it runs.";
}

export interface Stand {
  /** All that a row's meaning hangs on, from the open chat and from the desktop's list: either can hear of a change first. */
  key: string;
  /** Why nothing can be changed now, or null. */
  why: string | null;
}
export function standOf(now: Snapshot, row: Chat | null, view: ModeView, barred: string | null, name: string): Stand {
  const is = shownRun(now, view, row), { chat } = now;
  const why = view.unread ? UNCONFIRMED : view.moving ? "This chat's profile or agent is being changed right now. Wait until that is done."
    : now.access === "unknown" ? `Connecting to ${name}…`
      : now.access !== "drive" ? "This phone may only read this chat, so it can't change how it runs."
        : now.link !== "online" ? `${name} isn't connected. Nothing can be changed now.`
          : barred ?? (now.busy ? "Something is being sent. Wait for it first." : null);
  return { why, key: JSON.stringify([now.nodeId, now.chatId, now.access, chat?.origin ?? row?.origin ?? null, row?.agent ?? null, row?.account ?? null, row?.profile_id ?? null, row?.model ?? null, row?.effort ?? null, row?.permission_mode ?? null, is.profile, is.model, is.mode, is.effort, view.ask?.who ?? null, view.ask?.state ?? null]) };
}

/** One drawing of the sheet. A new object each time: when it opens, when `key` changes, when a pick is over. */
export interface Ticket { key: string }

/** Which drawing is on screen, for one sheet. */
export function createPress() {
  let on: Ticket | null = null;
  const good = (t: Ticket, now: Stand) => on === t && now.why === null && now.key === t.key;
  return {
    /** After each drawing. Null: shut, locked or gone. */
    show(t: Ticket | null): void { on = t; },
    good,
    /** Uses the drawing up: the next press needs a new one. */
    take(t: Ticket, now: Stand): boolean {
      if (!good(t, now)) return false;
      on = null;
      return true;
    },
  };
}
