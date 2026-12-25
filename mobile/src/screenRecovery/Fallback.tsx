/* What stands in a failed screen's place. Only React Native's own parts and plain values: no theme
   provider, no icon, no component of the app, since any of them may be what failed. */
import { useContext, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, BackHandler, Pressable, ScrollView, Text, View, type HostInstance, type ViewStyle } from "react-native";
import { initialWindowMetrics, SafeAreaInsetsContext } from "react-native-safe-area-context";
import type { Said } from "../../../shared/screenRecovery/index.ts";
import { Plain } from "../themeEffects/stage";
import type { RecoveryLook } from "./look";

export interface Way {
  label: string; onPress: () => void;
  /** After it the screen is drawn again. */
  retry?: true;
}
/**
 * fill: the space the screen had, under a header that still stands. flow: the same inside
 * something that scrolls. cover: over everything, or the whole app. inline: one row among others.
 */
export type Shape = "fill" | "flow" | "cover" | "inline";

function Press({ way, look, primary, grow }: { way: Way; look: RecoveryLook; primary?: boolean; grow?: boolean }) {
  const { c, radius, face } = look, [focus, setFocus] = useState(false);
  return (
    <Pressable accessible accessibilityRole="button" accessibilityLabel={way.label} onPress={way.onPress} onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
      style={({ pressed }) => ({
        minHeight: 48, minWidth: 48, flexGrow: grow ? 1 : 0, flexShrink: 1, paddingHorizontal: 16, paddingVertical: 10, alignItems: "center", justifyContent: "center",
        borderRadius: radius, borderWidth: focus ? 2 : 1, borderColor: focus ? c.txb : primary ? c.acc : c.line2, backgroundColor: primary ? c.acc : c.panel, opacity: pressed ? 0.8 : 1,
      })}>
      <Text style={[{ fontSize: 15, lineHeight: 20, fontWeight: "600", textAlign: "center", color: primary ? c["acc-on"] : c.txb }, face?.bold]}>{way.label}</Text>
    </Pressable>
  );
}

export function Fallback({ said, ways, look, shape, hidden, onBack }: {
  said: Said;
  /** The first is the one to press. */
  ways: Way[]; look: RecoveryLook; shape: Shape;
  /** Something covers it: it says nothing and takes no Back. */
  hidden?: boolean;
  /** Android's Back, while it covers everything. Without it Back does what it did. */
  onBack?: () => void;
}) {
  const { c, radius, face } = look, title = useRef<HostInstance>(null), back = useRef(onBack);
  // Read this way there is no throw without a provider, which is above the failed screen or gone with it.
  const inset = useContext(SafeAreaInsetsContext) ?? initialWindowMetrics?.insets ?? { top: 48, right: 0, bottom: 24, left: 0 };
  const inline = shape === "inline", cover = shape === "cover", takesBack = cover && !hidden && !!onBack;
  useEffect(() => { back.current = onBack; });
  // What a screen reader stood on is gone, so it is put here. A row says nothing: it isn't where you are.
  useEffect(() => { if (!inline && !hidden && title.current) AccessibilityInfo.sendAccessibilityEvent(title.current, "focus"); }, [inline, hidden, said.title]);
  useEffect(() => {
    if (!takesBack) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => { back.current?.(); return true; });
    return () => sub.remove();
  }, [takesBack]);

  const body = (
    <>
      {/* It draws nothing: it only takes the effects off what has to be read here. */}
      <Plain why="fault" />
      <Text ref={title} accessibilityRole={inline ? undefined : "header"} style={[{ fontSize: inline ? 14 : 18, lineHeight: inline ? 20 : 25, fontWeight: "700", color: c.txb }, face?.bold]}>{said.title}</Text>
      <Text style={[{ fontSize: inline ? 13.5 : 15, lineHeight: inline ? 19 : 22, color: c.txm }, face?.text]}>{said.text}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: inline ? 2 : 8 }}>
        {ways.map((w, i) => <Press key={w.label} way={w} look={look} primary={!inline && !i} grow={!inline} />)}
      </View>
    </>
  );
  const box: ViewStyle = { gap: inline ? 6 : 10, width: "100%", maxWidth: 520, alignSelf: "center" };
  if (inline) return <View testID="recovery" style={[box, { maxWidth: 640, marginVertical: 8, padding: 12, borderWidth: 1, borderColor: c.line2, borderRadius: radius, backgroundColor: c.panel }]}>{body}</View>;
  if (shape === "flow") return <View testID="recovery" style={[box, { paddingVertical: 16 }]}>{body}</View>;
  return (
    <View testID="recovery" accessibilityViewIsModal={cover && !hidden} accessibilityElementsHidden={hidden} importantForAccessibility={hidden ? "no-hide-descendants" : "auto"} onAccessibilityEscape={onBack}
      style={[{ backgroundColor: c.canvas }, cover ? { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, paddingTop: inset.top, paddingLeft: inset.left, paddingRight: inset.right } : { flex: 1 }]}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: "center", paddingHorizontal: 20, paddingTop: 20, paddingBottom: inset.bottom + 20 }}>
        <View style={box}>{body}</View>
      </ScrollView>
    </View>
  );
}
