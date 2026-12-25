/* A report or a plan over the whole screen. It says first where the text comes from: the copy in
   the chat, or today's file, which is read only after its name, place and doubts were on screen and a
   person chose it. It has no field for a path, no link, and nothing to answer with. */
import { useMemo, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, FlatList, Modal, Platform, View, type HostInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHold } from "../chatLinks/holds";
import { lacks, noFileHere, piecesOf, sayBytes, sayChoice, sayFile, sayKept, sayWhy, type Choice, type Gate, type Piece, type Shown } from "../../../shared/chatReports/index.ts";
import { Button, Icon, IconButton, Tap, Txt, useLook } from "../sidebar";
import type { FileState } from "./ChatReports";
import { Words, type RenderText } from "./Words";

/** Where the text is from, in words and with a bar beside them. */
export function Source({ label, text, doubt }: { label: string; text: string; doubt?: boolean }) {
  const { c } = useLook();
  return (
    <View accessible accessibilityLabel={`${label}. ${text}`} style={{ borderLeftWidth: 3, borderLeftColor: doubt ? c.warn : c.info, paddingLeft: 11, gap: 2 }}>
      <Txt size={14} lead={1.4} w="700" color={c.txb}>{label}</Txt>
      <Txt size={13.5} lead={1.45} color={c.txm}>{text}</Txt>
    </View>
  );
}

/** What would be read, and what it isn't. The one button that asks for a file stands under all of it. */
function Choose({ choice, desktop, onRead }: { choice: Choice; desktop: string; onRead: (c: Choice) => void }) {
  const { c } = useLook(), say = sayChoice(choice, desktop);
  return (
    <View testID="report-choice" style={{ gap: 14 }}>
      <Source label={say.title} text={say.warning} doubt />
      <View style={{ gap: 8 }}>
        {say.facts.map(([k, v]) => (
          <View key={k} accessible accessibilityLabel={`${k}: ${v}`} style={{ gap: 1 }}>
            <Txt size={12.5} color={c.txm}>{k}</Txt>
            <Txt lead={1.4} w="600" color={c.txb} mono={k === "File" || k === "Project"}>{v}</Txt>
          </View>
        ))}
      </View>
      <Txt size={13.5} lead={1.45} color={c.txm}>{say.checks}</Txt>
      <View style={{ flexDirection: "row" }}><Button label="Read today's file" onPress={() => onRead(choice)} /></View>
    </View>
  );
}

function Contents({ heads, onPick }: { heads: { i: number; title: string; level: number }[]; onPick: (i: number, title: string) => void }) {
  const { c } = useLook(), top = Math.min(...heads.map((h) => h.level));
  return (
    <FlatList testID="report-contents" data={heads} keyExtractor={(h) => String(h.i)} initialNumToRender={20}
      ListHeaderComponent={<Txt accessibilityRole="header" size={17} w="700" color={c.txb} style={{ padding: 16 }}>Contents</Txt>}
      renderItem={({ item: h }) => (
        <Tap label={h.title} hint="Goes to this part" onPress={() => onPick(h.i, h.title)}
          style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 48, paddingVertical: 8, paddingRight: 16, paddingLeft: 16 + Math.min(3, h.level - top) * 14 }}>
          <Txt lead={1.4} w={h.level === top ? "600" : "400"} color={c.tx} style={{ flex: 1 }}>{h.title}</Txt>
          <Icon name="chevron-right" size={16} />
        </Tap>
      )} />
  );
}

