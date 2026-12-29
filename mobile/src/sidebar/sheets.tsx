/* The sheet that rises over any screen, and the two that are only the sidebar's own: which
   workspace, and how the list reads. */
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Animated, Easing, KeyboardAvoidingView, Pressable, ScrollView, View, type HostInstance, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useGlow } from "../themeEffects/glow";
import { useLook } from "./look";
import { asksIn, countsIn, scopeOf, workspacesOf } from "./model";
import { Icon, IconButton, MachineDot, Tap, Txt, WorkspaceAvatar } from "./parts";
import type { SidebarData, SidebarPrefs } from "./types";

/** A sheet over whatever is open. `foot` stays above the keyboard, with `alert` over it; both need
 *  `scroll`. Where text is large or the screen short they scroll with the rest instead, and are
 *  brought into view when the keyboard opens for the foot's field or an alert comes. */
export function SheetFrame({ open, title, titleRef, back, tall, scroll = true, foot, alert, top, onBack, onClose, onShown, onGone, children }: {
  open: boolean; title: string; titleRef: RefObject<HostInstance | null>;
  /** Another sheet is under this one: Back goes to it. */
  back: boolean; tall?: boolean;
  /** False for a body that scrolls by itself. */
  scroll?: boolean; foot?: ReactNode; alert?: string;
  /** What the body's first lines have to say, if anything: when it changes they are brought into view. */
  top?: string | null;
  onBack: () => void; onClose: () => void; onShown: () => void; onGone: () => void; children: ReactNode;
}) {
  const { c, theme, still, height, scale } = useLook();
  const inset = useSafeAreaInsets(), glow = useGlow();
  const [up] = useState(() => new Animated.Value(0));
  const done = useRef({ onShown, onGone });
  useEffect(() => { done.current = { onShown, onGone }; });
  useEffect(() => {
    const a = Animated.timing(up, { toValue: open ? 1 : 0, duration: still ? 0 : open ? 240 : 170, easing: Easing.bezier(0.2, 0.8, 0.3, 1), useNativeDriver: true });
    a.start(({ finished }) => { if (finished) (open ? done.current.onShown : done.current.onGone)(); });
    return () => a.stop();
  }, [open, still, up]);
  const round = theme.radius.m ? 18 : 0;
  // The picks, an alert, the foot and a keyboard fit together only from here on. The window's
  // height doesn't change with the keyboard, so typing never moves the field to the other place.
  const loose = !!foot && height / scale < 600;
  const scroller = useRef<ScrollViewInstance>(null), at = useRef({ alert: 0, foot: 0 }), typing = useRef(false), told = useRef("");
  const reveal = (what: "alert" | "foot") => scroller.current?.scrollTo({ y: at.current[what], animated: false });
  useEffect(() => { if (!alert) told.current = ""; }, [alert]);
  // A new title is another step, which starts at its top.
  useEffect(() => { scroller.current?.scrollTo({ y: 0, animated: false }); }, [title]);
  useEffect(() => { if (top) scroller.current?.scrollTo({ y: 0, animated: false }); }, [top]);
  const said = !!alert && (
    <View onLayout={(e) => {
      at.current.alert = e.nativeEvent.layout.y;
      // Once for each alert, from here: only now is its place known. Later moves leave the scroll be.
      if (loose && told.current !== alert) { told.current = alert; reveal("alert"); }
    }}>
      <Txt size={13.5} color={c.err} accessibilityRole="alert" accessibilityLiveRegion="assertive" style={{ paddingHorizontal: 6, paddingVertical: 8 }}>{alert}</Txt>
    </View>
  );
  return (
    <View accessibilityViewIsModal onAccessibilityEscape={onBack} style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, pointerEvents: open ? "auto" : "none" }}>
      <Animated.View style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: c.scrim, opacity: up }}>
        {/* Close is in the sheet's head for a screen reader. */}
        <Pressable accessible={false} importantForAccessibility="no" style={{ flex: 1 }} onPress={onClose} />
      </Animated.View>
      <KeyboardAvoidingView behavior="padding" pointerEvents="box-none" style={{ flex: 1, justifyContent: "flex-end", paddingTop: inset.top + (height < 480 ? 8 : 28) }}>
        <Animated.View style={{
          flexShrink: 1, flexGrow: tall ? 1 : 0, width: "100%", maxWidth: 640, alignSelf: "center", overflow: "hidden",
          borderTopLeftRadius: round, borderTopRightRadius: round, borderTopWidth: 1, borderColor: c.line2, backgroundColor: c.panel2,
          paddingLeft: inset.left, paddingRight: inset.right,
          transform: [{ translateY: up.interpolate({ inputRange: [0, 1], outputRange: [height, 0] }) }],
        }}>
          <View style={{ flexDirection: "row", alignItems: "center", minHeight: 56, paddingLeft: back ? 4 : 18, paddingRight: 6, paddingTop: 4 }}>
            {back && <IconButton icon="chevron-left" label="Back" onPress={onBack} />}
            <Txt ref={titleRef} size={17} w="700" color={c.txb} accessibilityRole="header" style={[{ flex: 1 }, glow]}>{title}</Txt>
            <IconButton icon="x" label="Close" onPress={onClose} />
          </View>
          {scroll ? (
            <ScrollView ref={scroller} style={{ flexShrink: foot ? 1000 : 1, flexGrow: tall ? 1 : 0 }} onLayout={() => { if (loose && typing.current) reveal("foot"); }}
              keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
              contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: foot && !loose ? 16 : inset.bottom + 20 }}>
              {children}
              {loose && <View style={{ height: 18 }} />}
              {loose && said}
              {loose && <View onLayout={(e) => { at.current.foot = e.nativeEvent.layout.y; }} onFocus={() => { typing.current = true; reveal("foot"); }} onBlur={() => { typing.current = false; }}>{foot}</View>}
            </ScrollView>
          ) : <View style={{ flexShrink: 1, flexGrow: tall ? 1 : 0 }}>{children}</View>}
          {foot && !loose && <View style={{ flexShrink: 1, paddingHorizontal: 10, paddingBottom: inset.bottom + 10 }}>{said}{foot}</View>}
        </Animated.View>
      </KeyboardAvoidingView>
    </View>
  );
}

