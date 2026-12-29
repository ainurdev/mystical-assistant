/* What stands round a chat and round its detail panels: where you are, on which desktop, and the
   way back. What is inside them belongs to other parts of the app and arrives as children. */
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Animated, Easing, PanResponder, Platform, ScrollView, View, type HostInstance, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { IconName } from "./icons";
import { useGlow } from "../themeEffects/glow";
import { useLook } from "./look";
import { ConnectionStrip, CoveredCtx, Icon, IconButton, kindIcon, MachineName, Tap, Txt, useNow } from "./parts";
import type { Machine } from "./types";

export interface DetailTab { key: string; label: string; icon: IconName }

/** The desktop's right panel, tab by tab. Give the shell the ones the app has built. */
export const DETAIL_TABS: DetailTab[] = [
  { key: "session", icon: "activity", label: "Session" },
  { key: "files", icon: "folder-tree", label: "Files" },
  { key: "terminals", icon: "square-terminal", label: "Terminals" },
  { key: "git", icon: "git-branch", label: "Git" },
  { key: "project", icon: "layout-grid", label: "Project" },
  { key: "flows", icon: "history", label: "Work" },
  { key: "rivendell", icon: "puzzle", label: "Rivendell" },
  { key: "docs", icon: "book-open", label: "Docs" },
  { key: "lessons", icon: "graduation-cap", label: "Lessons" },
  { key: "automations", icon: "timer", label: "Automations" },
  { key: "usage", icon: "gauge", label: "Usage" },
  { key: "devServers", icon: "server", label: "Dev servers" },
  { key: "computer", icon: "monitor", label: "Computer" },
];

/** Desktop first, then project and branch. */
function Where({ machine, project, branch }: { machine?: Machine; project?: string; branch?: string }) {
  const { c } = useLook();
  const rest = [project, branch].filter(Boolean).join(" / ");
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      {machine && <MachineName machine={machine} size={12} icon={kindIcon(machine)} />}
      {!!rest && <Txt mono size={12} color={c.txd} lines={1} style={{ flexShrink: 2 }}>{machine ? `/ ${rest}` : rest}</Txt>}
    </View>
  );
}

export interface FrameProps {
  title: string; titleRef?: RefObject<HostInstance | null>;
  machine?: Machine; project?: string; branch?: string;
  onBack: () => void; onRetry?: () => void; children: ReactNode;
}

function Frame({ title, titleRef, machine, project, branch, onRetry, start, end, rail, children }: Omit<FrameProps, "onBack"> & { start: ReactNode; end?: ReactNode; rail?: ReactNode }) {
  const { c, scale } = useLook();
  const inset = useSafeAreaInsets(), now = useNow(), glow = useGlow();
  return (
    <View style={{ flex: 1, backgroundColor: c.canvas, paddingTop: inset.top, paddingLeft: inset.left, paddingRight: inset.right }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 2, minHeight: 56, padding: 4, borderBottomWidth: rail ? 0 : 1, borderBottomColor: c.line }}>
        {start}
        <View style={{ flex: 1, paddingHorizontal: 6, gap: 1 }}>
          <Txt ref={titleRef} size={15.5} w="700" color={c.txb} lead={1.25} lines={scale > 1.3 ? 2 : 1} accessibilityRole="header" style={glow}>{title}</Txt>
          <Where machine={machine} project={project} branch={branch} />
        </View>
        {end}
      </View>
      {rail}
      {machine && <ConnectionStrip machine={machine} now={now} onRetry={onRetry} />}
      <View style={{ flex: 1 }}>{children}</View>
    </View>
  );
}

/** A chat over the sidebar. `waiting`: chats elsewhere that need you, counted on the way back. */
export function ChatFrame({ waiting = 0, onBack, onDetails, onActions, ...rest }: FrameProps & { waiting?: number; onDetails?: () => void; onActions?: () => void }) {
  return (
    <Frame {...rest}
      start={<IconButton icon="panel-left" label={`Back to the sidebar${waiting ? `, ${waiting} waiting on you` : ""}`} badge={waiting} onPress={onBack} />}
      end={<>{onActions && <IconButton icon="command" label="Actions and models" onPress={onActions} />}{onDetails && <IconButton icon="panel-right" label="About this chat" onPress={onDetails} />}</>} />
  );
}

