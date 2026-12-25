/* A flow as a picture that moves under a finger, or as steps in words. The drawing surface is never
   larger than the screen part it stands in, whatever the zoom: Android keeps such a surface as one
   bitmap, and a flow of 60 steps drawn at its whole size would not fit in memory.
   The picture is for the eye. A screen reader is sent to the steps, which say every arrow. */
import { useMemo, useRef, useState } from "react";
import { FlatList, PanResponder, View, type GestureResponderEvent } from "react-native";
import Svg, { Circle, G, Path, Rect, Text as SvgText } from "react-native-svg";
import { colorOf, layoutFlow, nodePath, STEP, steps, type FlowEv, type FlowLayout } from "../../../shared/views/index.ts";
import { Button, Txt, useLook } from "../sidebar";
import { Swatch, useWidth } from "./parts";

interface Eye { k: number; x: number; y: number }
const SMALL = 0.15, LARGE = 3;
const fit = (l: FlowLayout, w: number, h: number, most = 1): Eye => { const k = Math.max(SMALL, Math.min(most, w / (l.width + 16), h / (l.height + 16))); return { k, x: (w - l.width * k) / 2, y: (h - l.height * k) / 2 }; };
/** Keeps some of it in view. */
const held = (v: Eye, l: FlowLayout, w: number, h: number): Eye => {
  const k = Math.max(SMALL, Math.min(LARGE, v.k)), keep = 60;
  return { k, x: Math.min(w - keep, Math.max(keep - l.width * k, v.x)), y: Math.min(h - keep, Math.max(keep - l.height * k, v.y)) };
};
const about = (v: Eye, k: number, x: number, y: number): Eye => { const f = k / v.k; return { k, x: x - (x - v.x) * f, y: y - (y - v.y) * f }; };

/** `down` unless the agent asked for the other way: a phone is taller than it is wide. */
export const layoutOf = (ev: FlowEv): FlowLayout => layoutFlow(ev, ev.direction || "down");

function Marks({ ev, l, on }: { ev: FlowEv; l: FlowLayout; on: string | null }) {
  const { c, theme, face } = useLook(), font = (w: "400" | "600") => { const f = face(w); return { fontFamily: f.fontFamily, fontWeight: f.fontWeight }; }, bold = font("600"), thin = font("400");
  return (
    <>
      {l.clusters.map((b) => (
        <G key={`b${b.id}`}>
          <Rect x={b.x} y={b.y} width={b.w} height={b.h} rx={4} fill={c.panel2} stroke={c.line2} strokeWidth={1} />
          <SvgText x={b.x + 10} y={b.y + 17} fontSize={11.5} {...bold} fill={c.txm}>{b.label}</SvgText>
        </G>
      ))}
      {l.arrows.map((a, i) => {
        const ink = on && (a.from === on || a.to === on) ? c.txb : c.txm;
        return <G key={`a${i}`}><Path d={a.d} fill="none" stroke={ink} strokeWidth={ink === c.txb ? 2 : 1.5} strokeLinejoin="round" strokeDasharray={a.back || a.dashed ? "4 4" : undefined} />{!!a.head && <Path d={a.head} fill={ink} />}{!!a.tail && <Path d={a.tail} fill={ink} />}</G>;
      })}
      {l.nodes.map((n) => {
        const top = n.y + (n.h - n.lines.length * 15 - n.notes.length * 13) / 2, mid = n.x + n.w / 2;
        return (
          <G key={`n${n.id}`}>
            <Path d={nodePath(n)} fill={n.id === on ? c.sel : c.panel} stroke={n.group ? colorOf(theme.light, ev.groups.indexOf(n.group)) : c.txm} strokeWidth={n.group || n.id === on ? 2 : 1} />
            {n.lines.map((t, i) => <SvgText key={i} x={mid} y={top + 12 + i * 15} textAnchor="middle" fontSize={12} {...bold} fill={c.txb}>{t}</SvgText>)}
            {n.notes.map((t, i) => <SvgText key={`o${i}`} x={mid} y={top + n.lines.length * 15 + 10 + i * 13} textAnchor="middle" fontSize={10.5} {...thin} fill={c.txm}>{t}</SvgText>)}
            {!!n.comment && <Circle cx={n.x + n.w - (n.shape === "process" ? 9 : 18)} cy={n.y + 9} r={3.5} fill={c.acc} />}
          </G>
        );
      })}
      {l.arrows.map((a, i) => !!a.label && <G key={`l${i}`}><Rect x={a.lx - a.label.length * 3.2 - 4} y={a.ly - 8} width={a.label.length * 6.4 + 8} height={15} fill={c.panel3} /><SvgText x={a.lx} y={a.ly + 3.5} textAnchor="middle" fontSize={10.5} {...thin} fill={c.txh}>{a.label}</SvgText></G>)}
    </>
  );
}

