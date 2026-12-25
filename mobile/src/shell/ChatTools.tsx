/* What the app adds to an open chat's words: suggestions for the message being typed, pinned messages, and
   an explanation or a translation of a passage. Each reads
   the open chat and the lists itself, so it goes with whichever hears first that access is gone (latest.ts). */
import { useMemo, useSyncExternalStore, type ComponentProps, type ReactNode } from "react";
import type { DraftOwner } from "../../../shared/composerSuggestions/index.ts";
import type { ChatRecord, Jumps, PinBoards } from "../../../shared/messagePins/index.ts";
import type { Lists } from "../../../shared/deviceRuns/index.ts";
import { receivedChat } from "../../../shared/node/index.ts";
import type { ChatSession, Snapshot } from "../../../shared/sessions/index.ts";
import { ChatAsideHost, gateOf, type ChatAside } from "../chatAside";
import { SuggestionList, type ComposerSuggestions, type SuggestBox } from "../composerSuggestions";
import type { Desktops } from "../data/desktops";
import { ChatPins, FoundJump, PinnedMessages, recordOf, usePinRecord } from "../messagePins";
import { SessionDetail, useChatSession } from "../sessions";
import type { ChatContext } from "../sidebar";
import { openLabel } from "./chatLabel";
import { asOfNow, levelNow, pinsAsOfNow } from "./latest";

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

/** Inside `WithPins`: where a found message is shown in its place. Each step asks the open chat and the lists anew. */
export function WithFound({ jumps, desktops, lists, at, desktop, front, children }: { jumps: Jumps; desktops: Desktops; lists: Lists; at: ChatContext; desktop: string; front: boolean; children: ReactNode }) {
  const { machine: nodeId, id: chatId } = at.ref, { session } = useChatSession(nodeId, chatId);
  const record = () => { const r = session && recordOf(session, session.getSnapshot()); return r && pinsAsOfNow(desktops, r); };
  const readable = () => {
    const row = lists(nodeId)?.find((r) => (r as { id?: unknown }).id === chatId) as Parameters<typeof receivedChat>[0] | undefined;
    return !!session && asOfNow(desktops, session.getSnapshot()).desktop !== null && !(row && receivedChat(row));
  };
  return <FoundJump jumps={jumps} nodeId={nodeId} chatId={chatId} desktop={desktop} session={session} record={record} readable={readable} front={front}>{children}</FoundJump>;
}

/** The Session tab's facts, with the chat's pinned messages under them. `onGo` leaves the panel for the chat. */
export function DetailWithPins({ boards, desktops, at, desktop, onGo, above }: { boards: PinBoards; desktops: Desktops; at: ChatContext; desktop: string; onGo: () => void; above: ComponentProps<typeof SessionDetail>["above"] }) {
  const open = useChatSession(at.ref.machine, at.ref.id), record = usePinsNow(desktops, open);
  return (
    <SessionDetail nodeId={at.ref.machine} chatId={at.ref.id} machineName={at.machine?.name} above={above}>
      {open.session && !open.now.received && <PinnedMessages boards={boards} nodeId={at.ref.machine} chatId={at.ref.id} desktop={desktop} record={record} older={open.now.older} onOlder={() => void open.session.loadOlder()} onGo={onGo} />}
    </SessionDetail>
  );
}

/** Round a chat: a passage of an answer, explained or translated by that desktop after a person's yes to exactly what goes out. */
export function WithAside({ aside, desktops, at, desktop, children }: { aside: ChatAside; desktops: Desktops; at: ChatContext; desktop: string; children: ReactNode }) {
  useSyncExternalStore(desktops.subscribe, desktops.data);
  const { machine: nodeId, id: chatId } = at.ref, open = useChatSession(nodeId, chatId), now = open.session && !open.now.received ? open.now : null;
  const gate = now && gateOf({ online: now.link === "online", access: now.access, level: levelNow(desktops, nodeId, now.desktop?.rights.level), chat: now.chat });
  return <ChatAsideHost aside={aside} nodeId={nodeId} chatId={chatId} desktop={desktop} chat={openLabel(now, null, at)} gate={gate} locale={Intl.DateTimeFormat().resolvedOptions().locale}>{children}</ChatAsideHost>;
}
