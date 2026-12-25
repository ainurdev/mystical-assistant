/* Where the app shows design boards: a card in the chat that made one, the panel's Designs tab, and a Butler's
   tasks. Each has the one host round it, which closes an open board when its chat may not be read any more.
   Nothing is asked of a desktop until one of them is opened. */
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { BoardsHost, DesignCard, ProjectBoards, type Boards } from "../designBoards";
import { useStore, type PhoneControls } from "../controls";
import { useChatSession } from "../sessions";
import { Txt, useLook, type ChatContext, type DetailTab } from "../sidebar";
import { headOf } from "../../../shared/gallery/index.ts";
import type { RunEvent } from "../../../shared/node/index.ts";
import type { Snapshot } from "../../../shared/sessions/index.ts";
import { makerLabel, openName } from "./chatLabel";

/** Not one of the desktop's own tabs: there the boards are in the chat. */
export const DESIGNS_TAB: DetailTab = { key: "designs", icon: "monitor", label: "Designs" };

export interface BoardsAt {
  book: Boards; at: ChatContext; desktop: string;
  /** False once this desktop refused the phone or another machine answered for it. */
  lets: boolean;
  onOpenChat: (chatId: string) => void;
  /** The rows of the lists this app read. */
  rowOf: PhoneControls["rowOf"];
  /** To the open chat's Browser tab. Only its own card gets the button. */
  onBrowser?: () => void;
}
/** The open chat, where its designs may be opened. Null: its rows stay plain. */
const Here = createContext<{ id: string; chat: string; spot?: string } | null>(null);

export function useReadable({ at, lets }: Pick<BoardsAt, "at" | "lets">): Snapshot | null {
  const { session, now } = { now: null, ...useChatSession(at.ref.machine, at.ref.id) };
  return lets && session && now && !now.received && (now.access === "drive" || now.access === "read") ? now : null;
}
function useName({ at, rowOf }: BoardsAt, now: Snapshot | null) { return openName(now, useStore(rowOf(at.ref.machine, at.ref.id)), at); }
/** `head`: only for a picture whose bytes are in the page itself. draw.ts asks for no address and holds a page to one share of pixels. */
function Host({ book, at, desktop, onOpenChat, onBrowser, readable, children }: BoardsAt & { readable: boolean; children: ReactNode }) {
  return <BoardsHost book={book} machine={{ id: at.ref.machine, name: desktop, state: at.machine?.state }} readable={readable} head={headOf} onBrowser={onBrowser && ((id) => { if (id === at.ref.id) onBrowser(); })} onOpenChat={onOpenChat}>{children}</BoardsHost>;
}

/** Round a chat. */
export function WithBoards({ children, ...p }: BoardsAt & { children: ReactNode }) {
  const chat = useReadable(p), { chat: name, spot } = useName(p, chat), may = !!chat, { id } = p.at.ref;
  const here = useMemo(() => (may ? { id, chat: name, spot } : null), [id, name, spot, may]);
  return <Host {...p} readable={may}><Here.Provider value={here}>{children}</Here.Provider></Host>;
}
/** A `design` event of that chat. */
export function ChatDesign({ event, plain }: { event: RunEvent; plain: ReactNode }) {
  const here = useContext(Here);
  return here ? <DesignCard event={event} chatId={here.id} chat={here.chat} spot={here.spot} /> : plain;
}

/** The boards of the open chat's project. Feedback goes to that chat. */
export function DesignsTab(p: BoardsAt) {
  const { c } = useLook(), chat = useReadable(p), name = useName(p, chat), { machine, project, ref } = p.at;
  if (!chat || !machine || !project) return <Txt color={c.txm} style={{ padding: 16 }}>{`${p.desktop} hasn't said that this phone may see the designs of this chat's project.`}</Txt>;
  return <Host {...p} readable><ProjectBoards chatId={ref.id} {...name} project={project.name} makerName={(id, title) => makerLabel(p.rowOf(ref.machine, id).get(), title)} /></Host>;
}

/** Round a Butler's panel. Its tasks' designs open here. */
export function ButlerBoards({ children, ...p }: BoardsAt & { children: ReactNode }) {
  return <Host {...p} readable={!!useReadable(p)}>{children}</Host>;
}
