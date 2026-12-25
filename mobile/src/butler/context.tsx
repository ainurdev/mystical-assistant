/* The Butlers for the screens: one `Butlers` for the app, told when the app leaves the screen
   and when it is back. */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { AppState } from "react-native";
import type { ButlerDesk, Butlers, DeskSnapshot } from "../../../shared/butler/index.ts";
import type { DetailTab } from "../sidebar";

const Ctx = createContext<Butlers | null>(null);

/** Put it above navigation. `butlers` is made once, outside render. */
export function ButlersProvider({ butlers, children }: { butlers: Butlers; children: ReactNode }) {
  useEffect(() => {
    // As SessionsProvider: iPhone's "inactive" is a glance, the app is still on screen.
    const sub = AppState.addEventListener("change", (s) => { if (s === "background") butlers.suspend(); else if (s === "active") butlers.resume(); });
    return () => sub.remove();
  }, [butlers]);
  return <Ctx.Provider value={butlers}>{children}</Ctx.Provider>;
}

export function useButlers(): Butlers {
  const b = useContext(Ctx);
  if (!b) throw new Error("A Butler needs a <ButlersProvider>");
  return b;
}

export interface OpenDesk { desk: ButlerDesk; now: DeskSnapshot }
const nothing = () => () => {};

/** The desk of a chat while this component is mounted, kept fresh every `everyMs`. Null for no chat, and until it is there. */
export function useButler(nodeId: string | null, chatId: string | null, everyMs = 15_000): OpenDesk | null {
  const butlers = useButlers();
  const [desk, setDesk] = useState<ButlerDesk | null>(null);
  useEffect(() => {
    if (nodeId === null || chatId === null) return;
    let on = true, mine: ButlerDesk | null = null, stop = () => {};
    butlers.desk(nodeId, chatId).then((d) => {
      if (!on) { butlers.release(d); return; }
      mine = d; stop = d.watch(everyMs); setDesk(d);
    }, () => {});
    return () => { on = false; stop(); if (mine) butlers.release(mine); };
  }, [butlers, nodeId, chatId, everyMs]);
  const own = desk?.nodeId === nodeId && desk?.chatId === chatId ? desk : null;
  const now = useSyncExternalStore(useCallback((l: () => void) => (own ? own.subscribe(l) : nothing()), [own]), () => own?.getSnapshot() ?? null);
  return own && now ? { desk: own, now } : null;
}

export const BUTLER_TAB: DetailTab = { key: "butler", icon: "concierge-bell", label: "Butler" };

/** The right panel's tabs for the open chat: the Butler's first where the chat is one, else `base` as it is.
 *  `isButler` false, from isButlerRow of its list row, saves asking the desktop. */
export function useButlerTabs(open: { machine: string; id: string } | null, base: DetailTab[], isButler?: boolean | null): DetailTab[] {
  const ask = isButler === false ? null : open, at = useButler(ask?.machine ?? null, ask?.id ?? null), is = !!at?.now.board;
  return useMemo(() => (is ? [BUTLER_TAB, ...base] : base), [is, base]);
}