export function Reader({ s, wantsFile, file, choice, gate, desktop, by, onRead, onClose }: {
  s: Shown; wantsFile: boolean; file: FileState; choice: Choice | null; gate: Gate | null; desktop: string; by?: RenderText; onRead: (c: Choice) => void; onClose: () => void;
}) {
  const { c, still, scale } = useLook(), inset = useSafeAreaInsets(), head = useRef<HostInstance>(null);
  const [onFile, setOnFile] = useState(wantsFile), [list, setList] = useState(false), [from, setFrom] = useState(0);
  const got = onFile && file?.k === "got" ? file : null, read = got?.got.ok ? got.got : null, text = onFile ? read?.text ?? null : s.kept?.text ?? null;
  const pieces = useMemo(() => (text === null ? [] : piecesOf(text)), [text]);
  const heads = useMemo(() => pieces.flatMap((p, i) => (p.head ? [{ i, ...p.head }] : [])), [pieces]);
  // `from` is a place in the text that was open when it was picked. Another text begins at its beginning.
  const start = from < pieces.length ? from : 0, data = useMemo(() => (start ? pieces.slice(start) : pieces), [pieces, start]);
  const kept = sayKept(s), now = read ? sayFile(read, s, desktop, got!.clock) : null;
  const why = !onFile ? null : got && !got.got.ok ? got.got.why : null, said = why && sayWhy(why, desktop);
  const mayRead = noFileHere(s, gate) === null && lacks(s), reading = file?.k === "reading";
  const side = (f: boolean) => { setOnFile(f); setFrom(0); };
  const back = () => (list ? setList(false) : onClose());

  const top: ReactNode = (
    <View style={{ gap: 14, paddingBottom: 14 }}>
      {onFile ? now && <Source {...now} /> : <Source {...kept} doubt={!s.kept || s.kept.is !== "whole"} />}
      {onFile && !read && (said || reading) && (
        <View accessible accessibilityLiveRegion="polite">
          <Txt testID="report-note" lead={1.45} color={c.txm}>{said ? said.text : `Asking ${desktop} for the file…`}</Txt>
        </View>
      )}
      {onFile && !read && !reading && choice && (!said || said.again) && <Choose choice={choice} desktop={desktop} onRead={onRead} />}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {onFile && !!s.kept && <Button label="Show the copy from the chat" onPress={() => side(false)} />}
        {!onFile && mayRead && <Button label="Look for today's file" onPress={() => side(true)} />}
        {start > 0 && <Button label="Back to the beginning" onPress={() => setFrom(0)} />}
      </View>
      {text !== null && !pieces.length && <Txt color={c.txm}>There is no text in it.</Txt>}
    </View>
  );
  const more = text !== null && (onFile ? read?.cut : s.kept?.is === "limit");
  useHold(true);
  return (
    <Modal visible animationType={still ? "none" : "slide"} statusBarTranslucent navigationBarTranslucent supportedOrientations={["portrait", "landscape"]} onRequestClose={back}
      onShow={() => { if (head.current) AccessibilityInfo.sendAccessibilityEvent(head.current, "focus"); }}>
      <View testID="report" accessibilityViewIsModal onAccessibilityEscape={back}
        style={{ flex: 1, backgroundColor: c.canvas, paddingTop: inset.top, paddingLeft: inset.left, paddingRight: inset.right }}>
        <View style={{ flexDirection: "row", alignItems: "center", minHeight: 56, paddingLeft: 16, paddingRight: 4, borderBottomWidth: 1, borderBottomColor: c.line }}>
          <View ref={head} accessible accessibilityRole="header" accessibilityLabel={[onFile ? "Today's file, not the recorded report" : s.title, s.file].filter(Boolean).join(", ")} style={{ flex: 1, paddingVertical: 6, gap: 1 }}>
            <Txt size={15.5} w="700" lead={1.25} color={c.txb} lines={scale > 1.3 ? 3 : 2}>{onFile ? "Today's file" : s.title}</Txt>
            {!!s.file && <Txt mono size={12} color={c.txd} lines={1} ellipsizeMode="middle">{[s.file, onFile || s.bytes === null ? "" : `${sayBytes(s.bytes)} then`].filter(Boolean).join(", ")}</Txt>}
          </View>
          <IconButton icon="x" label={onFile ? "Close the file" : `Close the ${s.kind}`} onPress={onClose} />
        </View>
        {list ? <Contents heads={heads} onPick={(i, title) => { setFrom(i); setList(false); if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(title); }} /> : (
          <FlatList<Piece> key={`${onFile}/${start}`} testID="report-text" data={data} keyExtractor={(_, i) => String(start + i)}
            initialNumToRender={3} maxToRenderPerBatch={3} windowSize={7}
            renderItem={({ item }) => <View style={{ paddingBottom: 14 }}><Words text={item.text} by={by} /></View>}
            ListHeaderComponent={<>{top}</>}
            ListFooterComponent={more ? <Txt lead={1.45} color={c.txm}>{s.kind === "plan" ? "The desktop kept the plan up to here." : "It may go on. The rest is on the desktop."}</Txt> : undefined}
            contentContainerStyle={{ padding: 16, paddingBottom: 28 + (heads.length > 1 ? 0 : inset.bottom) }} />
        )}
        {(heads.length > 1 || list) && (
          <View style={{ paddingHorizontal: 12, paddingTop: 8, paddingBottom: 8 + inset.bottom, borderTopWidth: 1, borderTopColor: c.line, backgroundColor: c.panel2 }}>
            <Button label={list ? "Back to the text" : "Contents"} onPress={() => setList(!list)} />
          </View>
        )}
      </View>
    </Modal>
  );
}
