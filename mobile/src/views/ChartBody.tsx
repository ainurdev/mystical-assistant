/* Charts. Marks are drawn, words are ordinary text over them, so they follow the phone's text size
   as far as an axis can and a screen reader never meets the drawing: it hears each series in a
   sentence and steps through the points. Touching a place shows every value there. */
import { useMemo, useState, type ReactNode } from "react";
import { View } from "react-native";
import Svg, { Circle, G, Line, Path } from "react-native-svg";
import { chartWords, colorOf, flows, perPage, pinsOf, pinText, plot, pointRows, ring, say, xLabel, type ChartEv } from "../../../shared/views/index.ts";
import { Button, IconButton, Txt, useLook } from "../sidebar";
import { Pair, Swatch, useWidth } from "./parts";

const MARK = 1.6;
function Mark({ children, style, color }: { children: string; style: object; color?: string }) {
  const { c } = useLook();
  return <Txt size={11} lead={1.25} color={color ?? c.txm} lines={1} maxFontSizeMultiplier={MARK} style={[{ position: "absolute" }, style]}>{children}</Txt>;
}
const Hidden = ({ children, style }: { children: ReactNode; style?: object }) => <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={style}>{children}</View>;

export function Legend({ ev }: { ev: ChartEv }) {
  const { c } = useLook();
  if (ev.series.length < 2 && !ev.ideal) return null;
  return (
    <Hidden style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 14, rowGap: 4 }}>
      {ev.series.map((s, i) => <View key={s.key} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}><Swatch i={i} dashed={s.dashed} /><Txt size={13} color={c.txm}>{s.label}</Txt></View>)}
      {ev.ideal && <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}><View style={{ width: 14, height: 2, backgroundColor: c.txd }} /><Txt size={13} color={c.txm}>Ideal</Txt></View>}
    </Hidden>
  );
}

function Drawing({ ev, width, height, page, at, onAt }: { ev: ChartEv; width: number; height: number; page: number; at: number | null; onAt?: (i: number) => void }) {
  const { c, theme, scale } = useLook(), k = Math.min(scale, MARK), p = useMemo(() => plot(ev, width, height, k, page), [ev, width, height, k, page]);
  const { left, top, width: w, height: h } = p.box, color = (i: number) => colorOf(theme.light, i), here = at !== null && p.nearest(p.x(at)) === at ? p.x(at) : null;
  return (
    <Hidden>
      <View style={{ width, height }}>
        <Svg width={width} height={height}>
          {p.yMarks.map((m, i) => <Line key={i} x1={left} x2={left + w} y1={m.y} y2={m.y} stroke={m.zero ? c.txl : c.line} strokeWidth={1} />)}
          {here !== null && (flows(ev) ? <Line x1={here} x2={here} y1={top} y2={top + h} stroke={c.txm} strokeWidth={1} /> : <Path d={`M${here - p.band / 2},${top}h${p.band}v${h}h${-p.band}Z`} fill={c.sel} />)}
          {p.areas.map((s, i) => <Path key={i} d={s.d} fill={color(s.series)} fillOpacity={0.18} />)}
          {p.bars.map((s, i) => <Path key={i} d={s.d} fill={color(s.series)} />)}
          {!!p.ideal && <Path d={p.ideal} stroke={c.txd} strokeWidth={1.5} strokeDasharray="4 4" fill="none" />}
          {p.lines.map((s, i) => <Path key={i} d={s.d} stroke={color(s.series)} strokeWidth={2} strokeDasharray={s.dashed ? "6 4" : undefined} strokeLinejoin="round" fill="none" />)}
          {p.dots.map((d, i) => <Circle key={i} cx={d.x} cy={d.y} r={3} fill={color(d.series)} stroke={c.panel3} strokeWidth={1} />)}
          {p.refs.map((r, i) => <Line key={i} x1={left} x2={left + w} y1={r.y} y2={r.y} stroke={c.txm} strokeWidth={1.2} strokeDasharray="2 3" />)}
          {p.pins.map((m) => <G key={m.n}><Line x1={m.x} x2={m.x} y1={m.at} y2={m.y} stroke={c.txm} strokeWidth={1} /><Circle cx={m.x} cy={m.at} r={9} fill={c.txb} /></G>)}
        </Svg>
        {p.yMarks.map((m, i) => <Mark key={i} style={{ left: 0, width: left - 6, top: m.y - 7 * k, textAlign: "right" }}>{m.text}</Mark>)}
        {p.xMarks.map((m, i) => <Mark key={i} style={{ left: m.x - 70, width: 140, top: top + h + 6, textAlign: "center" }}>{m.text}</Mark>)}
        {p.refs.map((r, i) => <Mark key={i} color={c.txh} style={{ right: 12, maxWidth: w * 0.7, top: Math.max(0, r.y - 15 * k), paddingHorizontal: 3, backgroundColor: c.panel3 }}>{r.label}</Mark>)}
        {p.pins.map((m) => <Txt key={m.n} size={10.5} w="700" lead={1.3} color={c.canvas} allowFontScaling={false} style={{ position: "absolute", left: m.x - 9, width: 18, top: m.at - 7, textAlign: "center" }}>{String(m.n)}</Txt>)}
        {onAt && <View onStartShouldSetResponder={() => true} onResponderRelease={(e) => onAt(p.nearest(e.nativeEvent.locationX))} style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }} />}
      </View>
    </Hidden>
  );
}

