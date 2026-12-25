/* The docs of a chat's project, for the shell's detail slot: where they come from, the shelves, the
   search and the comments, with a document or a question to an agent over the whole screen.

   It asks a desktop for nothing by itself: not when it appears, by the clock, or when the app comes back.
   Each visit starts with two presses, one that shows the place and one that says it is trusted; the book
   (shared/projectDocs/book.ts) holds it to that. What was typed outlives leaving the app, for the same place only. */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AppState, FlatList, Modal, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHold } from "../chatLinks/holds";
import {
  apartLine, askEffect, askTitle, desktopSteps, folderWrong, NOT_ASKED, oldLine, outdated, sayDocsProblem, search, sections, SHELVES, shelvesIn, trustLine, unwritten,
  type Ask, type Doc, type DocsBook, type DocsDesk, type DocsProblem, type DocsView, type Draft, type Shelf,
} from "../../../shared/projectDocs/index.ts";
import { Button, Icon, Tap, Txt, useLook } from "../sidebar";
import type { DrawView } from "./Markdown";
import { Outcomes } from "./Outcome";
import { Chips, Fact, Field, Note, Page, Quote, Steps } from "./parts";
import { Reader, type DocFileTarget, type Writing } from "./Reader";

export interface ProjectDocsProps {
  /** One for the app. */
  book: DocsBook;
  /** The app's own record of the desktop. `state: "removed"` puts everything away. */
  machine: { id: string; name: string; state?: string };
  chatId: string;
  /** What the app calls the chat. What the desktop calls it is in a source, and isn't shown. */
  chat: string;
  /** Said in place of its name where a person has to find it at the desktop. */
  spot?: string;
  /** This phone may still read this chat. */
  readable: boolean;
  /** Puts words in this chat's message box, and only into an empty one. Without it, asking for pages is explained and not offered. */
  draft?: Draft;
  /** After "placed": show the chat. */
  onDrafted?: () => void;
  /** Shows one exact file: the Files panel's `openFile`. */
  onFile?: (t: DocFileTarget) => void;
  /** Draws a live view's block. */
  drawView?: DrawView;
}
type Pick = Shelf | "all" | "notes";
type Row = { k: "label"; text: string; n: number } | { k: "doc"; doc: Doc; notes: number } | { k: "note"; id: string; text: string; quote: string };
const count = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

export function ProjectDocs(p: ProjectDocsProps) {
  const { book, machine, chatId } = p, may = p.readable && machine.state !== "removed", [desk, setDesk] = useState<DocsDesk | null>(null);
  useEffect(() => {
    if (!may) return;
    const d = book.open(machine.id, chatId);
    setDesk(d);
    return () => { d.close(); setDesk(null); };
  }, [book, machine.id, chatId, may]);
  if (!may) return <View style={{ padding: 16 }}><Note say>{`This phone can't read this chat on ${machine.name} now, so its docs are put away.`}</Note></View>;
  return desk ? <Docs key={`${machine.id}/${chatId}`} {...p} desk={desk} /> : null;
}

