/* A Butler's board, for the right panel's Butler tab. The first screen is what needs you, what
   you may have missed, and the other tasks; the rest is one step in, and Back comes out again before it closes the panel.

   Every rule about what may be sent, and when, is in shared/butler/desk.ts; this only shows it.

   The offline line and the notice stay where they are, over and under the list, and take what they need while there is room. When there
   isn't, as with the largest text, they scroll within less, and the list keeps its part. */
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, BackHandler, Keyboard, Platform, ScrollView, useWindowDimensions, View, type HostInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { plainTitle, type Chat } from "../../../shared/node/index.ts";
import type { Part } from "../../../shared/eventRows/index.ts";
import { boardLine, dueLine, openRecs, readOnlyWord, sayTrouble, taskChat } from "../../../shared/butler/index.ts";
import { Button, CoveredCtx, Group, Icon, Label, Tap, Txt, useLook, type OpenChat } from "../sidebar";
import { makerLabel } from "../shell/chatLabel.ts";
import { Buttons, Hint, Notice, Panel, Row, Sure, TAP, Trouble, usePanel, when, type PanelCtx } from "./bits";
import { Card } from "./Card";
import { useButler, useButlers } from "./context";
import { FollowUpsView, LimitsView, RecsView, RetroPart, UpdatesView } from "./Parts";
import { TaskList, TaskView } from "./Tasks";

export interface ButlerPanelProps {
  nodeId: string;
  /** The Butler's own chat. */
  chatId: string;
  /** The desktop's name as this phone saved it, for before it has answered. */
  machineName?: string;
  /** Opens a task's chat: the sidebar's nav.openChat. */
  onOpenChat: (chat: OpenChat) => void;
  /** This desktop's list row of a chat, as last read. Without it no copy of its tasks' chats is offered for a Butler that runs on another machine, and a chat goes by its task's name. */
  rowOf?: (chatId: string) => Chat | null | undefined;
  /** How the app draws an agent's Markdown. Without it the text is shown as it was written. */
  markdown?: (text: string) => ReactNode;
  /** How the app draws what was said to an agent, to read only: #168's SentText. Without it that is shown as it was written. */
  drawSent?: (part: Part) => ReactNode;
}
/** What the list, or an open request, keeps of the panel however long the lines around it are. A request has its own text and buttons to scroll. */
const LIST_KEEPS = "40%", CARD_KEEPS = "60%";
type View_ = { k: "home" } | { k: "task"; id: string } | { k: "updates" | "followups" | "recs" | "retro" | "limits" };
const TITLES = { updates: "Updates", followups: "Follow-ups", recs: "Recommended", retro: "Retro", limits: "Limits and overlaps" } as const;