/** Bars that lie down are rows of text with a bar under them: names stay whole at any size. */
function Rows({ ev, most }: { ev: ChartEv; most: number }) {
  const { c, theme } = useLook(), [all, setAll] = useState(false);
  const vals = ev.points.flatMap((p) => ev.series.map((s) => (typeof p[s.key] === "number" ? (p[s.key] as number) : 0))), lo = Math.min(0, ...vals), hi = Math.max(0, ...vals), part = (v: number) => (100 * v) / (hi - lo || 1);
  return (
    <View style={{ gap: 12 }}>
      {ev.points.slice(0, all ? undefined : most).map((p, i) => (
        <View key={i} accessible accessibilityLabel={[xLabel(ev, p.x), ...pointRows(ev, i).map((r) => `${r.label} ${r.value}`), ...pinsOf(ev, i)].join(", ")} style={{ gap: 4 }}>
          <Txt size={13.5} w="600" color={c.txh}>{xLabel(ev, p.x)}</Txt>
          {ev.series.map((s, j) => {
            const v = p[s.key], n = typeof v === "number" ? v : null;
            return (
              <View key={s.key} style={{ gap: 3 }}>
                <Pair name={ev.series.length > 1 ? s.label : ""} lead={ev.series.length > 1 ? <Swatch i={j} /> : undefined} value={n === null ? "no value" : say(n, ev.format, ev.currency)} />
                <View style={{ height: 8, borderRadius: 2, backgroundColor: c.line }}>{!!n && <View style={{ position: "absolute", left: `${part(Math.min(n, 0) - lo)}%`, width: `${part(Math.abs(n))}%`, height: 8, borderRadius: 2, backgroundColor: colorOf(theme.light, j) }} />}</View>
              </View>
            );
          })}
        </View>
      ))}
      {!all && ev.points.length > most && most > 10 && <Button label={`Show all ${ev.points.length}`} onPress={() => setAll(true)} />}
    </View>
  );
}

function Ring({ ev, size }: { ev: ChartEv; size: number }) {
  const { c, theme } = useLook(), r = useMemo(() => ring(ev, size / 2 - 13), [ev, size]);
  return (
    <View style={{ gap: 12 }}>
      <Hidden style={{ alignSelf: "center", width: size, height: size, alignItems: "center", justifyContent: "center" }}>
        <Svg width={size} height={size} viewBox={`${-size / 2} ${-size / 2} ${size} ${size}`} style={{ position: "absolute" }}>
          {r.slices.map((s, i) => !!s.d && <Path key={i} d={s.d} stroke={colorOf(theme.light, i)} strokeWidth={22} fill="none" />)}
        </Svg>
        <Txt size={18} w="700" color={c.txb} maxFontSizeMultiplier={MARK}>{say(r.total, ev.format, ev.currency, true)}</Txt>
        <Txt size={12} color={c.txm} maxFontSizeMultiplier={MARK}>in all</Txt>
      </Hidden>
      {ev.points.map((p, i) => <View key={i} accessible><Pair name={xLabel(ev, p.x)} lead={<Swatch i={i} />} value={`${say(r.slices[i]!.value, ev.format, ev.currency)}, ${say(r.slices[i]!.share, "percent")}`} /></View>)}
      <View accessible><Pair name="Total" value={say(r.total, ev.format, ev.currency)} strong /></View>
    </View>
  );
}

