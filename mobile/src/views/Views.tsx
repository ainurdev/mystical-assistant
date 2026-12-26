/* Where views stand: in a chat, one card each, and on the Views screen beside it. `ViewsHost` stands
   once round the transcript and holds the one full screen, because a list row that scrolls out of
   reach is thrown away, and what was open on it would go along. */
import { createContext, memo, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { AppState, FlatList, Linking, Share, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { clean, keptOn, kindName, readView, sayViewsProblem, sheetOf, show, sizeOf, type DataEv, type Drawn, type Kept, type Payload } from "../../../shared/views/index.ts";
import { Button, Icon, Tap, Txt, useLook } from "../sidebar";
import { BoardShort, Figures, TimelineBody } from "./Boards";
import { ChartBody } from "./ChartBody";
import { CodeShort } from "./CodeBody";
import { FlowShort } from "./FlowBody";
import { LARGE, Note, Search, Segments, TAP } from "./parts";
import { RowList, Table } from "./SheetBody";
import { ViewScreen, type Opened, type ViewsPlace } from "./ViewScreen";

const Ctx = createContext<((o: Opened) => void) | null>(null);
const sendText = (p: Payload): void => { void Share.share({ message: p.text }).catch(() => {}); };
const openOutside = (url: string): void => { void Linking.openURL(url).catch(() => {}); };

export type ViewsHostProps = Omit<ViewsPlace, "send" | "openLink"> & Partial<Pick<ViewsPlace, "send" | "openLink">>;
export function ViewsHost({ children, ...p }: ViewsHostProps & { children: ReactNode }) {
  const [open, setOpen] = useState<(Opened & { of: string }) | null>(null), of = JSON.stringify([p.machine.id, p.project, p.chatId]), may = p.readable && p.machine.state !== "removed";
  // Another desktop, project or chat, or no right to read it any more: what was open goes at once.
  if (open && (open.of !== of || !may)) setOpen(null);
  const show = useCallback((o: Opened) => setOpen({ ...o, of }), [of]);
  const place: ViewsPlace = { ...p, send: p.send ?? sendText, openLink: p.openLink ?? openOutside };
  return <Ctx.Provider value={show}>{children}{open && open.of === of && may && <ViewScreen open={open} place={place} onClose={() => setOpen(null)} />}</Ctx.Provider>;
}

/** A view in a chat: `event` is the `data` event as it came. */
export const ChatView = memo(function ChatView({ event }: { event: unknown }) {
  const { c, theme } = useLook(), openView = useContext(Ctx), read = useMemo(() => readView(event), [event]);
  const open = () => openView?.({ raw: event, kept: null }), box = { marginTop: 14, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel3, overflow: "hidden" } as const;
  if (!read.ev) return <View accessible style={[box, { padding: 12, gap: 3 }]}><Txt size={15} w="700" color={c.txb}>{read.title}</Txt><Note tone="care">{`This view can't be shown. ${read.why}`}</Note></View>;
  const ev = read.ev, sub = `${kindName(ev)}, ${sizeOf(ev)}`;
  return (
    <View style={box}>
      <Tap label={`${ev.title}. ${sub}`} hint="Opens it on the whole screen" onPress={open} style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: TAP, paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: c.line }}>
        <View style={{ flex: 1, gap: 1 }}><Txt size={15} w="700" color={c.txb} lines={3}>{ev.title}</Txt><Txt size={13} color={c.txm}>{sub}</Txt></View>
        <Txt size={13.5} w="600" color={c.acc}>Open</Txt><Icon name="chevron-right" size={18} color={c.acc} />
      </Tap>
      <Short ev={ev} onOpen={open} />
      {(!!ev.caption || read.short.length > 0) && <View style={{ gap: 3, paddingHorizontal: 12, paddingBottom: 11, paddingTop: ev.view === "table" ? 9 : 0 }}>{read.short.map((s) => <Note key={s} tone="care">{s}</Note>)}{!!ev.caption && <Txt size={13.5} lead={1.4} color={c.txm}>{ev.caption}</Txt>}</View>}
    </View>
  );
});
function Short({ ev, onOpen }: { ev: DataEv; onOpen: () => void }) {
  const { c, scale } = useLook(), shown = useMemo(() => (ev.view === "table" ? show(sheetOf(ev), { sort: null, q: "" }) : null), [ev]);
  if (shown) {
    const large = scale > LARGE, most = large ? 3 : 6, more = shown.rows.length - most;
    return (
      <View>
        {large ? <RowList shown={shown} rows={most} /> : <Table shown={shown} rows={most} />}
        {more > 0 && <Txt size={13} color={c.txm} style={{ paddingHorizontal: 12, paddingVertical: 8 }}>{`${more.toLocaleString("en-US")} more ${more === 1 ? "row" : "rows"} when you open it${Object.keys(shown.totals).length ? ". The totals are of all rows." : "."}`}</Txt>}
      </View>
    );
  }
  return (
    <View style={{ padding: 12 }}>
      {ev.view === "chart" ? <ChartBody ev={ev} /> : ev.view === "kanban" ? <BoardShort ev={ev} /> : ev.view === "stats" ? <Figures ev={ev} /> : ev.view === "diff" ? <CodeShort ev={ev} onOpen={onOpen} />
        : ev.view === "diagram" ? (ev.kind === "flow" ? <FlowShort ev={ev} /> : <TimelineBody ev={ev} most={5} />) : null}
    </View>
  );
}

// ── The Views screen ─────────────────────────────────────────────────────────

