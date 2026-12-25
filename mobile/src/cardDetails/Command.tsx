/* The command a card asks about, all of it, laid out to be read (shared/cardDetails/shell.ts). A
   long one is folded on the card and opens over the whole screen; until its end was on screen the
   card has no Allow. The reader belongs to its card: when that is answered, changed or lost with
   the connection, the reader goes with it. */
import { useMemo, useState } from "react";
import { FlatList, Modal, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHold } from "../chatLinks/holds";
import { rows, seen, type Command as Asked, type Row, type Tok } from "../../../shared/cardDetails/index.ts";
import type { Paint } from "../../../shared/themes";
import { Button, IconButton, Tap, Txt, useLook } from "../sidebar";

/** What the card itself draws before it folds. */
const ROWS = 30, CHARS = 3000;
/** One line of a payload can be a file. Android draws no single text of that size. */
const PIECE = 1500;

const TINT: Record<string, keyof Paint> = {
  "tok-command": "txb", "tok-keyword": "purple", "tok-flag": "info", "tok-propertyName": "info", "tok-variableName": "warn",
  "tok-string": "ok", "tok-number": "warn", "tok-operator": "acc", "tok-comment": "txd",
};

export const isLong = (cmd: Asked): boolean => cmd.text.length > CHARS || cmd.text.split("\n").length > ROWS || rows(cmd.text).length > ROWS;

/** The rows, with any too long to draw cut in pieces that follow each other. */
function drawn(text: string, original: boolean): Row[] {
  const all = rows(text, !original), out: Row[] = [];
  if (all.length > 1 && !all.at(-1)!.toks.length) all.pop(); // the last newline isn't a line
  for (const row of all) {
    let toks: Tok[] = [], size = 0, n = row.n;
    const put = () => { out.push({ n, toks, in: row.in }); toks = []; size = 0; n = null; };
    for (const t of row.toks) {
      for (let at = 0; at < t.text.length;) {
        const text = t.text.slice(at, at + PIECE - size);
        toks.push({ text, cls: t.cls });
        at += text.length; size += text.length;
        if (size >= PIECE) put();
      }
    }
    if (toks.length || n !== null) put();
  }
  return out;
}

function Line({ row, wide, original }: { row: Row; wide: number; original: boolean }) {
  const { c, scale } = useLook();
  return (
    <View style={{ flexDirection: "row", gap: 9 }}>
      {wide > 0 && <Txt mono size={12} lead={1.6} color={c.txd} accessible={false} importantForAccessibility="no" style={{ width: Math.ceil(wide * 7.6 * scale), textAlign: "right" }}>{row.n ?? ""}</Txt>}
      <Txt selectable mono size={13} lead={1.5} color={c.txh} style={{ flex: 1, paddingLeft: row.n === null ? 14 : 0 }}>
        {row.toks.map((t, i) => (
          <Txt key={i} mono size={13} lead={1.5} w={!original && t.cls === "tok-command" ? "600" : "400"} color={original ? c.txh : c[TINT[t.cls] ?? "txh"]}>
            {seen(t.text).map((p, k) => (typeof p === "string" ? p : <Txt key={k} mono size={12} w="700" color={c.err}>{`[${p.code}]`}</Txt>))}
          </Txt>
        ))}
      </Txt>
    </View>
  );
}

const gutter = (all: Row[]): number => { const last = all.findLast((r) => r.n !== null)?.n ?? 1; return last > 1 ? String(last).length : 0; };
const sizeOf = (cmd: Asked): string => { const n = cmd.text.replace(/\n$/, "").split("\n").length; return n > 1 ? `${n} lines` : `${cmd.text.length.toLocaleString("en")} characters`; };

function How({ original, set }: { original: boolean; set: (on: boolean) => void }) {
  const { c, theme } = useLook();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="How it's shown" style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
      {([["Easy to read", false], ["As sent", true]] as const).map(([label, on]) => (
        <Tap key={label} role="radio" state={{ checked: original === on }} label={label} onPress={() => set(on)}
          style={{ minHeight: 48, justifyContent: "center", paddingHorizontal: 12, borderRadius: theme.radius.s, borderWidth: 1, borderColor: original === on ? c.accLine : "transparent", backgroundColor: original === on ? c.accWash : "transparent" }}>
          <Txt size={13} w="600" color={original === on ? c.txb : c.txm}>{label}</Txt>
        </Tap>
      ))}
    </View>
  );
}