export function ButlerPanel({ nodeId, chatId, machineName, onOpenChat, rowOf, markdown, drawSent }: ButlerPanelProps) {
  const { c } = useLook(), butlers = useButlers(), at = useButler(nodeId, chatId, 4000);
  const [view, setView] = useState<View_>({ k: "home" });
  const now = at?.now, desk = at?.desk, card = now?.card ?? null, name = now?.desktop?.info.name ?? machineName ?? "the desktop";
  const ctx = useMemo<PanelCtx | null>(() => (!now || !desk ? null : {
    desk, now, name, markdown, drawSent,
    chatOf: (id) => taskChat(now, id, rowOf?.(id)),
    chatName: (t) => makerLabel((t.session && rowOf?.(t.session)) || null, t.session_title) || t.title,
    openChat: !now.access.openTasks ? null : (t) => {
      const is = taskChat(now, t.id, rowOf?.(t.id));
      if (!is) return;
      butlers.opened(nodeId, t.id, { chatId, seq: t.seq });
      onOpenChat({ machine: nodeId, id: t.id, title: t.title,
        // Its folder and the places in it are the other machine's own.
        ...(is === "own" && t.project ? { project: t.project } : {}), ...(is === "own" && t.target ? { target: t.target } : {}) });
    },
  }), [now, desk, name, markdown, drawSent, butlers, nodeId, chatId, onOpenChat, rowOf]);

  // A card isn't left open behind a closed panel.
  useEffect(() => () => desk?.closeCard(), [desk]);
  const deep = !!card || view.k !== "home";
  const back = () => { if (card) desk?.closeCard(); else setView({ k: "home" }); };
  const live = useRef(back), covered = useContext(CoveredCtx);
  useEffect(() => { live.current = back; });
  useEffect(() => {
    if (!deep || covered) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => { live.current(); return true; });
    return () => sub.remove();
  }, [deep, covered]);

  const frame = useRef<HostInstance>(null), { scale } = useWindowDimensions(), [over, measure] = useKeyboardOver(frame, scale), { bottom } = useSafeAreaInsets();
  // Each part's place is rounded to a whole pixel by itself, so the notice, which ends the panel, can end one pixel after it. Its button is as
  // high as the notice, so over the phone's bar or the keyboard that pixel is kept free.
  const edge = now?.notice && (over || bottom) ? 1 / scale : 0;
  if (!ctx || !now || !desk) return <Wait />;
  const title = card ? "Request" : view.k === "task" ? "Task" : view.k === "home" ? "" : TITLES[view.k];
  const gone = !now.board && now.problem;
  return (
    <Panel.Provider value={ctx}>
      <View ref={frame} testID="butler-panel" onLayout={measure} style={{ flex: 1, paddingBottom: over + edge }}>
        {deep && (
          <Tap label={`Back from ${title}`} onPress={back} style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: TAP, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: c.line }}>
            <Icon name="chevron-left" size={20} /><Txt w="600" color={c.txh}>{title}</Txt>
          </Tap>
        )}
        {now.board && now.link === "offline" && now.problem && (
          <View testID="butler-offline" accessibilityLiveRegion="polite" style={{ flexShrink: 1, overflow: "hidden", backgroundColor: c.panel2, borderBottomWidth: 1, borderBottomColor: c.line }}>
            <ScrollView persistentScrollbar style={{ flexGrow: 0, flexShrink: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 6 }}>
              <Txt size={13.5} lead={1.4} color={c.txm} style={{ flex: 1, minWidth: 180 }}>{`${sayTrouble(now.problem, name)}${now.readAt ? ` This was read ${when(now.readAt)}.` : ""}`}</Txt>
              <Button label="Try again" onPress={() => void desk.open()} />
            </ScrollView>
          </View>
        )}
        {card ? <View style={{ flex: 1, minHeight: CARD_KEEPS, paddingBottom: over ? 0 : bottom }}><Card key={card.key} card={card} /></View> : <ScrollView key={view.k === "task" ? view.id : view.k} testID="butler-list" style={{ flex: 1, minHeight: LIST_KEEPS }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 28 + (over ? 0 : bottom) }}>
          {gone ? <Trouble problem={gone} onRetry={() => void desk.open()} />
              : !now.board ? <Wait />
                : view.k === "task" ? <TaskView id={view.id} /> : view.k === "updates" ? <UpdatesView /> : view.k === "followups" ? <FollowUpsView /> : view.k === "recs" ? <RecsView />
                  : view.k === "retro" ? <RetroPart /> : view.k === "limits" ? <LimitsView /> : <Home go={setView} />}
        </ScrollView>}
        <Notice />
      </View>
    </Panel.Provider>
  );
}

function Wait() {
  const { c } = useLook();
  return <ActivityIndicator color={c.txm} accessibilityLabel="Reading the board" style={{ padding: 32 }} />;
}

interface PartRow { k: keyof typeof TITLES; sub: string; count?: string }

