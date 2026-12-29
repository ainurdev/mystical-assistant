/* What the Butler's screens are made of. */
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { ScrollView, TextInput, View } from "react-native";
import type { ButlerDesk, ButlerProblem, DeskSnapshot, Look as TaskLook, Task, TaskChat } from "../../../shared/butler/index.ts";
import { sayTrouble } from "../../../shared/butler/index.ts";
import type { Part } from "../../../shared/eventRows/index.ts";
import { mix } from "../../../shared/themes";
import { Button, Icon, IconButton, Tap, Txt, useLook, type IconName } from "../sidebar";

export const TAP = 48;
/** A button that has just appeared takes no tap for this long: it may be meant for what was there before. */
const ARM_MS = 600;

export interface PanelCtx {
  desk: ButlerDesk; now: DeskSnapshot;
  /** The desktop's name. */
  name: string;
  /** Opens a task's chat, or null when this phone may not read it. */
  openChat: ((chat: { id: string; title: string; seq: number; project?: string; target?: { turn: string; seq: number | null; q: string } }) => void) | null;
  /** What such a chat is on this desktop. Null: nothing this phone can open, so no button leads there. */
  chatOf: (id: string) => TaskChat;
  /** What to call a task's chat: as the sidebar does, or by the task when this phone has no row of it. */
  chatName: (t: Task) => string;
  markdown?: (text: string) => ReactNode;
  drawSent?: (part: Part) => ReactNode;
}
export const Panel = createContext<PanelCtx | null>(null);
export function usePanel(): PanelCtx {
  const p = useContext(Panel);
  if (!p) throw new Error("Only inside a <ButlerPanel>");
  return p;
}
/** Nothing can be done now: no connection, no access, or another action is under way. */
export const useDead = (right: "act" | "pin" = "act"): boolean => { const { now } = usePanel(); return now.link !== "online" || !now.access[right] || !!now.busy; };

export function useArmed(): boolean {
  const [on, set] = useState(false);
  useEffect(() => { const t = setTimeout(() => set(true), ARM_MS); return () => clearTimeout(t); }, []);
  return on;
}

/** The one filled button of a card or a confirmation. */
export function AskButton({ label, disabled, onPress, color }: { label: string; disabled: boolean; onPress: () => void; color?: string }) {
  const { c, theme } = useLook(), ink = color ?? c.ask;
  return (
    <Tap label={label} disabled={disabled} onPress={onPress} down={{ opacity: 0.8 }}
      style={{ minHeight: TAP, flexGrow: 1, flexShrink: 1, paddingHorizontal: 16, paddingVertical: 8, alignItems: "center", justifyContent: "center", borderRadius: theme.radius.m,
        borderWidth: 1, borderStyle: disabled ? "dashed" : "solid", borderColor: disabled ? c.line2 : ink, backgroundColor: disabled ? "transparent" : ink }}>
      <Txt w="600" color={disabled ? c.txd : c.canvas} style={{ textAlign: "center" }}>{label}</Txt>
    </Tap>
  );
}
export const Buttons = ({ children }: { children: ReactNode }) => <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{children}</View>;

/**
 * A button that says first what it will do, then does it on a second, new tap. Give it a `key`
 * made of what it acts on: when that changes, or the connection drops, the question goes.
 */
export function Sure({ label, ask, yes, primary, disabled, right, onAsk, onYes }: { label: string; ask: string; yes: string; primary?: boolean; disabled?: boolean; right?: "pin"; /** The first tap. */ onAsk?: () => void; onYes: () => void }) {
  const [open, setOpen] = useState(false), dead = useDead(right) || !!disabled;
  useEffect(() => { if (dead) setOpen(false); }, [dead]);
  return open ? <Confirm ask={ask} yes={yes} onNo={() => setOpen(false)} onYes={() => { setOpen(false); onYes(); }} /> : <Button label={label} primary={primary} grow disabled={dead} onPress={() => { onAsk?.(); setOpen(true); }} />;
}
function Confirm({ ask, yes, onYes, onNo }: { ask: string; yes: string; onYes: () => void; onNo: () => void }) {
  const { c, theme } = useLook(), armed = useArmed();
  return (
    <View accessibilityLiveRegion="polite" style={{ flexBasis: "100%", gap: 10, padding: 12, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel }}>
      <Txt lead={1.4} color={c.txb}>{ask}</Txt>
      <Buttons><Button label="Not now" grow onPress={onNo} /><AskButton label={yes} disabled={!armed} color={c.acc} onPress={onYes} /></Buttons>
    </View>
  );
}

