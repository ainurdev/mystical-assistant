/* One view over the whole screen, a step at a time: the view, a row, a link, the order of the rows,
   and the reviews before something is shared, kept or removed. Android back goes one step back.

   Keeping and removing change the desktop, so each has its own page that names the machine, the
   project and the view, and says what follows. The button there is the only one that writes, and
   what it does is decided by the book (shared/views/book.ts), which looks again first. */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { AppState, FlatList, Modal, ScrollView, View } from "react-native";
import { useHold } from "../chatLinks/holds";
import {
  CLOSED, PLAIN, createViewShare, cellText, hostOf, keptOn, kindName, readView, sameView, sayViewsProblem, sheetOf, show, sizeOf, turn,
  type Col, type DataEv, type DiffMode, type Format, type Kept, type Payload, type Review, type Row, type ShareAsk, type Shown, type Sort, type ViewsBook, type ViewsProblem,
} from "../../../shared/views/index.ts";
import { Button, PickRow, Tap, Txt, useLook } from "../sidebar";
import { BoardBody, Figures, TimelineBody } from "./Boards";
import { ChartBody } from "./ChartBody";
import { CodeBody } from "./CodeBody";
import { FlowPicture, FlowSteps } from "./FlowBody";
import { LARGE, Note, Page, Search, Segments, TAP } from "./parts";
import { SheetBody } from "./SheetBody";

export interface ViewsPlace {
  /** The app's own record of the desktop. `state: "removed"` closes what is open. */
  machine: { id: string; name: string; state?: string };
  chatId: string;
  /** The project's name, as the app shows it. */
  project: string;
  /** This phone may still read the chat. False closes what is open. */
  readable: boolean;
  /** The same, asked at the press, in case the last drawing is older than what the app knows. */
  still?: () => boolean;
  /** One for the app. Without it nothing can be kept. */
  book?: ViewsBook;
  /** Opens the system's share sheet with exactly this. */
  send: (p: Payload) => void;
  /** Opens a web address outside the app, after a person said so. */
  openLink: (url: string) => void;
  onOpenChat?: (chatId: string) => void;
}
/** What is open. `kept`: a kept view, with its file's id. */
export interface Opened { raw: unknown; kept: Kept | null }

type Step = { k: "view" } | { k: "sort" } | { k: "keep" } | { k: "remove" } | { k: "row"; row: Row } | { k: "link"; url: string };
type As = "drawing" | "steps" | "table" | "list";

