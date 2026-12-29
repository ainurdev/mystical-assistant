/* D · Sidebar put together: the sidebar as home, a chat sliding over it, the right panel over the
   chat, sheets over all of them (approved 2026-12-25, board phone-layouts).

   The shell owns where you are and nothing else. The chat, the panels' contents, settings and
   pairing come in as `slots`; sessions, workspaces and connections come in as `data`; what you
   do goes out as callbacks. It never talks to a desktop.

   A screen reader sees one layer at a time. When a layer opens it reads that layer's title, and
   when it closes it goes back to what opened it, or to the title below if that is gone (a chat
   that moved to another lane, a folded project). */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { BackHandler, Keyboard, StatusBar, View, type HostInstance } from "react-native";
import type { Theme } from "../../../shared/themes";
import { useHold } from "../chatLinks/holds";
import { lookOf, ScreenRecovery } from "../screenRecovery";
import { ChatFrame, DetailFrame, DETAIL_TABS, Layer, type DetailTab } from "./frames";
import { LookProvider, useLook, type Fonts } from "./look";
import { asksIn, chatKey, keyOf, sameChat, tidy } from "./model";
import { dropSheets, HOME, leaveMachine, pushSheet, showChat, showDetail, stepBack, type NavState, type Sheet } from "./nav";
import { NewChatBody, NewChatFoot, useNewChat, type KeptStart } from "./NewChat";
import { focusOn, PressedCtx } from "./parts";
import { ListOptions, SheetFrame, WorkspacePicker } from "./sheets";
import { Sidebar } from "./Sidebar";
import type { Chat, ChatRef, Machine, OpenChat, Project, Scope, SidebarData, SidebarPrefs, StartRequest, TranscriptResult } from "./types";

export interface SidebarNav {
  state: NavState;
  openChat: (chat: OpenChat) => void;
  openDetail: (tab: string) => void;
  openSheet: (sheet: Sheet) => void;
  closeSheets: () => void;
  /** Drops what is open of a desktop. The shell calls it when one is no longer paired. */
  leave: (machine: string) => void;
  /** One step back. False on the sidebar itself. */
  back: () => boolean;
}

/** Where the app is. Make it once above the shell: a notification or a link opens a chat with it.
 *  `moved` hears each step, for an app that outlives its screen: Android builds the screen anew
 *  when the text size changes, and `initial` then puts you back. */
export function useSidebarNav(initial: NavState = HOME, moved?: (now: NavState) => void): SidebarNav {
  const [state, setState] = useState(initial), told = useRef(moved);
  useEffect(() => { told.current = moved; });
  const at = useRef(state);
  const go = useCallback((next: NavState) => { at.current = next; setState(next); told.current?.(next); }, []);
  return useMemo(() => ({
    state,
    openChat: (c) => go(showChat(at.current, c)),
    openDetail: (t) => go(showDetail(at.current, t)),
    openSheet: (s) => go(pushSheet(at.current, s)),
    leave: (id) => go(leaveMachine(at.current, id)),
    closeSheets: () => go(dropSheets(at.current)),
    back: () => { const next = stepBack(at.current); if (next) go(next); return !!next; },
  }), [state, go]);
}

/** What a slot knows about the chat it draws. The records are missing while the lists don't have
 *  the chat yet: one just started, or opened from a notification. */
export interface ChatContext { ref: OpenChat; chat?: Chat; project?: Project; machine?: Machine }

export interface Slots {
  /** The transcript and composer, below the header. It handles its own keyboard and bottom inset. */
  chat: (at: ChatContext) => ReactNode;
  /** One tab of the right panel. */
  detail?: (tab: string, at: ChatContext) => ReactNode;
  settings: () => ReactNode;
  pairing: () => ReactNode;
  notifications?: () => ReactNode;
  /** Draws the bell in the cap, for the desktops the sidebar shows. Without it a plain one stands there. */
  bell?: (of: readonly string[], open: () => void) => ReactNode;
  /** The actions and models, found by their words. */
  actions?: () => ReactNode;
  /** A desktop's connection: its route, access and address. */
  machine?: (m: Machine) => ReactNode;
  /** A desktop's Rivendell jobs, in a sheet of their own. */
  jobs?: (m: Machine) => ReactNode;
  /** Above the list under Plugins, for the desktops the sidebar shows: the way to what plugins do there. */
  plugins?: (of: readonly Machine[]) => ReactNode;
  /** How a new chat runs (model, permissions, attachments), beside its Start button. */
  runOptions?: (m: Machine | null, p: Project | null) => ReactNode;
}