function Docs({ book, machine, chat, spot, desk, draft, onDrafted, onFile, drawView }: ProjectDocsProps & { desk: DocsDesk }) {
  const { c, theme, still } = useLook(), inset = useSafeAreaInsets(), v = useSyncExternalStore(desk.subscribe, desk.get), name = v.source?.desktop ?? machine.name;
  const [find, setFind] = useState(""), [pick, setPick] = useState<Pick>("all"), [drafts, setDrafts] = useState<Record<string, Writing>>({}), [asking, setAsking] = useState<"folder" | "steps" | null>(null), [said, setSaid] = useState<DocsProblem | null>(null);
  const back = useRef<() => void>(() => {}), onBack = useCallback((go: () => void) => { back.current = go; }, []);
  // What was written here goes with the place it is about.
  const place = v.agreed && v.source ? `${v.source.folder}\n${v.source.branch ?? ""}` : "", [had, setHad] = useState(place);
  if (place !== had && !(place === "" && v.away)) { setHad(place); if (had) { setDrafts({}); setAsking(null); setSaid(null); setFind(""); } }
  useEffect(() => {
    // Leaving ends the visit. Coming back starts nothing.
    const sub = AppState.addEventListener("change", (s) => { if (s === "background") book.suspend(); });
    return () => sub.remove();
  }, [book]);

  const docs = v.listed?.docs, wiki = v.listed?.wiki ?? null, shelves = useMemo(() => shelvesIn(docs ?? []), [docs]);
  const cur: Pick = pick === "notes" ? (v.comments.length ? pick : "all") : pick === "all" || shelves.some((s) => s.id === pick) ? pick : "all";
  const rows = useMemo((): Row[] => {
    if (!docs) return [];
    const notes = new Map<string, number>(), now = Date.now() / 1000;
    for (const m of v.comments) notes.set(m.doc, (notes.get(m.doc) ?? 0) + 1);
    const row = (doc: Doc): Row => ({ k: "doc", doc, notes: notes.get(doc.key) ?? 0 });
    if (find.trim()) return search(docs, find).map(row);
    if (cur === "notes") {
      const byDoc = new Map(docs.map((d) => [d.key, d]));
      return [...notes].flatMap(([key, n]): Row[] => { const doc = byDoc.get(key); return [doc ? { k: "doc", doc, notes: n } : { k: "label", text: `${key.replace(/^(path|page):/, "")}, not in the project now`, n }, ...v.comments.filter((m) => m.doc === key).map((m): Row => ({ k: "note", id: m.id, text: m.text, quote: m.quote }))]; });
    }
    return shelves.filter((s) => cur === "all" || s.id === cur).flatMap((s) => sections(docs, s.id, now).flatMap((x): Row[] => [{ k: "label", text: cur === "all" ? [s.label, x.label].filter(Boolean).join(", ") : x.label || s.label, n: x.docs.length }, ...x.docs.map(row)]));
  }, [docs, v.comments, find, cur, shelves]);

  const ask = async (a: Ask) => { const got = await desk.reviewAsk(a); setSaid(got.ok ? null : got.problem); if (got.ok) setAsking(null); };
  const source = v.source, busy = v.busy !== null, none = unwritten(wiki?.pages ?? []), old = outdated(wiki?.pages ?? []);
  const head = (
    <View style={{ gap: 13, paddingTop: 14, paddingBottom: 8 }}>
      {source && (
        <View style={{ gap: 9, padding: 13, borderWidth: 1, borderColor: source.apart ? c.warn : c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel3 }}>
          <View accessible style={{ gap: 3 }}>
            <Txt size={13} color={c.txm}>{`These docs come from ${source.desktop}`}</Txt>
            <Txt size={15.5} w="600" color={c.txb}>{`Main checkout, ${source.branch ? `on ${source.branch}` : "on no branch"}`}</Txt>
            <Txt mono size={12.5} lead={1.4} color={c.txm}>{source.folder}</Txt>
            <Txt size={13} lead={1.4} color={c.txm}>{`Project ${source.project}`}</Txt>
          </View>
          {source.apart && <Note tone="care">{apartLine(source, chat)}</Note>}
          {v.agreed ? <View style={{ alignItems: "flex-start" }}><Button label="Put these docs away" disabled={v.busy === "send"} onPress={desk.decline} /></View> : (
            <>
              <Note tone="care">{trustLine(source)}</Note>
              <Button label="I trust this project, read its docs" primary disabled={busy} onPress={() => void desk.agree(source)} />
              <Button label="Don't read them" onPress={desk.decline} />
            </>
          )}
        </View>
      )}
      {!source && !v.looking && (
        <View style={{ gap: 9, alignItems: "flex-start" }}>
          {v.away && <Note say>{`You left the app, so the docs were put away.${Object.keys(drafts).length ? " The comment you were writing is kept for the same folder." : ""}`}</Note>}
          {!v.problem && <Note>{NOT_ASKED}</Note>}
        </View>
      )}
      {v.problem && !v.open && <View style={{ gap: 9, alignItems: "flex-start" }}><Note say tone="bad">{sayDocsProblem(v.problem, name)}</Note>{docs && <Note>What follows is the last this phone read.</Note>}{v.agreed && <Button label="Look again" disabled={v.looking || busy} onPress={() => void desk.refresh()} />}{!docs && !source && <><Note>To read them at the desktop:</Note><Steps of={desktopSteps(name, chat, undefined, spot)} /></>}</View>}
      {!source && !v.looking && <Button label={`See where ${name} keeps them`} primary disabled={busy} onPress={() => void desk.find()} />}
      {!v.open && <Outcomes desk={desk} v={v} />}
      {said && !asking && !v.review && <Note say tone="bad">{sayDocsProblem(said, name)}</Note>}
      {!v.problem && v.looking && !docs && <Note say>{source ? "Looking through this project…" : `Asking ${name} where the docs are…`}</Note>}
      {docs && (
        <>
          <Field label="Find a document" line value={find} onChange={setFind} most={200} />
          {!find.trim() && docs.length > 0 && <Chips<Pick> label="Kinds of document" on={cur} onPick={setPick} of={[{ id: "all", label: "All", count: docs.length }, ...shelves, ...(v.comments.length ? [{ id: "notes" as const, label: "Comments", count: v.comments.length }] : [])]} />}
          <Note>{find.trim() ? (rows.length ? `${count(rows.length, "document")} on every shelf` : "No document matches.")
            : !docs.length ? "This project has no documents the desktop can find."
              : cur === "notes" ? `Kept on ${name}, never in Git.`
                : cur === "all" ? "Found documents haven't been checked against the code. Wiki pages were written by an agent."
                  : `${SHELVES.find((s) => s.id === cur)!.hint}.${cur !== "wiki" ? " Nobody has checked these against the code." : wiki?.hidden ? " Hidden in .mystical, never in Git." : ` In ${wiki?.folder}.`}`}</Note>
          {v.listed!.left > 0 && <Note tone="care">{`${count(v.listed!.left, "entry").replace("entrys", "entries")} couldn't be shown on a phone. The desktop lists them.`}</Note>}
          {(cur === "wiki" || !wiki) && !find.trim() && (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {draft && none.length > 0 && <Button label={`Write ${none.length === wiki!.pages.length ? "all" : "the other"} ${none.length}`} disabled={busy} onPress={() => void ask({ k: "write", ids: none.map((x) => x.id) })} />}
              {draft && old.length > 0 && <Button label={`Update ${old.length} out of date`} disabled={busy} onPress={() => void ask({ k: "update", ids: old.map((x) => x.id) })} />}
              <Button label={wiki ? "Redo contents" : "Generate docs"} disabled={busy} onPress={() => setAsking(draft ? "folder" : "steps")} />
            </View>
          )}
        </>
      )}
    </View>
  );

  const over = v.agreed && !!(v.open || asking || v.review?.k === "ask");
  useHold(over);
  return (
    <View style={{ flex: 1 }}>
      <FlatList style={{ flex: 1 }} data={rows} keyExtractor={(r, i) => (r.k === "doc" ? r.doc.key : r.k === "note" ? r.id : `${i} ${r.text}`)} keyboardShouldPersistTaps="handled"
        ListHeaderComponent={head} contentContainerStyle={{ width: "100%", maxWidth: 720, alignSelf: "center", paddingHorizontal: 14, paddingBottom: inset.bottom + 24 }}
        refreshing={v.looking && !!docs} onRefresh={v.agreed ? () => void desk.refresh() : undefined}
        renderItem={({ item: r }) => (r.k === "doc" ? <DocRow doc={r.doc} notes={r.notes} onPress={() => void desk.openDoc(r.doc.key)} onWrite={draft && !busy ? () => void ask({ k: "write", ids: [r.doc.page!.id] }) : undefined} />
          : r.k === "label" ? <View style={{ paddingTop: 16, paddingBottom: 5 }}><Txt size={13.5} w="700" color={c.txm} accessibilityRole="header">{`${r.text} (${r.n})`}</Txt></View>
            : <View accessible style={{ gap: 6, paddingVertical: 10, paddingLeft: 12 }}>{!!r.quote && <Quote lines={3}>{r.quote}</Quote>}<Txt size={15} lead={1.4}>{r.text}</Txt></View>)} />
      <Modal visible={over} animationType={still ? "none" : "slide"} statusBarTranslucent navigationBarTranslucent
        onRequestClose={() => { if (v.open) back.current(); else if (v.review) { if (!busy) desk.closeReview(); } else setAsking(null); }}>
        {v.open && source ? <Reader chat={chat} desk={desk} v={v} open={v.open} drafts={drafts} onDrafts={setDrafts} onBack={onBack} onClose={desk.closeDoc} drawView={drawView} onFile={onFile} />
          : v.review?.k === "ask" ? <AskReviewed chat={chat} v={v} desk={desk} draft={draft} onDrafted={onDrafted} />
            : asking === "folder" ? <WhereTo desktop={name} busy={busy} redo={!!wiki} at={wiki && !wiki.hidden ? wiki.folder : null} problem={said} onClose={() => { setAsking(null); setSaid(null); }} onGo={(folder) => void ask({ k: "contents", folder })} />
              : <Page title="Generate docs" back="Close" icon="x" onBack={() => setAsking(null)}><ScrollView contentContainerStyle={{ padding: 16, gap: 14 }}><Note>An agent reads the project and writes these pages, so this starts a turn in the chat. It is done at the desktop:</Note><Steps of={[...desktopSteps(name, chat, undefined, spot), "Press Generate, or Write beside a page."]} /></ScrollView></Page>}
      </Modal>
    </View>
  );
}

