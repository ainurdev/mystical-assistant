/* The app's home: the desktop's left sidebar as a screen of its own (design D · Sidebar). From the
   top: which desktop, the cap with its workspace, its connection, the four tabs, search and New,
   then the list `buildList` makes.

   It stays mounted under a chat, so the list keeps its place. Each tab keeps its own. On a short
   screen, or with large text, everything above the list scrolls away with it: a phone on its side
   would otherwise have two rows left to read. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { FlatList, Platform, ScrollView, TextInput, View, type HostInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { IconName } from "./icons";
import { useGlow } from "../themeEffects/glow";
import { useLook } from "./look";
import { asksIn, buildList, countsIn, editorLine, emptyLine, keyOf, pluginAsks, sameChat, scopeOf, workspacesOf, type Counts, type Item } from "./model";
import type { Sheet } from "./nav";
import { ConnectionRow, Emblem, Icon, IconButton, MachineDot, Tap, TAP, Txt, Button, useNow, WorkspaceAvatar } from "./parts";
import { ButlerRow, ButlersHead, ChatRow, GroupHead, Head, LaneHead, LimitNote, ProjectRow, rowAge } from "./rows";
import type { ChatRef, Machine, OpenChat, Project, Scope, SidebarData, SidebarPrefs, Tab, TranscriptResult } from "./types";

/** From this many letters on, after typing rests, a search also asks the desktops what was said
 *  (the dashboard's own limits, lib/sidesearch). */
const SAID_MIN = 3, SAID_WAIT_MS = 250;

export interface SidebarProps {
  data: SidebarData;
  prefs: SidebarPrefs;
  onPrefs: (next: SidebarPrefs) => void;
  /** The chat you last opened, marked in the list. */
  open?: ChatRef | null;
  onOpen: (chat: OpenChat) => void;
  onSheet: (sheet: Sheet) => void;
  /** Ask the scope's desktops for chats that say this; "" when the search ends. */
  onSearch?: (query: string, scope: Scope) => void;
  transcripts?: TranscriptResult;
  onRefresh?: () => void;
  refreshing?: boolean;
  /** Which of the app's own sheets exist: a button without one isn't drawn. */
  has?: { notifications?: boolean; bell?: (of: readonly string[], open: () => void) => ReactNode; machine?: boolean; actions?: boolean; plugins?: (of: readonly Machine[]) => ReactNode };
  /** Another number ends the search. */
  cleared?: number;
  titleRef?: RefObject<HostInstance | null>;
}

const TABS: { tab: Tab; icon: IconName; label: string }[] = [
  { tab: "attention", icon: "bell-ring", label: "Attention" },
  { tab: "projects", icon: "folder-tree", label: "Projects" },
  { tab: "plugins", icon: "puzzle", label: "Plugins" },
  { tab: "recent", icon: "history", label: "Recent" },
];

