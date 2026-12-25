/* One chat's limit on the screen: limits.ts holds it, so the row and the page show the same, and drawing one of them
   anew asks nothing. Never on a timer. */
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import type { Reading } from "../../../shared/limitRecovery/index.ts";
import type { LimitNow, Limits } from "./limits";

export interface LimitView extends LimitNow {
  again: () => void;
  take: (r: Reading) => void;
}

export function useLimit(limits: Limits, nodeId: string, chatId: string): LimitView {
  const chat = limits.chat(nodeId, chatId), now = useSyncExternalStore(chat.subscribe, chat.get);
  const again = useCallback(() => chat.look(), [chat]), take = useCallback((r: Reading) => chat.take(r), [chat]);
  return { ...now, again, take };
}

/** Under the open chat, and mounted as long as that is. `key` and `said`: limitNews. */
export function useFollowLimit(limits: Limits, nodeId: string, chatId: string, key: string | null, said: string | null): void {
  useEffect(() => { limits.chat(nodeId, chatId).follow(key, said); }, [limits, nodeId, chatId, key, said]);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => { if (s === "active") limits.chat(nodeId, chatId).back(); else if (s === "background") limits.chat(nodeId, chatId).away(); });
    return () => { sub.remove(); limits.chat(nodeId, chatId).close(); };
  }, [limits, nodeId, chatId]);
}
