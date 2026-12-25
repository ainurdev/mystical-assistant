/* What the app adds to an open chat's words: suggestions for the message being typed, and pinned messages. Each reads
   the open chat and the lists itself, so it goes with whichever hears first that access is gone (latest.ts). */
import { useMemo, useSyncExternalStore, type ReactNode } from "react";
import type { DraftOwner } from "../../../shared/composerSuggestions/index.ts";
import type { ChatRecord, PinBoards } from "../../../shared/messagePins/index.ts";
import type { ChatSession, Snapshot } from "../../../shared/sessions/index.ts";
import { SuggestionList, type ComposerSuggestions, type SuggestBox } from "../composerSuggestions";
import type { Desktops } from "../data/desktops";
import { ChatPins, PinnedMessages, usePinRecord } from "../messagePins";
import { SessionDetail, useChatSession } from "../sessions";
import type { ChatContext } from "../sidebar";
import { asOfNow, pinsAsOfNow } from "./latest";

/** Over the message field. A press is judged by what is true at that press, and not by what was drawn. */
export function Suggestions({ engine, desktops, now, session, box }: { engine: ComposerSuggestions; desktops: Desktops; now: Snapshot; session: ChatSession; box: SuggestBox }) {
  useSyncExternalStore(desktops.subscribe, desktops.data);
  const owner = useMemo<DraftOwner>(() => ({ getSnapshot: () => asOfNow(desktops, session.getSnapshot()), setDraft: session.setDraft }), [desktops, session]);
  return <SuggestionList engine={engine} now={asOfNow(desktops, now)} session={owner} box={box} desktop={now.desktop?.info.name ?? "that desktop"} project={now.project?.split("/").pop() || "this project"} />;
}

/** The same object until the chat, or this phone's access, changes. */
function usePinsNow(desktops: Desktops, open: ReturnType<typeof useChatSession>): ChatRecord | null {
  useSyncExternalStore(desktops.subscribe, desktops.data);
  const record = usePinRecord(open), now = record && pinsAsOfNow(desktops, record), level = now?.level ?? null;
  return useMemo(() => (record && level !== record.level ? { ...record, level } : record), [record, level]);
}

/** Round a chat: a pin under each message that can be pinned. */
export function WithPins({ boards, desktops, at, desktop, children }: { boards: PinBoards; desktops: Desktops; at: ChatContext; desktop: string; children: ReactNode }) {
  const record = usePinsNow(desktops, useChatSession(at.ref.machine, at.ref.id));
  return <ChatPins boards={boards} nodeId={at.ref.machine} chatId={at.ref.id} record={record} desktop={desktop}>{children}</ChatPins>;
}

/** The Session tab's facts, with the chat's pinned messages under them. `onGo` leaves the panel for the chat. */
export function DetailWithPins({ boards, desktops, at, desktop, onGo }: { boards: PinBoards; desktops: Desktops; at: ChatContext; desktop: string; onGo: () => void }) {
  const open = useChatSession(at.ref.machine, at.ref.id), record = usePinsNow(desktops, open);
  return (
    <SessionDetail nodeId={at.ref.machine} chatId={at.ref.id} machineName={at.machine?.name}>
      {open.session && !open.now.received && <PinnedMessages boards={boards} nodeId={at.ref.machine} chatId={at.ref.id} desktop={desktop} record={record} older={open.now.older} onOlder={() => void open.session.loadOlder()} onGo={onGo} />}
    </SessionDetail>
  );
}