export function ViewScreen({ open, place, onClose }: { open: Opened; place: ViewsPlace; onClose: () => void }) {
  useHold(true);
  const { still, scale } = useLook(), { machine, book } = place, read = useMemo(() => readView(open.raw), [open.raw]);
  const [trail, setTrail] = useState<Step[]>([{ k: "view" }]), at = trail.at(-1)!;
  const [sort, setSort] = useState<Sort | null>(null), [q, setQ] = useState(""), [format, setFormat] = useState<Format>("csv");
  const sheet = useMemo(() => (read.ev ? sheetOf(read.ev) : null), [read]), isSheet = read.ev?.view === "table";
  const [as, setAs] = useState<As>(!isSheet ? "drawing" : scale > LARGE ? "list" : "table"), asRows = as === "table" || as === "list";
  const none = useMemo(() => ({ sort: null, q: "" }), []);
  const ask = useMemo(() => (asRows ? { sort, q } : none), [asRows, sort, q, none]), shown = useMemo(() => sheet && show(sheet, ask), [sheet, ask]);

  const send = useRef(place.send);
  useEffect(() => { send.current = place.send; });
  const [share] = useState(() => createViewShare((p) => send.current(p))), pending = useSyncExternalStore(share.subscribe, share.get);
  const readable = place.readable && machine.state !== "removed";
  const asked = (f: Format): ShareAsk | null => (shown && read.ev ? { machine, readable, from: `${place.chatId}/${open.kept?.id ?? read.ev.ref}`, title: read.ev.title, shown, format: f } : null), now = asked(format);
  useEffect(() => { if (now) share.update(now); });
  useEffect(() => { const sub = AppState.addEventListener("change", (s) => { if (s !== "active") share.left(); }); return () => { sub.remove(); share.left(); }; }, [share]);

  const ok = () => place.still?.() !== false && AppState.currentState === "active";
  const to = (s: Step) => setTrail((t) => [...t, s]);
  const back = () => { if (pending.review) share.cancel(); else if (trail.length > 1) setTrail((t) => t.slice(0, -1)); else onClose(); };
  const title = read.ev ? read.ev.title : read.title;

  const page = () => {
    if (pending.review && now) return <ShareStep review={pending.review} format={format} onFormat={(f) => { const next = asked(f); setFormat(f); if (next) share.open(next); }} onCancel={share.cancel} onShare={() => { share.confirm({ ...now, readable: now.readable && ok() }); }} />;
    if (at.k === "row" && sheet) return <RowStep row={at.row} cols={sheet.columns} title={title} onBack={back} onLink={(url) => to({ k: "link", url })} />;
    if (at.k === "link") return <LinkStep url={at.url} onBack={back} onOpen={() => { if (ok()) place.openLink(at.url); back(); }} />;
    if (at.k === "sort" && sheet) return <SortStep cols={sheet.columns} sort={sort} onSort={setSort} onBack={back} />;
    if (at.k === "keep" && book) return <KeepStep raw={open.raw} title={title} place={place} book={book} onBack={back} />;
    if (at.k === "remove" && book && open.kept) return <RemoveStep kept={open.kept} title={title} place={place} book={book} onBack={back} onDone={onClose} />;
    if (!read.ev) return <Page title={title} back="Close" icon="x" onBack={onClose} foot={open.kept && book ? <Button label="Remove" onPress={() => to({ k: "remove" })} /> : undefined}><View style={{ padding: 16 }}><Note tone="care">{`This view can't be shown. ${read.why}`}</Note></View></Page>;
    if (!shown) return null;
    const from = open.kept?.from;
    return (
      <Page title={title} sub={[kindName(read.ev), sizeOf(read.ev), machine.name].join(", ")} back="Close" icon="x" onBack={onClose} foot={
        <>
          {from && place.onOpenChat && from.title !== null && from.id !== place.chatId && <Button label="Open its chat" onPress={() => { onClose(); place.onOpenChat!(from.id); }} />}
          {open.kept && book && <Button label="Remove" onPress={() => to({ k: "remove" })} />}
          {!open.kept && book && <Button label="Keep" onPress={() => to({ k: "keep" })} />}
          {shown.of > 0 && <Button label={read.ev.view === "diff" ? "Share comments" : "Share rows"} onPress={() => share.open(now!)} />}
        </>}>
        <Body ev={read.ev} short={read.short} shown={shown} as={as} onAs={setAs} q={q} onQ={setQ} onSort={(key) => setSort((s) => turn(s, key))} onSortStep={() => to({ k: "sort" })} closed={pending.closed && CLOSED[pending.closed]}
          mode={(book?.get(machine.id, place.chatId).diffMode) ?? "unified"} onRow={(row) => to({ k: "row", row })} onLink={(url) => to({ k: "link", url })} />
      </Page>
    );
  };
  return (
    <Modal visible animationType={still ? "none" : "slide"} onRequestClose={back} statusBarTranslucent navigationBarTranslucent>
      {page()}
    </Modal>
  );
}

