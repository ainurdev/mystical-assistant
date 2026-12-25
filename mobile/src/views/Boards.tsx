/* Boards, figures and timelines. A board's columns stand under each other: side by side on a phone
   each would be a few words wide. A card is one stop for a screen reader. */
import { memo } from "react";
import { FlatList, View } from "react-native";
import { cardWords, overdue, say, STATE, type BoardCol, type Card, type KanbanEv, type StatsEv, type TimelineEv } from "../../../shared/views/index.ts";
import { Tap, Txt, useLook } from "../sidebar";
import { LARGE } from "./parts";

type Go = (url: string) => void;
const CardView = memo(function CardView({ card, column, asOf, onLink }: { card: Card; column: string; asOf?: string; onLink?: Go }) {
  const { c, theme } = useLook(), late = overdue(card.due, column, asOf), foot = [card.priority && `Priority ${card.priority}`, card.assignee].filter(Boolean).join(", ");
  const style = { gap: 4, minHeight: 48, padding: 11, marginBottom: 8, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel };
  const body = (
    <>
      {!!card.key && <Txt mono size={12} color={c.txm}>{card.key}</Txt>}
      <Txt size={14.5} w="600" color={c.txb}>{card.title}</Txt>
      {!!card.note && <Txt size={13.5} lead={1.4} color={c.txm}>{card.note}</Txt>}
      {!!foot && <Txt size={13} color={c.txm}>{foot}</Txt>}
      {!!card.tags?.length && <Txt size={13} color={c.txm}>{card.tags.join(", ")}</Txt>}
      {!!card.due && <Txt size={13} w={late ? "700" : "400"} color={late ? c.err : c.txm}>{`${late ? "Overdue, due" : "Due"} ${card.due}`}</Txt>}
      {!!card.url && onLink && <Txt size={13} w="600" color={c.info}>Has a link</Txt>}
    </>
  );
  const said = cardWords(card, column, asOf);
  return card.url && onLink ? <Tap label={said} hint="Shows its link" onPress={() => onLink(card.url!)} style={style}>{body}</Tap> : <View accessible accessibilityLabel={said} style={style}>{body}</View>;
});
function ColHead({ col }: { col: BoardCol }) {
  const { c } = useLook(), over = !!col.limit && col.cards.length > col.limit;
  const count = `${say(col.cards.length)}${col.limit ? ` of at most ${say(col.limit)}` : ""}${over ? ", over its limit" : ""}`;
  return (
    <View accessible accessibilityRole="header" accessibilityLabel={`${col.name}, ${count}`} style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", columnGap: 10, paddingTop: 12, paddingBottom: 8 }}>
      <Txt size={15} w="700" color={c.txb}>{col.name}</Txt><Txt size={13.5} w={over ? "700" : "400"} color={over ? c.err : c.txm}>{count}</Txt>
    </View>
  );
}
export function BoardBody({ ev, onLink }: { ev: KanbanEv; onLink: Go }) {
  const items = ev.columns.flatMap((col): { col: BoardCol; card: Card | null }[] => [{ col, card: null }, ...col.cards.map((card) => ({ col, card }))]);
  return <FlatList style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 16 }} data={items} keyExtractor={(_, i) => String(i)} initialNumToRender={12} windowSize={7}
    renderItem={({ item }) => (item.card ? <CardView card={item.card} column={item.col.name} asOf={ev.as_of} onLink={onLink} /> : <ColHead col={item.col} />)} />;
}
/** In a chat: each column with its first cards by name. */
export function BoardShort({ ev }: { ev: KanbanEv }) {
  const { c } = useLook();
  return (
    <View>
      {ev.columns.slice(0, 6).map((col, i) => (
        <View key={i}><ColHead col={col} />
          {col.cards.slice(0, 2).map((k, j) => <Txt key={j} size={14} lead={1.4} lines={2} color={c.txh} accessibilityLabel={cardWords(k, col.name, ev.as_of)}>{`${k.title}${overdue(k.due, col.name, ev.as_of) ? ", overdue" : ""}`}</Txt>)}
          {col.cards.length > 2 && <Txt size={13} color={c.txm}>{`and ${col.cards.length - 2} more`}</Txt>}
        </View>
      ))}
      {ev.columns.length > 6 && <Txt size={13} color={c.txm}>{`and ${ev.columns.length - 6} more columns`}</Txt>}
    </View>
  );
}

export function Figures({ ev }: { ev: StatsEv }) {
  const { c, theme, scale } = useLook();
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {ev.items.map((s, i) => {
        const value = say(s.value, s.format, s.currency), d = s.delta, delta = typeof d === "number" ? `${d > 0 ? "+" : ""}${say(d, s.format === "text" ? "number" : s.format, s.currency)}` : "";
        return (
          <View key={i} accessible accessibilityLabel={[`${s.label}: ${value}`, delta && `change ${delta}`, s.note].filter(Boolean).join(", ")}
            style={{ flexGrow: 1, flexBasis: scale > LARGE ? "100%" : "44%", gap: 3, padding: 11, borderWidth: 1, borderColor: c.line, borderRadius: theme.radius.m, backgroundColor: c.panel }}>
            <Txt size={13} color={c.txm}>{s.label}</Txt>
            <Txt size={20} w="700" color={c.txb} style={{ fontVariant: ["tabular-nums"] }}>{value}</Txt>
            {!!delta && <Txt size={13.5} w="600" color={c.txh}>{`${d! > 0 ? "▲ " : d! < 0 ? "▼ " : ""}${delta}`}</Txt>}
            {!!s.note && <Txt size={13} color={c.txm}>{s.note}</Txt>}
          </View>
        );
      })}
    </View>
  );
}

export function TimelineBody({ ev, most }: { ev: TimelineEv; most?: number }) {
  const { c } = useLook(), items = ev.items.slice(0, most);
  return (
    <View>
      {items.map((e, i) => {
        const now = e.state === "now";
        return (
          <View key={i} accessible accessibilityLabel={[e.date, e.label, STATE[e.state], e.note].filter(Boolean).join(", ")} style={{ flexDirection: "row", gap: 11 }}>
            <View style={{ alignItems: "center", width: 14 }}>
              <View style={{ width: 12, height: 12, marginTop: 4, borderRadius: 6, borderWidth: 2, borderColor: now ? c.acc : c.txm, backgroundColor: e.state === "done" ? c.txm : now ? c.acc : "transparent" }} />
              {i < items.length - 1 && <View style={{ width: 2, flex: 1, minHeight: 10, backgroundColor: c.line2 }} />}
            </View>
            <View style={{ flex: 1, gap: 2, paddingBottom: 14 }}>
              <Txt size={13} color={c.txm}>{[e.date, STATE[e.state]].filter(Boolean).join(", ")}</Txt>
              <Txt size={14.5} w={now ? "700" : "600"} color={c.txb}>{e.label}</Txt>
              {!!e.note && <Txt size={13.5} lead={1.4} color={c.txm}>{e.note}</Txt>}
            </View>
          </View>
        );
      })}
      {ev.items.length > items.length && <Txt size={13} color={c.txm}>{`and ${ev.items.length - items.length} more`}</Txt>}
    </View>
  );
}