export function Label({ children }: { children: string }) {
  const { c } = useLook();
  return <Txt size={12.5} w="600" color={c.txd} accessibilityRole="header" style={{ paddingTop: 18, paddingBottom: 9, paddingHorizontal: 2 }}>{children}</Txt>;
}

/** Rows in one outlined box. */
export function Group({ label, radio, children }: { label?: string; radio?: boolean; children: ReactNode }) {
  const { c, theme } = useLook();
  return (
    <View accessibilityRole={radio ? "radiogroup" : undefined} accessibilityLabel={label}
      style={{ overflow: "hidden", borderWidth: 1, borderColor: c.line, borderRadius: theme.radius.l, backgroundColor: c.panel3 }}>{children}</View>
  );
}

/** A row to pick one of several, or to switch on and off. */
export function PickRow({ label, sub, spoken, on, kind = "radio", first, lead, trail, disabled, onPress }: {
  label: string; sub?: string; spoken?: string; on: boolean; kind?: "radio" | "switch"; first?: boolean;
  /** Drawn first; a radio's ring when left out. */
  lead?: ReactNode; trail?: ReactNode; disabled?: boolean; onPress: () => void;
}) {
  const { c } = useLook();
  return (
    <Tap role={kind} state={{ checked: on }} label={spoken ?? (sub ? `${label}, ${sub}` : label)} disabled={disabled} onPress={onPress}
      style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52, paddingHorizontal: 12, paddingVertical: 8, borderTopWidth: first ? 0 : 1, borderTopColor: c.line }}>
      {lead ?? (kind === "radio" && <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: on ? 6 : 2, borderColor: on ? c.acc : c.txl }} />)}
      <View style={{ flex: 1, gap: 2 }}>
        <Txt w="500" color={disabled ? c.txd : c.txh} lines={3}>{label}</Txt>
        {!!sub && <Txt size={13} color={c.txd}>{sub}</Txt>}
      </View>
      {trail}
      {kind === "switch" && (
        <View style={{ width: 44, height: 26, borderRadius: 13, borderWidth: 1, borderColor: on ? c.acc : c.line2, backgroundColor: on ? c.acc : c.panel, justifyContent: "center", paddingHorizontal: 3, alignItems: on ? "flex-end" : "flex-start" }}>
          <View style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: on ? c["acc-on"] : c.txd }} />
        </View>
      )}
    </Tap>
  );
}