export function Sidebar(p: SidebarProps) {
  const { data, prefs, onPrefs, onOpen, onSheet, onSearch, open } = p;
  const { c, scale, height } = useLook();
  const inset = useSafeAreaInsets(), now = useNow();
  const [find, setFind] = useState(""), [cleared, setCleared] = useState(p.cleared);
  if (cleared !== p.cleared) { setCleared(p.cleared); setFind(""); }
  const scope = useMemo(() => scopeOf(data.machines, prefs), [data.machines, prefs]);
  const input = useMemo(() => ({ data, prefs, scope, find, transcripts: p.transcripts }), [data, prefs, scope, find, p.transcripts]);
  const items = useMemo(() => buildList(input), [input]);
  const machine = data.machines.find((m) => m.id === scope.machine), all = scope.machine === null;
  const roomy = height >= 520 && scale <= 1.3;

  // Handlers the rows keep between renders, so a row whose chat didn't change isn't drawn again.
  const latest = useRef({ prefs, onPrefs, onSheet, onSearch });
  useLayoutEffect(() => { latest.current = { prefs, onPrefs, onSheet, onSearch }; });
  const set = useCallback((part: Partial<SidebarPrefs>) => latest.current.onPrefs({ ...latest.current.prefs, ...part }), []);
  const fold = useCallback((x: Project) => {
    const key = keyOf(x.machine, x.id), shut = latest.current.prefs.shut;
    set({ shut: shut.includes(key) ? shut.filter((k) => k !== key) : [...shut, key] });
  }, [set]);
  const foldLane = useCallback((lane: string) => {
    if (lane !== "idle" && lane !== "unknown") return;
    const now = latest.current.prefs.openLanes;
    set({ openLanes: now.includes(lane) ? now.filter((l) => l !== lane) : [...now, lane] });
  }, [set]);
  const newIn = useCallback((x: Project) => latest.current.onSheet({ k: "new", machine: x.machine, project: x.id }), []);

  const { machine: atMachine, workspace: atWorkspace } = scope, words = find.trim();
  const asked = useRef(false);
  useEffect(() => {
    if (words.length < SAID_MIN) {
      if (asked.current) latest.current.onSearch?.("", { machine: atMachine, workspace: atWorkspace });
      asked.current = false;
      return;
    }
    const t = setTimeout(() => { asked.current = true; latest.current.onSearch?.(words, { machine: atMachine, workspace: atWorkspace }); }, SAID_WAIT_MS);
    return () => clearTimeout(t);
  }, [words, atMachine, atWorkspace]);

  // Each view of the list opens where you left it.
  const list = useRef<FlatList<Item>>(null), places = useRef<Record<string, number>>({});
  const view = words ? "find" : `${prefs.tab}:${atMachine}:${atWorkspace}`, shown = useRef(view);
  useLayoutEffect(() => {
    if (shown.current === view) return;
    shown.current = view;
    list.current?.scrollToOffset({ offset: view === "find" ? 0 : places.current[view] ?? 0, animated: false });
  }, [view]);

  const render = useCallback(({ item }: { item: Item }) => {
    switch (item.t) {
      case "butlers": return <ButlersHead />;
      case "butler": return <ButlerRow item={item} machines={all} open={sameChat(item.pin, open)} onOpen={onOpen} />;
      case "group": return <GroupHead item={item} />;
      case "lane": return <LaneHead item={item} onFold={() => foldLane(item.lane)} />;
      case "limit": return <LimitNote machine={item.machine} />;
      case "head": return <Head label={item.label} count={item.count} />;
      case "project": return <ProjectRow item={item} machines={all} onFold={fold} onNew={newIn} />;
      case "chat": return (
        <ChatRow item={item} age={rowAge(item.chat, now)} editor={editorLine(item.chat, item.machine, now)} open={sameChat(item.chat, open)} machines={all}
          showProject={prefs.showProject} showBranch={prefs.showBranch} onOpen={onOpen} />
      );
    }
  }, [all, open, onOpen, now, prefs.showProject, prefs.showBranch, fold, foldLane, newIn]);

  const top = (
    <View>
      <MachineRow machines={data.machines} picked={scope.machine} onPick={(id) => set({ machine: id })} />
      <Cap data={data} scope={scope} onSheet={onSheet} bell={!!p.has?.notifications} drawBell={p.has?.bell} actions={!!p.has?.actions} titleRef={p.titleRef} />
      {machine && <ConnectionRow machine={machine} now={now} onPress={p.has?.machine ? () => onSheet({ k: "machine", id: machine.id }) : undefined} />}
      <Tabs tab={prefs.tab} counts={countsIn(data, scope)} jobs={pluginAsks(data, scope)} onPick={(tab) => { setFind(""); set({ tab }); }} />
      <SearchRow find={find} onFind={setFind} onOptions={() => onSheet({ k: "options" })} onNew={() => onSheet({ k: "new" })} />
    </View>
  );
  const plugins = prefs.tab === "plugins" && !words && p.has?.plugins ? p.has.plugins(machine ? [machine] : data.machines) : null;
  const why = emptyLine(input, items), missed = words && p.transcripts?.query.trim() === words ? p.transcripts.missed ?? [] : [];

  if (!data.machines.length) {
    return (
      <View style={{ flex: 1, backgroundColor: c.canvas, paddingTop: inset.top, paddingBottom: inset.bottom }}>
        <Cap data={data} scope={scope} onSheet={onSheet} bell={false} titleRef={p.titleRef} />
        <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: 24, gap: 14 }}>
          <Txt size={20} w="700" color={c.txb}>{data.loading ? "Reading your desktops…" : "Pair a desktop to start"}</Txt>
          {!data.loading && <Txt color={c.txm} lead={1.45}>Your chats run on your own computers. This phone shows them and starts new ones there.</Txt>}
          {!data.loading && <View style={{ flexDirection: "row" }}><Button primary label="Pair a desktop" onPress={() => onSheet({ k: "pairing" })} /></View>}
        </ScrollView>
      </View>
    );
  }
  return (
    <View style={{ flex: 1, backgroundColor: c.canvas, paddingTop: inset.top, paddingLeft: inset.left, paddingRight: inset.right }}>
      {roomy && top}
      <FlatList ref={list} style={{ flex: 1 }} data={items} keyExtractor={(i) => i.key} renderItem={render}
        ListHeaderComponent={roomy && !plugins ? undefined : <>{!roomy && top}{plugins && <View style={{ paddingHorizontal: 16, paddingVertical: 10 }}>{plugins}</View>}</>} ListHeaderComponentStyle={{ marginHorizontal: -10, marginTop: -8 }}
        contentContainerStyle={{ paddingHorizontal: 10, paddingTop: 8, paddingBottom: inset.bottom + 26 }}
        keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" initialNumToRender={14} windowSize={9}
        onScroll={(e) => { if (shown.current !== "find") places.current[shown.current] = e.nativeEvent.contentOffset.y; }} scrollEventThrottle={64}
        onRefresh={p.onRefresh} refreshing={!!p.refreshing}
        ListFooterComponent={
          <View accessibilityLiveRegion="polite" style={{ paddingHorizontal: 10 }}>
            {!!why && <Txt size={14} color={c.txd} style={{ paddingVertical: 18 }}>{why}</Txt>}
            {!!words && p.transcripts?.loading && p.transcripts.query.trim() === words && <Txt size={13} color={c.txd} style={{ paddingVertical: 12 }}>Searching what was said…</Txt>}
            {missed.length > 0 && <Txt size={13} color={c.txd} style={{ paddingVertical: 12 }}>{`Couldn't search the chats on ${missed.join(", ")}.`}</Txt>}
          </View>
        } />
    </View>
  );
}

