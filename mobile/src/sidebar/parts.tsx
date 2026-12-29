/* The small pieces: text, icons, buttons, dots, tiles, a desktop's name and connection. */
import { createContext, useContext, useEffect, useRef, useState, type ComponentType, type ReactNode, type Ref, type RefObject } from "react";
import {
  AccessibilityInfo, Image, Pressable, Text, View, type AccessibilityRole, type AccessibilityState, type HostInstance,
type StyleProp, type TextProps, type ViewStyle,
} from "react-native";
import Svg, { Circle, Line, Path, Rect } from "react-native-svg";
import { fade, mix, type Paint } from "../../../shared/themes";
import { shapesOf, type IconName } from "./icons";
import { useLook, type Weight } from "./look";
import { ageOf, connectionLine, initials, routeOf, type ShownLane } from "./model";
import type { Machine, Project, Workspace } from "./types";

const TAGS = { path: Path, rect: Rect, circle: Circle, line: Line };

/** The least a finger should have to hit (Android asks 48, iPhone 44). */
export const TAP = 48;

export function Icon({ name, size = 20, color, fill }: { name: IconName; size?: number; color?: string; fill?: boolean }) {
  const { c } = useLook();
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill={fill ? color ?? c.txm : "none"} stroke={color ?? c.txm}
      strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {shapesOf(name).map(([tag, at], i) => { const Tag = TAGS[tag]; return <Tag key={i} {...(at as object)} />; })}
    </Svg>
  );
}

export function Emblem({ size = 22 }: { size?: number }) {
  const { c } = useLook();
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" fill="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Circle cx="50" cy="50" r="40" stroke={c.acc} strokeWidth={4} strokeDasharray="7 11" />
      <Rect x="30" y="30" width="40" height="40" stroke={c.acc} strokeWidth={4} transform="rotate(45 50 50)" />
      <Rect x="41" y="41" width="18" height="18" fill={c.crest} transform="rotate(45 50 50)" />
    </Svg>
  );
}

export interface TxtProps extends Omit<TextProps, "role"> { ref?: Ref<HostInstance>; size?: number; w?: Weight; color?: string; mono?: boolean; lines?: number; lead?: number }

/** Text in the theme's face. It follows the phone's text size, line height included. */
export function Txt({ size = 15, w = "400", color, mono, lines, lead = 1.3, style, ...rest }: TxtProps) {
  const { c, face } = useLook();
  return (
    <Text numberOfLines={lines} {...rest}
      style={[{ fontSize: size, lineHeight: Math.round(size * lead), color: color ?? c.tx }, face(w, mono), style]} />
  );
}

// ---- focus: what opened a screen gets it back ---------------------------------------------

type Spot = RefObject<HostInstance | null>;
/** The control pressed last, so the shell can put a screen reader back on it (shell.tsx). */
export const PressedCtx = createContext<{ current: Spot | null }>({ current: null });
/** True in a layer that something lies over (frames.tsx). What is in it stays drawn, but Android's Back isn't its to take. */
export const CoveredCtx = createContext(false);

export function focusOn(spot: { current: HostInstance | null } | null | undefined): boolean {
  if (!spot?.current) return false;
  AccessibilityInfo.sendAccessibilityEvent(spot.current, "focus");
  return true;
}

export interface TapProps {
  label?: string; hint?: string; role?: AccessibilityRole; state?: AccessibilityState;
  disabled?: boolean; onPress?: () => void; children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Drawn under a finger; the open row's wash when left out. */
  down?: StyleProp<ViewStyle>;
}

/** Everything that can be pressed. It reads as one thing to a screen reader. */
export function Tap({ label, hint, role = "button", state, disabled, onPress, children, style, down }: TapProps) {
  const { c } = useLook();
  const ref = useRef<HostInstance>(null), pressed = useContext(PressedCtx);
  return (
    <Pressable ref={ref} accessible accessibilityRole={role} accessibilityLabel={label} accessibilityHint={hint}
      accessibilityState={disabled ? { ...state, disabled: true } : state} disabled={disabled}
      onPress={() => { pressed.current = ref; onPress?.(); }}
      style={({ pressed: on }) => [style, on && (down ?? { backgroundColor: c.sel })]}>
      {children}
    </Pressable>
  );
}

export function IconButton({ icon, label, onPress, color, size = 22, badge = 0 }: {
  icon: IconName; label: string; onPress: () => void; color?: string; size?: number; badge?: number;
}) {
  const { c, theme } = useLook();
  return (
    <Tap label={label} onPress={onPress} style={{ width: TAP, height: TAP, alignItems: "center", justifyContent: "center", borderRadius: theme.radius.m }}>
      <Icon name={icon} size={size} color={color} />
      {badge > 0 && (
        <View style={{ position: "absolute", top: 4, right: 3, minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: 9, backgroundColor: c.ask, alignItems: "center", justifyContent: "center" }}>
          {/* The label says the number, so it can hold its size inside the badge. */}
          <Txt size={11} w="700" lead={1.2} color={c.canvas} allowFontScaling={false}>{badge > 99 ? "99+" : badge}</Txt>
        </View>
      )}
    </Tap>
  );
}

