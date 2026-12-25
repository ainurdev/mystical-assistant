/** The app put together: the sidebar as home, over the data of the paired desktops. */
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { AppState, ScrollView, useColorScheme, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { createDesktops } from "../data/desktops";
import type { Parts } from "../parts";
import { SidebarShell, toPrefs, Txt, useLook, useSidebarNav, type SidebarPrefs } from "../sidebar";
import { ChatView } from "./ChatView";
import { confirmStart } from "./confirm";
import { useFonts } from "./fonts";
import { toLook, worn, type LookPrefs } from "./look";
import { Settings } from "./Settings";

/** How often the lists are read while the app is in front. */
const EVERY_MS = 10_000;

function Pairing() {
  const { c } = useLook();
  return (
    <ScrollView contentContainerStyle={{ padding: 18 }}>
      <Txt color={c.txm} lead={1.45}>Pairing isn't in this build yet, so it can't connect to a desktop.</Txt>
    </ScrollView>
  );
}

export function createApp({ app, keep, tools }: Parts) {
  const desktops = createDesktops(app, keep);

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
      let timer: ReturnType<typeof setInterval> | undefined;
      const run = (state: string | null | undefined) => {
        clearInterval(timer);
        if (state !== "active") return;
        void desktops.refresh();
        timer = setInterval(() => void desktops.refresh(), EVERY_MS);
      };
      run(AppState.currentState);
      const sub = AppState.addEventListener("change", run);
      return () => { clearInterval(timer); sub.remove(); };
    }, []);

    if (!prefs || !look) return <View style={{ flex: 1, backgroundColor: theme.c.canvas }} />;
    return (
      <SafeAreaProvider>
        <SidebarShell nav={nav} theme={theme} fonts={fonts} data={data} prefs={prefs} onPrefs={setPrefs}
          onStart={(q) => desktops.start(q, confirmStart)} onRetry={desktops.retry}
          refreshing={pulled} onRefresh={() => { setPulled(true); void desktops.refresh().finally(() => setPulled(false)); }}
          slots={{
            chat: (at) => <ChatView at={at} desktops={desktops} />,
            settings: () => <Settings look={look} onLook={setLook} tools={tools?.()} />,
            pairing: () => <Pairing />,
          }} />
      </SafeAreaProvider>
    );
  };
}