function Home({ go }: { go: (v: View_) => void }) {
  const { c } = useLook(), { desk, now, name } = usePanel(), b = now.board!, online = now.link === "online";
  useEffect(() => { if (online && !b.butler.unstarted) void desk.load("recs"); }, [desk, online, b.butler.unstarted]);
  const recs = now.recs.value ? openRecs(now.recs.value.cards).length : 0, r = b.retro;
  const news = b.updates?.unread ?? 0;
  /** The rows the desktop has on top of its board, then the rest. */
  const missed: PartRow[] = [
    { k: "updates", sub: b.updates && !news ? "Nothing new. All the tasks have said is here" : "What the tasks have said", count: news ? `${news} new` : "" },
    { k: "followups", sub: b.followups?.first || "Who still owes what", count: b.followups?.yours ? `${b.followups.yours} yours` : "" },
    { k: "retro", sub: b.retro_off ? "Not on this desktop" : r?.state === "building" ? "Being made" : r?.state === "ready" ? `${r.handled ?? 0} of ${r.total ?? 0} handled` : dueLine(r?.due ?? []) || "Look back on the work" },
  ];
  const rest: PartRow[] = [
    { k: "recs", sub: "Work the Butler suggests", count: recs ? `${recs} open` : "" },
    { k: "limits", sub: "What may run at the same time, and who changes the same files", count: b.locks?.locks.length ? String(b.locks.locks.length) : "" },
  ];
  /** Offline what was read before stays as it is: another choice of updates would only empty it. */
  const openFinding = () => { if (online) void desk.findUpdates("highlights", ""); go({ k: "updates" }); };
  /** The finding's own choice isn't left on for the next look at all of them. */
  const open = (k: PartRow["k"]) => { if (k === "updates" && online && now.updates.mode === "highlights") void desk.findUpdates("", now.updates.query); go({ k }); };
  const row = (x: PartRow, first: boolean) => <Row key={x.k} first={first} title={TITLES[x.k]} sub={x.sub} count={x.count} onPress={() => open(x.k)} />;
  return (
    <>
      <View accessible style={{ gap: 3, paddingTop: 14 }}>
        <Txt size={18} w="700" color={c.txb}>{b.butler.name || plainTitle(b.butler)}</Txt>
        <Txt size={13.5} color={c.txm}>{boardLine(b)}</Txt>
      </View>
      {!now.access.act && <Hint icon="lock">{readOnlyWord(now, name)}</Hint>}
      {/* On another machine and not begun: there is nothing behind these yet, and the board's note says how it starts. */}
      <TaskList onTask={(id) => go({ k: "task", id })}>
        {!b.butler.unstarted && <><Label>Catch up</Label>
        <Group label="Catch up">
          {!!b.updates?.highlight && <Row first title="Unread finding" sub={b.updates.highlight} onPress={openFinding} />}
          {missed.map((x, i) => row(x, !i && !b.updates?.highlight))}
        </Group></>}
      </TaskList>
      {!b.butler.unstarted && <><Label>Also here</Label><Group label="Also here">{rest.map((x, i) => row(x, !i))}</Group></>}
      {now.access.pin && (
        <View style={{ paddingTop: 16 }}><Buttons>
          <Sure right="pin" key={String(b.butler.pinned)} label={b.butler.pinned ? "Unpin this Butler" : "Pin this Butler"} yes={b.butler.pinned ? "Unpin it" : "Pin it"} onYes={() => void desk.setPinned(!b.butler.pinned)}
            ask={`${b.butler.pinned ? "Take its card off the top of" : "Put its card at the top of"} ${now.desktop?.rights.level === "admin" ? `the sidebar, on ${name} too` : `${name}'s sidebar`}?${
              b.butler.pinned ? " The Butler, its tasks and chats go on. You can pin it again." : ""}${now.access.why === "other_machine" ? " Nothing changes on the Butler's own machine." : ""}`} />
        </Buttons></View>
      )}
    </>
  );
}

/**
 * How much of this view the keyboard covers, measured as ChatBody does. While the keyboard is up this view can change height, as when a
 * notice goes and the room under it with it, so its `onLayout` measures again. The room it leaves is inside it, so that never sets it off.
 * In whole pixels: rounded to whole points it could be half a point short, which is more than a pixel.
 */
function useKeyboardOver(ref: { current: HostInstance | null }, scale: number): [over: number, measure: () => void] {
  const [over, setOver] = useState(0), top = useRef<number | null>(null), asked = useRef(0);
  const measure = useCallback(() => {
    const at = top.current, n = ++asked.current;
    // A size that comes after the keyboard went, or after a newer one was asked for, is of no use.
    if (at !== null) ref.current?.measureInWindow((_x, y, _w, h) => { if (n === asked.current) setOver(y + h - at); });
  }, [ref]);
  useEffect(() => {
    const ios = Platform.OS === "ios", to = (y: number | null) => { top.current = y; measure(); };
    const show = Keyboard.addListener(ios ? "keyboardWillShow" : "keyboardDidShow", (e) => to(e.endCoordinates.screenY));
    const hide = Keyboard.addListener(ios ? "keyboardWillHide" : "keyboardDidHide", () => { to(null); setOver(0); });
    return () => { show.remove(); hide.remove(); to(null); };
  }, [measure]);
  // Up to the next pixel, but not for what a sum of fractions is off by.
  return [Math.max(0, Math.ceil(over * scale - 0.01) / scale), measure];
}