export interface SidebarShellProps {
  nav: SidebarNav;
  theme: Theme;
  fonts?: Fonts;
  data: SidebarData;
  prefs: SidebarPrefs;
  onPrefs: (next: SidebarPrefs) => void;
  slots: Slots;
  /** The checkout picked for the next chat there, which then counts instead of "Where it edits". */
  placeOf?: (machine: string, project: string) => { name: string; main: boolean } | null;
  /** Pages that open over all of it, such as a review. Mounted once, with the theme. */
  over?: ReactNode;
  /** Holds the new chat's words and picks while the screen is built anew. The same object each time. */
  kept?: KeptStart;
  /** The panel's tabs; every one the desktop has when left out. */
  details?: DetailTab[];
  /** Starts a chat on its desktop. Resolve with the chat to open it, or throw an Error whose
   *  message can be shown: the draft stays and nothing is sent again by itself. */
  onStart: (r: StartRequest) => Promise<ChatRef>;
  onRetry?: (machine: string) => void;
  onSearch?: (query: string, scope: Scope) => void;
  transcripts?: TranscriptResult;
  /** Another number ends the sidebar's search. */
  cleared?: number;
  onRefresh?: () => void;
  refreshing?: boolean;
  /** The open chat may not be read any more. The name it was opened under goes too. */
  chatBarred?: boolean;
}

export function SidebarShell(p: SidebarShellProps) {
  return <LookProvider theme={p.theme} fonts={p.fonts}><Shell {...p} /></LookProvider>;
}

/** The value, or the last one it had until `drop`: what a layer shows while it slides away. */
function useHeld<T>(v: T | null): [T | null, () => void] {
  const [held, setHeld] = useState(v);
  if (v !== null && v !== held) setHeld(v);
  return [v ?? held, useCallback(() => setHeld(null), [])];
}

type Depth = "chat" | "detail" | "sheet";
type Spot = RefObject<HostInstance | null>;