function Body({ ev, short, shown, as, onAs, q, onQ, onSort, onSortStep, closed, mode: first, onRow, onLink }: {
  ev: DataEv; short: string[]; shown: Shown; as: As; onAs: (a: As) => void; q: string; onQ: (q: string) => void; onSort: (key: string) => void; onSortStep: () => void; closed: string | null; mode: DiffMode;
  onRow: (r: Row) => void; onLink: (url: string) => void;
}) {
  const { c } = useLook(), [picked, setMode] = useState<DiffMode | null>(null), mode = picked ?? first, rows = as === "table" || as === "list";
  const ways: readonly (readonly [As, string])[] | null = ev.view === "table" ? [["table", "Table"], ["list", "List"]] : ev.view === "chart" ? [["drawing", "Chart"], ["table", "Table"], ["list", "List"]] : ev.view === "diagram" && ev.kind === "flow" ? [["drawing", "Picture"], ["steps", "Steps"]] : null;
  const about = [ev.caption, ev.source && `Source: ${ev.source}`, ev.as_of && `As of ${ev.as_of}`].filter(Boolean) as string[];
  const words = about.length + short.length > 0 && <View style={{ gap: 3, paddingHorizontal: 14, paddingVertical: 8 }}>{short.map((s) => <Note key={s} tone="care">{s}</Note>)}{about.map((s) => <Txt key={s} size={13} lead={1.4} color={c.txm} lines={rows ? 2 : undefined}>{s}</Txt>)}</View>;
  const tools = (
    <View style={{ paddingHorizontal: 14, paddingTop: 10, gap: 8 }}>
      {closed && <Note say tone="care">{closed}</Note>}
      {ways && <Segments label="How to show it" on={as} of={ways} onPick={onAs} />}
      {ev.view === "diff" && ev.files.some((f) => f.old !== null) && <Segments label="How to show the change" on={mode} of={[["unified", "One column"], ["split", "Side by side"], ["code", "Old, then new"]]} onPick={setMode} />}
      {rows && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}><Search beside label="Search the rows" value={q} onChange={onQ} /><Button label="Sort" onPress={onSortStep} /></View>}
    </View>
  );
  const scroll = (body: ReactNode) => <ScrollView style={{ flex: 1 }}><View style={{ width: "100%", maxWidth: 760, alignSelf: "center" }}>{tools}{words}<View style={{ padding: 14 }}>{body}</View></View></ScrollView>;
  if (ev.view === "chart" && as === "drawing") return scroll(<ChartBody ev={ev} full />);
  if (ev.view === "stats") return scroll(<Figures ev={ev} />);
  if (ev.view === "diagram" && ev.kind === "timeline") return scroll(<TimelineBody ev={ev} />);
  return (
    <View style={{ flex: 1 }}>
      {tools}{words}
      {rows ? <SheetBody shown={shown} as={as === "list" ? "list" : "table"} onSort={onSort} onRow={onRow} />
        : ev.view === "kanban" ? <BoardBody ev={ev} onLink={onLink} /> : ev.view === "diff" ? <CodeBody ev={ev} mode={mode} />
          : ev.view === "diagram" && ev.kind === "flow" ? (as === "steps" ? <FlowSteps ev={ev} /> : <FlowPicture ev={ev} />) : null}
    </View>
  );
}

// ── Steps that only read ─────────────────────────────────────────────────────