/** Over the whole screen. Back, or Close, returns to the card. */
function Reader({ cmd, original, set, onEnd, onClose }: { cmd: Asked; original: boolean; set: (on: boolean) => void; onEnd: () => void; onClose: () => void }) {
  const { c, still } = useLook(), inset = useSafeAreaInsets();
  const all = useMemo(() => drawn(cmd.text, original), [cmd.text, original]), wide = gutter(all);
  useHold(true);
  return (
    <Modal visible animationType={still ? "none" : "slide"} onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <View testID="command-reader" accessibilityViewIsModal style={{ flex: 1, backgroundColor: c.canvas, paddingTop: inset.top, paddingLeft: inset.left, paddingRight: inset.right }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 56, paddingLeft: 14, paddingRight: 4, borderBottomWidth: 1, borderBottomColor: c.line }}>
          <Txt size={15.5} w="700" color={c.txb} accessibilityRole="header" style={{ flex: 1 }}>{`${cmd.complete ? "The whole command" : "Part of the command"}, ${sizeOf(cmd)}`}</Txt>
          <IconButton icon="x" label="Close, back to the card" onPress={onClose} />
        </View>
        <View style={{ paddingHorizontal: 10 }}><How original={original} set={set} /></View>
        <FlatList data={all} keyExtractor={(_, i) => String(i)} renderItem={({ item }) => <Line row={item} wide={wide} original={original} />}
          onEndReached={onEnd} onEndReachedThreshold={0.01} contentContainerStyle={{ paddingHorizontal: 14, paddingVertical: 10 }}
          ListFooterComponent={<View style={{ paddingTop: 16, paddingBottom: inset.bottom + 16 }}><Button label="That's the end, back to the card" onPress={onClose} /></View>} />
      </View>
    </Modal>
  );
}

export function Command({ cmd, onRead }: { cmd: Asked; onRead: () => void }) {
  const { c, theme } = useLook();
  const [original, set] = useState(false), [open, setOpen] = useState(false);
  const all = useMemo(() => drawn(cmd.text, original), [cmd.text, original]), long = isLong(cmd);
  // Folded by rows and by size: thirty lines of a payload are too much as well.
  let size = 0;
  const some = long ? all.slice(0, ROWS).filter((r, i) => (size += r.toks.reduce((n, t) => n + t.text.length, 0)) <= CHARS || i === 0) : all;
  const wide = gutter(all);
  return (
    <View style={{ gap: 6 }}>
      {!!cmd.reason && <Txt size={13} lead={1.45} color={c.txm}>{plain(cmd.reason)}</Txt>}
      <View testID="command" accessibilityLabel={cmd.complete ? "The command" : "Part of the command"} style={{ paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.s, backgroundColor: c.panel3 }}>
        {some.map((r, i) => <Line key={i} row={r} wide={wide} original={original} />)}
      </View>
      {long && <Button label={`Read all of it, ${sizeOf(cmd)}`} onPress={() => setOpen(true)} />}
      {!long && cmd.text.split("\n").some((l) => l.length > 60) && <How original={original} set={set} />}
      {!!cmd.cwd && <Txt mono size={12} lead={1.4} color={c.txd}>{`In ${plain(cmd.cwd)}`}</Txt>}
      {!!cmd.masked && <Txt size={13} lead={1.4} color={c.txm}>Protected values are shown as ***.</Txt>}
      {!!cmd.argv && <Txt size={13} lead={1.4} color={c.txm}>Sent as separate arguments, quoted here as a shell would need them.</Txt>}
      {open && <Reader cmd={cmd} original={original} set={set} onEnd={onRead} onClose={() => setOpen(false)} />}
    </View>
  );
}

/** An agent's own words, with what can't be seen in them named. */
export const plain = (text: string): string => seen(text).map((p) => (typeof p === "string" ? p : `[${p.code}]`)).join("");