export function Button({ label, onPress, primary, disabled, grow }: { label: string; onPress: () => void; primary?: boolean; disabled?: boolean; grow?: boolean }) {
  const { c, theme } = useLook();
  return (
    <Tap label={label} disabled={disabled} onPress={onPress} down={{ opacity: 0.8 }}
      style={{
        minHeight: TAP, paddingHorizontal: 16, paddingVertical: 8, borderRadius: theme.radius.m, alignItems: "center", justifyContent: "center", flexGrow: grow ? 1 : 0, flexShrink: 1,
        borderWidth: 1, borderStyle: disabled ? "dashed" : "solid", borderColor: disabled || !primary ? c.line2 : c.acc,
        backgroundColor: disabled ? "transparent" : primary ? c.acc : c.panel,
      }}>
      <Txt w="600" color={disabled ? c.txd : primary ? c["acc-on"] : c.txb} style={{ textAlign: "center" }}>{label}</Txt>
    </Tap>
  );
}

// ---- marks ---------------------------------------------------------------------------------

/** A lane's dot, in the dashboard's grammar: filled while the desktop holds a turn, a ring at rest. */
export function LaneDot({ lane, size = 9 }: { lane: ShownLane; size?: number }) {
  const { c } = useLook();
  const [color, full] = ({
    ask: [c.ask, true], work: [c.ok, true], watch: [c.info, true], wait: [c.purple, true], parked: [c.info, true],
    done: [c.acc, false], idle: [c.txl, false], lost: [c.txl, false], unknown: [c.txl, false],
  } as const)[lane];
  return <View style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 1.5, borderColor: color, backgroundColor: full ? color : "transparent" }} />;
}

/** A project's colour: its own, else one of the theme's by its name, as the dashboard picks it
 *  (lib/surfaces hashTint). */
export function tintOf(p: Project, c: Paint): string {
  // One of the theme's own inks, "var(--acc)": the desktop stores its name, so it follows this theme.
  const ink = /^var\(--(acc|purple|ok|info|warn|err)\)$/.exec(p.color ?? "")?.[1] as "acc" | "purple" | "ok" | "info" | "warn" | "err" | undefined;
  if (ink) return c[ink];
  if (p.color && /^#[0-9a-f]{6}$/i.test(p.color)) return p.color;
  const half = (a: string, b: string) => mix(a, 0.5, b);
  const all = [c.acc, c.purple, c.ok, c.info, c.warn, c.err, half(c.purple, c.err), half(c.ok, c.info), half(c.warn, c.err),
    half(c.info, c.purple), half(c.ok, c.warn), half(c.acc, c.purple)];
  const base = p.id.split("/").filter(Boolean).pop() ?? p.id;
  let h = 0;
  for (let i = 0; i < base.length; i++) h = (h * 31 + base.charCodeAt(i)) >>> 0;
  return all[h % all.length]!;
}

/** What draws a project's tile when the app knows more of it than its record says: src/projectAppearance. Null: the letters below. */
export const TileCtx = createContext<ComponentType<{ project: Project; size?: number }> | null>(null);

export function ProjectTile(p: { project: Project; size?: number }) {
  const Own = useContext(TileCtx);
  return Own ? <Own {...p} /> : <PlainTile {...p} />;
}
function PlainTile({ project, size = 18 }: { project: Project; size?: number }) {
  const { c, theme } = useLook();
  const [broken, setBroken] = useState(false);
  const tint = tintOf(project, c), corner = theme.radius.m ? Math.round(size * 0.25) : 0;
  if (project.logo && !broken) {
    return <Image source={project.logo} onError={() => setBroken(true)} accessible={false} resizeMode="contain" style={{ width: size, height: size, borderRadius: corner }} />;
  }
  return (
    <View style={{ width: size, height: size, borderRadius: corner, alignItems: "center", justifyContent: "center", backgroundColor: mix(tint, 0.26, c.canvas), borderWidth: 1, borderColor: mix(tint, 0.4, c.canvas) }}>
      <Txt size={Math.round(size * (size > 28 ? 0.36 : 0.46))} w="700" lead={1.15} color={mix(tint, 0.55, c.txb)} allowFontScaling={false}>{initials(project.name)}</Txt>
    </View>
  );
}

export function WorkspaceAvatar({ workspace, size = 24, mark }: { workspace: Workspace | null; size?: number; mark?: "ask" | "done" | null }) {
  const { c, theme } = useLook();
  const [broken, setBroken] = useState(false);
  const corner = Math.min(theme.radius.s, size / 3);
  return (
    <View style={{ padding: 1, borderRadius: corner + 2, borderWidth: 1, borderColor: fade(c.acc, 0.55) }}>
      <View style={{ width: size, height: size, borderRadius: corner, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: mix(c.acc, 0.12, c.panel) }}>
        {!workspace ? <Icon name="layout-grid" size={size * 0.6} color={c.acc} />
          : workspace.image && !broken ? <Image source={workspace.image} onError={() => setBroken(true)} accessible={false} style={{ width: size, height: size }} />
            : <Txt size={size * 0.52} w="700" lead={1.2} color={c.acc} allowFontScaling={false}>{([...workspace.name.trim()][0] ?? "?").toUpperCase()}</Txt>}
      </View>
      {mark && <View style={{ position: "absolute", right: -5, top: -5, width: 11, height: 11, borderRadius: 6, borderWidth: 2, borderColor: c.canvas, backgroundColor: mark === "ask" ? c.ask : c.acc }} />}
    </View>
  );
}

/** A desktop's name, in info blue; grey with a broken signal when it doesn't answer. */
export function MachineName({ machine, size = 12.5, icon = "server", on }: { machine: Machine; size?: number; icon?: IconName; on?: boolean }) {
  const { c } = useLook();
  const up = machine.state === "online", color = up ? (on ? c["info-hi"] : c.info) : c.txd;
  return (
    // Which computer it is outranks the rest of its line, so the rest gives way first.
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 0, maxWidth: "60%" }}>
      <Icon name={up ? icon : "wifi-off"} size={size} color={color} />
      <Txt size={size} w="600" color={color} lines={1} style={{ flexShrink: 1 }}>{machine.name}</Txt>
    </View>
  );
}