/** All, then each paired desktop with how it answers. One desktop has no All. */
function MachineRow({ machines, picked, onPick }: { machines: Machine[]; picked: string | null; onPick: (id: string | null) => void }) {
  const { c, theme } = useLook();
  const pill = (id: string | null, name: string, m?: Machine) => {
    const on = picked === id;
    const word = m?.state === "offline" ? "offline" : m?.state === "removed" ? "removed" : m?.state === "connecting" ? "trying" : "";
    return (
      <Tap key={id ?? "all"} role="radio" state={{ checked: on }} label={`${id === null ? "All desktops" : name}${m && m.state !== "online" ? `, ${word || "connecting"}` : ""}`} onPress={() => onPick(id)}
        style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, minHeight: TAP, minWidth: TAP, paddingHorizontal: 12, borderRadius: theme.radius.s, borderWidth: 1, borderColor: on ? c.accLine : "transparent", backgroundColor: on ? c.accWash : "transparent" }}>
        {m && <MachineDot machine={m} />}
        <Txt size={14.5} color={on ? c.acc : c.txd}>{name}</Txt>
        {!!word && <Txt size={12} color={m?.state === "connecting" ? c.warn : c.err}>{word}</Txt>}
      </Tap>
    );
  };
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" accessibilityRole="radiogroup" accessibilityLabel="Desktop"
      style={{ flexGrow: 0, borderBottomWidth: 1, borderBottomColor: c.line }} contentContainerStyle={{ gap: 4, paddingHorizontal: 8, paddingVertical: 5 }}>
      {machines.length > 1 && pill(null, "All")}
      {machines.map((m) => pill(m.id, m.name, m))}
    </ScrollView>
  );
}

const said = (n: Counts) => [n.ask && `${n.ask} waiting on you`, n.done && `${n.done} finished`, n.work && `${n.work} working`].filter(Boolean).join(", ");

function Cap({ data, scope, onSheet, bell, drawBell, actions, titleRef }: { data: SidebarData; scope: Scope; onSheet: (s: Sheet) => void; bell: boolean; drawBell?: (of: readonly string[], open: () => void) => ReactNode; actions?: boolean; titleRef?: RefObject<HostInstance | null> }) {
  const { c, theme, scale, width, wordmark } = useLook(), glow = useGlow();
  const machine = data.machines.find((m) => m.id === scope.machine), all = machine ? workspacesOf(machine) : [];
  const here = all.find((w) => w.id === scope.workspace) ?? null;
  // What waits in this desktop's other workspaces. On All nothing is out of sight.
  const news = all.filter((w) => w.id !== here?.id).map((w) => ({ machine: machine!.id, workspace: w.id })).map((s) => ({ ...countsIn(data, s), ask: asksIn(data, s) }))
    .reduce((a, b) => ({ ask: a.ask + b.ask, done: a.done + b.done, work: a.work + b.work }), { ask: 0, done: 0, work: 0 });
  const tight = width / scale < (bell && actions ? 400 : 360), name = here?.name ?? "All";
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 9, minHeight: 54, paddingLeft: 16, paddingRight: 4 }}>
      <Emblem />
      {/* Large text on a narrow phone: the emblem stays, the word gives its room to the workspace. */}
      <Txt ref={titleRef} size={20} lead={1.25} color={c.txb} accessibilityRole="header" accessibilityLabel="Mystical"
        lines={1} style={[wordmark, glow, tight && { width: 1, opacity: 0 }]}>Mystical</Txt>
      <View style={{ flex: 1 }} />
      {data.machines.length > 0 && (
        <Tap label={`Workspace: ${here ? `${here.name} on ${machine!.name}` : "every workspace on every desktop"}${said(news) ? `. In others: ${said(news)}` : ""}`} hint="Switches workspace"
          onPress={() => onSheet({ k: "workspaces" })}
          style={{ flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1, minHeight: TAP, paddingHorizontal: 6, borderRadius: theme.radius.s }}>
          <WorkspaceAvatar workspace={here} mark={news.ask ? "ask" : news.done ? "done" : null} />
          <Txt size={14} w="500" color={c.txm} lines={1} style={{ flexShrink: 1 }}>{name}</Txt>
          {!tight && <Icon name="chevron-down" size={15} />}
        </Tap>
      )}
      <View style={{ flexDirection: "row" }}>
        {actions && <IconButton icon="command" label="Actions and models" onPress={() => onSheet({ k: "actions" })} />}
        {bell && (drawBell?.(machine ? [machine.id] : data.machines.map((m) => m.id), () => onSheet({ k: "notifications" }))
          ?? <IconButton icon="bell" label="Notifications" onPress={() => onSheet({ k: "notifications" })} />)}
        <IconButton icon="settings" label="Settings" onPress={() => onSheet({ k: "settings" })} />
      </View>
    </View>
  );
}

