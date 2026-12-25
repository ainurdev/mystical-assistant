/* One piece of a text, by the app's own renderer, or plain when there is none or it fails. Nothing
   here can be pressed, and no address in it is looked at. */
import { Component, memo, useMemo, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { plainBits } from "../../../shared/chatReports/index.ts";
import { Txt, useLook } from "../sidebar";

/** Draws Markdown that is already here. Make it once, outside render. */
export type RenderText = (text: string) => ReactNode;

const Plain = memo(function Plain({ text }: { text: string }) {
  const { c, theme } = useLook(), bits = useMemo(() => plainBits(text), [text]);
  return (
    <View style={{ gap: 9 }}>
      {bits.map((b, i) => (b.k === "h" ? <Txt key={i} selectable accessibilityRole="header" size={17} w="700" color={c.txb}>{b.text}</Txt>
        : b.k === "text" ? <Txt key={i} selectable lead={1.5}>{b.text}</Txt> : (
          <ScrollView key={i} horizontal style={{ borderWidth: 1, borderColor: c.line, borderRadius: theme.radius.s, backgroundColor: c.panel3 }} contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 9 }}>
            <Txt selectable mono size={12.5} lead={1.5} color={c.txh}>{b.text}</Txt>
          </ScrollView>
        )))}
    </View>
  );
});

/** A text that a renderer can't take must not take the chat with it. It isn't logged: it is the report. */
class Guard extends Component<{ text: string; children: ReactNode }, { bad: boolean }> {
  override state = { bad: false };
  static getDerivedStateFromError() { return { bad: true }; }
  override render() { return this.state.bad ? <Plain text={this.props.text} /> : this.props.children; }
}
function Drawn({ text, by }: { text: string; by: RenderText }) { return by(text); }

export const Words = memo(function Words({ text, by }: { text: string; by?: RenderText }) {
  return by ? <Guard key={text} text={text}><Drawn text={text} by={by} /></Guard> : <Plain text={text} />;
});