/** The right panel over the chat, with its rail of tabs. */
export function DetailFrame({ tabs, tab, onTab, onBack, ...rest }: Omit<FrameProps, "title"> & { tabs: DetailTab[]; tab: string; onTab: (key: string) => void }) {
  const { c } = useLook();
  const rail = useRef<ScrollViewInstance>(null), at = useRef<Record<string, number>>({});
  const show = () => { const x = at.current[tab]; if (x !== undefined) rail.current?.scrollTo({ x: Math.max(0, x - 60), animated: false }); };
  useEffect(show, [tab]);
  return (
    <Frame {...rest} title={tabs.find((t) => t.key === tab)?.label ?? "Details"} start={<IconButton icon="chevron-left" label="Back to the chat" onPress={onBack} />}
      rail={
        <ScrollView ref={rail} horizontal showsHorizontalScrollIndicator={false} accessibilityRole="tablist" onContentSizeChange={show}
          style={{ flexGrow: 0, borderBottomWidth: 1, borderBottomColor: c.line }} contentContainerStyle={{ paddingHorizontal: 6 }}>
          {tabs.map((t) => {
            const on = t.key === tab;
            return (
              <View key={t.key} onLayout={(e) => { at.current[t.key] = e.nativeEvent.layout.x; }}>
                <Tap role="tab" state={{ selected: on }} label={t.label} onPress={() => onTab(t.key)}
                  style={{ minWidth: 68, minHeight: 56, paddingHorizontal: 10, paddingVertical: 6, alignItems: "center", justifyContent: "center", gap: 4, borderBottomWidth: 2, borderBottomColor: on ? c.acc : "transparent" }}>
                  <Icon name={t.icon} size={19} color={on ? c.acc : c.txd} />
                  <Txt size={12} w="500" color={on ? c.txb : c.txd}>{t.label}</Txt>
                </Tap>
              </View>
            );
          })}
        </ScrollView>
      } />
  );
}

/** How near the edge a swipe has to start. */
const EDGE = 28;

/** A screen that slides in over the one before it. On iPhone a swipe from the left edge goes back
 *  and, where there is something to the right, one from the right edge goes on; Android's own
 *  back gesture reaches the shell as a back press. */
export function Layer({ open, hidden, onBack, onForward, onShown, onGone, children }: {
  open: boolean;
  /** Something covers it: a screen reader passes it by. */
  hidden: boolean;
  onBack: () => void; onForward?: () => void; onShown: () => void; onGone: () => void; children: ReactNode;
}) {
  const { width, still, c } = useLook();
  const [x] = useState(() => new Animated.Value(width));
  const now = useRef({ onBack, onForward, onShown, onGone, width, still });
  useEffect(() => { now.current = { onBack, onForward, onShown, onGone, width, still }; });
  useEffect(() => {
    const a = Animated.timing(x, { toValue: open ? 0 : now.current.width, duration: now.current.still ? 0 : open ? 220 : 180, easing: Easing.bezier(0.2, 0.8, 0.3, 1), useNativeDriver: true });
    a.start(({ finished }) => { if (finished) (open ? now.current.onShown : now.current.onGone)(); });
    return () => a.stop();
  }, [open, x]);
  const [pan] = useState(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, g) => {
      if (Platform.OS !== "ios" || Math.abs(g.dx) < 10 || Math.abs(g.dy) > Math.abs(g.dx)) return false;
      return g.dx > 0 ? g.x0 <= EDGE : !!now.current.onForward && g.x0 >= now.current.width - EDGE;
    },
    onPanResponderMove: (_, g) => x.setValue(Math.max(0, g.dx)),
    onPanResponderRelease: (_, g) => {
      if (g.dx > 80 || (g.dx > 20 && g.vx > 0.4)) return now.current.onBack();
      if (g.dx < -60) now.current.onForward?.();
      Animated.timing(x, { toValue: 0, duration: 140, useNativeDriver: true }).start();
    },
    onPanResponderTerminate: () => { Animated.timing(x, { toValue: 0, duration: 140, useNativeDriver: true }).start(); },
  }));
  return (
    <Animated.View {...pan.panHandlers} accessibilityElementsHidden={hidden} importantForAccessibility={hidden ? "no-hide-descendants" : "auto"} onAccessibilityEscape={onBack}
      style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: c.canvas, transform: [{ translateX: x }] }}>
      <CoveredCtx.Provider value={hidden}>{children}</CoveredCtx.Provider>
    </Animated.View>
  );
}