function Shell({ nav, theme, prefs, onPrefs, slots, over, kept, placeOf, details = DETAIL_TABS, data: given, onStart, onRetry, onSearch, transcripts, cleared, onRefresh, refreshing, chatBarred }: SidebarShellProps) {
  const look = useLook(), { c } = look, plain = useMemo(() => lookOf(look), [look]);
  /** A sheet whose body failed has no foot either: nothing may be started without its picks in view. */
  const [bodyDown, setBodyDown] = useState(false);
  /** A stand-in is no Modal and no sheet, but a link mustn't cover it either: somebody is finding the way on. */
  const [listDown, setListDown] = useState(false), [chatDown, setChatDown] = useState(false), [tabDown, setTabDown] = useState(false);
  useHold(listDown || chatDown || tabDown);
  const data = useMemo(() => tidy(given), [given]);
  const { state } = nav, sheet = state.sheets.at(-1) ?? null;
  const [chat, dropChat] = useHeld(state.chat), [tab, dropTab] = useHeld(state.detail), [shown, dropSheet] = useHeld<Sheet>(sheet);

  const live = useRef(nav);
  useEffect(() => { live.current = nav; });
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => live.current.back());
    return () => sub.remove();
  }, []);

  // ---- focus ----
  const pressed = useRef<Spot | null>(null), openers = useRef<Partial<Record<Depth, { spot: Spot | null; from: string }>>>({});
  const titles = { home: useRef<HostInstance>(null), chat: useRef<HostInstance>(null), detail: useRef<HostInstance>(null), sheet: useRef<HostInstance>(null) };
  const depth = { chat: !!state.chat, detail: !!state.detail, sheet: !!sheet };
  const was = useRef(depth);
  /** What a layer lies on, as a word that changes when that does. */
  const under = (d: Depth) => (d === "chat" ? "home" : `${state.chat ? chatKey(state.chat) : "home"}${d === "sheet" ? `:${state.detail ?? ""}` : ""}`);
  useEffect(() => {
    // The press that opened a layer is what its closing returns to. One opened by the app
    // itself (a link, a chat just started) has none.
    for (const d of ["chat", "detail", "sheet"] as const) if (depth[d] && !was.current[d]) {
      openers.current[d] = { spot: pressed.current, from: under(d) };
      pressed.current = null;
    }
    was.current = depth;
  });
  // A field of the screen before would keep the keyboard: it comes back with the app, over a screen without a field, and types into a hidden one.
  const place = `${state.chat ? chatKey(state.chat) : "home"}:${state.detail ?? ""}`;
  useEffect(() => { Keyboard.dismiss(); }, [place]);
  // The same under a sheet. Only as it opens: what closes one may have put words into the message and the keyboard with them.
  const sheetUp = !!sheet;
  useEffect(() => { if (sheetUp) Keyboard.dismiss(); }, [sheetUp]);
  const below = () => (state.sheets.length ? titles.sheet : state.detail ? titles.detail : state.chat ? titles.chat : titles.home);
  const giveBack = (d: Depth) => {
    const o = openers.current[d];
    delete openers.current[d];
    // A sheet that opened a chat (a chat just started) leaves you there, not on its own button.
    if (o?.from !== under(d) || !focusOn(o.spot)) focusOn(below());
  };
  // One sheet over another, or back to it: the same frame, a new title.
  const depthOfSheets = state.sheets.length, sheets = useRef(depthOfSheets);
  useEffect(() => {
    if (sheets.current && depthOfSheets && sheets.current !== depthOfSheets) focusOn(titles.sheet);
    sheets.current = depthOfSheets;
  });

  // ---- the open chat ----
  const at = useMemo<ChatContext | null>(() => {
    if (!chat) return null;
    const found = data.chats.find((x) => sameChat(x, chat)), pin = found ? undefined : data.butlers.find((x) => sameChat(x, chat));
    const id = found?.project ?? pin?.project ?? chat.project;
    return { ref: chat, chat: found, machine: data.machines.find((m) => m.id === chat.machine), project: data.projects.find((x) => x.machine === chat.machine && x.id === id) };
  }, [chat, data]);
  // A desktop that was unpaired takes its open chat, and its own sheet, with it.
  const { loading, machines } = data;
  useEffect(() => {
    if (loading) return;
    const open = [state.chat?.machine, ...state.sheets.map((s) => (s.k === "machine" || s.k === "jobs" ? s.id : undefined))];
    for (const id of open) if (id !== undefined && !machines.some((m) => m.id === id)) live.current.leave(id);
  }, [loading, machines, state]);
  // Also while it slides away with its desktop.
  const unnamed = !!at && (chatBarred || (!loading && !at.machine));
  const waiting = asksIn(data, { machine: null, workspace: null }) - (at?.chat?.lane === "ask" ? 1 : 0);
  const retry = at?.machine && onRetry ? () => onRetry(at.machine!.id) : undefined;
  const where = at && { machine: at.machine, project: at.project?.name, branch: at.chat?.branch, onRetry: retry };

  const fresh = useNewChat({
    data, prefs, onStart, kept, placeOf, seed: sheet?.k === "new" ? sheet : null,
    // Only from the sheet it was started in: you may have gone to read something else meanwhile.
    onStarted: (ref, r) => { if (live.current.state.sheets.at(-1)?.k === "new") live.current.openChat({ ...ref, project: r.project, title: r.text.split("\n")[0]!.slice(0, 80) }); },
  });

  const machineOf = shown?.k === "machine" || shown?.k === "jobs" ? data.machines.find((m) => m.id === shown.id) : undefined;
  const sheetView = ((): { title: string; body: () => ReactNode; foot?: () => ReactNode; alert?: string; tall?: boolean; own?: boolean } | null => {
    switch (shown?.k) {
      case "workspaces": return { title: "Workspaces", body: () => <WorkspacePicker data={data} prefs={prefs} onPrefs={onPrefs} onDone={nav.closeSheets} /> };
      case "options": return { title: "List options", body: () => <ListOptions prefs={prefs} onPrefs={onPrefs} /> };
      case "new": return { title: "New chat", tall: true, alert: fresh.error, body: () => <NewChatBody data={data} chat={fresh} />, foot: () => <NewChatFoot chat={fresh} options={slots.runOptions?.(fresh.machine, fresh.project)} /> };
      case "settings": return { title: "Settings", tall: true, own: true, body: () => slots.settings() };
      case "pairing": return { title: "Pair a desktop", tall: true, own: true, body: () => slots.pairing() };
      case "notifications": return { title: "Notifications", tall: true, own: true, body: () => slots.notifications?.() };
      case "actions": return { title: "Actions", tall: true, own: true, body: () => slots.actions?.() };
      case "machine": return { title: machineOf?.name ?? "Desktop", tall: true, own: true, body: () => (machineOf ? slots.machine?.(machineOf) : null) };
      case "jobs": return { title: `Rivendell jobs on ${machineOf?.name ?? "that desktop"}`, tall: true, own: true, body: () => (machineOf ? slots.jobs?.(machineOf) : null) };
      default: return null;
    }
  })();

  const covered = !!state.chat || !!sheet;
  const has = { notifications: !!slots.notifications, bell: slots.bell, actions: !!slots.actions, machine: !!slots.machine, plugins: slots.plugins };
  return (
    <PressedCtx.Provider value={pressed}>
      <StatusBar barStyle={theme.light ? "dark-content" : "light-content"} />
      <View style={{ flex: 1, overflow: "hidden", backgroundColor: c.canvas }}>
        <View style={{ flex: 1 }} accessibilityElementsHidden={covered} importantForAccessibility={covered ? "no-hide-descendants" : "auto"}>
          <ScreenRecovery kind="list" onDown={setListDown} at={["home"]} look={plain} shape="cover" hidden={covered}
            ways={[{ label: "New chat", onPress: () => nav.openSheet({ k: "new" }) }, { label: "Settings", onPress: () => nav.openSheet({ k: "settings" }) }]}
            draw={() => (
              <Sidebar data={data} prefs={prefs} onPrefs={onPrefs} open={chat} onOpen={nav.openChat} onSheet={nav.openSheet} onSearch={onSearch}
                transcripts={transcripts} cleared={cleared} onRefresh={onRefresh} refreshing={refreshing} has={has} titleRef={titles.home} />
            )} />
        </View>
        {at && where && (
          <Layer open={!!state.chat} hidden={!!state.detail || !!sheet} onBack={nav.back} onForward={slots.detail && details[0] ? () => nav.openDetail(details[0]!.key) : undefined}
            onShown={() => { if (!sheet && !state.detail) focusOn(titles.chat); }} onGone={() => { dropChat(); giveBack("chat"); }}>
            <ChatFrame {...where} title={(!unnamed && (at.chat?.title ?? at.ref.title)) || "Chat"} titleRef={titles.chat} waiting={waiting}
              onBack={nav.back} onActions={slots.actions && (() => nav.openSheet({ k: "actions" }))} onDetails={slots.detail && details[0] ? () => nav.openDetail(details[0]!.key) : undefined}>
              <View key={chatKey(at.ref)} style={{ flex: 1 }}>
                <ScreenRecovery kind="chat" onDown={setChatDown} at={[at.ref.machine, at.ref.id]} look={plain} desktop={at.machine?.name} hidden={!!state.detail || !!sheet}
                  back={{ label: "Back to the sidebar", onPress: nav.back }} draw={() => slots.chat(at)} />
              </View>
            </ChatFrame>
          </Layer>
        )}
        {at && where && tab && slots.detail && (
          <Layer open={!!state.detail} hidden={!!sheet} onBack={nav.back} onShown={() => { if (!sheet) focusOn(titles.detail); }} onGone={() => { dropTab(); if (state.chat) giveBack("detail"); }}>
            <DetailFrame {...where} titleRef={titles.detail} tabs={details} tab={tab} onTab={nav.openDetail} onBack={nav.back}>
              <View key={keyOf(chatKey(at.ref), tab)} style={{ flex: 1 }}>
                <ScreenRecovery kind="panel" onDown={setTabDown} at={[at.ref.machine, at.ref.id, tab]} look={plain} desktop={at.machine?.name} hidden={!!sheet}
                  back={{ label: "Back to the chat", onPress: nav.back }} draw={() => slots.detail?.(tab, at)} />
              </View>
            </DetailFrame>
          </Layer>
        )}
        {sheetView && (
          <SheetFrame open={!!sheet} title={sheetView.title} titleRef={titles.sheet} back={state.sheets.length > 1} tall={sheetView.tall} scroll={!sheetView.own} alert={sheetView.alert}
            onBack={nav.back} onClose={nav.closeSheets} onShown={() => focusOn(titles.sheet)} onGone={() => { dropSheet(); giveBack("sheet"); }}
            foot={sheetView.foot && !bodyDown && <ScreenRecovery kind="start" at={["start"]} open={!!sheet} look={plain} draw={sheetView.foot} />}>
            <ScreenRecovery kind={shown?.k === "new" ? "new" : "sheet"} at={[shown?.k, shown?.k === "machine" ? shown.id : null]} open={!!sheet} look={plain} shape={sheetView.own ? "fill" : "flow"}
              back={{ label: state.sheets.length > 1 ? "Back" : "Close", onPress: nav.back }} onDown={setBodyDown} draw={sheetView.body} />
          </SheetFrame>
        )}
        {over}
      </View>
    </PressedCtx.Provider>
  );
}
