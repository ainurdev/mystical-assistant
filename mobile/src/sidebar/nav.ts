/* Where you are: the sidebar, a chat over it, a detail panel over the chat, and any sheets on
   top. Plain data and plain steps, so Back is one rule and `nav.check.ts` can run it. */
import { sameChat } from "./model";
import type { OpenChat } from "./types";

export type Sheet =
  | { k: "workspaces" } | { k: "options" } | { k: "settings" } | { k: "notifications" } | { k: "pairing" } | { k: "actions" }
  | { k: "machine"; id: string }
  /** That desktop's Rivendell jobs. */
  | { k: "jobs"; id: string }
  /** A new chat, in this project when you came from its row. */
  | { k: "new"; machine?: string; project?: string; /** For an empty message only: what is written there stays. */ words?: string };

export interface NavState { chat: OpenChat | null; detail: string | null; sheets: Sheet[] }

/** What a new chat's message is once the sheet opened with `words`: a person's own, also one being sent, is never replaced or added to. */
export const wordsInto = (text: string, busy: boolean, words?: string): string => (words && !busy && !text.trim() ? words : text);

export const HOME: NavState = { chat: null, detail: null, sheets: [] };

/** A chat, on top of the sidebar whatever was open. The same chat keeps its place unless a
 *  search asks for a message in it. */
export const showChat = (s: NavState, chat: OpenChat): NavState =>
  ({ chat: sameChat(s.chat, chat) && !chat.target ? s.chat : chat, detail: null, sheets: [] });
export const showDetail = (s: NavState, tab: string): NavState => (s.chat ? { ...s, detail: tab, sheets: [] } : s);
export const pushSheet = (s: NavState, sheet: Sheet): NavState => ({ ...s, sheets: [...s.sheets, sheet] });
export const dropSheets = (s: NavState): NavState => (s.sheets.length ? { ...s, sheets: [] } : s);

/** Everything of a desktop that is no longer paired; what else is open stays, such as the settings
 *  you removed it in. */
export function leaveMachine(s: NavState, id: string): NavState {
  const gone = s.chat?.machine === id, sheets = s.sheets.filter((x) => !((x.k === "machine" || x.k === "jobs") && x.id === id));
  return gone || sheets.length !== s.sheets.length ? { chat: gone ? null : s.chat, detail: gone ? null : s.detail, sheets } : s;
}

/** One step back, or null on the sidebar itself: then Android may leave the app. */
export function stepBack(s: NavState): NavState | null {
  if (s.sheets.length) return { ...s, sheets: s.sheets.slice(0, -1) };
  if (s.detail) return { ...s, detail: null };
  if (s.chat) return { ...s, chat: null };
  return null;
}
