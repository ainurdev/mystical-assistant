/* A terminal's rows as text: selectable, never links, never run. It measures the phone's own
   letters to say how many fit, and follows the end until a finger scrolls up. */
import { memo, useMemo, useRef, useState } from "react";
import { FlatList, ScrollView, Text, View, type FlatListInstance, type TextStyle } from "react-native";
import { contrast, mix, type Paint } from "../../../shared/themes";
import { atCursor, type AttachedState, type Colour, type Row, type Run, type Size, type Style } from "../../../shared/terminals/index.ts";
import { Icon, Tap, Txt, useLook } from "../sidebar";

/** Under these a shell only redraws itself to pieces: keep the size there was. As the desktop's. */
export const LEAST: Size = { cols: 20, rows: 4 };
const PAD = 8, SAMPLE = "0".repeat(40);

/** A first guess, until the letters are measured. */
export const guess = (width: number, height: number, size: number): Size => ({ cols: Math.max(LEAST.cols, Math.floor((width - 2 * PAD) / (size * 0.6))), rows: Math.max(LEAST.rows, Math.floor((height * 0.55) / leading(size))) });
const leading = (size: number) => Math.round(size * 1.35);

const seen = new WeakMap<Paint, Map<string, string>>();
/** As the desktop's own terminal wears a theme (XtermPane THEME); 16 and up are xterm's fixed ones. */
function colourOf(c: Paint, x: Colour, bold: boolean): string | null {
  if (typeof x === "string" || x === null) return x;
  const n = bold && x < 8 ? x + 8 : x;
  if (n < 16) return [mix(c.canvas, 0.8, c.txl), c.err, c.ok, c.warn, c.info, c.purple, c.acc, c.txh, c.txl, c.err, c.ok, c.warn, c.info, c.purple, c.acc, c.txb][n]!;
  const hex = (v: number) => v.toString(16).padStart(2, "0");
  if (n > 231) return `#${hex(8 + (n - 232) * 10).repeat(3)}`;
  const at = (k: number) => { const v = Math.floor((n - 16) / k) % 6; return hex(v && 55 + v * 40); };
  return `#${at(36)}${at(6)}${at(1)}`;
}
function paintOf(c: Paint, s: Style): { ink: string; ground: string | null } {
  let fg = colourOf(c, s.fg, s.bold) ?? c.txh, bg = colourOf(c, s.bg, false);
  if (s.inverse) [fg, bg] = [bg ?? c.panel2, fg];
  const under = bg ?? c.panel2, key = `${fg}${under}${s.dim}`;
  let cache = seen.get(c);
  if (!cache) seen.set(c, cache = new Map());
  let ink = cache.get(key);
  if (!ink) {
    ink = s.dim ? mix(fg, 0.65, under) : fg;
    // Colours meant for another ground, and text hidden in its own colour, are still to be read.
    if (contrast(ink, under) < 3) ink = contrast(c.txb, under) >= contrast(c.canvas, under) ? c.txb : c.canvas;
    if (cache.size > 2000) cache.clear();       // a program can print any number of colours
    cache.set(key, ink);
  }
  return { ink, ground: bg };
}

function Piece({ run, block }: { run: Run; block?: boolean }) {
  const { c, face } = useLook(), s = run.style, { ink, ground } = paintOf(c, s);
  const line = [s.underline && "underline", s.strike && "line-through"].filter(Boolean).join(" ") as TextStyle["textDecorationLine"];
  return (
    <Text style={[{ color: block ? c["acc-on"] : ink }, block ? { backgroundColor: c.acc } : ground && { backgroundColor: ground }, s.bold && face("700", true), s.italic && { fontStyle: "italic" }, !!line && { textDecorationLine: line }]}>
      {s.hidden ? " ".repeat(run.text.length) : run.text}
    </Text>
  );
}

