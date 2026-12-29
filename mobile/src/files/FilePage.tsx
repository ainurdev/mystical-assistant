/* One file: looked at, and edited where the desktop can take a save safely.

   A file is only ever text or a picture here. HTML and SVG show their source, links in a text are
   words, and nothing in a file is opened or run.

   The words of an edit live in `edits` (shared/files/edits.ts), so this page can go at any moment.
   It draws the edit's phase, and asks before it saves, drops or replaces anything. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { FlatList, Image, TextInput, View, type FlatListInstance } from "react-native";
import { diffLines, placeName, readOnly, samePlace, sayReadOnly, type Edit, type Edits, type FilesClient, type OpenFile, type Place } from "../../../shared/files/index.ts";
import { mix } from "../../../shared/themes";
import { Button, Txt, useLook } from "../sidebar";
import { Buttons, Note, Page, PLAIN, sizeOf, Trouble, useHeard, useRead } from "./parts";

export interface FilePageProps {
  client: FilesClient; edits: Edits; desktop: string; projectName: string;
  place: Place; path: string;
  /** Show this line, from a search. */
  line?: number;
  /** Another panel asked for exactly this file. */
  asked?: boolean;
  onClose: () => void;
}
type Ask = "discard" | "theirs" | "leave" | null;

export function FilePage({ client, edits, desktop, projectName, place, path, line, asked, onClose }: FilePageProps) {
  const { c } = useLook();
  const [edit, setEdit] = useState<Edit | null>(() => { const e = edits.find(place, path); return e?.dirty() ? e : null; });
  const [review, setReview] = useState(false), [ask, setAsk] = useState<Ask>(null);
  const file = useRead<OpenFile>(async () => {
    const got = asked ? await client.exact({ place, path }, place.project) : await client.read(place, path), open = edits.find(place, path);
    // An edit that waited here hears of a newer file now, not at its next save.
    if (open?.dirty()) {
      if (got.ok && got.value.kind === "text") edits.open(client, desktop, got.value);
      else if (open.get().phase === "editing") void open.check();      // its own words then say what is wrong
    }
    return got;
  });
  useHeard(edit);
  const st = edit?.get(), dirty = !!edit?.dirty(), text = file.value?.kind === "text" ? file.value : null, why = text && readOnly(text);

  const finish = () => { setEdit(null); setReview(false); setAsk(null); file.reload(); };
  const close = () => {
    if (ask === "leave") return setAsk(null);
    if (!dirty) { if (edit) edits.drop(edit); return onClose(); }
    setAsk("leave");
  };
  const drop = () => { if (edit) edits.drop(edit); finish(); };

  const foot = ((): ReactNode => {
    if (edit && st && ask) {
      const [say, yes, act] = ask === "theirs" ? [`Your text for ${path} goes, and the version on ${desktop} takes its place here.`, "Drop my text", () => { edit.takeTheirs(); setAsk(null); }] as const
        : ask === "discard" ? [`Your changes to ${path} go. ${st.phase === "unsure" ? `The save may still have been done on ${desktop}.` : `Nothing changes on ${desktop}.`}`, "Discard changes", drop] as const
          : [`Your changes to ${path} aren't saved. They stay on this phone until Mystical closes, listed under Files.`, "Keep for later", onClose] as const;
      return <><Note say tone="care">{say}</Note><Buttons>{ask === "leave" && st.phase !== "saving" && <Button label="Discard…" onPress={() => setAsk("discard")} />}<Button label="Go on editing" onPress={() => setAsk(null)} /><Button primary label={yes} onPress={act} /></Buttons></>;
    }
    if (edit && st) {
      const said = st.said && <Note say tone={st.said.tone}>{st.said.text}</Note>;
      if (st.phase === "saving") return <Note say>{`Saving to ${desktop}…`}</Note>;
      if (st.phase === "unsure") return <>{said}<Buttons><Button primary label={st.checking ? "Reading…" : "Check the file"} disabled={st.checking} onPress={() => void edit.check()} /></Buttons></>;
      if (st.phase === "stranded") return <>{said}<Note>Your text is above. Hold a finger on it to copy it.</Note><Buttons><Button label="Discard…" onPress={() => setAsk("discard")} /><Button label={st.checking ? "Reading…" : "Look again"} disabled={st.checking} onPress={() => void edit.check()} /></Buttons></>;
      if (st.phase === "conflict") return <>{said}<Buttons><Button label={`Use ${desktop}'s…`} onPress={() => setAsk("theirs")} /><Button primary label="Put mine on top" onPress={() => { edit.keepMine(); setReview(false); }} /></Buttons></>;
      if (review) return (
        <><Note tone="care">{`This replaces ${place.path}/${path} on ${desktop}.`}</Note>
          <Buttons><Button label="Go on editing" onPress={() => setReview(false)} /><Button primary label={`Save to ${desktop}`} disabled={!dirty} onPress={() => { setReview(false); void edit.save({ confirmed: true }); }} /></Buttons></>
      );
      return <>{said}<Buttons>{dirty ? <Button label="Discard…" onPress={() => setAsk("discard")} /> : <Button label="Stop editing" onPress={drop} />}<Button primary label="Review and save" disabled={!dirty || st.checking} onPress={() => setReview(true)} /></Buttons></>;
    }
    if (!file.value) return null;
    return (
      <>
        {why && <Note>{sayReadOnly(why, desktop)}</Note>}
        {asked && !file.value.confirmed && <Note>{`${desktop} doesn't say which folder it read this in. The checkout was the same right before and right after.`}</Note>}
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <Txt size={13} color={c.txd} style={{ flexGrow: 1 }}>{`${sizeOf(file.value.size)}, read at ${clock(file.at)}`}</Txt>
          <Button label={file.loading ? "Reading…" : "Look again"} disabled={file.loading} onPress={file.reload} />
          {text && !why && <Button primary label="Edit" disabled={file.loading} onPress={() => setEdit(edits.open(client, desktop, text))} />}
        </View>
      </>
    );
  });

  const theirs = st?.phase === "conflict" ? st.theirs : null, compare = !!st && (review || !!theirs);
  return (
    <Page title={path.split("/").pop()!} where={`${desktop} / ${projectName} / ${placeName(place)}`} onClose={close} foot={foot()}>
      <Txt mono size={12.5} color={c.txm} selectable style={{ paddingHorizontal: 16, paddingVertical: 8 }}>{path}</Txt>
      {st && edit ? (compare
        ? <Changes from={theirs ? plain(theirs.text) : plain(st.file.text)} to={st.text} head={theirs ? `From the version on ${desktop} now to yours` : "What this save changes"} />
        : <Editor key={edit.key} text={st.text} path={path} busy={st.phase !== "editing" || st.checking} onType={edit.type} />)
        : file.problem ? <View style={{ paddingHorizontal: 16 }}><Trouble problem={file.problem} desktop={desktop} onRetry={file.reload} /></View>
          : !file.value ? <View style={{ paddingHorizontal: 16 }}><Note>{`Reading from ${desktop}…`}</Note></View>
            : <Body key={String(file.at)} file={file.value} desktop={desktop} line={line} />}
    </Page>
  );
}

