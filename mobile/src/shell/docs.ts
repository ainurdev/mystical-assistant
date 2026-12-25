/** Whether words may be put into a chat's message box, and putting them there: one step, with no wait
 *  between the look and the write, so nothing can come in between (shared/projectDocs, `Draft`).
 *  Anything that isn't known counts as taken. It never sends.
 *  Words that a person agreed to a moment ago (shared/rivendellTasks) go the same way, and only while that person is still there. */
import type { Draft } from "../../../shared/projectDocs/index.ts";
import type { ChatSession, Snapshot } from "../../../shared/sessions/index.ts";
import type { Tray } from "../controls/tray.ts";

/** No words, none that may have left, no file in any state, and nothing on its way. */
export function composerIsFree(now: Pick<Snapshot, "link" | "draft" | "busy" | "held">, tray: Tray): boolean {
  return now.link === "online" && now.draft.text === "" && !now.draft.unsure && now.busy === null && now.held === null
    && tray.files.length === 0 && tray.busy === null && tray.doubt === null && tray.answer === null;
}

/** `s`: the chat on screen. `tray`: its files, read at that moment. */
export function draftInto(s: Pick<ChatSession, "nodeId" | "chatId" | "getSnapshot" | "setDraft">, tray: () => Tray): Draft {
  return ({ nodeId, chatId, text }) => {
    if (s.nodeId !== nodeId || s.chatId !== chatId) return "failed";
    const now = s.getSnapshot(), had = now.draft.key;
    if (now.access !== "drive" || now.received) return "failed";
    if (!composerIsFree(now, tray())) return "occupied";
    s.setDraft(text); // other words get a key of their own (session.ts), so no earlier message's is used again
    const { draft } = s.getSnapshot();
    return draft.text === text && draft.key !== had ? "placed" : "failed";
  };
}

/** `still`: the page they were agreed to on is still in front, and its desktop still lets this phone in. `held`: why this chat takes no message now. */
export function agreedInto(put: Draft, o: { still(): boolean; held(): string | null }): Draft {
  return (d) => (!o.still() ? "failed" : o.held() !== null ? "occupied" : put(d));
}