function DocRow({ doc: d, notes, onPress, onWrite }: { doc: Doc; notes: number; onPress: () => void; onWrite?: () => void }) {
  const { c } = useLook(), old = oldLine(d), waits = d.page !== null && !d.page.written, when = d.at ? new Date(d.at * 1000).toLocaleDateString() : "";
  const sub = [waits ? "not written yet" : when, notes ? count(notes, "comment") : ""].filter(Boolean).join(", ");
  return (
    <View style={{ borderTopWidth: 1, borderTopColor: c.line }}>
      <Tap label={[d.name, d.path, d.summary, sub, old].filter(Boolean).join(". ")} hint={waits ? undefined : "Opens it"} disabled={waits} onPress={onPress} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 60, paddingVertical: 10 }}>
        <View style={{ flex: 1, gap: 3 }}>
          <Txt size={15.5} w="600" color={waits ? c.txm : c.txb}>{d.name}</Txt>
          <Txt mono size={12} lead={1.35} color={c.txm}>{d.path}</Txt>
          {!!d.summary && <Txt size={14} lead={1.4} color={c.tx} lines={3}>{d.summary}</Txt>}
          {!!sub && <Txt size={13} color={c.txm}>{sub}</Txt>}
          {old && <Txt size={13} color={c.warn}>{old}</Txt>}
        </View>
        {!waits && <Icon name="chevron-right" size={18} />}
      </Tap>
      {waits && onWrite && <View style={{ alignItems: "flex-start", paddingBottom: 10 }}><Button label={`Ask to write “${d.name}”`} onPress={onWrite} /></View>}
    </View>
  );
}