/** Every desktop's workspaces under its own name. A pick moves the sidebar to that desktop too:
 *  a workspace is nothing without the desktop that keeps it. */
export function WorkspacePicker({ data, prefs, onPrefs, onDone }: { data: SidebarData; prefs: SidebarPrefs; onPrefs: (p: SidebarPrefs) => void; onDone: () => void }) {
  const { c } = useLook();
  const scope = scopeOf(data.machines, prefs);
  const pick = (part: Partial<SidebarPrefs>) => { onPrefs({ ...prefs, ...part }); onDone(); };
  return (
    <View>
      {data.machines.length > 1 && (
        <Group radio label="Everything">
          <PickRow first on={scope.machine === null} label="All" sub="Every workspace on every desktop" lead={<WorkspaceAvatar workspace={null} />}
            trail={scope.machine === null && <Icon name="check" size={18} color={c.acc} />} onPress={() => pick({ machine: null })} />
        </Group>
      )}
      {data.machines.map((m) => (
        <View key={m.id}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 18, paddingBottom: 9, paddingHorizontal: 2 }}>
            <MachineDot machine={m} />
            <Txt size={12.5} w="600" color={m.state === "online" ? c.info : c.txd} accessibilityRole="header">{m.name}</Txt>
            {m.state !== "online" && <Txt size={12.5} color={c.txd}>as it was when last seen</Txt>}
          </View>
          <Group radio label={`Workspaces on ${m.name}`}>
            {workspacesOf(m).map((w, i) => {
              const on = scope.machine === m.id && scope.workspace === w.id, there = { machine: m.id, workspace: w.id }, n = { ...countsIn(data, there), ask: asksIn(data, there) };
              const size = data.projects.filter((p) => p.machine === m.id && p.workspace === w.id).length;
              const sub = `${size} ${size === 1 ? "project" : "projects"}`;
              return (
                <PickRow key={w.id} first={!i} on={on} label={w.name} sub={sub} lead={<WorkspaceAvatar workspace={w} />}
                  spoken={[w.name, `on ${m.name}`, sub, n.ask && `${n.ask} waiting`, n.done && `${n.done} finished`].filter(Boolean).join(", ")}
                  trail={
                    <View style={{ alignItems: "flex-end", gap: 2 }}>
                      {n.ask > 0 && <Txt size={12.5} color={c.ask}>{`${n.ask} waiting`}</Txt>}
                      {n.done > 0 && <Txt size={12.5} color={c.acc}>{`${n.done} finished`}</Txt>}
                      {on && <Icon name="check" size={18} color={c.acc} />}
                    </View>
                  }
                  onPress={() => pick({ machine: m.id, workspaces: { ...prefs.workspaces, [m.id]: w.id } })} />
              );
            })}
          </Group>
        </View>
      ))}
    </View>
  );
}

/** What a row shows, and how Projects is ordered. */
export function ListOptions({ prefs, onPrefs }: { prefs: SidebarPrefs; onPrefs: (p: SidebarPrefs) => void }) {
  const set = (part: Partial<SidebarPrefs>) => onPrefs({ ...prefs, ...part });
  return (
    <View>
      <Label>Row details</Label>
      <Group>
        <PickRow first kind="switch" label="Project name" on={prefs.showProject} onPress={() => set({ showProject: !prefs.showProject })} />
        <PickRow kind="switch" label="Branch" on={prefs.showBranch} onPress={() => set({ showBranch: !prefs.showBranch })} />
      </Group>
      <Label>Project order</Label>
      <Group radio label="Project order">
        <PickRow first label="Most recent" on={prefs.order === "recent"} onPress={() => set({ order: "recent" })} />
        <PickRow label="A to Z" on={prefs.order === "alpha"} onPress={() => set({ order: "alpha" })} />
        <PickRow label="Biggest" on={prefs.order === "biggest"} onPress={() => set({ order: "biggest" })} />
      </Group>
    </View>
  );
}
