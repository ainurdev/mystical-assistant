/* Markdown as native text. It loads nothing, runs nothing and opens nothing: HTML stays text, a
   picture is its description, a diagram its source. Only what `onLink` is given can be pressed, and what
   that does is the caller's.

   `MarkdownText` is for any other part of the app with a string it already has, such as a plan or a report in
   a chat: <MarkdownText text={plan} />. It takes no address, file or client, so it can't ask for one. */
import { memo, useMemo, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { fade } from "../../../shared/themes";
import { pageOf, textOf, type Block, type Span } from "../../../shared/projectDocs/index.ts";
import { Txt, useLook } from "../sidebar";
import { LARGE, Note } from "./parts";

type OnLink = (to: string) => void;
/** What draws a view's block, such as shared/views' ChatView. Null: this doesn't draw it, so its rows are listed. */
export type DrawView = (event: Record<string, unknown>) => ReactNode | null;

function Spans({ spans, color, size, onLink }: { spans: readonly Span[]; color: string; size: number; onLink?: OnLink }) {
  const { c } = useLook();
  return spans.map((s, i) => {
    if (s.picture !== undefined) return <Txt key={i} size={size * 0.93} color={c.txm} style={{ fontStyle: "italic" }}>{`[Picture, not loaded: ${s.text || "no description"}]`}</Txt>;
    const press = s.to !== undefined && onLink ? { accessibilityRole: "link" as const, onPress: () => onLink(s.to!) } : {};
    if (s.to !== undefined) {
      // Not pressable: then the address itself has to be readable, or it would be hidden behind its name.
      const text = onLink || s.text === s.to || s.to.startsWith("#") ? s.text : `${s.text} (${s.to})`;
      return <Txt key={i} size={size} w={s.b ? "700" : "400"} color={onLink ? c.info : color} {...press} style={onLink && { textDecorationLine: "underline" }}>{text}</Txt>;
    }
    if (s.code) return <Txt key={i} mono size={size * 0.9} color={c.txh} style={{ backgroundColor: fade(c.txl, 0.15) }}>{s.text}</Txt>;
    return s.b || s.i ? <Txt key={i} size={size} w={s.b ? "700" : "400"} color={s.b ? c.txb : color} style={s.i && { fontStyle: "italic" }}>{s.text}</Txt> : s.text;
  });
}

function Code({ text, cut, label }: { text: string; cut: boolean; label?: string }) {
  const { c, theme } = useLook();
  return (
    <View style={{ gap: 5 }}>
      {!!label && <Txt size={13} w="600" color={c.txm}>{label}</Txt>}
      <ScrollView horizontal style={{ borderWidth: 1, borderColor: c.line, borderRadius: theme.radius.s, backgroundColor: c.panel3 }} contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 9 }}>
        <Txt selectable mono size={12.5} lead={1.5} color={c.txh}>{text}</Txt>
      </ScrollView>
      {cut && <Note>It goes on. The phone shows the first part.</Note>}
    </View>
  );
}

function Table({ b, onLink }: { b: Extract<Block, { k: "table" }>; onLink?: OnLink }) {
  const { c, theme, scale, width } = useLook(), stack = scale > LARGE || b.head.length > (width > 600 ? 5 : 3);
  const cell = (s: Span[], n: number, head = false) => <Txt key={n} selectable size={14} lead={1.4} w={head ? "700" : "400"} color={head ? c.txb : c.tx} style={{ flex: 1 }}><Spans spans={s} size={14} color={head ? c.txb : c.tx} onLink={onLink} /></Txt>;
  return (
    <View style={{ borderWidth: 1, borderColor: c.line, borderRadius: theme.radius.s, overflow: "hidden" }}>
      {!stack && <View style={{ flexDirection: "row", gap: 10, paddingHorizontal: 11, paddingVertical: 8, backgroundColor: c.panel3 }}>{b.head.map((h, n) => cell(h, n, true))}</View>}
      {b.rows.map((r, i) => (
        <View key={i} style={{ flexDirection: stack ? "column" : "row", gap: stack ? 3 : 10, paddingHorizontal: 11, paddingVertical: 8, borderTopWidth: i || !stack ? 1 : 0, borderTopColor: c.line }}>
          {stack ? r.map((s, n) => (textOf(s) ? <Txt key={n} selectable size={14} lead={1.4}><Txt size={14} w="700" color={c.txm}>{`${textOf(b.head[n] ?? [])}: `}</Txt><Spans spans={s} size={14} color={c.tx} onLink={onLink} /></Txt> : null)) : r.map((s, n) => cell(s, n))}
        </View>
      ))}
      {b.cut && <View style={{ padding: 11 }}><Note>The table goes on. The phone shows its first part.</Note></View>}
    </View>
  );
}