const clock = (d: Date | null): string => (d ? `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` : "");
const plain = (s: string): string => s.replace(/^﻿/, "").replace(/\r\n/g, "\n");

function Editor({ text, path, busy, onType }: { text: string; path: string; busy: boolean; onType: (s: string) => void }) {
  const { c, theme, face } = useLook();
  return (
    <TextInput {...PLAIN} multiline scrollEnabled value={text} onChangeText={onType} readOnly={busy} accessibilityLabel={`Text of ${path}`}
      selectionColor={c.acc} cursorColor={c.acc} keyboardAppearance={theme.light ? "light" : "dark"} textAlignVertical="top"
      style={[{ flex: 1, paddingHorizontal: 16, paddingVertical: 10, fontSize: 14, lineHeight: 21, color: busy ? c.txm : c.txb, backgroundColor: c.panel3, borderTopWidth: 1, borderTopColor: c.line }, face("400", true)]} />
  );
}

/** Past this a line is cut: one of a minified file can be the whole file. */
const LINE_MAX = 2000;
const shown = (s: string): string => (s.length > LINE_MAX ? `${s.slice(0, LINE_MAX)}… (${(s.length - LINE_MAX).toLocaleString("en")} more characters)` : s);

function Body({ file, desktop, line }: { file: OpenFile; desktop: string; line?: number }) {
  const { c } = useLook();
  switch (file.kind) {
    case "text": return <Lines text={file.text} target={file.target} line={line} />;
    case "image": return <Picture uri={file.uri} path={file.path} />;
    case "large": return <Said>{`This file is ${sizeOf(file.size)}. ${desktop} doesn't send files this large to be read. Open it there.`}</Said>;
    case "other": return <Said>{`${file.mime ? `This is a file of type ${file.mime}` : "This file isn't text"} (${sizeOf(file.size)}). It can't be shown on the phone. Open it on ${desktop}.`}</Said>;
  }
  function Said({ children }: { children: string }) { return <Txt lead={1.45} color={c.txm} style={{ paddingHorizontal: 16, paddingVertical: 8 }}>{children}</Txt>; }
}