export function Field({ value, onChange, label, hint, disabled }: { value: string; onChange: (v: string) => void; label: string; hint: string; disabled?: boolean }) {
  const { c, theme, face } = useLook();
  return (
    <TextInput value={value} onChangeText={onChange} editable={!disabled} multiline accessibilityLabel={label} placeholder={hint} placeholderTextColor={c.txd}
      style={[{ minHeight: TAP, paddingHorizontal: 12, paddingVertical: 11, fontSize: 15, color: c.txb, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.s, backgroundColor: c.panel2 }, face("400")]} />
  );
}

/** A choice's row: a ring for one of several, a box for some of them. */
export function Choice({ label, sub, more, on, many, disabled, onPress }: { label: string; sub?: string; more?: string; on: boolean; many?: boolean; disabled?: boolean; onPress: () => void }) {
  const { c, theme } = useLook();
  return (
    <Tap role={many ? "checkbox" : "radio"} state={{ checked: on }} disabled={disabled} label={sub ? `${label}, ${sub}` : label} onPress={onPress}
      style={{ flexDirection: "row", gap: 12, minHeight: TAP, paddingHorizontal: 12, paddingVertical: 11, borderWidth: 1, borderColor: on ? c.ask : c.line2, borderRadius: theme.radius.s, backgroundColor: on ? mix(c.ask, 0.12, c.panel2) : c.panel2 }}>
      <View style={{ width: 20, height: 20, borderRadius: many ? 5 : 10, borderWidth: on ? 6 : 2, borderColor: on ? c.ask : c.txl }} />
      <View style={{ flex: 1, gap: 2 }}>
        <Txt color={c.txb}>{label}</Txt>
        {!!sub && <Txt size={13} color={c.txm}>{sub}</Txt>}
        {!!more && <Txt mono size={12} color={c.txm}>{more}</Txt>}
      </View>
    </Tap>
  );
}

/** A row that opens something. */
export function Row({ title, sub, mark, count, first, spoken, onPress }: { title: string; sub?: string; mark?: ReactNode; count?: string; first?: boolean; spoken?: string; onPress: () => void }) {
  const { c } = useLook();
  return (
    <Tap label={spoken ?? [title, sub, count].filter(Boolean).join(", ")} onPress={onPress}
      style={{ flexDirection: "row", alignItems: "center", gap: 11, minHeight: 52, paddingHorizontal: 12, paddingVertical: 9, borderTopWidth: first ? 0 : 1, borderTopColor: c.line }}>
      {mark}
      <View style={{ flex: 1, gap: 2 }}>
        <Txt w="500" color={c.txh} lines={3}>{title}</Txt>
        {!!sub && <Txt size={13} lead={1.35} color={c.txm} lines={3}>{sub}</Txt>}
      </View>
      {!!count && <Txt size={13} w="600" color={c.txm}>{count}</Txt>}
      <Icon name="chevron-right" size={17} color={c.txd} />
    </Tap>
  );
}
/** One thing with its own actions, in an outlined box. */
export function Box({ children, hot }: { children: ReactNode; hot?: boolean }) {
  const { c, theme } = useLook();
  return <View style={{ gap: 9, padding: 13, marginBottom: 10, borderWidth: 1, borderColor: hot ? mix(c.ask, 0.55, c.line2) : c.line, borderRadius: theme.radius.l, backgroundColor: c.panel3 }}>{children}</View>;
}
/** Why something isn't here, or can't be done from here. */
export function Hint({ icon, children }: { icon?: IconName; children: string }) {
  const { c } = useLook();
  return (
    <View accessible style={{ flexDirection: "row", gap: 9, paddingVertical: 8 }}>
      {icon && <Icon name={icon} size={17} color={c.txd} />}
      <Txt size={13.5} lead={1.45} color={c.txm} style={{ flex: 1 }}>{children}</Txt>
    </View>
  );
}

