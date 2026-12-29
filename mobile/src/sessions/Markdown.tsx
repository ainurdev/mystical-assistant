/* An agent's answer. Text only: a picture's address or HTML in it is never loaded. */
import { memo, useMemo } from "react";
import { Linking, ScrollView, View } from "react-native";
import { fade } from "../../../shared/themes";
import { blocksOf, type Span } from "../../../shared/sessions/index.ts";
import { Txt, useLook } from "../sidebar";

function Spans({ spans, color, size }: { spans: Span[]; color: string; size: number }) {
  const { c } = useLook();
  return spans.map((s, i) => (
    s.t === "text" ? s.text
      : s.t === "code" ? <Txt key={i} mono size={size * 0.9} color={c.txh} style={{ backgroundColor: fade(c.txl, 0.15) }}>{s.text}</Txt>
        : s.t === "link" ? <Txt key={i} size={size} color={c.info} accessibilityRole="link" onPress={() => void Linking.openURL(s.url).catch(() => {})} style={{ textDecorationLine: "underline" }}>{s.text}</Txt>
          : <Txt key={i} size={size} w={s.t === "bold" ? "700" : "400"} color={s.t === "bold" ? c.txb : color} style={s.t === "italic" && { fontStyle: "italic" }}>{s.text}</Txt>
  ));
}

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const { c, theme } = useLook();
  const blocks = useMemo(() => blocksOf(text), [text]);
  return (
    <View style={{ gap: 9 }}>
      {blocks.map((b, i) => {
        switch (b.t) {
          case "h": return <Txt key={i} selectable accessibilityRole="header" size={b.level < 3 ? 17 : 15.5} w="700" color={c.txb} style={{ marginTop: i ? 5 : 0 }}><Spans spans={b.spans} color={c.txb} size={b.level < 3 ? 17 : 15.5} /></Txt>;
          case "li": return (
            <View key={i} style={{ flexDirection: "row", gap: 8, paddingLeft: 4 + b.depth * 14, marginTop: -3 }}>
              <Txt lead={1.5} color={c.txd}>{b.mark}</Txt>
              <Txt selectable lead={1.5} style={{ flex: 1 }}><Spans spans={b.spans} color={c.tx} size={15} /></Txt>
            </View>
          );
          case "quote": return <View key={i} style={{ borderLeftWidth: 2, borderLeftColor: c.line2, paddingLeft: 11 }}><Txt selectable lead={1.5} color={c.txm}><Spans spans={b.spans} color={c.txm} size={15} /></Txt></View>;
          case "code": return (
            <ScrollView key={i} horizontal style={{ borderWidth: 1, borderColor: c.line, borderRadius: theme.radius.s, backgroundColor: c.panel3 }} contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 9 }}>
              <Txt selectable mono size={12.5} lead={1.5} color={c.txh}>{b.text}</Txt>
            </ScrollView>
          );
          case "rule": return <View key={i} style={{ height: 1, backgroundColor: c.line }} />;
          default: return <Txt key={i} selectable lead={1.5}><Spans spans={b.spans} color={c.tx} size={15} /></Txt>;
        }
      })}
    </View>
  );
});
