/* Where the app shows data views: in the chat that drew one, in a doc or a report that holds one, and in the panel's
   Views tab with those its project keeps. What is open closes with the right to read its chat.
   A desktop is asked for lists only by the tab, or on Keep and Remove. */
import { createContext, useContext, type ReactNode } from "react";
import type { ViewsBook } from "../../../shared/views/index.ts";
import type { RunEvent } from "../../../shared/node/index.ts";
import { Txt, useLook, type ChatContext, type DetailTab } from "../sidebar";
import { ChatView, ViewsDetail, ViewsHost, type ViewsHostProps } from "../views";
import { useReadable } from "./Boards";

/** The desktop has them in its Project pane. */
export const VIEWS_TAB: DetailTab = { key: "views", icon: "layout-grid", label: "Views" };

export interface ViewsAt {
  book: ViewsBook; at: ChatContext; desktop: string;
  /** False once this desktop refused the phone or another machine answered for it. `still` asks that at the press. */
  lets: boolean; still: () => boolean;
  onOpenChat: (chatId: string) => void;
}
const Here = createContext<ViewsHostProps | null>(null);
const placeOf = ({ book, at, desktop, still, onOpenChat }: ViewsAt, readable: boolean): ViewsHostProps =>
  ({ book, machine: { id: at.ref.machine, name: desktop, state: at.machine?.state }, chatId: at.ref.id, project: at.project?.name ?? "its project", readable, still, onOpenChat });

/** Round a chat, or its docs. */
export function WithViews({ children, ...p }: ViewsAt & { children: ReactNode }) {
  const place = placeOf(p, !!useReadable(p));
  return <Here.Provider value={place}><ViewsHost {...place}>{children}</ViewsHost></Here.Provider>;
}
/** A `data` event of that chat. */
export function ChatData({ event, plain }: { event: RunEvent; plain: ReactNode }) {
  return useContext(Here)?.readable ? <ChatView event={event} /> : plain;
}
/** One inside a page. It has a host of its own, since that page is a screen over the chat's, and nothing to keep it with: the desktop lists only what a chat drew. */
export function PageView({ event }: { event: Record<string, unknown> }) {
  const here = useContext(Here);
  if (!here) return null;
  const { book: _, onOpenChat: _open, ...place } = here;
  return <ViewsHost {...place}><ChatView event={event} /></ViewsHost>;
}

/** What the open chat drew and what its project keeps. */
export function ViewsTab(p: ViewsAt) {
  const { c } = useLook(), chat = useReadable(p);
  if (!chat || !p.at.machine || !p.at.project) return <Txt color={c.txm} style={{ padding: 16 }}>{`${p.desktop} hasn't said that this phone may see the views of this chat's project.`}</Txt>;
  const { readable: _, ...place } = placeOf(p, true);
  return <ViewsDetail {...place} book={p.book} />;
}
