/* The chat engine for the screens: one `Sessions` for the app, told when the app leaves the
   screen and when it is back. */
import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { AppState } from "react-native";
import type { ChatSession, Sessions, Snapshot } from "../../../shared/sessions/index.ts";

const Ctx = createContext<Sessions | null>(null);

/** Put it above navigation. `sessions` is made once, outside render. */
export function SessionsProvider({ sessions, children }: { sessions: Sessions; children: ReactNode }) {
  useEffect(() => {
    // iPhone's "inactive" is a glance at the notification shade: still on screen, so nothing changes.
    const sub = AppState.addEventListener("change", (s) => { if (s === "background") void sessions.suspend(); else if (s === "active") sessions.resume(); });
    return () => sub.remove();
  }, [sessions]);
  return <Ctx.Provider value={sessions}>{children}</Ctx.Provider>;
}

export function useSessions(): Sessions {
  const s = useContext(Ctx);
  if (!s) throw new Error("A chat needs a <SessionsProvider>");
  return s;
}

export type OpenSession = { session: ChatSession; now: Snapshot } | { session: null; failed: boolean };
const nothing = () => () => {};

/** The chat while this component is mounted. `failed`: this phone's own storage couldn't be read. */
export function useChatSession(nodeId: string, chatId: string): OpenSession {
  const sessions = useSessions();
  const [got, setGot] = useState<{ of: string; session: ChatSession | null } | null>(null);
  const of = `${nodeId}/${chatId}`;
  useEffect(() => {
    let on = true, mine: ChatSession | null = null;
    sessions.session(nodeId, chatId).then(
      (s) => { if (on) { mine = s; setGot({ of, session: s }); } else sessions.release(s); },
      () => { if (on) setGot({ of, session: null }); });
    return () => { on = false; if (mine) sessions.release(mine); };
  }, [sessions, nodeId, chatId, of]);
  const session = got?.of === of ? got.session : null;
  const now = useSyncExternalStore(useCallback((l: () => void) => (session ? session.subscribe(l) : nothing()), [session]), () => session?.getSnapshot() ?? null);
  return session && now ? { session, now } : { session: null, failed: got?.of === of && !got.session };
}