export const kindIcon = (m: Machine): IconName => (m.kind === "laptop" ? "laptop" : m.kind === "server" ? "server" : "monitor");

export function MachineDot({ machine }: { machine: Machine }) {
  const { c } = useLook();
  const s = machine.state, color = s === "online" ? c.ok : s === "connecting" ? c.warn : s === "unknown" ? c.txl : c.err;
  const full = s === "online" || s === "connecting";
  return <View style={{ width: 9, height: 9, borderRadius: 5, borderWidth: 1.5, borderColor: color, backgroundColor: full ? color : "transparent" }} />;
}

/** Under a chat's header while its desktop isn't answering: what you see may be old. */
export function ConnectionStrip({ machine, now, onRetry }: { machine: Machine; now: number; onRetry?: () => void }) {
  const { c } = useLook();
  if (machine.state === "online") return null;
  const via = routeOf(machine), age = machine.seen ? ageOf(machine.seen, now) : "";
  const from = !age ? "" : age === "now" ? " This copy is from just now." : /^\d+ (min|h)$/.test(age) ? ` This copy is from ${age} ago.` : ` This copy is from ${age}.`;
  const text = machine.state === "connecting" ? `Reconnecting to ${machine.name}${via ? ` over ${via}` : ""}`
    : machine.state === "unknown" ? `Connecting to ${machine.name}…`
      : machine.state === "removed" ? `${machine.name} removed this phone. Pair it again to go on.` : `${machine.trouble ?? `Can't reach ${machine.name}`}.${from}`;
  return (
    <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10, minHeight: TAP, paddingHorizontal: 14, paddingVertical: 4, backgroundColor: c.panel2, borderBottomWidth: 1, borderBottomColor: c.line }}>
      {machine.state === "offline" || machine.state === "removed" ? <Icon name="wifi-off" size={18} /> : <MachineDot machine={machine} />}
      <Txt size={13.5} color={c.txm} style={{ flex: 1, minWidth: 180 }}>{text}</Txt>
      {machine.state === "offline" && onRetry && <Button label="Try again" onPress={onRetry} />}
    </View>
  );
}

/** The selected desktop's connection, under the cap; a press opens it. */
export function ConnectionRow({ machine, now, onPress }: { machine: Machine; now: number; onPress?: () => void }) {
  const { c, theme } = useLook();
  const line = connectionLine(machine, now);
  const inner = (
    <>
      <MachineDot machine={machine} />
      <Txt size={13} color={c.txm} style={{ flex: 1 }}>{line}</Txt>
      {onPress && <Txt size={13} w="600" color={c.acc}>Connection</Txt>}
    </>
  );
  const box: ViewStyle = { flexDirection: "row", alignItems: "center", gap: 9, minHeight: TAP, marginHorizontal: 16, marginBottom: 8, paddingHorizontal: 12, paddingVertical: 6, borderRadius: theme.radius.m, backgroundColor: c.panel2 };
  return onPress ? <Tap label={`${machine.name}. ${line}`} hint="Opens its connection" onPress={onPress} style={box}>{inner}</Tap> : <View style={box}>{inner}</View>;
}

/** Seconds since the epoch, moving on every half minute: what "4 min" is counted from. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() / 1000), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
}
