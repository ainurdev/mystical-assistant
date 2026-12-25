/* A sheet as a table that scrolls both ways under its head, or as a list of rows. Large text gets
   the list first: a table there shows two cells at a time. Only the rows on screen exist, so 5,000
   of them open as fast as five. A long cell is cut here and whole in its row's own page. */
import { memo, useMemo } from "react";
import { FlatList, ScrollView, View } from "react-native";
import { cellText, numeric, rowWords, shownWords, totalOf, widths, type Col, type Row, type Shown } from "../../../shared/views/index.ts";
import { Tap, Txt, useLook } from "../sidebar";
import { Note, Pair, TAP, useWidth } from "./parts";

function Cell({ v, col, width, strong }: { v: Row[string] | undefined; col: Col; width: number; strong?: boolean }) {
  const { c } = useLook(), part = col.type === "progress" && typeof v === "number" ? Math.max(0, Math.min(100, v)) : null;
  return (
    <View style={{ width, paddingHorizontal: 10, justifyContent: "center", gap: 4 }}>
      <Txt size={13.5} w={strong ? "700" : "400"} lines={1} color={strong ? c.txb : col.type === "link" ? c.info : c.txh} style={{ textAlign: numeric(col) ? "right" : "left", fontVariant: ["tabular-nums"] }}>{cellText(v, col)}</Txt>
      {part !== null && <View style={{ height: 4, borderRadius: 2, backgroundColor: c.line2, overflow: "hidden" }}><View style={{ width: `${part}%`, height: 4, backgroundColor: c.acc }} /></View>}
    </View>
  );
}
const Line = memo(function Line({ row, cols, at, height, onRow }: { row: Row; cols: Col[]; at: number[]; height: number; onRow?: (r: Row) => void }) {
  const { c } = useLook(), said = rowWords(row, cols), style = { flexDirection: "row", height, borderBottomWidth: 1, borderBottomColor: c.line } as const;
  const cells = cols.map((col, i) => <Cell key={col.key} v={row[col.key]} col={col} width={at[i]!} />);
  return onRow ? <Tap label={said} hint="Shows the whole row" onPress={() => onRow(row)} style={style}>{cells}</Tap> : <View accessible accessibilityLabel={said} style={style}>{cells}</View>;
});