function RowStep({ row, cols, title, onBack, onLink }: { row: Row; cols: Col[]; title: string; onBack: () => void; onLink: (url: string) => void }) {
  const { c } = useLook();
  return (
    <Page title={cellText(row[cols[0]!.key], cols[0]!) || "Row"} sub={title} back="Back to the rows" onBack={onBack}>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 16 }}>
        {cols.map((col) => {
          const v = row[col.key], text = cellText(v, col), box = { gap: 3, minHeight: TAP, justifyContent: "center", paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: c.line } as const;
          const words = <><Txt size={13} color={c.txm}>{col.label}</Txt><Txt selectable={col.type !== "link"} size={15.5} lead={1.4} color={!text ? c.txm : col.type === "link" ? c.info : c.txb}>{text || "Empty"}</Txt></>;
          return col.type === "link" && typeof v === "string" ? <Tap key={col.key} label={`${col.label}, link to ${text}`} hint="Shows the whole address" onPress={() => onLink(v)} style={box}>{words}</Tap> : <View key={col.key} accessible style={box}>{words}</View>;
        })}
      </ScrollView>
    </Page>
  );
}
function LinkStep({ url, onBack, onOpen }: { url: string; onBack: () => void; onOpen: () => void }) {
  const { c } = useLook();
  return (
    <Page title="Open this link?" back="Back" onBack={onBack} foot={<><Button label="Cancel" onPress={onBack} /><Button label="Open in the browser" primary onPress={onOpen} /></>}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
        <Note>This leaves the app. The site can see that this phone opened it.</Note>
        <View accessible style={{ gap: 3 }}><Txt size={13} color={c.txm}>Site</Txt><Txt size={18} w="700" color={c.txb}>{hostOf(url)}</Txt></View>
        <View accessible style={{ gap: 3 }}><Txt size={13} color={c.txm}>Whole address</Txt><Txt mono selectable size={13.5} lead={1.5} color={c.txh}>{url}</Txt></View>
        {!/^https:/i.test(url) && <Note tone="care">This address isn't encrypted. Others on the network can read along.</Note>}
      </ScrollView>
    </Page>
  );
}
function SortStep({ cols, sort, onSort, onBack }: { cols: Col[]; sort: Sort | null; onSort: (s: Sort | null) => void; onBack: () => void }) {
  return (
    <Page title="Sort the rows" back="Back to the rows" onBack={onBack} foot={<Button label="Done" primary onPress={onBack} />}>
      <ScrollView contentContainerStyle={{ padding: 14, gap: 12 }}>
        <Segments label="Direction" on={sort?.dir === -1 ? "down" : "up"} of={[["up", "Low to high"], ["down", "High to low"]]} onPick={(d) => onSort({ key: sort?.key ?? cols[0]!.key, dir: d === "up" ? 1 : -1 })} />
        <View accessibilityRole="radiogroup">
          <PickRow first label="As the agent had them" on={!sort} onPress={() => onSort(null)} />
          {cols.map((col) => <PickRow key={col.key} label={col.label} on={sort?.key === col.key} onPress={() => onSort({ key: col.key, dir: sort?.dir ?? 1 })} />)}
        </View>
      </ScrollView>
    </Page>
  );
}

// ── Sharing ──────────────────────────────────────────────────────────────────

/** The reviewed text itself, line by line, so there is no second version of it to trust. */
function ShareStep({ review, format, onFormat, onCancel, onShare }: { review: Review; format: Format; onFormat: (f: Format) => void; onCancel: () => void; onShare: () => void }) {
  const { c } = useLook(), text = useMemo(() => review.payload.text.split("\n"), [review]);
  return (
    <Page title="Check before you share" back="Cancel" icon="x" onBack={onCancel} foot={<><Button label="Cancel" onPress={onCancel} /><Button label="Share this text" primary onPress={onShare} /></>}>
      <FlatList data={text} keyExtractor={(_, i) => String(i)} contentContainerStyle={{ padding: 14 }} initialNumToRender={20}
        ListHeaderComponent={
          <View style={{ gap: 9, paddingBottom: 12 }}>
            <Txt size={15} w="700" color={c.txb}>{review.title}</Txt>
            <Note>{`From ${review.desktop}: ${review.scope}. The text below is all that is shared. The title isn't in it. Nothing has left this phone yet.`}</Note>
            <Segments label="Between columns" on={format} of={[["csv", "Commas"], ["tabs", "Tabs"]]} onPick={onFormat} />
            <Note tone="care">{PLAIN}</Note>
            {review.notes.map((s) => <Note key={s} tone="care">{s}</Note>)}
          </View>}
        renderItem={({ item, index }) => <Txt mono size={12.5} lead={1.5} color={index ? c.txh : c.txb} style={{ writingDirection: "ltr", paddingHorizontal: 10, paddingVertical: 3, backgroundColor: c.panel3, borderBottomWidth: 1, borderBottomColor: c.line }}>{item || " "}</Txt>} />
    </Page>
  );
}

// ── Steps that change the desktop ────────────────────────────────────────────

function useBook(book: ViewsBook, place: ViewsPlace) { return useSyncExternalStore(book.subscribe, () => book.get(place.machine.id, place.chatId)); }
function Facts({ rows }: { rows: [string, string][] }) {
  const { c } = useLook();
  return <>{rows.map(([k, v]) => <View key={k} accessible style={{ gap: 2 }}><Txt size={13} color={c.txm}>{k}</Txt><Txt size={16} w="600" color={c.txb}>{v}</Txt></View>)}</>;
}

function KeepStep({ raw, title, place, book, onBack }: { raw: unknown; title: string; place: ViewsPlace; book: ViewsBook; onBack: () => void }) {
  const { machine, chatId, project } = place, v = useBook(book, place), [done, setDone] = useState<string | null>(null), [problem, setProblem] = useState<ViewsProblem | null>(null);
  useEffect(() => { void book.refresh(machine.id, chatId); }, [book, machine.id, chatId]);
  const kept = useMemo(() => v.drawn?.find((d) => sameView(d.raw, raw))?.kept ?? null, [v.drawn, raw]), less = v.level !== null && v.level !== "admin";
  // After a reply that never came a person decides: looking again showed nothing, so this may make a second copy.
  const unsure = problem?.kind === "uncertain" || (problem?.kind === "not_done" && problem.why === "look"), ready = v.level === "admin" && v.fresh && !v.looking && !kept && !v.busy && done === null;
  const act = async (again: boolean) => {
    setProblem(null);
    const got = await book.keep(machine.id, chatId, raw, { again });
    if (got.ok) setDone(got.value.already ? `It was already kept in ${project}, so nothing was sent.` : `Kept in ${project} on ${machine.name}.`); else setProblem(got.problem);
  };
  return (
    <Page title="Keep this view" back="Back to the view" onBack={onBack} foot={<><Button label={done || kept ? "Back" : "Cancel"} onPress={onBack} />{!done && !kept && !less && <Button label={v.busy ? "Keeping…" : unsure ? "Keep again anyway" : `Keep on ${machine.name}`} primary disabled={!ready} onPress={() => void act(unsure)} />}</>}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14 }}>
        <Facts rows={[["View", title], ["Project", project], ["Desktop", machine.name]]} />
        <Note>{`${machine.name} saves it as a file in the project's .mystical/views folder. It stays as it is now, also when the chat goes on. Everybody with full access to ${machine.name} can see it.`}</Note>
        {less && <Note say tone="care">{sayViewsProblem({ kind: "access", message: "" }, machine.name)}</Note>}
        {!less && v.looking && !v.busy && <Note say>{`Asking ${machine.name} what is kept already…`}</Note>}
        {kept && !done && <Note say>{`It is already kept from this chat${keptOn(kept) ? `, since ${keptOn(kept)}` : ""}.`}</Note>}
        {done && <Note say>{done}</Note>}
        {(problem ?? (v.busy || v.looking ? null : v.problem)) && !done && <Note say tone="bad">{sayViewsProblem((problem ?? v.problem)!, machine.name)}</Note>}
        {!v.looking && !v.busy && !ready && !kept && !done && !less && <View style={{ alignItems: "flex-start" }}><Button label="Look again" onPress={() => { setProblem(null); void book.refresh(machine.id, chatId); }} /></View>}
      </ScrollView>
    </Page>
  );
}