function Picture({ uri, path }: { uri: string; path: string }) {
  const [broken, setBroken] = useState(false);
  if (broken) return <View style={{ paddingHorizontal: 16 }}><Note say tone="bad">This picture can't be drawn on this phone.</Note></View>;
  return <Image source={{ uri }} resizeMode="contain" resizeMethod="resize" onError={() => setBroken(true)} accessible accessibilityRole="image" accessibilityLabel={`Picture ${path}`} style={{ flex: 1, margin: 16 }} />;
}

/** To a line once the lines round it are measured: long ones wrap, so an offset worked out before can lie past the end, where nothing is drawn. */
function useLine(index: number | null) {
  const list = useRef<FlatListInstance>(null), tries = useRef(60), begun = useRef(false), wait = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(wait.current), []);
  const go = () => { if (index && tries.current-- > 0) list.current?.scrollToIndex({ index, animated: false, viewPosition: 0 }); };
  return {
    ref: list,
    onContentSizeChange: () => { if (!begun.current) { begun.current = true; wait.current = setTimeout(go, 0); } },
    onScrollToIndexFailed: (info: { index: number; highestMeasuredFrameIndex: number }) => {
      if (info.highestMeasuredFrameIndex > 0) list.current?.scrollToIndex({ index: Math.min(info.index, info.highestMeasuredFrameIndex), animated: false, viewPosition: 0 });
      wait.current = setTimeout(go, 80);
    },
  };
}

function Lines({ text, target, line }: { text: string; target: string | null; line?: number }) {
  const { c, scale } = useLook();
  const lines = useMemo(() => { const all = plain(text).split(/\n|\r/); if (all.length > 1 && all.at(-1) === "") all.pop(); return all; }, [text]);
  const at = useLine(line ? Math.max(0, Math.min(line, lines.length) - 4) : null);
  const wide = Math.ceil(String(lines.length).length * 8 * scale) + 6;
  if (!text) return <View style={{ paddingHorizontal: 16 }}><Note>This file is empty.</Note></View>;
  return (
    <FlatList data={lines} keyExtractor={(_, i) => String(i)} initialNumToRender={60} {...at}
      style={{ flex: 1, borderTopWidth: 1, borderTopColor: c.line }} contentContainerStyle={{ paddingVertical: 8, paddingRight: 12 }}
      ListHeaderComponent={target ? <View style={{ paddingHorizontal: 16 }}><Note>{`A link to ${target}`}</Note></View> : undefined}
      renderItem={({ item, index }) => (
        <View style={{ flexDirection: "row", backgroundColor: index + 1 === line ? c.sel : undefined }}>
          <Txt mono size={12} lead={1.6} color={c.txd} accessibilityElementsHidden importantForAccessibility="no" style={{ width: wide + 12, textAlign: "right", paddingRight: 10 }}>{index + 1}</Txt>
          <Txt mono size={13} lead={1.5} color={c.tx} selectable style={{ flex: 1 }}>{shown(item) || " "}</Txt>
        </View>
      )} />
  );
}

function Changes({ from, to, head }: { from: string; to: string; head: string }) {
  const { c } = useLook(), diff = useMemo(() => diffLines(from, to), [from, to]);
  const look = { "+": [mix(c.ok, 0.16, c.canvas), "Added"], "-": [mix(c.err, 0.16, c.canvas), "Removed"], " ": [undefined, "Same"], "…": [undefined, "Lines left out"] } as const;
  return (
    <FlatList data={diff.rows} keyExtractor={(_, i) => String(i)} initialNumToRender={60} style={{ flex: 1, borderTopWidth: 1, borderTopColor: c.line }} contentContainerStyle={{ paddingBottom: 12 }}
      ListHeaderComponent={<View style={{ paddingHorizontal: 16, paddingVertical: 8 }}><Txt w="700" color={c.txb} accessibilityRole="header">{head}</Txt><Txt size={13} color={c.txm}>{diff.rows.length ? `${diff.added} added, ${diff.removed} removed` : "No line differs"}</Txt></View>}
      renderItem={({ item }) => (
        <View accessible accessibilityLabel={`${look[item.k][1]}: ${shown(item.text)}`} style={{ flexDirection: "row", paddingHorizontal: 16, backgroundColor: look[item.k][0] }}>
          <Txt mono size={13} lead={1.5} color={c.txm} style={{ width: 20 }}>{item.k === "-" ? "−" : item.k}</Txt>
          <Txt mono size={13} lead={1.5} color={item.k === " " ? c.txm : c.txb} style={{ flex: 1 }}>{shown(item.text)}</Txt>
        </View>
      )} />
  );
}

/** Whether an edit belongs to what the panel shows. */
export const editHere = (e: Edit, place: Place | null): boolean => !!place && samePlace(e.place, place);
