/* What the pages share. No fixed heights and no cut lines: at the largest text a row grows. */
import { useSyncExternalStore, type ReactNode } from "react";
import { View } from "react-native";
import { isBusy, sayWhy, type Room, type Slot, type TeamShares } from "../../../shared/teamShares/index.ts";
import { Button, Icon, Tap, Txt, useLook } from "../sidebar";

export function useRoom(shares: TeamShares, nodeId: string): Room | null {
  return useSyncExternalStore(shares.subscribe, () => shares.room(nodeId));
}
export const clockOf = (ms: number): string => { const d = new Date(ms), two = (x: number) => String(x).padStart(2, "0"); return `${two(d.getHours())}:${two(d.getMinutes())}`; };

export function Note({ children, tone }: { children: string; tone?: string }) {
  const { c } = useLook();
  return <Txt size={14} lead={1.45} color={tone ?? c.txm} style={{ paddingVertical: 4, paddingHorizontal: 2 }}>{children}</Txt>;
}

/** Something to be careful about: a mark and a word for it, so it isn't a colour alone. */
export function Care({ children }: { children: string }) {
  const { c, theme } = useLook();
  return (
    <View accessible accessibilityLabel={`Careful: ${children}`} style={{ flexDirection: "row", gap: 10, padding: 12, borderRadius: theme.radius.m, borderWidth: 1, borderColor: c.warn, backgroundColor: c.panel }}>
      <Txt w="700" lead={1.45} color={c.warn}>!</Txt>
      <Txt lead={1.45} color={c.txb} style={{ flex: 1 }}>{children}</Txt>
    </View>
  );
}

/** Words of somebody else, always under their name. Plain text: nothing in it can be pressed. */
export function Theirs({ who, text }: { who: string; text: string }) {
  const { c } = useLook();
  return (
    <View accessible accessibilityLabel={`${who}: ${text}`} style={{ borderLeftWidth: 3, borderLeftColor: c.purple, paddingLeft: 11, gap: 3 }}>
      <Txt size={13} w="600" color={c.txm}>{who}</Txt>
      <Txt lead={1.45} color={c.tx}>{text}</Txt>
    </View>
  );
}

/** A row that opens something, or only says it. `mark` is a word, never only a colour. */
export function Row({ label, sub, mark, tone, first, lines, onPress }: { label: string; sub?: string; mark?: string | null; tone?: string; first?: boolean; lines?: number; onPress?: () => void }) {
  const { c } = useLook();
  const body = (
    <>
      <View style={{ flex: 1, gap: 2 }}>
        {!!mark && <Txt size={12.5} w="600" color={tone ?? c.acc}>{mark}</Txt>}
        <Txt w="500" lead={1.35} color={c.txh} lines={lines}>{label}</Txt>
        {!!sub && <Txt size={13} lead={1.4} color={c.txd}>{sub}</Txt>}
      </View>
      {onPress && <Icon name="chevron-right" size={18} color={c.txd} />}
    </>
  );
  const box = { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingHorizontal: 12, paddingVertical: 9, borderTopWidth: first ? 0 : 1, borderTopColor: c.line } as const;
  const say = [mark, label, sub].filter(Boolean).join(", ");
  return onPress ? <Tap label={say} onPress={onPress} style={box}>{body}</Tap> : <View accessible accessibilityLabel={say} style={box}>{body}</View>;
}

/** How a read stands, and the one way to ask again. Nothing asks by itself. */
export function Asked({ slot, desktop, busy, again, onAgain }: { slot: Slot<unknown>; desktop: string; busy: string; again: string; onAgain?: () => void }) {
  const { c } = useLook();
  if (!slot || slot.k === "got") return null;
  const said = slot.k === "no" ? sayWhy(slot.why, desktop, slot.said) : { text: busy, again: false };
  return (
    <View style={{ gap: 10, paddingVertical: 6 }}>
      <View accessible accessibilityLiveRegion="polite" accessibilityLabel={said.text} accessibilityState={{ busy: isBusy(slot) }}>
        <Txt testID="shares-note" lead={1.45} color={slot.k === "no" ? c.txb : c.txm}>{said.text}</Txt>
      </View>
      {said.again && onAgain && <View style={{ flexDirection: "row" }}><Button label={again} onPress={onAgain} /></View>}
    </View>
  );
}

export const Buttons = ({ children }: { children: ReactNode }) => <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingVertical: 6 }}>{children}</View>;
