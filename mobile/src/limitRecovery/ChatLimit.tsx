/* The row above a chat's composer while a usage limit is in its way, and after the desktop went on by
   itself. A tap opens the page; nothing is answered from the row, and it asks nothing by itself. */
import { View } from "react-native";
import { rowOf } from "../../../shared/limitRecovery/index.ts";
import { Icon, Tap, Txt, useLook } from "../sidebar";
import { clock, useNow, useTone } from "./parts";
import type { LimitView } from "./useLimit";

export interface ChatLimitProps {
  view: LimitView;
  /** The desktop's name, told apart from another one of that name. */
  desktop: string;
  /** This phone is shut out there now: the chat itself says so, and there is no row. */
  shut: boolean;
  onOpen: () => void;
}

export function ChatLimit({ view, desktop, shut, onOpen }: ChatLimitProps) {
  const { c, theme } = useLook(), of = useTone(), now = useNow();
  const row = shut ? null : view.stopped ? { title: "A usage limit may be in the way", line: `This phone's access on ${desktop} changed, and nothing was read since. Tap to look.`, tone: "care" as const, asks: false }
    : view.reading && rowOf(view.reading, { desktop, now, clock });
  if (!row) return null;
  return (
    <Tap label={`${row.title}. ${row.line}`} hint="Shows what happens by itself and what you can do" onPress={onOpen}
      style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 56, marginHorizontal: 12, marginVertical: 6, paddingHorizontal: 12, paddingVertical: 9, borderWidth: 1, borderColor: row.asks ? c.ask : c.line2, borderRadius: theme.radius.m, backgroundColor: c.canvas }}>
      <View style={{ flex: 1, gap: 3 }}>
        <Txt size={14.5} w="700" color={row.asks ? c.ask : of(row.tone)}>{row.title}</Txt>
        <Txt size={13.5} lead={1.4} color={c.txm}>{row.line}</Txt>
      </View>
      <Icon name="chevron-right" size={17} />
    </Tap>
  );
}
