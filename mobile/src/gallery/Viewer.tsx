/* A picture full screen: pinch and drag, a tap to zoom in there and out again, a swipe or a button to
   the next one, Android's Back or the cross to close. Everything a finger can do has a button or a
   screen reader's action beside it.

   The picture is laid out at its own pixels and scaled down to fit, not laid out small and scaled up:
   both systems decode for the box they are given, so a small box would be blurred when zoomed.

   PanResponder and Animated, as the sidebar's own swipe: no gesture library is in the app. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  AccessibilityInfo, Animated, Image, Modal, PanResponder, PixelRatio, Platform, ScrollView, View,
  type AccessibilityActionEvent, type GestureResponderEvent, type HostInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHold } from "../chatLinks/holds";
import {
  endTouch, FIT, fitScale, labelOf, moveTouch, nudge, sayWhy, titleOf, toggleAt, touch, clampPan,
  type Got, type Picture, type Point, type Stage, type Touch, type View as Seen,
} from "../../../shared/gallery/index.ts";
import { Button, Icon, IconButton, Tap, Txt, useLook } from "../sidebar";
import { useNew, usePicture, useRoom } from "./ChatGallery";
import { Glyph, type GlyphName } from "./glyph";

const TAP = 48, STEP = 1.6;

interface Hand { zoom(by: number): void; fit(): void }

/** The picture itself, once it is here. A new one is a new component, so it opens at fit. */
function Zoomable({ got, label, many, hand, onStep, onZoomed, onLoad, onBroken }: {
  got: Got & { ok: true }; label: string; many: boolean; hand: { current: Hand | null };
  onStep: (by: 1 | -1) => void; onZoomed: (on: boolean) => void; onLoad: () => void; onBroken: () => void;
}) {
  const { still } = useLook();
  const [room, setRoom] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [tx] = useState(() => new Animated.Value(0)), [ty] = useState(() => new Animated.Value(0)), [by] = useState(() => new Animated.Value(1));
  const view = useRef<Seen>(FIT), held = useRef<Touch | null>(null);
  const nw = got.width / PixelRatio.get(), nh = got.height / PixelRatio.get(), fit = room ? fitScale(room.w, room.h, nw, nh) : 1;
  const stage: Stage | null = room && { w: room.w, h: room.h, iw: nw * fit, ih: nh * fit };

  const put = (v: Seen, slide = 0, glide = false) => {
    if (glide && !still) {
      const to = (a: Animated.Value, toValue: number) => Animated.timing(a, { toValue, duration: 180, useNativeDriver: false });
      Animated.parallel([to(tx, v.x + slide), to(ty, v.y), to(by, v.s * fit)]).start();
    } else { tx.setValue(v.x + slide); ty.setValue(v.y); by.setValue(v.s * fit); }
    if (v.s > 1 !== view.current.s > 1) onZoomed(v.s > 1);
    view.current = v;
  };
  const act = useRef({ put, stage, room, many, onStep });
  useEffect(() => { act.current = { put, stage, room, many, onStep }; });
  useEffect(() => { hand.current = {
    zoom: (f) => { const { stage: g, put: go } = act.current; if (g) go(nudge(view.current, { zoom: f }, g), 0, true); },
    fit: () => act.current.put(FIT, 0, true),
  }; return () => { hand.current = null; }; }, [hand]);
  // Before the first frame, or it would flash at its full size. And when the phone was turned: what
  // is looked at stays, as far as the new room allows.
  useLayoutEffect(() => { if (stage) put(clampPan(view.current, stage)); }, [room?.w, room?.h]); // eslint-disable-line react-hooks/exhaustive-deps

  const [pan] = useState(() => {
    const at = (e: GestureResponderEvent): Point[] => {
      const r = act.current.room!;
      return e.nativeEvent.touches.map((t) => ({ x: t.pageX - r.x - r.w / 2, y: t.pageY - r.y - r.h / 2 }));
    };
    const move = (e: GestureResponderEvent) => {
      const { stage: g, put: go, many: more } = act.current;
      if (!g || !held.current) return;
      held.current = moveTouch(held.current, at(e), g);
      go(held.current.view, more ? held.current.slide : 0);
    };
    const end = (speed: number, whole: boolean) => {
      const { stage: g, put: go, many: more, onStep: step } = act.current, t = held.current;
      held.current = null;
      if (!t || !g) return;
      const what = whole ? endTouch(t, g, speed) : null, p = t.last[0] ?? t.start;
      if (what === "tap") {
        // Beside the picture a tap does nothing: closing by accident would lose the place.
        if (Math.abs(p.x - t.view.x) <= g.iw * t.view.s / 2 && Math.abs(p.y - t.view.y) <= g.ih * t.view.s / 2) go(toggleAt(t.view, p, g), 0, true);
      } else if (what && more) step(what);
      else go(t.view, 0, t.slide !== 0);
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => !!act.current.stage,
      onMoveShouldSetPanResponder: () => !!act.current.stage,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => { tx.stopAnimation(); ty.stopAnimation(); by.stopAnimation(); held.current = touch(view.current, at(e)); },
      onPanResponderMove: move,
      onPanResponderRelease: (_e, g) => end(g.vx, true),
      onPanResponderTerminate: () => end(0, false),
    });
  });

  const onAction = (e: AccessibilityActionEvent) => {
    const name = e.nativeEvent.actionName, to = { left: { x: 0.5 }, right: { x: -0.5 }, up: { y: 0.5 }, down: { y: -0.5 }, in: { zoom: STEP }, out: { zoom: 1 / STEP } }[name];
    if (name === "fit") put(FIT, 0, true); else if (to && stage) put(nudge(view.current, to, stage), 0, true);
  };
  return (
    <View {...pan.panHandlers} testID="gallery-picture" accessible accessibilityRole="image" accessibilityLabel={label}
      accessibilityActions={[["in", "Zoom in"], ["out", "Zoom out"], ["fit", "Show all of it"], ["left", "Look further left"], ["right", "Look further right"], ["up", "Look further up"], ["down", "Look further down"]].map(([name, text]) => ({ name: name!, label: text! }))}
      onAccessibilityAction={onAction}
      onLayout={(e) => { const { x, y, width: w, height: h } = e.nativeEvent.layout; setRoom({ x, y, w, h }); }}
      style={{ flex: 1, overflow: "hidden" }}>
      {room && (
        <Animated.View style={{ position: "absolute", left: (room.w - nw) / 2, top: (room.h - nh) / 2, width: nw, height: nh, pointerEvents: "none", transform: [{ translateX: tx }, { translateY: ty }, { scale: by }] }}>
          <Image source={{ uri: got.uri }} accessible={false} resizeMode="contain" fadeDuration={still ? 0 : 150} onLoad={onLoad} onError={onBroken} style={{ width: nw, height: nh }} />
        </Animated.View>
      )}
    </View>
  );
}

