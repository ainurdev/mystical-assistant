/* An opened map as pages: its parts, a part's items, an item and what it hangs together with. All
   of it is text in lists, so it reads at any size and aloud. */
import { useMemo, useState, type ReactNode } from "react";
import { FlatList, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { canHand, count, find, itemsOf, placeName, sameDrawing, sayMapProblem, type CodeMap, type MapFile, type MapItem, type MapView, type MapViewStore } from "../../../shared/projectMap/index.ts";
import { Button, Group, Label, Txt, useLook } from "../sidebar";
import { Buttons, COLUMN, Field, Note, Page, Row } from "./parts";

/** A path in the folder that is mapped, as graphify writes one. Anything else isn't offered to open. */
export const isFile = (path: string): boolean => !!path && !/^[/\\~]|^[A-Za-z]:|[\u0000-\u001f\\]/.test(path) && !path.split("/").some((s) => s === "" || s === "." || s === "..");

const inFile = (i: MapItem): string => [i.file, count(i.links, "link")].filter(Boolean).join(", ");
/** Which way the link goes, seen from the item on the page; a guess is called one. */
const how = (l: { out: boolean; relation: string; sure: boolean }): string => `${l.out ? "Outgoing" : "Incoming"}: ${l.relation}${l.sure ? "" : ", inferred"}`;

export function MapPages({ view: s, store, desktop, project, onFile }: { view: MapView; store: MapViewStore; desktop: string; project: string; onFile?: (file: MapFile) => void }) {
  const { c } = useLook(), step = s.trail[s.trail.length - 1], map = s.map?.value ?? null, look = s.look;
  if (!step || !look) return null;
  const of = s.map?.of ?? look, commit = of.state.built_commit?.slice(0, 8);
  const from = `${placeName(of.place)}. ${commit ? `Map from commit ${commit}` : "Map from an unknown commit"}`;
  const item = step.k === "item" ? map?.items.get(step.id) : undefined, part = step.k === "part" ? map?.parts.find((p) => p.id === step.id) : undefined;
  const title = step.k === "parts" ? "Code map" : step.k === "part" ? part?.name ?? "Part" : item?.name ?? "Item";
  const warn = s.problem || !s.on ? `${desktop} isn't answering. This is what was read before.`
    : !sameDrawing(of, look) ? "There is another map now. Close this one and open it again."
      : look.state.built_commit && look.state.stale ? `The folder is at another commit now (${look.state.head?.slice(0, 8) ?? "unknown"}), so this may be out of date.` : null;
  // It scrolls with the page: at a large text size it would leave no room for one.
  const top = <View style={{ gap: 6 }}><Txt size={13} lead={1.4} color={c.txm}>{from}</Txt>{!!warn && <Note say tone="care">{warn}</Note>}</View>;
  return (
    <Page title={title} where={`${desktop} / ${project}`} onBack={() => store.back()} onClose={() => store.close()}>
      {/* A page of its own for each step: its words and its place in the list are its own too. */}
      {!map ? <View style={{ padding: 16 }}><Note>This map isn't here any more.</Note></View>
        : item ? <ItemPage top={top} key={`${s.trail.length} ${item.id}`} s={s} store={store} desktop={desktop} map={map} item={item} onFile={onFile} />
          : <ListPage top={top} key={`${s.trail.length} ${part?.id ?? ""}`} store={store} map={map} part={part?.id ?? null} />}
    </Page>
  );
}

function ListPage({ top, store, map, part }: { top: ReactNode; store: MapViewStore; map: CodeMap; part: string | null }) {
  const { c } = useLook(), inset = useSafeAreaInsets(), [words, setWords] = useState("");
  const all = useMemo(() => (part === null ? null : itemsOf(map, part)), [map, part]);
  const found = useMemo(() => (words.trim() ? find(map, words).filter((i) => part === null || i.part === part) : null), [map, part, words]);
  // Parts of a map that has no items are its only items.
  const parts = found || all ? null : map.parts, items = found ?? all ?? [];
  const n = parts?.length ?? items.length, total = part === null ? map.items.size : all!.length;
  const head = (
    <View style={{ paddingTop: 14, paddingBottom: 12, gap: 10 }}>
      {top}
      <Field label={part === null ? "Find in the map" : "Find in this part"} hint={map.whole ? "A name or a file" : "The name of a part"} value={words} onChange={setWords} />
      <Txt size={13} color={c.txm} accessibilityLiveRegion="polite">
        {found ? (n ? `${n} of ${total}` : "Nothing in this map has that name.") : part !== null ? count(total, "item")
          : map.whole ? `${count(map.parts.length, "part")}, ${count(map.items.size, "item")}. A part is code that hangs together, as graphify grouped it.`
            : `This project is too large for a map of every item, so these are its ${count(map.parts.length, "part")} and how they hang together.`}
      </Txt>
    </View>
  );
  return (
    <FlatList style={{ flex: 1 }} contentContainerStyle={{ ...COLUMN, paddingBottom: inset.bottom + 24 }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" ListHeaderComponent={head}
      data={parts ? parts.map((p) => p.id) : items.map((i) => i.id)} keyExtractor={(id) => id} initialNumToRender={16}
      renderItem={({ item: id, index }) => {
        if (parts) { const p = parts[index]!; return <Row first={!index} name={p.name} sub={count(p.items, "item")} onPress={() => store.go({ k: map.whole ? "part" : "item", id })} />; }
        const i = items[index]!;
        return <Row first={!index} mono={map.whole} name={i.name} sub={inFile(i)} onPress={() => store.go({ k: "item", id })} />;
      }} />
  );
}

const SHOWN = 100;
function ItemPage({ top, s, store, desktop, map, item, onFile }: { top: ReactNode; s: MapView; store: MapViewStore; desktop: string; map: CodeMap; item: MapItem; onFile?: (file: MapFile) => void }) {
  const { c } = useLook(), inset = useSafeAreaInsets(), [more, setMore] = useState(1);
  const links = useMemo(() => [...(map.links.get(item.id) ?? [])].sort((a, b) => (map.items.get(b.to)?.links ?? 0) - (map.items.get(a.to)?.links ?? 0)), [map, item]);
  const part = map.parts.find((p) => p.id === item.part), cut = links.slice(0, more * SHOWN);
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ ...COLUMN, paddingTop: 14, paddingBottom: inset.bottom + 24, gap: 10 }}>
      {top}
      {!!item.file && <Txt mono size={13} lead={1.45} color={c.txm} selectable>{item.file}</Txt>}
      {map.whole ? !!item.type && <Note>{`Kind: ${item.type}`}</Note> : part && <Note>{count(part.items, "item")}</Note>}
      {onFile && s.map && canHand(s.map.of.place) && item.exact && isFile(item.file) && <Buttons><Button label={s.checking ? "Checking the folder…" : "Open the file"} disabled={s.checking || !s.on} onPress={() => store.file(item.file, onFile)} /></Buttons>}
      {s.trouble && <Note say tone="bad">{sayMapProblem(s.trouble, desktop)}</Note>}
      {map.whole && part && <View><Label>In</Label><Group><Row first name={part.name} sub={count(part.items, "item")} onPress={() => store.go({ k: "part", id: part.id })} /></Group></View>}
      <View>
        <Label>{links.length ? `Linked with, ${links.length}` : "Linked with"}</Label>
        {links.length ? <Group>{cut.map((l, i) => <Row key={i} first={!i} mono={map.whole} name={map.items.get(l.to)?.name ?? l.to} sub={map.whole ? how(l) : l.relation} onPress={() => store.go({ k: "item", id: l.to })} />)}</Group> : <Note>Nothing in this map.</Note>}
      </View>
      {links.length > cut.length && <Buttons><Button label={`Show more, ${links.length - cut.length} left`} onPress={() => setMore(more + 1)} /></Buttons>}
    </ScrollView>
  );
}
