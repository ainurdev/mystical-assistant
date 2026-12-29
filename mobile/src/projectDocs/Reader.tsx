/* One document over the whole screen, and what is done with it a step at a time: its sections, its
   comments, a link's address, a comment being written, and the review before anything leaves.
   The document stays where it was read under each step. Android back goes one step back. */
import { useEffect, useMemo, useRef, useState } from "react";
import { FlatList, ScrollView, StyleSheet, View } from "react-native";
import {
  changeEffect, changeTitle, COMMENT_MAX, CUT, linkOf, oldLine, placesOf, sayDocsProblem, sayLink, sourceLine, textOf, UNCHECKED, wordsOf,
  type Block, type DocComment, type DocsDesk, type DocsProblem, type DocsView, type LinkTo, type OpenDoc,
} from "../../../shared/projectDocs/index.ts";
import { Button, Icon, Tap, Txt, useLook } from "../sidebar";
import { BlockView, type DrawView } from "./Markdown";
import { Fact, Field, LARGE, Note, Page, Quote, TAP } from "./parts";
import { Outcomes } from "./Outcome";

/** One file for the Files panel (shared/files' FileTarget): the main checkout the document is from. */
export interface DocFileTarget { place: { nodeId: string; project: string; path: string; branch: string | null; main: boolean }; path: string }
export interface Writing { quote: string; text: string; was?: DocComment }
type Step = { k: "sections" } | { k: "comments"; block: number | null } | { k: "write" } | { k: "link"; to: Extract<LinkTo, { k: "file" | "outside" | "none" }>; name: string };

