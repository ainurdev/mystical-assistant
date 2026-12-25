/* Code and code changes, with what the agent said about them under the lines they are about. Long
   lines wrap, as on the desktop: a sideways scroll inside a vertical one is a trap. A removed or
   added line has its sign as well as its colour, and says it to a screen reader. */
import { memo, useMemo, useState } from "react";
import { FlatList, View } from "react-native";
import { fade } from "../../../shared/themes";
import { cleanCode, commentSpans, diffLines, lines, pieces, say, some, splitRows, spotOf, unifiedRows, type DiffEv, type DiffFile, type DiffMode, type Line } from "../../../shared/views/index.ts";
import { Button, Tap, Txt, useLook } from "../sidebar";
import { TAP } from "./parts";

/** shortcut: above this many lines a file isn't compared on the phone, since finding what changed takes seconds there. The code itself is all shown. */
const COMPARED = 3000, LINE = 2000;
type Side = "old" | "new";
type Said = DiffFile["comments"][number];
type Item =
  | { k: "file"; f: DiffFile; note: string } | { k: "side"; text: string } | { k: "said"; c: Said; f: DiffFile } | { k: "gap"; id: string; n: number }
  | { k: "line"; l: Line; f: DiffFile } | { k: "one"; f: DiffFile; side: Side; no: number; text: string; changed: boolean } | { k: "pair"; left: Line | null; right: Line | null; f: DiffFile };

const size = (s: string | null) => (s === null ? 0 : s.split("\n").length);
const big = (f: DiffFile) => f.old !== null && size(f.old) + size(f.new) > COMPARED;

function itemsOf(ev: DiffEv, mode: DiffMode, open: ReadonlySet<string>): Item[] {
  return ev.files.flatMap((f, n): Item[] => {
    const left = new Set(f.comments), out: Item[] = [];
    const after = (at: [Side, number | null][]) => { for (const c of [...left]) if (at.some(([side, no]) => c.side === side && no === c.to[0])) { left.delete(c); out.push({ k: "said", c, f }); } };
    const plain = (text: string, side: Side, start: number, changed: Set<number>) => text.split("\n").forEach((t, i) => { out.push({ k: "one", f, side, no: start + i, text: t, changed: changed.has(start + i) }); after([[side, start + i]]); });
    out.push({ k: "file", f, note: big(f) ? "Too long to compare on the phone. This is the old code, then the new." : "" });
    const ls = f.old === null || big(f) ? null : lines(f, diffLines(f.old.split("\n"), f.new.split("\n")));
    if (!ls || mode === "code") {
      const at = (kind: "del" | "add", no: "o" | "n") => new Set(ls?.filter((l) => l.kind === kind).map((l) => l[no]!) ?? []);
      if (f.old !== null) { out.push({ k: "side", text: "Old" }); plain(f.old, "old", f.old_start, at("del", "o")); out.push({ k: "side", text: "New" }); }
      plain(f.new, "new", f.new_start, at("add", "n"));
    } else if (mode === "split") {
      const pair = (a: Line | null, b: Line | null) => { out.push({ k: "pair", left: a, right: b, f }); after([["old", a?.o ?? null], ["new", b?.n ?? null]]); };
      for (const r of splitRows(f, ls)) {
        if (!("gap" in r)) pair(r.left, r.right);
        else if (open.has(`${n}:${r.id}`)) r.lines.forEach((l) => pair(l, l));
        else out.push({ k: "gap", id: `${n}:${r.id}`, n: r.gap });
      }
    } else {
      const line = (l: Line) => { out.push({ k: "line", l, f }); after([["old", l.kind === "add" ? null : l.o], ["new", l.kind === "del" ? null : l.n]]); };
      for (const r of unifiedRows(f, ls)) {
        if (!("gap" in r)) line(r);
        else if (open.has(`${n}:${r.id}`)) r.lines.forEach(line);
        else out.push({ k: "gap", id: `${n}:${r.id}`, n: r.gap });
      }
    }
    for (const c of left) out.push({ k: "said", c, f });     // about a line that isn't here
    return out;
  });
}

const SIGN = { same: " ", add: "+", del: "−" } as const, WORD = { same: "", add: "added", del: "removed" } as const;
function Code({ text, f, at, words, kind, small }: { text: string; f: DiffFile; at: [Side, number | null][]; words: Line["words"]; kind: Line["kind"]; small?: boolean }) {
  const { c } = useLook(), cut = text.length > LINE, t = cut ? text.slice(0, LINE) : text, tint = kind === "add" ? c.ok : c.err;
  const ps = pieces(t, null, words, at.flatMap(([side, no]) => commentSpans(f.comments, side, no, t.length)));
  return (
    <Txt mono size={small ? 11.5 : 12.5} lead={1.5} color={c.txh} style={{ flex: 1, writingDirection: "ltr" }}>
      {ps.length ? ps.map((p, i) => <Txt key={i} mono size={small ? 11.5 : 12.5} lead={1.5} color={c.txh} style={[p.changed && { backgroundColor: fade(tint, 0.35) }, p.notes.length > 0 && { textDecorationLine: "underline" }]}>{cleanCode(p.text)}</Txt>) : " "}
      {cut && <Txt size={12} color={c.warn}>{` … ${say(text.length - LINE)} more characters`}</Txt>}
    </Txt>
  );
}
function Half({ l, f, side }: { l: Line | null; f: DiffFile; side: Side }) {
  const { c } = useLook(), kind = l?.kind ?? "same", no = l && (side === "old" ? l.o : l.n);
  return (
    <View style={{ flex: 1, paddingHorizontal: 5, paddingVertical: 1, backgroundColor: !l ? c.panel2 : kind === "same" ? "transparent" : fade(kind === "add" ? c.ok : c.err, 0.13) }}>
      {l && <Txt mono size={11} color={c.txm}>{`${no ?? ""} ${SIGN[kind]}`}</Txt>}
      {l && <Code text={l.text} f={f} at={[[side, no]]} words={l.words} kind={kind} small />}
    </View>
  );
}

