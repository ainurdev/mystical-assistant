/** The app put together: the sidebar as home, over the data of the paired desktops, with the chat,
 *  pairing and settings in its slots. One connection, one set of chats and one pairing for all. */
import { addNetworkStateListener } from "expo-network";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { AppState, useColorScheme, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { createMystical } from "../../../shared/node/index.ts";
import { createDesktops } from "../data/desktops";
import { keepIn } from "../data/keep";
import { createPairing, DesktopConnection, PairDesktop, PairedDesktops } from "../pairing";
import type { Parts } from "../parts";
import { ChatBody, SessionDetail, SessionsProvider } from "../sessions";
import { DETAIL_TABS, SidebarShell, toPrefs, useSidebarNav, type SidebarPrefs } from "../sidebar";
import { confirmStart } from "./confirm";
import { useFonts } from "./fonts";
import { toLook, worn, type LookPrefs } from "./look";
import { Settings } from "./Settings";
import { shield } from "./shield";

/** How often the lists are read while the app is in front. */
const EVERY_MS = 10_000;
/** The right panel's tabs that are built. */
const TABS = DETAIL_TABS.filter((t) => t.key === "session");

export function createApp({ node, storage, tools }: Parts) {
  const app = createMystical(node), keep = keepIn(storage), desktops = createDesktops(app, storage), { sessions } = desktops;
  const fresh = (id: string | null) => { void desktops.clear(id).then(desktops.refresh); };
  const pairing = createPairing({ app, forgetAll: node.forgetAll, onPaired: (n) => fresh(n.id), onMoved: desktops.retry, onForgotten: fresh });

  /** On another network an old connection may hang for a minute. Every chat starts over, as after the background. */
  async function reconnect(): Promise<void> {
    await sessions.suspend();
    await node.disconnect?.().catch(() => {});
    if (AppState.currentState !== "active") return;
    sessions.resume();
    void desktops.refresh();
  }

  /** A stored setting: null until it is read, so a default never overwrites what was kept. */
  function useKept<T>(key: string, read: (v: unknown) => T): [T | null, (next: T) => void] {
    const [value, setValue] = useState<T | null>(null);
    useEffect(() => { void keep.load(key).then((v) => setValue(read(v))); }, [key, read]);
    return [value, useCallback((next: T) => { setValue(next); void keep.save(key, next); }, [key])];
  }

  return function App() {
    const [prefs, setPrefs] = useKept<SidebarPrefs>("sidebar", toPrefs), [look, setLook] = useKept<LookPrefs>("look", toLook);
    const light = useColorScheme() === "light", theme = worn(look ?? toLook(null), light);
    const fonts = useFonts(theme), nav = useSidebarNav();
    const data = useSyncExternalStore(desktops.subscribe, desktops.data);
    const [pulled, setPulled] = useState(false);

    useEffect(() => {
      let timer: ReturnType<typeof setInterval> | undefined, net = "";
      const run = (state: string | null | undefined) => {
        clearInterval(timer);
        // The provider below has told the chats already: its listener is the older one.
        if (state === "background") void node.disconnect?.().catch(() => {});
        if (state !== "active") return;
        void desktops.refresh();
        timer = setInterval(() => void desktops.refresh(), EVERY_MS);
      };
      run(AppState.currentState);
      const sub = AppState.addEventListener("change", run);
      const way = addNetworkStateListener(({ type, isConnected }) => {
        const now = `${type}/${isConnected}`, moved = net !== "" && net !== now;
        net = now;
        if (moved && AppState.currentState === "active") void reconnect();
      });
      return () => { clearInterval(timer); sub.remove(); way.remove(); };
    }, []);

    // Secure storage that can't be opened isn't "no desktop paired": show it where it can be mended.
    const vault = useSyncExternalStore(pairing.vault.subscribe, pairing.vault.get), { openSheet } = nav;
    useEffect(() => { void pairing.vault.check(); }, []);
    useEffect(() => { if (vault === "broken") openSheet({ k: "settings" }); }, [vault]); // eslint-disable-line react-hooks/exhaustive-deps

    // What you picked on a desktop goes with it.
    useEffect(() => {
      if (!prefs || data.loading) return;
      const has = (id: string) => data.machines.some((m) => m.id === id);
      const next = { ...prefs, machine: prefs.machine && has(prefs.machine) ? prefs.machine : null, shut: prefs.shut.filter((k) => has(k.split("\n")[0]!)),
        workspaces: Object.fromEntries(Object.entries(prefs.workspaces).filter(([id]) => has(id))) };
      if (JSON.stringify(next) !== JSON.stringify(prefs)) setPrefs(next);
    }, [prefs, data, setPrefs]);

    if (!prefs || !look) return <View style={{ flex: 1, backgroundColor: theme.c.canvas }} />;
    const pair = () => nav.openSheet({ k: "pairing" }), connection = (id: string) => nav.openSheet({ k: "machine", id });
    return (
      <SafeAreaProvider>
        <SessionsProvider sessions={sessions}>
          <SidebarShell nav={nav} theme={theme} fonts={fonts} data={data} prefs={prefs} onPrefs={setPrefs} details={TABS}
            onStart={(q) => desktops.start(q, confirmStart)} onRetry={desktops.retry}
            refreshing={pulled} onRefresh={() => { setPulled(true); void desktops.refresh().finally(() => setPulled(false)); }}
            slots={{
              chat: (at) => <ChatBody nodeId={at.ref.machine} chatId={at.ref.id} machineName={at.machine?.name}
                onOpenChat={(to) => nav.openChat({ machine: to.nodeId, id: to.chatId, project: to.project, title: to.title })} />,
              detail: (_tab, at) => <SessionDetail nodeId={at.ref.machine} chatId={at.ref.id} machineName={at.machine?.name} />,
              machine: (m) => <DesktopConnection pairing={pairing} nodeId={m.id} name={m.name} shield={shield} onPair={pair} />,
              pairing: () => <PairDesktop pairing={pairing} shield={shield} onDone={nav.closeSheets} onOpen={connection} />,
              settings: () => <Settings look={look} onLook={setLook} tools={tools?.()}
                desktops={<PairedDesktops pairing={pairing} machines={data.machines} onOpen={connection} onPair={pair} />} />,
            }} />
        </SessionsProvider>
      </SafeAreaProvider>
    );
  };
}