export function Reader({ chat, desk, v, open, drafts, onDrafts, onBack, onClose, drawView, onFile }: {
  chat: string;
  desk: DocsDesk; v: DocsView; open: OpenDoc; drafts: Record<string, Writing>; onDrafts: (d: Record<string, Writing>) => void;
  /** Where the shown step registers its way back, for Android. */
  onBack: (go: () => void) => void; onClose: () => void; drawView?: DrawView; onFile?: (t: DocFileTarget) => void;
}) {
  const { c, still, scale } = useLook(), { doc, blocks } = open, source = v.source!, name = source.desktop;
  const [step, setStep] = useState<Step | null>(null), [picking, setPicking] = useState(false), [said, setSaid] = useState<DocsProblem | null>(null), [twice, setTwice] = useState(false);
  const list = useRef<FlatList<Block>>(null), tries = useRef(0), wanted = useRef("");
  const draft = drafts[doc.key], put = (d: Writing | null) => { const { [doc.key]: _, ...rest } = drafts; onDrafts(d ? { ...rest, [doc.key]: d } : rest); };
  const mine = useMemo(() => v.comments.filter((x) => x.doc === doc.key), [v.comments, doc.key]);
  /** Where each comment stands now: a block, nowhere, or in more than one place. */
  const spots = useMemo(() => new Map(mine.map((m) => [m.id, m.quote ? placesOf(open.passages, m.quote) : null])), [mine, open.passages]);
  const at = useMemo(() => { const n = new Map<number, number>(); for (const s of spots.values()) if (s?.length === 1) n.set(s[0]!, (n.get(s[0]!) ?? 0) + 1); return n; }, [spots]);
  const go = (index: number) => { setStep(null); tries.current = 0; list.current?.scrollToIndex({ index, animated: !still, viewPosition: 0 }); };

  // A link into a section of a document that was still on its way.
  useEffect(() => {
    if (!wanted.current || open.text === null) return;
    const index = blocks.findIndex((b) => b.k === "h" && b.slug === wanted.current);
    wanted.current = "";
    if (index > 0) { tries.current = 0; list.current?.scrollToIndex({ index, animated: false }); } else list.current?.scrollToOffset({ offset: 0, animated: false });
  }, [open.text, blocks]);

  const back = () => {
    setSaid(null); setTwice(false);
    if (v.busy === "send") return;                  // what is on its way can't be taken back by leaving
    if (v.review || v.busy === "review") return desk.closeReview();
    if (step) setStep(null); else if (picking) setPicking(false); else onClose();
  };
  const latest = useRef(back);
  useEffect(() => { latest.current = back; });
  useEffect(() => onBack(() => latest.current()), [onBack]);

  const follow = (to: string) => {
    const l = linkOf(to, doc, v.listed?.docs ?? [], blocks);
    if (l.k === "section") go(l.block); else if (l.k === "doc") { wanted.current = l.section || " "; setPicking(false); void desk.openDoc(l.doc.key); } else setStep({ k: "link", to: l, name: to });
  };
  const pick = (n: number) => {
    const quote = desk.quote(n);
    if (quote === null) return setTwice(true);
    setTwice(false); setPicking(false);
    put({ text: draft && !draft.was ? draft.text : "", quote });
    setStep({ k: "write" });
  };
  const problem = said && <Note say tone="bad">{sayDocsProblem(said, name)}</Note>;
  // With large text these would leave little of the page, so they go with it instead.
  const ways = open.text !== null && <>
    {blocks.some((b) => b.k === "h") && <Button label="Sections" onPress={() => setStep({ k: "sections" })} />}
    <Button label={mine.length ? `Comments (${mine.length})` : "Comments"} onPress={() => setStep({ k: "comments", block: null })} />
  </>;
  const old = oldLine(doc), opening = open.text === null && !v.problem;

  const head = (
    <View style={{ gap: 9, paddingBottom: 6 }}>
      <Txt mono size={12.5} lead={1.4} color={c.txm}>{doc.path}</Txt>
      {source.apart && <Note tone="care">{`From the main checkout, not from the worktree of “${chat}”.`}</Note>}
      {!doc.page && <Note>{UNCHECKED}</Note>}
      {old && <Note tone="care">{old}</Note>}
      {open.changed && <Note say tone="care">It changed on the desktop while you had it open. This is how it reads now.</Note>}
      {open.cut && <Note tone="care">{CUT}</Note>}
      {scale > LARGE && !picking && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{ways}</View>}
      {v.problem && <View style={{ gap: 8, alignItems: "flex-start" }}><Note say tone="bad">{sayDocsProblem(v.problem, name)}</Note>{open.text !== null && <Note>What follows is the last this phone read.</Note>}<Button label="Look again" disabled={v.looking || v.busy !== null} onPress={() => void desk.refresh()} /></View>}
      {opening && <Note say>{`Asking ${name}…`}</Note>}
      {open.text !== null && !blocks.length && <Note>This document is empty.</Note>}
    </View>
  );
  // Above the text and not in it: a person who scrolled far down has to see these too.
  const pinned = (v.outcome || picking) && (
    <ScrollView style={{ flexGrow: 0, maxHeight: "45%", borderBottomWidth: 1, borderBottomColor: c.line }} contentContainerStyle={{ paddingHorizontal: 14, paddingVertical: 10, gap: 9 }}>
      <Outcomes desk={desk} v={v} />
      {picking && <Note say>Tap the part your comment is about, or use the button below for the whole document.</Note>}
      {twice && <Note say tone="bad">The same words stand somewhere else in this document too, and the desktop only keeps the words. Pick a part near it, or comment on the whole document.</Note>}
    </ScrollView>
  );
  const hidden = step !== null || v.review !== null;

  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1 }} accessibilityElementsHidden={hidden} importantForAccessibility={hidden ? "no-hide-descendants" : "auto"}>
        <Page title={doc.name} sub={sourceLine(source)} back={picking ? "Stop choosing" : "Close the document"} icon="x" onBack={back} foot={open.text !== null && (picking
          ? <Button label="The whole document" onPress={() => { setPicking(false); put({ text: draft && !draft.was ? draft.text : "", quote: "" }); setStep({ k: "write" }); }} />
          : <>
            {scale <= LARGE && ways}
            <Button label={draft ? "Go on with your comment" : "Comment"} primary disabled={v.outcome?.k === "unsure"} onPress={() => (draft ? setStep({ k: "write" }) : setPicking(true))} />
          </>)}>
          {pinned}
          <FlatList ref={list} data={blocks as Block[]} keyExtractor={(_, i) => String(i)} ListHeaderComponent={head} initialNumToRender={14} windowSize={9} style={{ flex: 1 }}
            contentContainerStyle={{ width: "100%", maxWidth: 720, alignSelf: "center", paddingHorizontal: 16, paddingTop: 14, paddingBottom: 28 }}
            onScrollToIndexFailed={(f) => {       // rows have no fixed height: get near, let them be measured, try again
              if (++tries.current > 8) return;
              list.current?.scrollToOffset({ offset: f.averageItemLength * f.index, animated: false });
              setTimeout(() => list.current?.scrollToIndex({ index: f.index, animated: false }), 60);
            }}
            renderItem={({ item: b, index }) => {
              const n = at.get(index) ?? 0;
              if (picking && wordsOf(b)) {
                return (
                  <Tap label={`Comment on: ${wordsOf(b).slice(0, 200)}`} onPress={() => pick(index)} style={{ minHeight: TAP, marginBottom: 9, padding: 9, justifyContent: "center", borderWidth: 1, borderStyle: "dashed", borderColor: c.line2, borderRadius: 8 }}>
                    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"><BlockView block={b} /></View>
                  </Tap>
                );
              }
              return (
                <View style={{ paddingBottom: 10 }}>
                  <BlockView block={b} onLink={follow} drawView={drawView} />
                  {n > 0 && (
                    <Tap label={`${n} ${n === 1 ? "comment" : "comments"} on this part`} onPress={() => setStep({ k: "comments", block: index })} style={{ alignSelf: "flex-start", minHeight: TAP, justifyContent: "center" }}>
                      <Txt size={13.5} w="600" color={c.acc}>{`${n} ${n === 1 ? "comment" : "comments"}`}</Txt>
                    </Tap>
                  )}
                </View>
              );
            }} />
        </Page>
      </View>
      {hidden && <View accessibilityViewIsModal style={StyleSheet.absoluteFill}>{over()}</View>}
    </View>
  );

  function over() {
    if (v.review?.k === "change") {
      const r = v.review, { change } = r, send = v.busy === "send";
      const sure = async () => { const got = await desk.confirm(r); if (got.ok) { if (change.k !== "drop") put(null); setSaid(null); setStep(null); } else setSaid(got.problem); };
      return (
        <Page title={changeTitle(change)} sub={sourceLine(source)} back="Back, change nothing" onBack={back} foot={<>
          <Button label="Not now" disabled={send} onPress={back} />
          <Button label={send ? "Asking…" : change.k === "drop" ? "Remove it" : "Save it"} primary disabled={v.busy !== null} onPress={() => void sure()} /></>}>
          <ScrollView contentContainerStyle={{ padding: 16, gap: 15 }}>
            <Fact name="Document" value={doc.name} /><Fact name="File" value={doc.path} mono />
            {change.k === "add" ? <Txt size={13} color={c.txm}>{change.quote ? "On this passage" : "On the whole document"}</Txt> : <Txt size={13} color={c.txm}>{change.was.quote ? "It is on this passage" : "It is on the whole document"}</Txt>}
            {!!(change.k === "add" ? change.quote : change.was.quote) && <Quote>{change.k === "add" ? change.quote : change.was.quote}</Quote>}
            {change.k === "edit" && <Fact name="It says now" value={change.was.text} />}
            <Fact name={change.k === "drop" ? "The comment" : change.k === "edit" ? "It will say" : "Your comment"} value={change.k === "drop" ? change.was.text : change.text} />
            <Note>{changeEffect(change, source)}</Note>
          </ScrollView>
        </Page>
      );
    }
    if (step?.k === "sections") {
      return (
        <Page title="Sections" sub={doc.name} back="Back to the document" onBack={back}>
          <FlatList data={blocks.flatMap((b, i) => (b.k === "h" ? [{ b, i }] : []))} keyExtractor={(x) => String(x.i)} contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 24 }}
            renderItem={({ item: { b, i } }) => <Tap label={`${textOf(b.spans)}, level ${b.level}`} hint="Goes there" onPress={() => go(i)} style={{ minHeight: TAP, justifyContent: "center", paddingVertical: 8, paddingLeft: (b.level - 1) * 14, borderBottomWidth: 1, borderBottomColor: c.line }}><Txt size={15} w={b.level < 3 ? "600" : "400"} color={c.txb}>{textOf(b.spans) || "Without a name"}</Txt></Tap>} />
        </Page>
      );
    }
    if (step?.k === "link") {
      const { to } = step;
      return (
        <Page title="Where this link leads" sub={doc.name} back="Back to the document" onBack={back} foot={to.k === "file" && onFile
          ? <Button label="Show in Files" onPress={() => { onClose(); onFile({ place: { nodeId: source.nodeId, project: source.project, path: source.folder, branch: source.branch, main: true }, path: to.path }); }} /> : undefined}>
          <ScrollView contentContainerStyle={{ padding: 16, gap: 14 }}>
            <Txt selectable mono size={14} lead={1.5} color={c.txb}>{to.k === "outside" ? to.address : to.k === "file" ? to.path : step.name}</Txt>
            <Note>{sayLink(to)}</Note>
          </ScrollView>
        </Page>
      );
    }
    if (step?.k === "write" && draft) {
      const review = async () => { const got = await desk.review(draft.was ? { k: "edit", doc, was: draft.was, text: draft.text } : { k: "add", doc, text: draft.text, quote: draft.quote }); setSaid(got.ok ? null : got.problem); };
      return (
        <Page title={draft.was ? "Change the comment" : "New comment"} sub={doc.name} back="Back, keep the draft" onBack={back} foot={<>
          <Button label="Discard" disabled={v.busy !== null} onPress={() => { put(null); setSaid(null); setStep(null); }} />
          <Button label={v.busy === "review" ? "Reading…" : "Review"} primary disabled={v.busy !== null || !draft.text.trim()} onPress={() => void review()} /></>}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 14 }}>
            {problem}
            {draft.quote ? <Quote lines={8}>{draft.quote}</Quote> : <Note>On the whole document.</Note>}
            <Field label="Your comment" value={draft.text} onChange={(text) => put({ ...draft, text })} most={COMMENT_MAX} focus />
            <Note>{`Everybody who uses this project's docs on ${name} sees it. No agent does until somebody sends it.`}</Note>
          </ScrollView>
        </Page>
      );
    }
    const some = step?.k === "comments" && step.block !== null ? mine.filter((m) => { const s = spots.get(m.id); return s?.length === 1 && s[0] === step.block; }) : mine;
    return (
      <Page title={step?.k === "comments" && step.block !== null ? "Comments on this part" : "Comments"} sub={doc.name} back="Back to the document" onBack={back}>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 16 }}>
          {problem}
          {!some.length && <Note>There are no comments on this document.</Note>}
          {some.map((m) => {
            const s = spots.get(m.id), busy = v.busy !== null || v.outcome?.k === "unsure";
            return (
              <View key={m.id} style={{ gap: 8, paddingBottom: 14, borderBottomWidth: 1, borderBottomColor: c.line }}>
                {m.quote ? <Quote lines={6}>{m.quote}</Quote> : <Note>On the whole document.</Note>}
                {s && s.length !== 1 && <Note tone="care">{s.length ? "These words stand in more than one place here, so it can't be told which was meant." : "These words aren't in the document as it is now. It changed after the comment was made."}</Note>}
                <Txt selectable size={15.5} lead={1.45} color={c.txb}>{m.text}</Txt>
                <Txt size={13} color={c.txm}>{[m.at ? new Date(m.at * 1000).toLocaleString() : "", m.edited ? "changed since" : "", m.sentTo.length ? `sent to ${m.sentTo.join(", ")}` : ""].filter(Boolean).join(", ")}</Txt>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  {s?.length === 1 && <Button label="Show it" onPress={() => go(s[0]!)} />}
                  <Button label="Change" disabled={busy} onPress={() => { put({ quote: m.quote, text: m.text, was: m }); setStep({ k: "write" }); }} />
                  <Button label="Remove" disabled={busy} onPress={() => void desk.review({ k: "drop", doc, was: m }).then((got) => setSaid(got.ok ? null : got.problem))} />
                </View>
              </View>
            );
          })}
          <View style={{ flexDirection: "row", gap: 9, alignItems: "flex-start" }}><Icon name="lock" size={17} /><View style={{ flex: 1 }}><Note>{`Kept on ${name}, never in Git. Sending one to a teammate is done at the desktop.`}</Note></View></View>
        </ScrollView>
      </Page>
    );
  }
}
