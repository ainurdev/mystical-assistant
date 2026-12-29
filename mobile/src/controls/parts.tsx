/* What the controls share: their icons, a sheet that can rise from anywhere, small notes. */
import { useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Modal, View, type HostInstance } from "react-native";
import Svg, { Circle, Path, Rect } from "react-native-svg";
import { useHold } from "../chatLinks/holds";
import { Icon, Tap, Txt, useLook } from "../sidebar";
import { SheetFrame } from "../sidebar/sheets";
import type { Store } from "./store.ts";

/** The least a finger should have to hit, as in the sidebar's parts. */
export const TAP = 48;

export const useStore = <T,>(s: Store<T>): T => useSyncExternalStore(s.subscribe, s.get);

/* From lucide 1.21 (ISC licence), as the sidebar's; these it doesn't have. */
const PATHS = {
  paperclip: ["m16 6-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551"],
  image: ["m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"],
  file: ["M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z", "M14 2v5a1 1 0 0 0 1 1h5", "M10 9H8", "M16 13H8", "M16 17H8"],
  warn: ["m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3", "M12 9v4", "M12 17h.01"],
  queue: ["M11 5h10", "M11 12h10", "M11 19h10", "M4 4h1v5", "M4 9h2", "M6.5 20H3.4c0-1 2.6-1.925 2.6-3.5a1.5 1.5 0 0 0-2.6-1.02"],
} as const;
export type GlyphName = keyof typeof PATHS;

export function Glyph({ name, size = 20, color }: { name: GlyphName; size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round"
      accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {name === "image" && <><Rect x="3" y="3" width="18" height="18" rx="2" /><Circle cx="9" cy="9" r="2" /></>}
      {PATHS[name].map((d) => <Path key={d} d={d} />)}
    </Svg>
  );
}

/** The sidebar's sheet in a window of its own, so a control deep in a screen can open one
 *  without the shell knowing it. Its body stays while it slides away. */
export function Sheet({ open, title, tall, scroll, top, back, onBack, onClose, children }: {
  open: boolean; title: string; tall?: boolean; scroll?: boolean;
  /** What its first lines have to say, so they are seen wherever the body was scrolled. */
  top?: string | null;
  /** There is a step before this one: Back goes to it. */
  back?: boolean; onBack?: () => void; onClose: () => void; children: ReactNode;
}) {
  const [there, setThere] = useState(open);
  if (open && !there) setThere(true);
  useHold(there);
  const head = useRef<HostInstance>(null), step = back && onBack ? onBack : onClose;
  if (!there) return null;
  return (
    <Modal transparent visible animationType="none" statusBarTranslucent navigationBarTranslucent supportedOrientations={["portrait", "landscape"]} onRequestClose={step}>
      <SheetFrame open={open} title={title} titleRef={head} back={!!back} tall={tall} scroll={scroll} top={top} onBack={step} onClose={onClose} onShown={() => {}} onGone={() => setThere(false)}>
        {children}
      </SheetFrame>
    </Modal>
  );
}

/** A line the desktop or this phone has to say. A warning also has a mark, not only a colour. */
export function Note({ tone = "plain", children, action }: { tone?: "plain" | "warn"; children: string; action?: ReactNode }) {
  const { c, theme } = useLook();
  return (
    <View style={{ gap: 6, marginVertical: 6, paddingHorizontal: 12, paddingVertical: 10, borderRadius: theme.radius.m, borderWidth: 1, borderColor: tone === "warn" ? c.warn : c.line, backgroundColor: c.panel3 }}>
      <View accessible accessibilityLiveRegion="polite" style={{ flexDirection: "row", gap: 10 }}>
        {tone === "warn" && <View style={{ paddingTop: 1 }}><Glyph name="warn" size={17} color={c.warn} /></View>}
        <Txt size={14} lead={1.4} color={tone === "warn" ? c.txb : c.txm} style={{ flex: 1 }}>{children}</Txt>
      </View>
      {action}
    </View>
  );
}

/** A row that opens the next step, with what is set now on its second line. */
export function LinkRow({ label, value, lead, first, disabled, warn, onPress }: { label?: string; value: string; lead?: ReactNode; first?: boolean; disabled?: boolean; warn?: boolean; onPress: () => void }) {
  const { c } = useLook();
  return (
    <Tap label={label ? `${label}, ${value}` : value} disabled={disabled} onPress={onPress}
      style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingHorizontal: 12, paddingVertical: 8, borderTopWidth: first ? 0 : 1, borderTopColor: c.line }}>
      {lead}
      <View style={{ flex: 1, gap: 2 }}>
        {!!label && <Txt size={13} color={c.txd}>{label}</Txt>}
        <Txt w="500" color={disabled ? c.txd : warn ? c.warn : c.txh}>{value}</Txt>
      </View>
      {!disabled && <Icon name="chevron-right" size={18} color={c.txd} />}
    </Tap>
  );
}