/** In a chat, when it fits there and can still be read. Null: show the steps instead. */
export function FlowShort({ ev }: { ev: FlowEv }) {
  const { c } = useLook(), [w, onLayout] = useWidth(), l = useMemo(() => layoutOf(ev), [ev]), k = w ? Math.min(1, w / (l.width + 16)) : 0, height = (l.height + 16) * k;
  const all = useMemo(() => steps(ev), [ev]);
  return (
    <View onLayout={onLayout} accessible accessibilityRole="image" accessibilityLabel={all.map((s) => [s.step.label, ...s.to.map((t) => `${t.label ? `${t.label}: ` : ""}to ${t.name}`)].join(", ")).join(". ")}>
      {w > 0 && (k >= 0.7 && height <= 420
        ? <Svg width={w} height={height} viewBox={`${-(w / k - l.width) / 2} -8 ${w / k} ${height / k}`}><Marks ev={ev} l={l} on={null} /></Svg>
        : <View style={{ gap: 5 }}>{all.slice(0, 4).map((s, i) => <Txt key={s.step.id} size={14} color={c.txh}>{`${i + 1}. ${s.step.label}`}</Txt>)}{all.length > 4 && <Txt size={13} color={c.txm}>{`and ${all.length - 4} more steps`}</Txt>}</View>)}
    </View>
  );
}

