/* The open chat as the palette sees it, from what its own screen already holds. Asks nobody. */
import { agree, type Place } from "../../../shared/actionPalette/index.ts";
import type { ChatSession } from "../../../shared/sessions/index.ts";
import { shownRun } from "../controls/mode.ts";
import type { PhoneControls } from "../controls/phone.ts";

/** The part of a place that only an open chat has. */
export type InChat = Pick<Place, "chat" | "runs" | "models" | "model" | "hold" | "files">;
export const NO_CHAT: InChat = { chat: null, runs: null, models: null, model: null, hold: null, files: 0 };
export type Held = Pick<PhoneControls, "rowOf" | "modes" | "trays" | "blocked" | "barred">;

export function inChat(session: ChatSession, controls: Held, models: Place["models"]): InChat {
  const { nodeId, chatId } = session, now = session.getSnapshot(), row = controls.rowOf(nodeId, chatId).get(), tray = controls.trays.of(nodeId, chatId).get();
  return { chat: now, runs: agree(now.mode.who, row), models, model: shownRun(now, controls.modes.of(nodeId, chatId).get(), row).model, 
    // The Model step's own guard: the desktop's last word on this phone's access can be newer than the chat's.
    hold: controls.blocked(nodeId, chatId) ?? (now.chat && controls.barred(nodeId, now.chat)), files: tray.files.length + (tray.busy ? 1 : 0) };
}

/** Into an empty message box only. A session that is closed or busy ignores it, so what it has afterwards decides. */
export function putDraft(session: ChatSession, text: string): boolean {
  if (session.getSnapshot().draft.text) return false;
  session.setDraft(text);
  return session.getSnapshot().draft.text === text;
}
