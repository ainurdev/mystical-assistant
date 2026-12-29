/* Where boards stand: a card in the chat that made one, the project's list, and a Butler's task.
   `BoardsHost` stands once round them and holds the one full screen, because a list row that scrolls
   out of reach is thrown away, and what was open on it would go along. */
import { createContext, memo, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { AppState, FlatList, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { desktopSteps, readDesignEvent, readTaskDesigns, sayBoardProblem, type ListedBoard, type TaskDesign } from "../../../shared/designBoards/index.ts";
import { Button, Icon, Tap, Txt, useLook } from "../sidebar";
import { BoardScreen, type BoardPlace, type OpenBoard } from "./BoardScreen";
import { Note, Steps, TAP } from "./parts";

const Ctx = createContext<{ open: (o: OpenBoard) => void; place: BoardPlace } | null>(null);
function useHost() { const h = useContext(Ctx); if (!h) throw new Error("Boards need a <BoardsHost>"); return h; }

/** `readable`: this phone may still read what stands under it. False closes what is open. */
export function BoardsHost({ children, readable, machine, book, head, onDesktop, onBrowser, onOpenChat }: BoardPlace & { readable: boolean; children: ReactNode }) {
  const [open, setOpen] = useState<(OpenBoard & { of: string }) | null>(null), may = readable && machine.state !== "removed";
  // Another desktop, or no right to read it any more: what was open goes at once.
  if (open && (open.of !== machine.id || !may)) setOpen(null);
  const { id, name, state } = machine;
  const place = useMemo((): BoardPlace => ({ machine: { id, name, state }, book, head, onDesktop, onBrowser, onOpenChat: onOpenChat && ((c) => { setOpen(null); onOpenChat(c); }) }), [id, name, state, book, head, onDesktop, onBrowser, onOpenChat]);
  const show = useCallback((o: OpenBoard) => setOpen({ ...o, of: id }), [id]), host = useMemo(() => ({ open: show, place }), [show, place]);
  return <Ctx.Provider value={host}>{children}{open && open.of === id && may && <BoardScreen key={`${id}/${open.chatId}/${open.board}`} open={open} place={place} onClose={() => setOpen(null)} />}</Ctx.Provider>;
}

function Card({ title, sub, onPress, hint = "Opens it on the whole screen" }: { title: string; sub: string; onPress: () => void; hint?: string }) {
  const { c, theme } = useLook();
  return (
    <Tap label={`Design: ${title}. ${sub}`} hint={hint} onPress={onPress} style={{ marginTop: 14, flexDirection: "row", alignItems: "center", gap: 10, minHeight: 56, paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel3 }}>
      <Icon name="layout-grid" size={20} color={c.acc} />
      <View style={{ flex: 1, gap: 2 }}><Txt size={15} w="700" color={c.txb} lines={3}>{title}</Txt><Txt size={13} color={c.txm}>{sub}</Txt></View>
      <Txt size={13.5} w="600" color={c.acc}>Open</Txt>
    </Tap>
  );
}

/** A `design` event in a chat, as it came. */
export const DesignCard = memo(function DesignCard({ event, chatId, chat, spot }: { event: unknown; chatId: string; chat: string; spot?: string }) {
  const { open, place } = useHost(), { c, theme } = useLook(), e = useMemo(() => readDesignEvent(event), [event]);
  if (!e) return <View style={{ marginTop: 14 }}><Note tone="care">A design this app can't read. Look at it on the desktop.</Note></View>;
  if (!e.browser) return <Card title={e.title} sub={e.pages.length ? e.pages.join(", ") : e.live ? "At an address" : "Design board"} onPress={() => open({ chatId, chat, spot, board: e.board, title: e.title })} />;
  return (
    <View style={{ marginTop: 14, gap: 8, padding: 12, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.m }}>
      <Txt size={15} w="700" color={c.txb}>{e.title}</Txt>
      <Note>{`This is the chat's own browser on ${place.machine.name}. It stays there, with what it is signed in to.`}</Note>
      <Steps of={desktopSteps(place.machine.name, chat, e.title, undefined, spot)} />
      {place.onBrowser && <View style={{ alignItems: "flex-start" }}><Button label="The browser's tabs now" onPress={() => place.onBrowser!(chatId)} /></View>}
      {place.onDesktop && <View style={{ alignItems: "flex-start" }}><Button label="Hand over to the desktop" onPress={() => place.onDesktop!({ kind: "browser", nodeId: place.machine.id, chatId, board: e.board, page: null })} /></View>}
    </View>
  );
});

/**
 * The designs of a Butler's task: `designs` as the task came. Feedback goes to the chat that did the
 * work. `chatTitle` names that chat, for the review and the steps.
 */
export function TaskDesigns({ designs, chatTitle }: { designs: unknown; chatTitle: (chatId: string) => string | null }) {
  const { open, place } = useHost(), rows = useMemo(() => readTaskDesigns(designs), [designs]);
  const titleOf = (d: TaskDesign) => chatTitle(d.chat) ?? "the task's chat";
  return (
    <View>
      {rows.map((d) => (d.away === null
        ? <Card key={`${d.chat}/${d.board}`} title={d.title} sub={`${d.pages} ${d.pages === 1 ? "page" : "pages"}, in “${titleOf(d)}”`} onPress={() => open({ chatId: d.chat, chat: titleOf(d), board: d.board, title: d.title })} />
        // The desktop doesn't pass a phone on to a machine behind it (403 "not through another node").
        : <View key={`${d.chat}/${d.board}`} accessible style={{ marginTop: 14, gap: 3 }}><Txt size={15} w="700">{d.title}</Txt><Note>{`It is on ${d.away}, which ${place.machine.name} can't pass on to a phone. Open it on ${place.machine.name}, or pair this phone with ${d.away}.`}</Note></View>))}
    </View>
  );
}

/** The boards of a chat's project. Needs full access and Experimental on. `makerName`: what to call another chat that made one, whose title came with the list. Null: it isn't known whether that may be shown. */
export function ProjectBoards({ chatId, chat, spot, project, makerName }: { chatId: string; chat: string; spot?: string; project: string; makerName: (chatId: string, title: string) => string | null }) {
  const { open, place: { book, machine } } = useHost(), { c } = useLook(), inset = useSafeAreaInsets(), v = useSyncExternalStore(book.subscribe, () => book.list(machine.id, chatId));
  const look = useCallback(() => void book.refresh(machine.id, chatId), [book, machine.id, chatId]);
  useEffect(() => { look(); const sub = AppState.addEventListener("change", (s) => { if (s === "active") look(); }); return () => sub.remove(); }, [look]);
  const from = (b: ListedBoard) => {
    if (!b.maker || b.maker === chatId) return b.maker ? "made in this chat" : "";
    const name = b.makerTitle === null ? null : makerName(b.maker, b.makerTitle);
    return b.makerTitle === null ? "its chat is gone" : name === null ? "made in another chat" : `made in “${name || "Untitled"}”`;
  };
  const sub = (b: ListedBoard) => [`${b.pages.length} ${b.pages.length === 1 ? "page" : "pages"}`, b.open ? `${b.open} not marked as sent` : "", from(b)].filter(Boolean).join(", ");
  const head = (
    <View style={{ gap: 10, paddingVertical: 14 }}>
      {v.problem && <View style={{ gap: 8, alignItems: "flex-start" }}><Note say tone="bad">{sayBoardProblem(v.problem, machine.name)}</Note>{v.boards && <Note>What follows is the last this phone read.</Note>}<Button label="Look again" disabled={v.looking} onPress={look} /></View>}
      {!v.boards && !v.problem && <Note say>{`Asking ${machine.name}…`}</Note>}
      {v.boards && <Note>{v.boards.length ? `Every chat of ${project} shares these boards. Feedback you send from here goes to “${chat}”.` : `${project} has no design boards on ${machine.name} yet. Ask in a chat to be shown a design.`}</Note>}
    </View>
  );
  return (
    <FlatList style={{ flex: 1 }} contentContainerStyle={{ width: "100%", maxWidth: 640, alignSelf: "center", paddingHorizontal: 14, paddingBottom: inset.bottom + 24 }} data={v.boards ?? []} keyExtractor={(b) => b.id} ListHeaderComponent={head}
      renderItem={({ item: b }) => (
        <Tap label={`${b.title}, ${sub(b)}`} hint="Opens it" onPress={() => open({ chatId, chat, spot, board: b.id, title: b.title })} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: Math.max(56, TAP), paddingVertical: 9, borderTopWidth: 1, borderTopColor: c.line }}>
          <View style={{ flex: 1, gap: 2 }}><Txt size={15} w="600" color={c.txb} lines={3}>{b.title}</Txt><Txt size={13} color={c.txm}>{sub(b)}</Txt></View><Icon name="chevron-right" size={18} />
        </Tap>
      )} />
  );
}
