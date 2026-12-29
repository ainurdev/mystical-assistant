/* One row of a chat for an event of shared/eventRows. It shows and opens; it asks no desktop for
   anything, keeps nothing, and all that came with the event is text: no link, no picture, no markup.
   Opening happens in the list itself, so Android's Back stays the chat's own. */
import { memo, useState, type ReactNode } from "react";
import { View } from "react-native";
import { fade } from "../../../shared/themes";
import type { RunEvent } from "../../../shared/node/index.ts";
import { isSlot, opens, SHOWN, type EventRow, type Item, type Outcome, type Part, type SlotKind } from "../../../shared/eventRows/index.ts";
import { Button, Icon, Tap, Txt, useLook, type IconName } from "../sidebar";
import { Glyph, type GlyphName } from "./glyph";

const TAP = 48;
/** Drawn at once of a long text, and added with each press: a phone lays out 200,000 characters slowly. */
const AT_ONCE = 4000;

/** `event` is the object the desktop sent. `row.key` is where pictures and jumps find it. */
export interface SlotProps { row: EventRow; event: RunEvent; open: boolean; onOpen: (key: string) => void }
/** Each part's owner can draw its own events. Null, or no entry, leaves the plain row. */
export type EventSlots = { readonly [K in SlotKind]?: (at: SlotProps) => ReactNode };
export interface EventRowViewProps {
  row: EventRow;
  /** Kept outside the list, like the Work rows': a row that scrolled away comes back as it was. */
  open: boolean;
  onOpen: (key: string) => void;
  /** Make these once, outside render, or every row is drawn again with each event. */
  slots?: EventSlots;
  /** What is behind an open row, by the part that reads it whole. Null leaves the row's own texts. Make it once, outside render. */
  detail?: (row: EventRow) => ReactNode;
  /** What an app part adds below a row, without taking it over. Make it once, outside render. */
  under?: (row: EventRow) => ReactNode;
  /** A chat on the same desktop. Without it no button is shown. */
  onOpenChat?: (chatId: string) => void;
}

const ICON: Record<EventRow["kind"], { g: GlyphName } | { i: IconName }> = {
  plan: { g: "plan" }, proposal: { g: "plan" }, checks: { g: "good" }, report: { g: "report" }, rule: { g: "rule" }, background: { i: "square-terminal" }, retry: { i: "history" },
  resume: { i: "history" }, switch: { i: "history" }, divider: { i: "history" }, butler: { i: "concierge-bell" }, browser: { g: "web" }, computer: { i: "monitor" }, secret: { g: "key" },
  message: { g: "message" }, step: { i: "square-terminal" }, unknown: { g: "what" }, partial: { g: "what" }, data: { i: "layout-grid" }, design: { i: "layout-grid" }, figure: { g: "report" },
  offer: { g: "plan" }, spinoffs: { g: "plan" }, recommendations: { g: "plan" }, delegation: { g: "agent" }, merge: { g: "merge" }, limit: { i: "gauge" },
};
const MARK: Partial<Record<Outcome, GlyphName>> = { ok: "good", failed: "bad", refused: "bad", unknown: "what" };

function useTone(o: Outcome): string {
  const { c } = useLook();
  return { none: c.txm, waiting: c.ask, running: c.info, ok: c.ok, refused: c.warn, failed: c.err, stopped: c.txm, unknown: c.warn }[o];
}