const KINDS: Record<string, string> = { table: "Sheets", chart: "Charts", kanban: "Boards", stats: "Figures", diagram: "Diagrams", diff: "Code" };
const kindOf = (raw: Record<string, unknown>): string => (typeof raw.view === "string" && Object.hasOwn(KINDS, raw.view) ? raw.view : "other");
const titleOf = (raw: Record<string, unknown>): string => clean(raw.title, 200) || "Untitled view";

export type ViewsDetailProps = Omit<ViewsHostProps, "readable" | "book"> & Required<Pick<ViewsHostProps, "book">>;
/** What this chat drew and what its project keeps. Needs full access. */
export function ViewsDetail(p: ViewsDetailProps) {
  const v = useSyncExternalStore(p.book.subscribe, () => p.book.get(p.machine.id, p.chatId));
  // The lists go when the right to read them goes, and what was opened from them with them.
  return <ViewsHost key={`${p.machine.id}/${p.chatId}`} {...p} readable={v.kept !== null && v.drawn !== null}><Lists {...p} /></ViewsHost>;
}

function Lists({ book, machine, chatId, project }: ViewsDetailProps) {
  const { c, theme } = useLook(), inset = useSafeAreaInsets(), openView = useContext(Ctx)!, v = useSyncExternalStore(book.subscribe, () => book.get(machine.id, chatId));
  const [which, setWhich] = useState<"kept" | "chat">("kept"), [q, setQ] = useState(""), [kind, setKind] = useState("");
  const look = useCallback(() => void book.refresh(machine.id, chatId), [book, machine.id, chatId]);
  useEffect(() => { look(); const sub = AppState.addEventListener("change", (s) => { if (s === "active") look(); }); return () => sub.remove(); }, [look]);
  const all = useMemo((): { key: string; title: string; kind: string; sub: string; open: Opened }[] => (which === "kept"
    ? (v.kept ?? []).map((k: Kept) => ({ key: k.id, title: titleOf(k.raw), kind: kindOf(k.raw), open: { raw: k.raw, kept: k },
      sub: [keptOn(k.id) && `Kept ${keptOn(k.id)}`, k.from?.id === chatId ? "from this chat" : k.from ? (k.from.title === null ? "its chat is gone" : `from “${clean(k.from.title, 120) || "Untitled"}”`) : ""].filter(Boolean).join(", ") }))
    : (v.drawn ?? []).map((d: Drawn) => ({ key: String(d.seq), title: titleOf(d.raw), kind: kindOf(d.raw), sub: d.kept ? "Kept" : "Not kept", open: { raw: d.raw, kept: null } }))), [which, v.kept, v.drawn, chatId]);
  const kinds = [...new Set(all.map((i) => i.kind))], on = kinds.includes(kind) ? kind : "", want = q.trim().toLocaleLowerCase();
  const items = all.filter((i) => (!on || i.kind === on) && (!want || i.title.toLocaleLowerCase().includes(want))), less = v.level === "run" || v.level === "work", known = v.kept !== null;
  const head = (
    <View style={{ gap: 10, paddingVertical: 14 }}>
      {less && <Note say>{sayViewsProblem({ kind: "access", message: "" }, machine.name)}</Note>}
      {v.problem && <View style={{ gap: 8, alignItems: "flex-start" }}><Note say tone="bad">{sayViewsProblem(v.problem, machine.name)}</Note>{known && <Note>What follows is the last this phone read.</Note>}<Button label="Look again" disabled={v.looking} onPress={look} /></View>}
      {!known && !less && !v.problem && <Note say>{`Asking ${machine.name}…`}</Note>}
      {known && (
        <>
          <Segments label="Which views" on={which} of={[["kept", `Kept in ${project}`], ["chat", "In this chat"]]} onPick={(w) => { setWhich(w); setKind(""); }} />
          {all.length > 5 && <Search label="Search by title" value={q} onChange={setQ} />}
          {kinds.length > 1 && (
            <View accessibilityRole="radiogroup" accessibilityLabel="Kind" style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {["", ...kinds].map((k) => <Tap key={k} role="radio" state={{ checked: on === k }} label={k ? KINDS[k] ?? "Other" : "All kinds"} onPress={() => setKind(k)}
                style={{ minHeight: TAP, justifyContent: "center", paddingHorizontal: 13, borderWidth: 1, borderColor: on === k ? c.acc : c.line2, borderRadius: theme.radius.m, backgroundColor: on === k ? c.sel : "transparent" }}><Txt size={14} w="600" color={on === k ? c.txb : c.txm}>{k ? KINDS[k] ?? "Other" : "All"}</Txt></Tap>)}
            </View>
          )}
          {!items.length && <Note>{all.length ? "No view fits that." : which === "kept" ? `${project} keeps no views on ${machine.name} yet. Open one in a chat and tap Keep.` : "This chat has drawn no views yet."}</Note>}
        </>
      )}
    </View>
  );
  return (
    <FlatList style={{ flex: 1 }} contentContainerStyle={{ width: "100%", maxWidth: 640, alignSelf: "center", paddingHorizontal: 14, paddingBottom: inset.bottom + 24 }} data={known ? items : []} keyExtractor={(i) => `${which}${i.key}`} ListHeaderComponent={head} keyboardShouldPersistTaps="handled"
      renderItem={({ item }) => (
        <Tap label={`${item.title}, ${KINDS[item.kind] ?? "Other"}, ${item.sub}`} hint="Opens it" onPress={() => openView(item.open)} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 56, paddingVertical: 9, borderTopWidth: 1, borderTopColor: c.line }}>
          <View style={{ flex: 1, gap: 2 }}><Txt size={15} w="600" color={c.txb} lines={3}>{item.title}</Txt><Txt size={13} color={c.txm}>{`${KINDS[item.kind] ?? "Other"}. ${item.sub}`}</Txt></View>
          <Icon name="chevron-right" size={18} />
        </Tap>
      )} />
  );
}