export const BlockView = memo(function BlockView({ block: b, onLink, drawView }: { block: Block; onLink?: OnLink; drawView?: DrawView }) {
  const { c, theme } = useLook();
  switch (b.k) {
    case "h": { const size = b.level === 1 ? 21 : b.level === 2 ? 18 : 16; return <Txt selectable accessibilityRole="header" size={size} w="700" color={c.txb} style={{ marginTop: b.level < 3 ? 10 : 5 }}><Spans spans={b.spans} color={c.txb} size={size} onLink={onLink} /></Txt>; }
    case "li": return (
      <View style={{ flexDirection: "row", gap: 9, paddingLeft: 4 + b.depth * 15 }}>
        <Txt lead={1.5} color={c.txm} accessibilityLabel={b.mark === "☑" ? "Done" : b.mark === "☐" ? "Not done" : undefined}>{b.mark}</Txt>
        <Txt selectable lead={1.5} style={{ flex: 1 }}><Spans spans={b.spans} color={c.tx} size={15} onLink={onLink} /></Txt>
      </View>
    );
    case "quote": return <View style={{ borderLeftWidth: 2, borderLeftColor: c.line2, paddingLeft: 11 }}><Txt selectable lead={1.5} color={c.txm}><Spans spans={b.spans} color={c.txm} size={15} onLink={onLink} /></Txt></View>;
    case "code": return <Code text={b.text} cut={b.cut} label={b.lang === "front matter" ? "About this document" : undefined} />;
    case "diagram": return <Code text={b.text} cut={b.cut} label="Diagram, as its source. The desktop draws it." />;
    case "table": return <Table b={b} onLink={onLink} />;
    case "view": {
      const drawn = drawView?.(b.event);
      if (drawn) return drawn;
      return (
        <View style={{ gap: 6, padding: 12, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel3 }}>
          <Txt size={15} w="700" color={c.txb}>{b.title || "A live view"}</Txt>
          <Txt size={13} color={c.txm}>{`A ${b.kind} the desktop draws. Here is what is in it:`}</Txt>
          {b.lines.map((l, i) => <Txt key={i} selectable size={14} lead={1.4}>{l}</Txt>)}
        </View>
      );
    }
    case "rule": return <View style={{ height: 1, marginVertical: 5, backgroundColor: c.line }} />;
    default: return <Txt selectable lead={1.5}><Spans spans={b.spans} color={c.tx} size={15} onLink={onLink} /></Txt>;
  }
});

export interface MarkdownTextProps {
  /** Already here. Nothing is fetched for it. */
  text: string;
  /** All of it is laid out at once, so it stops after this many blocks and says so. */
  most?: number;
  drawView?: DrawView;
}
/** Read only: links are words with their address beside them. */
export const MarkdownText = memo(function MarkdownText({ text, most = 300, drawView }: MarkdownTextProps) {
  const page = useMemo(() => pageOf(text), [text]);
  return (
    <View style={{ gap: 9 }}>
      {page.blocks.slice(0, most).map((b, i) => <BlockView key={i} block={b} drawView={drawView} />)}
      {(page.cut || page.blocks.length > most) && <Note>There is more. The phone shows the first part.</Note>}
    </View>
  );
});