function Tool({ icon, glyph, label, disabled, onPress }: { icon?: "chevron-left" | "chevron-right" | "plus"; glyph?: GlyphName; label: string; disabled?: boolean; onPress: () => void }) {
  const { c, theme } = useLook(), color = disabled ? c.txl : c.txb;
  return (
    <Tap label={label} disabled={disabled} onPress={onPress} style={{ width: TAP, height: TAP, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel }}>
      {icon ? <Icon name={icon} color={color} /> : glyph && <Glyph name={glyph} color={color} />}
    </Tap>
  );
}

/** One picture's fetch and its place on the screen. */
function Open({ picture: p, label, many, hand, onStep, onZoomed, onReady }: {
  picture: Picture; label: string; many: boolean; hand: { current: Hand | null };
  onStep: (by: 1 | -1) => void; onZoomed: (on: boolean) => void; onReady: (on: boolean) => void;
}) {
  const { c } = useLook(), { pictures, at, desktop } = useRoom(), { got, again } = usePicture(p, "full");
  const [broken, setBroken] = useState<Got | null>(null), ready = !!got?.ok && broken !== got;
  useEffect(() => { onReady(ready); }, [ready, onReady]);
  if (got?.ok && ready) {
    return <Zoomable got={got} label={label} many={many} hand={hand} onStep={onStep} onZoomed={onZoomed} onLoad={() => pictures.seen(at, p)} onBroken={() => setBroken(got)} />;
  }
  const why = !got ? null : sayWhy(got.ok ? "damaged" : got.why, desktop, p);
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1, alignItems: "center", justifyContent: "center", gap: 16, padding: 28 }}>
      <Glyph name={why ? "image-off" : "image"} size={34} color={c.txd} />
      <Txt testID="gallery-note" lead={1.45} color={c.txm} accessibilityLiveRegion="polite" style={{ textAlign: "center", maxWidth: 420 }}>
        {why ? why.text : `Fetching it from ${desktop}. A large picture can take a while.`}
      </Txt>
      {why?.again && <Button label={got && !got.ok && got.why === "ask" ? "Fetch this picture" : "Try again"} onPress={() => { setBroken(null); again(); }} />}
    </ScrollView>
  );
}