function Tabs({ tab, counts, jobs, onPick }: { tab: Tab; counts: Counts; /** Plugin chats that wait for you. */ jobs: number; onPick: (t: Tab) => void }) {
  const { c, theme, scale, width } = useLook();
  const two = width / scale < 300;      // the words no longer fit four across
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: "row", flexWrap: two ? "wrap" : "nowrap", gap: 2, marginHorizontal: 16, padding: 3, borderRadius: theme.radius.m, backgroundColor: c.well }}>
      {TABS.map(({ tab: k, icon, label }) => {
        const on = tab === k, of: Counts = k === "attention" ? counts : { ask: k === "plugins" ? jobs : 0, done: 0, work: 0 };
        const numbers = ([[of.ask, c.ask], [of.done, c.acc], [of.work, c.ok]] as const).filter(([n]) => n > 0);
        return (
          <Tap key={k} role="tab" state={{ selected: on }} label={`${label}${numbers.length ? `, ${said(of)}` : ""}`} onPress={() => onPick(k)}
            style={{ flexGrow: 1, flexBasis: two ? "45%" : 0, minHeight: 50, paddingVertical: 5, alignItems: "center", justifyContent: "center", gap: 3, borderRadius: theme.radius.s, backgroundColor: on ? c.sel : "transparent" }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
              <Icon name={icon} size={18} color={on ? c.acc : c.txd} />
              {numbers.map(([n, color], i) => <Txt key={i} size={12.5} w="700" color={color}>{n}</Txt>)}
            </View>
            <Txt size={12} w="500" color={on ? c.txb : c.txd} lines={1}>{label}</Txt>
          </Tap>
        );
      })}
    </View>
  );
}

function SearchRow({ find, onFind, onOptions, onNew }: { find: string; onFind: (s: string) => void; onOptions: () => void; onNew: () => void }) {
  const { c, theme, face, scale } = useLook();
  const [on, setOn] = useState(false);
  return (
    <View style={{ flexDirection: "row", gap: 6, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 4 }}>
      <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 9, minHeight: TAP, paddingLeft: 13, borderRadius: theme.radius.m, backgroundColor: c.well, borderWidth: 1, borderColor: on ? c.acc : "transparent" }}>
        <Icon name="search" size={17} color={c.txd} />
        <TextInput value={find} onChangeText={onFind} onFocus={() => setOn(true)} onBlur={() => setOn(false)}
          placeholder={scale > 1.3 ? "Search" : "Search chats, projects"} placeholderTextColor={c.txd} accessibilityLabel="Search chats, projects and what was said"
          autoCapitalize="none" autoCorrect={false} returnKeyType="search" selectionColor={c.acc} cursorColor={c.acc} keyboardAppearance={theme.light ? "light" : "dark"}
          style={[{ flex: 1, minWidth: 0, minHeight: TAP - 2, padding: 0, fontSize: 16, color: c.txb }, face("400"), Platform.OS === "web" && ({ outlineStyle: "none" } as object)]} />
        {find ? <IconButton icon="x" size={17} label="Clear search" onPress={() => onFind("")} />
          : <IconButton icon="list-filter" size={18} label="List options" onPress={onOptions} />}
      </View>
      <Tap label="New chat" onPress={onNew} style={{ width: 50, minHeight: TAP, alignItems: "center", justifyContent: "center", borderRadius: theme.radius.m, backgroundColor: c.well }}>
        <Icon name="plus" color={c.acc} />
      </Tap>
    </View>
  );
}