/**
 * The panel's own line: what the last tap came to. It stays until it is put away. Where it can't have its full height it scrolls, with the
 * button beside it. It gives way twice as readily as the offline line, which is shorter and has its button inside.
 */
export function Notice() {
  const { c } = useLook(), { now, desk } = usePanel();
  if (!now.notice) return null;
  return (
    <View testID="butler-notice" accessibilityLiveRegion="polite" style={{ flexShrink: 2, overflow: "hidden", flexDirection: "row", alignItems: "center", paddingLeft: 14, borderTopWidth: 1, borderTopColor: c.line, backgroundColor: c.panel2 }}>
      <ScrollView persistentScrollbar style={{ flex: 1, alignSelf: "stretch" }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, justifyContent: "center" }}>
        <Txt size={13.5} lead={1.4} color={now.notice.tone === "warn" ? c.warn : c.txm} style={{ paddingVertical: 8 }}>{now.notice.text}</Txt>
      </ScrollView>
      <IconButton icon="x" size={18} label="Dismiss this note" onPress={desk.dismissNotice} />
    </View>
  );
}
export function Trouble({ problem, onRetry }: { problem: ButlerProblem; onRetry?: () => void }) {
  const { name } = usePanel();
  return (
    <View style={{ gap: 6, paddingVertical: 10 }}>
      <Hint icon={problem.kind === "unreachable" || problem.kind === "uncertain" ? "wifi-off" : problem.kind === "access" || problem.kind === "not_found" ? "lock" : "monitor"}>{sayTrouble(problem, name)}</Hint>
      {onRetry && <View style={{ alignItems: "flex-start" }}><Button label="Try again" onPress={onRetry} /></View>}
    </View>
  );
}

export function LookDot({ look }: { look: TaskLook }) {
  const { c } = useLook();
  const [color, full] = ({
    needs: [c.ask, true], working: [c.ok, true], waiting: [c.purple, true], queued: [c.txl, false], parked: [c.info, true], stalled: [c.warn, true],
    stopped: [c.warn, false], done: [c.acc, false], failed: [c.err, false], cancelled: [c.txl, false],
  } as const)[look];
  return <View style={{ width: 10, height: 10, borderRadius: 5, borderWidth: 1.5, borderColor: color, backgroundColor: full ? color : "transparent" }} />;
}

/** An agent's text: the app's own Markdown when it is given, else as it was written. */
export function Prose({ text }: { text: string }) {
  const { c } = useLook(), { markdown } = usePanel();
  return markdown ? <>{markdown(text)}</> : <Txt selectable lead={1.45} color={c.tx}>{text}</Txt>;
}

/** "just now", "4 min ago", "3 h ago", then the day. */
export function when(at: number, now = Date.now() / 1000): string {
  const m = Math.floor(Math.max(0, now - at) / 60);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 24 * 60 ? `${Math.floor(m / 60)} h ago` : dayOf(at);
}
export const dayOf = (at: number): string => new Date(at * 1000).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

/** What a new task may do by itself: it takes over the mode of the Butler's chat. A mode set by a profile or the desktop's fallback isn't in that chat's row, so then this can't say. */
export const modeWord = (mode: string | null, where: string): string =>
  mode === null ? `This phone can't see the Butler's permission mode, so its commands may run on ${where} without asking.`
    : mode === "bypassPermissions" || mode === "full-access" ? `The Butler's chat runs commands on ${where} without asking, and so will this task.` : "";