export function FlowPicture({ ev }: { ev: FlowEv }) {
  const { c } = useLook(), l = useMemo(() => layoutOf(ev), [ev]), [box, setBox] = useState({ w: 0, h: 0 }), [eye, setEye] = useState<Eye | null>(null), [on, setOn] = useState<string | null>(null);
  // Starts at a size that can be read, from its top, even when that isn't all of it.
  const start = box.w ? (() => { const f = fit(l, box.w, box.h); return f.k >= 0.75 ? f : { k: 0.85, x: l.width * 0.85 < box.w ? (box.w - l.width * 0.85) / 2 : 8, y: 8 }; })() : null, now = eye ?? start;
  const live = useRef({ now, l, box, from: null as null | { eye: Eye; x: number; y: number; gap: number }, moved: false });
  live.current = { ...live.current, now, l, box };
  const [pan] = useState(() => {
    const read = (e: GestureResponderEvent) => { const [a, b] = e.nativeEvent.touches; return a && b ? { x: (a.pageX + b.pageX) / 2, y: (a.pageY + b.pageY) / 2, gap: Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY) } : { x: a?.pageX ?? e.nativeEvent.pageX, y: a?.pageY ?? e.nativeEvent.pageY, gap: 0 }; };
    let corner = { x: 0, y: 0 };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true, onMoveShouldSetPanResponder: () => true, onPanResponderTerminationRequest: () => false,
      onPanResponderGrant(e) { const n = e.nativeEvent; corner = { x: n.pageX - n.locationX, y: n.pageY - n.locationY }; live.current.moved = false; live.current.from = live.current.now && { eye: live.current.now, ...read(e) }; },
      onPanResponderMove(e, g) {
        const s = live.current, at = read(e);
        if (!s.from) return;
        // A finger more or less starts the move anew, so nothing jumps.
        if (!!at.gap !== !!s.from.gap) { s.from = s.now && { eye: s.now, ...at }; s.moved = true; return; }
        if (Math.abs(g.dx) + Math.abs(g.dy) > 8 || at.gap) s.moved = true;
        if (!s.moved) return;
        const zoomed = at.gap && s.from.gap ? about(s.from.eye, Math.max(SMALL, Math.min(LARGE, (s.from.eye.k * at.gap) / s.from.gap)), s.from.x - corner.x, s.from.y - corner.y) : s.from.eye;
        setEye(held({ k: zoomed.k, x: zoomed.x + at.x - s.from.x, y: zoomed.y + at.y - s.from.y }, s.l, s.box.w, s.box.h));
      },
      onPanResponderRelease(e) {
        const s = live.current;
        if (s.moved || !s.now) return;
        const x = (e.nativeEvent.pageX - corner.x - s.now.x) / s.now.k, y = (e.nativeEvent.pageY - corner.y - s.now.y) / s.now.k;
        setOn(s.l.nodes.find((n) => x >= n.x && x <= n.x + n.w && y >= n.y && y <= n.y + n.h)?.id ?? null);
      },
    });
  });
  const marks = useMemo(() => <Marks ev={ev} l={l} on={on} />, [ev, l, on]);
  const zoom = (f: number) => now && setEye(held(about(now, Math.max(SMALL, Math.min(LARGE, now.k * f)), box.w / 2, box.h / 2), l, box.w, box.h));
  const step = on ? steps(ev).find((s) => s.step.id === on) : undefined;
  return (
    <View style={{ flex: 1 }}>
      <View {...pan.panHandlers} onLayout={(e) => setBox({ w: Math.floor(e.nativeEvent.layout.width), h: Math.floor(e.nativeEvent.layout.height) })} accessible accessibilityRole="image" accessibilityLabel={`Picture of ${ev.title}. The steps in words are under Steps.`} style={{ flex: 1, overflow: "hidden", backgroundColor: c.panel3 }}>
        {now && <View pointerEvents="none"><Svg width={box.w} height={box.h} viewBox={`${-now.x / now.k} ${-now.y / now.k} ${box.w / now.k} ${box.h / now.k}`}>{marks}</Svg></View>}
      </View>
      <View style={{ paddingHorizontal: 14, paddingVertical: 8, gap: 8, borderTopWidth: 1, borderTopColor: c.line }}>
        {step && <StepWords s={step} />}
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <Button label="Zoom out" onPress={() => zoom(1 / 1.35)} /><Button label="Zoom in" onPress={() => zoom(1.35)} /><Button label="Show all of it" onPress={() => box.w && setEye(fit(l, box.w, box.h))} />
        </View>
        {!step && ev.groups.length > 1 && <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 14, rowGap: 4 }}>{ev.groups.map((g, i) => <View key={g} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}><Swatch i={i} /><Txt size={13} color={c.txm}>{g}</Txt></View>)}</View>}
        {!step && <Txt size={13} color={c.txm}>Touch a step to read it whole.</Txt>}
      </View>
    </View>
  );
}

function StepWords({ s, n }: { s: ReturnType<typeof steps>[number]; n?: number }) {
  const { c } = useLook(), kind = [STEP[s.step.shape], s.step.group, s.box && `in ${s.box}`].filter(Boolean).join(", ");
  return (
    <View accessible style={{ gap: 3 }}>
      <Txt size={15} w="700" color={c.txb}>{`${n ? `${n}. ` : ""}${s.step.label}`}</Txt>
      {!!kind && <Txt size={13} color={c.txm}>{kind}</Txt>}
      {!!s.step.note && <Txt size={13.5} lead={1.4} color={c.txm}>{s.step.note}</Txt>}
      {!!s.step.comment && <Txt size={13.5} lead={1.4} color={c.txh}>{s.step.comment}</Txt>}
      {s.to.map((t, i) => <Txt key={i} size={14} color={c.txh}>{t.label ? `${t.label}: go to ${t.name}` : `Then ${t.name}`}</Txt>)}
    </View>
  );
}
export function FlowSteps({ ev }: { ev: FlowEv }) {
  const { c } = useLook(), all = useMemo(() => steps(ev), [ev]), boxes = ev.clusters?.filter((b) => b.comment) ?? [];
  return <FlatList style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 16 }} data={all} keyExtractor={(s) => s.step.id}
    renderItem={({ item, index }) => <View style={{ paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: c.line }}><StepWords s={item} n={index + 1} /></View>}
    ListFooterComponent={<View style={{ gap: 8, paddingTop: 12 }}>{boxes.map((b) => <Txt key={b.id} size={13.5} lead={1.4} color={c.txh}>{`${b.label}: ${b.comment}`}</Txt>)}</View>} />;
}
