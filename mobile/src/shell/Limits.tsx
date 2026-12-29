/* A usage limit in the open chat: what decides that its desktop is asked, the row over the composer, and the chat's queue
   as a sheet of its own, for the page's door to it. The page itself lies over the app (App.tsx). */
import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { rowOf } from "../../../shared/limitRecovery/index.ts";
import { controlRights, type Chat } from "../../../shared/node/index.ts";
import { sayMode, type Snapshot } from "../../../shared/sessions/index.ts";
import { QueueSheet, type PhoneControls } from "../controls";
import { elsewhere } from "../controls/words.ts";
import type { Desktops } from "../data/desktops";
import { ChatLimit, limitNews, useFollowLimit, useLimit, type Limits } from "../limitRecovery";
import { useChatSession, type ChatExtras } from "../sessions";
import type { ChatContext } from "../sidebar";
import type { Access } from "./figures";

export interface WithLimitProps {
  limits: Limits; desktops: Desktops; access: Access; at: ChatContext; desktop: string;
  /** Its page is open. */
  paging: boolean;
  /** Goes up when something else here may have changed the chat, such as the page about its login. */
  seq: number;
  onOpen: () => void;
  extras: ChatExtras;
  /** Draws the chat, with the row among its extras. */
  children: (extras: ChatExtras) => ReactNode;
}

/** Stays while cards and the keyboard come and go over the row, so those ask for nothing. */
export function WithLimit({ limits, desktops, access, at, desktop, paging, seq, onOpen, extras, children }: WithLimitProps) {
  const { machine: nodeId, id: chatId } = at.ref, open = useChatSession(nodeId, chatId);
  const limited = useSyncExternalStore(desktops.subscribe, () => desktops.limited({ machine: nodeId, id: chatId }));
  const { worth, key, said } = limitNews(open.session ? open.now : null, { limited, paging, seq }), shut = !!access.locked(nodeId);
  useFollowLimit(limits, nodeId, chatId, key, said);
  const view = useLimit(limits, nodeId, chatId), { reading } = view;
  // Only a row that says what happens next takes the advice off the turn's own end (#104).
  const row = worth && !shut && !view.stopped && !!reading && !!rowOf(reading, { desktop, now: 0, clock: String });
  return children({ ...extras, limitRow: row, above: (now) => <>{extras.above?.(now)}{worth && <ChatLimit view={view} desktop={desktop} shut={shut} onOpen={onOpen} />}</> });
}

/** The chat's queue, as the composer shows it. Closes itself where this phone can't see that queue. */
export function QueueOf({ controls, nodeId, chatId, desktop, onReviewStop, onClose }: { controls: PhoneControls; nodeId: string; chatId: string; desktop: string; /** Its Stop could set helpers going: that is looked at first, as from the composer. */ onReviewStop: (now: Snapshot, job: string) => void; onClose: () => void }) {
  const open = useChatSession(nodeId, chatId), now = open.session ? open.now : null, chat: Chat | null = now?.chat ?? null;
  const queue = chat && now?.desktop && controlRights(now.desktop.rights.level).queue && !now.noQueue && !elsewhere(chat) ? controls.queue(nodeId, chat) : null, none = !!now && now.link === "online" && !queue;
  useEffect(() => { if (none) onClose(); }, [none, onClose]);
  if (!now || !queue) return null;
  return <QueueSheet queue={queue} desktop={desktop} open live={now.turn.state === "live" && !now.turn.lingering} mode={sayMode(now.mode.id, desktop, now.mode).label}
    others={async () => (chat ? controls.others(nodeId, chat) : null)} onReviewStop={(job) => onReviewStop(now, job)} onClose={onClose} />;
}
