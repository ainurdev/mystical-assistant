/* AURORA's glass over the phone: lines, a slow band of light, a glow on titles. Drawn once and moved
   by the system's own animation, so neither a transcript nor a frame runs any code here. */
import { Component, createContext, memo, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { AccessibilityInfo, Animated, AppState, Easing, PixelRatio, View, type TextStyle, type ViewStyle } from "react-native";
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from "react-native-svg";
import { BAND, drawn, GLOW, LINE, linePath, runSweep, type Effects } from "../../../shared/themeEffects/index.ts";
import { fade, type Theme } from "../../../shared/themes";
import { GlowCtx } from "./glow";
import { onTouched, touched, useHeldPlain } from "./stage";

interface Shown { lines: boolean; sweep: boolean; acc: string }
const ShownCtx = createContext<Shown | null>(null);

/** Round the whole app. It draws nothing itself; `EffectsLayer` does, where the shell puts it. */
export function ThemeEffects({ theme, effects, plain = false, covered = false, children }: {
  /** The theme that is worn, so the standard look has no effects either. */
  theme: Theme;
  effects: Effects;
  /** A screen that has to be read as it is: pairing, a desktop's connection, a review. */
  plain?: boolean;
  /** A sheet is open, so a card in the chat below it holds nothing back. */
  covered?: boolean;
  children: ReactNode;
}) {
  const held = useHeldPlain(covered), { scanlines, sweep, glow } = drawn(effects, theme.family, plain || held), { acc } = theme.c;
  const shown = useMemo<Shown | null>(() => (scanlines || sweep ? { lines: scanlines, sweep, acc } : null), [scanlines, sweep, acc]);
  const style = useMemo<TextStyle | undefined>(() => (glow
    ? { textShadowColor: fade(acc, GLOW.alpha), textShadowOffset: { width: 0, height: 0 }, textShadowRadius: GLOW.radius } : undefined), [glow, acc]);
  return (
    <GlowCtx.Provider value={style}>
      <ShownCtx.Provider value={shown}>
        {/* It hears that a finger came down, and never asks to have the touch. */}
        <View collapsable={false} style={{ flex: 1 }} onTouchStart={sweep ? touched : undefined}>{children}</View>
      </ShownCtx.Provider>
    </GlowCtx.Provider>
  );
}

const FILL: ViewStyle = { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 };
/** Drawn this narrow and stretched: every row is one colour, so the picture it keeps is small. */
const STRIP = 8;

/** Over the shell and under its full pages: first in the shell's `over`. */
export const EffectsLayer = memo(function EffectsLayer() {
  const shown = useContext(ShownCtx);
  return shown && <Ornament><Glass {...shown} /></Ornament>;
});

function Glass({ lines, sweep, acc }: Shown) {
  const [box, setBox] = useState({ width: 0, height: 0 });
  return (
    <View testID="theme-effects" pointerEvents="none" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[FILL, { overflow: "hidden" }]}
      onLayout={(e) => { const { width, height } = e.nativeEvent.layout; setBox((b) => (b.width === width && b.height === height ? b : { width, height })); }}>
      {sweep && box.height > 0 && <Sweep acc={acc} {...box} />}
      {lines && box.height > 0 && <Lines {...box} />}
    </View>
  );
}

/** From the middle out, one strip past each edge, where stretching blurs. */
const stretched = (width: number, height: number): ViewStyle =>
  ({ position: "absolute", top: 0, left: (width - STRIP) / 2, width: STRIP, height, transform: [{ scaleX: width / STRIP + 2 }] });

const Lines = memo(function Lines({ width, height }: { width: number; height: number }) {
  const d = useMemo(() => linePath(height, STRIP, PixelRatio.get()), [height]);
  return <View style={stretched(width, height)}><Svg width={STRIP} height={height}><Path d={d} fill="#000000" fillOpacity={LINE.alpha} /></Svg></View>;
});

const Sweep = memo(function Sweep({ acc, width, height }: { acc: string; width: number; height: number }) {
  const moves = useMoves(), [on, setOn] = useState(false), [y] = useState(() => new Animated.Value(-BAND.height));
  useEffect(() => {
    if (!moves) return;
    const run = runSweep({
      now: () => performance.now(), show: setOn,
      pass(done) {
        y.setValue(-BAND.height);
        const a = Animated.timing(y, { toValue: height, duration: BAND.passMs, easing: Easing.linear, useNativeDriver: true, isInteraction: false });
        a.start(({ finished }) => done(finished));
        return () => a.stop();
      },
    });
    const off = onTouched(run.touch);
    return () => { off(); run.end(); };
  }, [moves, height, y]);
  if (!moves || !on) return null;
  return (
    <Animated.View style={[FILL, { bottom: undefined, height: BAND.height, transform: [{ translateY: y }] }]}>
      <View style={stretched(width, BAND.height)}>
        <Svg width={STRIP} height={BAND.height}>
          <Defs>
            <LinearGradient id="sweep" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={acc} stopOpacity={0} /><Stop offset="0.5" stopColor={acc} stopOpacity={BAND.alpha} /><Stop offset="1" stopColor={acc} stopOpacity={0} />
            </LinearGradient>
          </Defs>
          <Rect width={STRIP} height={BAND.height} fill="url(#sweep)" />
        </Svg>
      </View>
    </Animated.View>
  );
});

/** Whether this phone wants less motion. Null until it has said so: nothing moves on a guess. */
export function useReducedMotion(): boolean | null {
  const [less, setLess] = useState<boolean | null>(null);
  useEffect(() => {
    let asked = true;
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", (v) => { asked = false; setLess(v); });
    // A change heard meanwhile is newer than this answer.
    void AccessibilityInfo.isReduceMotionEnabled().then((v) => { if (asked) setLess(v); }, () => {});
    return () => { asked = false; sub.remove(); };
  }, []);
  return less;
}

/** Motion is wanted and the app is in front. Android says `blur` when a dialog or the shade covers it. */
function useMoves(): boolean {
  const less = useReducedMotion(), [front, setFront] = useState(AppState.currentState === "active");
  useEffect(() => {
    const read = () => setFront(AppState.currentState === "active");
    read();
    const subs = [AppState.addEventListener("change", read), AppState.addEventListener("focus", read), AppState.addEventListener("blur", () => setFront(false))];
    return () => { for (const s of subs) s.remove(); };
  }, []);
  return front && less === false;
}

/** An ornament that can't be drawn is left out. It never takes a screen with it. */
class Ornament extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override render() { return this.state.failed ? null : this.props.children; }
}