const Line = memo(function Line({ row, cursor, size, cols }: { row: Row; cursor: number; size: number; cols: number }) {
  const { c, face } = useLook();
  const parts = cursor >= 0 ? atCursor(row, cursor) : null, long = row.runs.reduce((n, r) => n + r.text.length, 0) > cols;
  return (
    // The size follows the phone's own already; one row of the shell is one row here.
    <Text selectable allowFontScaling={false} dataDetectorType="none" numberOfLines={long ? undefined : 1} ellipsizeMode="clip"
      style={[{ fontSize: size, lineHeight: leading(size), color: c.txh }, face("400", true)]}>
      {parts ? <>{parts.before.map((r, i) => <Piece key={i} run={r} />)}<Piece run={parts.cell} block />{parts.after.map((r, i) => <Piece key={`a${i}`} run={r} />)}</>
        : row.runs.length ? row.runs.map((r, i) => <Piece key={i} run={r} />) : " "}
    </Text>
  );
});

export function Grid({ state, size, live, onRoom }: { state: AttachedState; size: number; live: boolean; onRoom: (s: Size) => void }) {
  const { c, face } = useLook(), list = useRef<FlatListInstance>(null), follow = useRef(true), [away, setAway] = useState(false);
  const [cell, setCell] = useState<{ size: number; width: number } | null>(null), box = useRef<{ width: number; height: number } | null>(null);
  const { shot } = state, fits = (w: number) => {
    const b = box.current;
    if (!b || !w) return;
    // Half a point spare: a row that is exactly as wide would be cut by rounding.
    const s = { cols: Math.floor((b.width - 2 * PAD - 0.5) / w), rows: Math.floor((b.height - 2 * PAD) / leading(size)) };
    if (s.rows >= LEAST.rows) onRoom({ cols: Math.max(LEAST.cols, s.cols), rows: s.rows });
  };
  const width = cell && box.current ? Math.max(box.current.width, state.size.cols * cell.width + 2 * PAD + 1) : undefined, cursor = live ? shot.cursor : null;
  const rows = useMemo(() => [...shot.rows], [shot]);
  const toEnd = () => { follow.current = true; setAway(false); list.current?.scrollToEnd({ animated: false }); };
  return (
    <View style={{ flex: 1, minHeight: 96, backgroundColor: c.panel2 }} onLayout={(e) => { box.current = e.nativeEvent.layout; if (cell?.size === size) fits(cell.width); }}>
      <Text key={size} allowFontScaling={false} accessible={false} importantForAccessibility="no" style={[{ position: "absolute", opacity: 0, left: 0, top: 0, width: 4000, fontSize: size }, face("400", true)]}
        onTextLayout={(e) => { const w = (e.nativeEvent.lines[0]?.width ?? 0) / SAMPLE.length; if (w > 0) { setCell({ size, width: w }); fits(w); } }}>{SAMPLE}</Text>
      <ScrollView horizontal bounces={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ width, minWidth: "100%" }}>
        <FlatList ref={list} data={rows} keyExtractor={(r) => String(r.key)} style={{ flex: 1, opacity: state.old ? 0.6 : 1 }} contentContainerStyle={{ padding: PAD }}
          accessibilityLabel={state.old ? "What it showed before the connection went" : "Output"} keyboardShouldPersistTaps="handled" initialNumToRender={40} windowSize={7}
          extraData={cursor} renderItem={({ item, index }) => <Line row={item} cursor={cursor?.row === index ? cursor.col : -1} size={size} cols={state.size.cols} />}
          onContentSizeChange={() => { if (follow.current) list.current?.scrollToEnd({ animated: false }); }} onLayout={() => { if (follow.current) list.current?.scrollToEnd({ animated: false }); }}
          onScrollBeginDrag={() => { follow.current = false; }}
          onScroll={({ nativeEvent: { contentOffset: o, contentSize: s, layoutMeasurement: l } }) => { const end = o.y + l.height >= s.height - 2 * leading(size); if (end) follow.current = true; if (away !== (!end && !follow.current)) setAway(!end && !follow.current); }} scrollEventThrottle={64} />
      </ScrollView>
      {away && (
        <View style={{ position: "absolute", right: 12, bottom: 12 }}>
          <Tap label="Go to the newest output" onPress={toEnd} style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 48, paddingHorizontal: 14, borderRadius: 24, borderWidth: 1, borderColor: c.line2, backgroundColor: c.panel }}>
            <Icon name="chevron-down" size={18} color={c.acc} /><Txt size={14} w="600" color={c.txb}>Newest</Txt>
          </Tap>
        </View>
      )}
    </View>
  );
}
