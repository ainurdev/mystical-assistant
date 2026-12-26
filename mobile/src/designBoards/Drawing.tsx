/* A page of a board, drawn with the app's own views from shared/designBoards/draw.ts. No web view:
   nothing of the page runs, no address in it is asked for, and its links and buttons do nothing.
   Text follows the phone's text size, so a page can be taller here than on the desktop.

   `onPick`: every part can be tapped to say which one a comment is about. */
import { memo, useMemo } from "react";
import { Image, Platform, Pressable, Text, View, type TextStyle, type ViewStyle } from "react-native";
import { pathOf, wordsIn, type Drawing as Drawn_, type Drawn, type El, type Span } from "../../../shared/designBoards/index.ts";
import { useLook } from "../sidebar";

const MONO = Platform.select({ ios: "Menlo", default: "monospace" });
interface Ways { onPick: ((e: El) => void) | null; marked: ReadonlySet<El>; color: string }

export const Drawing = memo(function Drawing({ drawing, width, onPick, selectors }: { drawing: Drawn_; width: number; onPick: ((e: El) => void) | null; /** Parts with a comment, by the name the desktop gives them. */ selectors: readonly string[] }) {
  const { c } = useLook(), marked = useMemo(() => {
    const want = new Set(selectors.filter(Boolean)), found = new Set<El>(), seen = new Set<El>();
    const walk = (kids: Drawn[]) => { for (const k of kids) { if (!seen.has(k.el)) { seen.add(k.el); if (want.has(pathOf(k.el))) found.add(k.el); } if (k.k === "box") walk(k.kids); } };
    if (want.size) walk(drawing.kids);
    return found;
  }, [drawing, selectors]);
  const ways = useMemo((): Ways => ({ onPick, marked, color: c.ask }), [onPick, marked, c.ask]);
  return <View style={{ width, backgroundColor: drawing.background, overflow: "hidden" }}>{drawing.kids.map((k, i) => <Part key={i} d={k} ways={ways} />)}</View>;
});

function styleOf(s: Span): TextStyle {
  return { color: s.color, fontSize: s.size, fontWeight: s.weight, fontStyle: s.italic ? "italic" : "normal", letterSpacing: s.spacing, textDecorationLine: s.under ? (s.struck ? "underline line-through" : "underline") : s.struck ? "line-through" : "none", ...(s.mono ? { fontFamily: MONO } : {}) };
}

const Part = memo(function Part({ d, ways }: { d: Drawn; ways: Ways }) {
  const { onPick } = ways, mark: ViewStyle = ways.marked.has(d.el) ? { outlineWidth: 2, outlineStyle: "solid", outlineColor: ways.color } : {}, style = [d.style as ViewStyle, mark];
  const pick = onPick ? () => onPick(d.el) : null;
  if (d.k === "box") {
    const kids = d.kids.map((k, i) => <Part key={i} d={k} ways={ways} />);
    // Its words can be chosen on their own, so to a screen reader the box itself is nothing.
    return pick ? <Pressable accessible={false} onPress={pick} style={style}>{kids}</Pressable> : <View style={style}>{kids}</View>;
  }
  const whole = d.k === "text" ? d.spans.map((s) => s.text).join("") : d.k === "gap" ? `${d.what}, not shown` : d.alt || "Picture";
  let body;
  if (d.k === "text") {
    const size = Math.max(...d.spans.map((s) => s.size));
    body = <Text accessibilityRole={d.heading && !pick ? "header" : undefined} style={{ textAlign: d.align, lineHeight: Math.round(size * d.lead) }}>{d.spans.map((s, i) => <Text key={i} style={styleOf(s)}>{s.text}</Text>)}</Text>;
  } else if (d.k === "picture") {
    body = <Image source={{ uri: d.uri }} accessible={!pick && !!d.alt} accessibilityLabel={d.alt || undefined} resizeMode="contain" style={{ width: "100%", aspectRatio: d.width / Math.max(1, d.height) }} />;
  } else {
    body = <Text style={{ color: "rgba(70,70,70,1)", fontSize: 13 }}>{whole}</Text>;
  }
  const { minHeight, ...rest } = d.style, own: ViewStyle = d.k === "picture" ? { ...rest, width: d.style.width ?? d.width } : d.k === "gap"
    ? { ...rest, minHeight: Math.max(minHeight ?? 0, 28), justifyContent: "center", padding: 4, borderWidth: 1, borderStyle: "dashed", borderColor: "rgba(128,128,128,0.7)", backgroundColor: "rgba(235,235,235,1)" } : d.style;
  return pick ? <Pressable accessible accessibilityRole="button" accessibilityLabel={whole.slice(0, 300)} accessibilityHint="Comments on this part" onPress={pick} style={[own, mark]}>{body}</Pressable> : <View style={[own, mark]}>{body}</View>;
});

/** How a picked part is called on screen. */
export const partName = (e: El): string => { const w = wordsIn(e, 80); return w ? `“${w}”` : e.tag === "body" ? "The whole page" : `A part without words (${e.tag})`; };