function RemoveStep({ kept, title, place, book, onBack, onDone }: { kept: Kept; title: string; place: ViewsPlace; book: ViewsBook; onBack: () => void; onDone: () => void }) {
  // The one that was on screen when this page opened. A newer reading must not swap it under the button.
  const [reviewed] = useState(kept), { machine, chatId, project } = place, v = useBook(book, place), [problem, setProblem] = useState<ViewsProblem | null>(null);
  const act = async () => { setProblem(null); const got = await book.remove(machine.id, chatId, reviewed); if (got.ok) onDone(); else setProblem(got.problem); };
  return (
    <Page title="Remove this view?" back="Back to the view" onBack={onBack} foot={<><Button label="Cancel" onPress={onBack} /><Button label={v.busy ? "Removing…" : `Remove from ${machine.name}`} primary disabled={!!v.busy || (!!problem && problem.kind !== "uncertain" && problem.kind !== "unreachable")} onPress={() => void act()} /></>}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14 }}>
        <Facts rows={[["View", title], ["Project", project], ["Desktop", machine.name], ...(keptOn(reviewed.id) ? [["Kept", keptOn(reviewed.id)] as [string, string]] : [])]} />
        <Note tone="care">{`${machine.name} deletes its file for everybody. It can't be brought back. ${reviewed.from ? "The chat it was kept from isn't changed." : ""}`.trim()}</Note>
        {problem && <Note say tone="bad">{sayViewsProblem(problem, machine.name)}</Note>}
      </ScrollView>
    </Page>
  );
}