/** "14:02" today, else with its day. */
function whenOf(at: number): string {
  const d = new Date(at * 1000), two = (n: number) => String(n).padStart(2, "0"), time = `${two(d.getHours())}:${two(d.getMinutes())}`;
  return d.toDateString() === new Date().toDateString() ? time : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${time}`;
}
/** The limit's hour is the phone's own, so it isn't in the row's data. */
const noteOf = (r: EventRow): string => [r.note, r.until === undefined ? "" : `It ends at ${whenOf(r.until)}.`].filter(Boolean).join(" ");

function Items({ items, open }: { items: Item[]; open: boolean }) {
  const { c } = useLook(), shown = open ? items : items.slice(0, SHOWN), left = items.length - shown.length, marks = items.some((x) => x.mark);
  const color = { done: c.ok, now: c.info, bad: c.err }, says = { done: "", now: "", bad: "Failed: " };
  return (
    <View style={{ gap: 4, paddingLeft: 40, paddingRight: 12, paddingBottom: 9 }}>
      {shown.map((x, i) => (
        <View key={i} accessible accessibilityLabel={`${x.mark ? says[x.mark] : ""}${x.text}`} style={{ flexDirection: "row", gap: 8 }}>
          {marks && <View style={{ width: 6, height: 6, borderRadius: 3, marginTop: 7, backgroundColor: x.mark ? color[x.mark] : "transparent" }} />}
          <Txt selectable={open} size={13.5} lead={1.4} color={c.txm} lines={open ? undefined : 2} style={{ flex: 1 }}>{x.text}</Txt>
        </View>
      ))}
      {left > 0 && <Txt size={13} color={c.txd}>{`${left} more`}</Txt>}
    </View>
  );
}

/** A text as it was written. */
export function Long({ part }: { part: Part }) {
  const { c, theme } = useLook(), [most, setMost] = useState(AT_ONCE);
  // A line is never cut in two where there is one to end at.
  const at = part.text.length <= most ? part.text.length : Math.max(part.text.lastIndexOf("\n", most), most - 400), left = part.text.length - at;
  const text = part.text.slice(0, /[\ud800-\udbff]/.test(part.text[at - 1] ?? "") ? at - 1 : at);
  return (
    <View style={{ gap: 6 }}>
      {part.label && <Txt accessibilityRole="header" size={12.5} w="600" color={c.txd}>{part.label}</Txt>}
      <View style={{ paddingHorizontal: 10, paddingVertical: 8, borderRadius: theme.radius.s, backgroundColor: c.panel3 }}>
        <Txt selectable mono={part.mono} size={part.mono ? 12 : 14} lead={1.5} color={part.mono ? c.txm : c.tx}>{text}</Txt>
      </View>
      {left > 0 && <Button label={`Show more, ${left.toLocaleString("en-US")} characters left`} onPress={() => setMost(most + 2 * AT_ONCE)} />}
      {left <= 0 && part.cut && <Txt size={13} color={c.txd}>{part.mono ? "The beginning isn't on this phone." : "The rest isn't on this phone. The desktop has all of it."}</Txt>}
    </View>
  );
}

function Bar({ done, total }: { done: number; total: number }) {
  const { c } = useLook();
  // The title says the numbers.
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ height: 4, borderRadius: 2, marginLeft: 40, marginRight: 12, marginBottom: 9, backgroundColor: fade(c.txl, 0.25), overflow: "hidden" }}>
      <View style={{ width: `${(100 * done) / total}%`, height: 4, backgroundColor: c.ok }} />
    </View>
  );
}

function Quiet({ row }: { row: EventRow }) {
  const { c } = useLook(), tone = useTone(row.outcome), note = noteOf(row);
  return (
    <View accessible accessibilityLabel={[row.title, row.word, note].filter(Boolean).join(", ")} style={{ flexDirection: "row", gap: 9, marginTop: 13 }}>
      <View style={{ width: 7, height: 7, borderRadius: 4, marginTop: 6, backgroundColor: row.outcome === "none" ? fade(c.txl, 0.8) : tone }} />
      <Txt size={13.5} lead={1.4} color={c.txm} style={{ flex: 1 }}>
        {row.title}{row.word ? <Txt size={13.5} lead={1.4} w="600" color={tone}>{`  ${row.word}`}</Txt> : null}{note ? <Txt size={13.5} lead={1.4} color={c.txd}>{`\n${note}`}</Txt> : null}
      </Txt>
    </View>
  );
}

function Card({ row, open, onOpen, onOpenChat, detail }: Omit<EventRowViewProps, "slots">) {
  const { c, theme } = useLook(), tone = useTone(row.outcome), note = noteOf(row), chat = onOpenChat && row.chat, own = detail?.(row) ?? null, more = own !== null || opens({ ...row, chat: chat || undefined });
  const mark = row.kind === "checks" ? MARK[row.outcome] ?? "what" : undefined, icon = mark ? { g: mark } : ICON[row.kind], tint = row.outcome === "none" ? c.txm : tone;
  const head = (
    <>
      {"g" in icon ? <Glyph name={icon.g} color={tint} /> : <Icon name={icon.i} size={18} color={tint} />}
      <View style={{ flex: 1, gap: 2 }}>
        <Txt size={14} lead={1.35} w="600" color={c.txh}>{row.title}{row.word ? <Txt size={14} lead={1.35} w="600" color={tone}>{`  ${row.word}`}</Txt> : null}</Txt>
        {!!note && <Txt size={13.5} lead={1.4} color={c.txm}>{note}</Txt>}
      </View>
      {more && <Icon name={open ? "chevron-down" : "chevron-right"} size={18} />}
    </>
  );
  const box = { flexDirection: "row", alignItems: "center", gap: 10, minHeight: TAP, paddingHorizontal: 12, paddingVertical: 7 } as const;
  const label = [row.title, row.word, note].filter(Boolean).join(", ");
  return (
    <View style={{ marginTop: 12, borderWidth: 1, borderColor: c.line, borderRadius: theme.radius.m, backgroundColor: c.panel2, overflow: "hidden" }}>
      {more ? <Tap label={label} state={{ expanded: open }} onPress={() => onOpen(row.key)} style={box}>{head}</Tap>
        : <View accessible accessibilityLabel={label} style={box}>{head}</View>}
      {row.progress && <Bar {...row.progress} />}
      {!open && !!row.tease && <Items items={[{ text: row.tease }]} open={false} />}
      {!!row.items?.length && <Items items={row.items} open={open} />}
      {open && more && (own !== null || row.parts?.length || chat) ? (
        <View style={{ gap: 12, paddingHorizontal: 12, paddingBottom: 12 }}>
          {own ?? row.parts?.map((p, i) => <Long key={i} part={p} />)}
          {chat && onOpenChat ? <Button label="Open its chat" onPress={() => onOpenChat(chat)} /> : null}
        </View>
      ) : null}
    </View>
  );
}

export const EventRowView = memo(function EventRowView({ under, ...p }: EventRowViewProps) {
  const more = under?.(p.row);
  return more ? <><Own {...p} />{more}</> : <Own {...p} />;
});
function Own({ row, open, onOpen, slots, onOpenChat, detail }: Omit<EventRowViewProps, "under">) {
  const own = isSlot(row.kind) && row.event ? slots?.[row.kind]?.({ row, event: row.event, open, onOpen }) : null;
  if (own !== null && own !== undefined && own !== false) return own;
  return row.quiet ? <Quiet row={row} /> : <Card row={row} open={open} onOpen={onOpen} onOpenChat={onOpenChat} detail={detail} />;
}

