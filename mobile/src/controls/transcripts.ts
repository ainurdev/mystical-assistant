/* Search in the sidebar: what its `onSearch` and `transcripts` take, and what its hits open. */
import { useCallback, useEffect, useRef } from "react";
import type { MessageRef } from "../../../shared/node/index.ts";
import type { OpenChat, Scope, SidebarData, TranscriptResult } from "../sidebar";
import { useStore } from "./parts";
import type { PhoneControls } from "./phone.ts";

export function useTranscripts(controls: PhoneControls, data: SidebarData): { onSearch: (query: string, scope: Scope) => void; transcripts: TranscriptResult | undefined } {
  const now = useRef(data);
  useEffect(() => { now.current = data; });
  const transcripts = useStore(controls.transcripts);
  return { transcripts, onSearch: useCallback((query, scope) => { void controls.transcripts.search(query, scope, now.current); }, [controls]) };
}

/** The message a chat was opened for, or null. */
export const targetOf = (chat: OpenChat): MessageRef | null =>
  (chat.target ? { nodeId: chat.machine, project: chat.project ?? null, chatId: chat.id, turnId: chat.target.turn, seq: chat.target.seq } : null);