const Row = memo(function Row({ item, onOpen }: { item: Item; onOpen: (id: string) => void }) {
  const { c, theme, scale } = useLook();
  const row = (no: number | null, kind: Line["kind"], text: string, f: DiffFile, at: [Side, number | null][], words: Line["words"], word: string) => (
    <View accessible accessibilityLabel={`Line ${no ?? ""}${word ? `, ${word}` : ""}: ${cleanCode(text.slice(0, 400)) || "empty"}`} style={{ flexDirection: "row", gap: 6, paddingRight: 8, backgroundColor: kind === "same" ? "transparent" : fade(kind === "add" ? c.ok : c.err, 0.13) }}>
      <Txt mono size={11.5} lead={1.63} color={c.txm} style={{ width: 30 * Math.min(scale, 1.8), textAlign: "right" }}>{no === null ? "" : String(no)}</Txt>
      <Txt mono size={12.5} lead={1.5} w="700" color={kind === "add" ? c.ok : c.err}>{SIGN[kind]}</Txt>
      <Code text={text} f={f} at={at} words={words} kind={kind} />
    </View>
  );
  switch (item.k) {
    case "file": return (
      <View style={{ paddingHorizontal: 10, paddingVertical: 9, gap: 3, backgroundColor: c.panel2, borderTopWidth: 1, borderBottomWidth: 1, borderColor: c.line2 }}>
        <Txt mono size={12.5} w="600" color={c.txb} accessibilityRole="header">{item.f.path}</Txt>{!!item.note && <Txt size={13} color={c.warn}>{item.note}</Txt>}
      </View>
    );
    case "side": return <Txt size={13} w="700" color={c.txh} accessibilityRole="header" style={{ paddingHorizontal: 10, paddingVertical: 7 }}>{item.text}</Txt>;
    case "gap": return <Tap label={`Show ${some(item.n, "unchanged line")}`} onPress={() => onOpen(item.id)} style={{ minHeight: TAP, justifyContent: "center", paddingHorizontal: 12, backgroundColor: c.panel2 }}><Txt size={13} color={c.txm}>{`Show ${some(item.n, "unchanged line")}`}</Txt></Tap>;
    case "said": return (
      <View accessible accessibilityLabel={`Comment on ${spotOf(item.c)}: ${item.c.text}`} style={{ margin: 8, padding: 10, gap: 3, borderWidth: 1, borderColor: c.acc, borderRadius: theme.radius.s, backgroundColor: c.panel }}>
        <Txt size={12.5} w="600" color={c.txm}>{`On ${spotOf(item.c)}`}</Txt><Txt size={14} lead={1.45} color={c.txh}>{item.c.text}</Txt>
      </View>
    );
    case "one": return row(item.no, item.changed ? (item.side === "old" ? "del" : "add") : "same", item.text, item.f, [[item.side, item.no]], [], item.changed ? (item.side === "old" ? "removed" : "added") : "");
    case "line": { const { l, f } = item; return row(l.kind === "del" ? l.o : l.n, l.kind, l.text, f, [["old", l.kind === "add" ? null : l.o], ["new", l.kind === "del" ? null : l.n]], l.words, WORD[l.kind]); }
    case "pair": {
      const { left: a, right: b, f } = item, said = a?.kind === "same" ? `Line ${b?.n}: ${cleanCode(a.text.slice(0, 400)) || "empty"}` : [a && `Old line ${a.o}, removed: ${cleanCode(a.text.slice(0, 400)) || "empty"}`, b && `New line ${b.n}, added: ${cleanCode(b.text.slice(0, 400)) || "empty"}`].filter(Boolean).join(". ");
      return <View accessible accessibilityLabel={said} style={{ flexDirection: "row", gap: 2 }}><Half l={a} f={f} side="old" /><Half l={b} f={f} side="new" /></View>;
    }
  }
});

export function CodeBody({ ev, mode }: { ev: DiffEv; mode: DiffMode }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set()), items = useMemo(() => itemsOf(ev, mode, open), [ev, mode, open]);
  const [show] = useState(() => (id: string) => setOpen((o) => new Set(o).add(id)));
  return <FlatList style={{ flex: 1 }} data={items} keyExtractor={(_, i) => String(i)} renderItem={({ item }) => <Row item={item} onOpen={show} />} initialNumToRender={24} windowSize={9} />;
}
/** In a chat: the first file's change, or its name when it is long. */
export function CodeShort({ ev, onOpen }: { ev: DiffEv; onOpen: () => void }) {
  const { c } = useLook(), first = ev.files[0]!, brief = size(first.old) + size(first.new) <= 600;
  const items = useMemo(() => (brief ? itemsOf({ ...ev, files: [first] }, "unified", new Set()) : []), [brief, ev, first]), rest = ev.files.slice(brief ? 1 : 0);
  return (
    <View style={{ gap: 6 }}>
      <View>{items.slice(0, 12).map((item, i) => <Row key={i} item={item} onOpen={onOpen} />)}</View>
      {rest.slice(0, 5).map((f, i) => <Txt key={i} mono size={12.5} color={c.txh}>{`${f.path}${f.comments.length ? `, ${some(f.comments.length, "comment")}` : ""}`}</Txt>)}
      {(items.length > 12 || rest.length > 5) && <Button label="Show the rest" onPress={onOpen} />}
    </View>
  );
}