function WhereTo({ desktop, busy, redo, at, problem, onClose, onGo }: { desktop: string; busy: boolean; redo: boolean; at: string | null; problem: DocsProblem | null; onClose: () => void; onGo: (folder: string | null) => void }) {
  const [hidden, setHidden] = useState(at === null), [folder, setFolder] = useState(at ?? "docs/wiki"), wrong = hidden ? null : folderWrong(folder.trim());
  return (
    <Page title={redo ? "Redo the contents" : "Generate docs"} back="Close" icon="x" onBack={onClose} foot={<Button label={busy ? "Reading…" : "Review the words"} primary disabled={busy || !!wrong} onPress={() => onGo(hidden ? null : folder.trim())} />}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 14 }}>
        {problem && <Note say tone="bad">{sayDocsProblem(problem, desktop)}</Note>}
        <Note>An agent reads the project and proposes a table of contents. You look it over, then have it write the pages. Where should they live?</Note>
        <Chips label="Where the pages live" on={hidden ? "hidden" : "project"} onPick={(k) => setHidden(k === "hidden")} of={PLACES} />
        <Note>{hidden ? "Only you and your agents see them, and they never go to Git." : "Plain Markdown in a folder of the main checkout, for you to commit and share."}</Note>
        {!hidden && <Field label="Folder" line value={folder} onChange={setFolder} most={200} />}
        {!!wrong && <Note tone="bad">{wrong}</Note>}
      </ScrollView>
    </Page>
  );
}
const PLACES = [{ id: "hidden", label: "Hidden, in .mystical" }, { id: "project", label: "In the project" }] as const;

function AskReviewed({ v, chat, desk, draft, onDrafted }: { v: DocsView; chat: string; desk: DocsDesk; draft?: Draft; onDrafted?: () => void }) {
  const r = v.review, [said, setSaid] = useState<DocsProblem | null>(null);
  if (r?.k !== "ask") return null;
  const busy = v.busy !== null, go = async () => { const got = await desk.confirm(r, draft); setSaid(got.ok ? null : got.problem); if (got.ok) onDrafted?.(); };
  return (
    <Page title={askTitle(r)} sub={r.source.desktop} back="Back, change nothing" onBack={() => { if (!busy) desk.closeReview(); }} foot={<>
      <Button label="Not now" disabled={busy} onPress={desk.closeReview} /><Button label={busy ? "Reading…" : "Put it in the message box"} primary disabled={busy} onPress={() => void go()} /></>}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 15 }}>
        {said && <Note say tone="bad">{sayDocsProblem(said, r.source.desktop)}</Note>}
        <Fact name="Chat" value={chat} />
        <Fact name="Agent and mode" value={`${r.agent || "Not known"}, ${r.mode ?? "mode not known"}`} />
        {r.free !== "no" && <Note tone="care">{r.free === "yes" ? "In this mode the agent runs commands without asking. The message box is where you can change it first." : "It isn't known whether the agent asks before it runs commands. Look at the mode by the message box first."}</Note>}
        <Fact name="Files are written to" value={`${r.source.folder}/${r.into}`} mono />
        {askEffect(r, chat).map((s) => <Note key={s}>{s}</Note>)}
        <Txt size={13}>The exact words</Txt>
        <Quote>{r.text}</Quote>
      </ScrollView>
    </Page>
  );
}