export function Viewer({ all, first, onClose }: { all: readonly Picture[]; first: number; onClose: () => void }) {
  useHold(true);
  const { c, height, still } = useLook(), inset = useSafeAreaInsets();
  const [i, setI] = useState(first), [zoomed, setZoomed] = useState(false), [ready, setReady] = useState(false);
  const hand = useRef<Hand | null>(null), head = useRef<HostInstance>(null);
  const p = all[i]!, many = all.length > 1, { isNew, next } = useNew(all, i), label = labelOf(p, { i, n: all.length, isNew });
  const go = (to: number) => {
    const n = (to + all.length) % all.length;
    setI(n);
    setZoomed(false);
    // Android says it by the title's live region.
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(labelOf(all[n]!, { i: n, n: all.length }));
  };
  return (
    <Modal visible animationType={still ? "none" : "fade"} statusBarTranslucent navigationBarTranslucent supportedOrientations={["portrait", "landscape"]} onRequestClose={onClose}
      onShow={() => { if (head.current) AccessibilityInfo.sendAccessibilityEvent(head.current, "focus"); }}>
      <View testID="gallery" accessibilityViewIsModal onAccessibilityEscape={onClose} style={{ flex: 1, backgroundColor: c.canvas, paddingTop: inset.top, paddingBottom: inset.bottom, paddingLeft: inset.left, paddingRight: inset.right }}>
        <View style={{ flexDirection: "row", alignItems: "center", minHeight: 56, paddingLeft: 16, paddingRight: 4 }}>
          <View ref={head} accessible accessibilityRole="header" accessibilityLabel={label} accessibilityLiveRegion="polite" style={{ flex: 1, paddingVertical: 6, gap: 1 }}>
            <Txt size={15.5} w="600" color={c.txb} lines={2} ellipsizeMode="middle">{titleOf(p)}</Txt>
            {many && <Txt mono size={12.5} color={c.txd}>{`${i + 1} of ${all.length}`}</Txt>}
          </View>
          <IconButton icon="x" label="Close" onPress={onClose} />
        </View>
        <Open key={p.key} picture={p} label={label} many={many} hand={hand} onStep={(by) => go(i + by)} onZoomed={setZoomed} onReady={setReady} />
        <View style={{ gap: 8, paddingHorizontal: 12, paddingVertical: 8, borderTopWidth: 1, borderTopColor: c.line, backgroundColor: c.panel2 }}>
          {!!p.caption && (
            <ScrollView style={{ flexGrow: 0, maxHeight: height * 0.2 }}><Txt selectable size={14} lead={1.4} color={c.txh}>{p.caption}</Txt></ScrollView>
          )}
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "center", gap: 8 }}>
            {many && <Tool icon="chevron-left" label="Previous picture" onPress={() => go(i - 1)} />}
            <Tool glyph="minus" label="Zoom out" disabled={!ready || !zoomed} onPress={() => hand.current?.zoom(1 / STEP)} />
            <Button label="Fit" disabled={!ready || !zoomed} onPress={() => hand.current?.fit()} />
            <Tool icon="plus" label="Zoom in" disabled={!ready} onPress={() => hand.current?.zoom(STEP)} />
            {many && <Tool icon="chevron-right" label="Next picture" onPress={() => go(i + 1)} />}
            {next >= 0 && <Button label="Next new" onPress={() => go(next)} />}
          </View>
        </View>
      </View>
    </Modal>
  );
}