/** `rows`: only this many, without scrolling down: how a chat shows a sheet. */
export function Table({ shown, rows, onSort, onRow }: { shown: Shown; rows?: number; onSort?: (key: string) => void; onRow?: (r: Row) => void }) {
  const { c, scale } = useLook(), [w, onLayout] = useWidth(), cols = shown.columns;
  const at = useMemo(() => {
    const all = widths(shown, 8.6 * scale, Math.max(130, w * 0.55)), room = w - all.reduce((a, b) => a + b, 0);
    return room > 0 && all.length ? [all[0]! + room, ...all.slice(1)] : all;
  }, [shown, scale, w]);
  const width = at.reduce((a, b) => a + b, 0), height = Math.max(rows ? 36 : TAP, Math.round(18 * scale + 18)), sums = cols.map((col) => totalOf(shown, col)), sort = shown.ask.sort;
  const head = (
    <View style={{ flexDirection: "row", backgroundColor: c.panel2, borderBottomWidth: 1, borderBottomColor: c.line2 }}>
      {cols.map((col, i) => {
        const on = sort?.key === col.key ? sort.dir : 0, text = <Txt size={12.5} w="600" lines={1} color={on ? c.txb : c.txm} style={{ textAlign: numeric(col) ? "right" : "left" }}>{`${col.label}${on ? (on === 1 ? " ↑" : " ↓") : ""}`}</Txt>;
        const box = { width: at[i]!, minHeight: onSort ? TAP : 34, justifyContent: "center", paddingHorizontal: 10 } as const;
        return onSort ? <Tap key={col.key} label={`${col.label}${on ? `, sorted ${on === 1 ? "low to high" : "high to low"}` : ""}`} hint="Sorts the rows by it" onPress={() => onSort(col.key)} style={box}>{text}</Tap>
          : <View key={col.key} style={box}>{text}</View>;
      })}
    </View>
  );
  const foot = sums.some((s) => s !== null) && (
    <View accessible accessibilityLabel={`Totals, ${cols.flatMap((col, i) => (sums[i] ? [`${col.label}: ${sums[i]}`] : [])).join(", ")}`} style={{ flexDirection: "row", height, borderTopWidth: 1, borderTopColor: c.line2, backgroundColor: c.panel2 }}>
      {cols.map((col, i) => <Cell key={col.key} v={sums[i] === null ? (i === 0 ? "Total" : null) : shown.totals[col.key]} col={sums[i] === null ? { ...col, type: "text" } : col} width={at[i]!} strong />)}
    </View>
  );
  const line = (r: Row, i: number) => <Line key={i} row={r} cols={cols} at={at} height={height} onRow={onRow} />;
  return (
    <View onLayout={onLayout} style={rows ? undefined : { flex: 1 }}>
      {w > 0 && (
        <ScrollView horizontal bounces={false} contentContainerStyle={{ minWidth: "100%" }} style={rows ? { flexGrow: 0 } : { flex: 1 }}>
          <View style={{ width, flexGrow: 1 }}>
            {head}
            {rows ? shown.rows.slice(0, rows).map(line)
              : <FlatList data={shown.rows} style={{ flex: 1 }} keyExtractor={(_, i) => String(i)} renderItem={({ item, index }) => line(item, index)} getItemLayout={(_, index) => ({ length: height, offset: height * index, index })}
                initialNumToRender={16} windowSize={7} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" />}
            {foot}
          </View>
        </ScrollView>
      )}
    </View>
  );
}

function RowCard({ row, cols, most, onRow }: { row: Row; cols: Col[]; most: number; onRow?: (r: Row) => void }) {
  const { c } = useLook(), first = cols[0]!, rest = cols.slice(1).filter((col) => cellText(row[col.key], col)), more = rest.length - most;
  const body = (
    <>
      <Txt size={15} w="600" color={c.txb} lines={3}>{cellText(row[first.key], first) || "No name"}</Txt>
      {rest.slice(0, most).map((col) => <Pair key={col.key} name={col.label} value={cellText(row[col.key], col)} />)}
      {more > 0 && <Txt size={13} color={c.txm}>{`${more} more in the row`}</Txt>}
    </>
  );
  const style = { gap: 5, minHeight: TAP, paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: c.line };
  return onRow ? <Tap label={rowWords(row, cols)} hint="Shows the whole row" onPress={() => onRow(row)} style={style}>{body}</Tap> : <View accessible accessibilityLabel={rowWords(row, cols)} style={style}>{body}</View>;
}
function Totals({ shown }: { shown: Shown }) {
  const sums = shown.columns.flatMap((col) => { const v = totalOf(shown, col); return v === null ? [] : [{ col, v }]; });
  return sums.length ? <View accessible style={{ gap: 5, paddingHorizontal: 12, paddingVertical: 12 }}><Txt size={14} w="700">Totals</Txt>{sums.map(({ col, v }) => <Pair key={col.key} name={col.label} value={v} strong />)}</View> : null;
}
export function RowList({ shown, rows, onRow }: { shown: Shown; rows?: number; onRow?: (r: Row) => void }) {
  if (rows) return <View>{shown.rows.slice(0, rows).map((r, i) => <RowCard key={i} row={r} cols={shown.columns} most={3} onRow={onRow} />)}<Totals shown={shown} /></View>;
  return (
    <FlatList style={{ flex: 1 }} data={shown.rows} keyExtractor={(_, i) => String(i)} renderItem={({ item }) => <RowCard row={item} cols={shown.columns} most={5} onRow={onRow} />} ListFooterComponent={<Totals shown={shown} />}
      initialNumToRender={10} windowSize={7} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" />
  );
}
export function SheetBody({ shown, as, onSort, onRow }: { shown: Shown; as: "table" | "list"; onSort: (key: string) => void; onRow: (r: Row) => void }) {
  if (!shown.rows.length) return <View style={{ padding: 16 }}><Note say>{shown.ask.q.trim() ? `No row has “${shown.ask.q.trim()}”.` : "This sheet has no rows."}</Note></View>;
  return (
    <View style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: 14, paddingVertical: 6 }}><Txt size={13} color={useLook().c.txm} accessibilityLiveRegion="polite">{shownWords(shown)}</Txt></View>
      {as === "list" ? <RowList shown={shown} onRow={onRow} /> : <Table shown={shown} onSort={onSort} onRow={onRow} />}
    </View>
  );
}