/** `full`: with a point to step through, and every note in words. */
export function ChartBody({ ev, full }: { ev: ChartEv; full?: boolean }) {
  const { c, scale, height: tall } = useLook(), [w, onLayout] = useWidth(), [at, setAt] = useState<number | null>(null), [page, setPage] = useState(0);
  const n = ev.points.length, size = w ? perPage(ev, w) : n, pages = Math.ceil(n / Math.max(1, size)), on = Math.min(page, pages - 1);
  const go = (i: number) => { const to = Math.max(0, Math.min(n - 1, i)); setAt(to); if (size < n) setPage(Math.floor(to / size)); };
  const spoken = chartWords(ev), drawn = ev.kind !== "bar_horizontal" && ev.kind !== "donut";
  const range = (from: number) => `${xLabel(ev, ev.points[from]!.x)} to ${xLabel(ev, ev.points[Math.min(n, from + size) - 1]!.x)}`;
  return (
    <View onLayout={onLayout} style={{ gap: 10 }}>
      <Legend ev={ev} />
      {w > 0 && drawn && (
        <View accessible accessibilityRole={full ? "adjustable" : "image"} accessibilityLabel={spoken.join(" ")} accessibilityHint={full ? "Swipe up or down to go through the points" : undefined}
          accessibilityValue={full && at !== null ? { text: `${xLabel(ev, ev.points[at]!.x)}, ${pointRows(ev, at).map((r) => `${r.label} ${r.value}`).join(", ")}` } : undefined}
          accessibilityActions={full ? [{ name: "increment" }, { name: "decrement" }] : undefined} onAccessibilityAction={full ? (e) => go((at ?? -1) + (e.nativeEvent.actionName === "increment" ? 1 : -1)) : undefined}>
          {!!ev.y_label && <Txt size={12} color={c.txm}>{ev.y_label}</Txt>}
          <Drawing ev={ev} width={w} height={Math.min(full ? tall * 0.42 : 200, 340) + 20 * Math.min(scale - 1, 1)} page={on} at={at} onAt={full ? go : undefined} />
          {!!ev.x_label && <Txt size={12} color={c.txm} style={{ textAlign: "center" }}>{ev.x_label}</Txt>}
        </View>
      )}
      {w > 0 && ev.kind === "bar_horizontal" && <Rows ev={ev} most={full ? 40 : 6} />}
      {w > 0 && ev.kind === "donut" && <Ring ev={ev} size={Math.min(w, full ? 240 : 170)} />}
      {drawn && !full && pages > 1 && <Txt size={13} color={c.txm}>{`${range(0)}. Open it for the rest.`}</Txt>}
      {full && drawn && pages > 1 && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <IconButton icon="chevron-left" label="Earlier bars" onPress={() => { setPage(Math.max(0, on - 1)); setAt(null); }} />
          <Txt size={13.5} color={c.txm} accessibilityLiveRegion="polite" style={{ flex: 1, textAlign: "center" }}>{`${range(on * size)}, ${on + 1} of ${pages}`}</Txt>
          <IconButton icon="chevron-right" label="Later bars" onPress={() => { setPage(Math.min(pages - 1, on + 1)); setAt(null); }} />
        </View>
      )}
      {full && drawn && (
        <View style={{ gap: 6, padding: 12, borderWidth: 1, borderColor: c.line2, borderRadius: 8, backgroundColor: c.panel }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Txt size={14.5} w="700" color={c.txb} style={{ flex: 1 }}>{at === null ? "Touch the chart to read a point" : xLabel(ev, ev.points[at]!.x)}</Txt>
            <IconButton icon="chevron-left" label="Point before" onPress={() => go(at === null ? n - 1 : at - 1)} />
            <IconButton icon="chevron-right" label="Next point" onPress={() => go(at === null ? 0 : at + 1)} />
          </View>
          {at !== null && pointRows(ev, at).map((r, i) => <View key={i} accessible><Pair name={r.label} lead={r.series === null ? undefined : <Swatch i={r.series} />} value={r.value} /></View>)}
          {at !== null && pinsOf(ev, at).map((s, i) => <Txt key={i} size={13.5} color={c.txh}>{s}</Txt>)}
        </View>
      )}
      <Said ev={ev} full={full} words={full && drawn ? spoken : []} />
    </View>
  );
}

/** What stands on a chart beside its values: notes by number, lines to stay under, where it ends up. */
function Said({ ev, full, words }: { ev: ChartEv; full?: boolean; words: string[] }) {
  const { c } = useLook(), text = (o: number) => say(o, ev.format, ev.currency);
  const lines = [
    ...(ev.outlook ?? []).map((o) => `${o.label}: ends at ${text(o.end)}, ${o.low < 0 ? "goes below zero: " : "lowest "}${text(o.low)}${o.low_x ? ` on ${xLabel(ev, o.low_x)}` : ""}.`),
    ...(ev.lines ?? []).map((l) => `Line at ${text(l.y)}${l.label ? `: ${l.label}` : ""}.`),
    ...words,
  ];
  const pins = ev.annotations ?? [], most = full ? pins.length : 3;
  return (
    <View style={{ gap: 5 }}>
      {pins.slice(0, most).map((p, i) => <Txt key={i} size={13.5} lead={1.4} color={c.txh}>{`${i + 1}. ${[xLabel(ev, ev.points[p.i]!.x), pinText(ev, p), p.note].filter(Boolean).join(": ")}`}</Txt>)}
      {pins.length > most && <Txt size={13} color={c.txm}>{`${pins.length - most} more notes`}</Txt>}
      {lines.map((s, i) => <Txt key={i} size={13.5} lead={1.4} color={c.txm}>{s}</Txt>)}
    </View>
  );
}
