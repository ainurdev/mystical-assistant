/* A Butler's card in its chat: the row of ../eventRows with its time, and with a way to the agent's chat
   only where that may be opened. It shows and opens, and asks no desktop for anything. */
import { memo, useEffect, useMemo, useRef } from "react";
import { taskChats, type ActivityRow, type Here, type ListedChat } from "../../../shared/butlerActivity/index.ts";
import { EventRowView } from "../eventRows";

/** The agents' chats that may be opened now, and what a press does. Null: no card gets a button. */
export interface TaskChats { may: ReadonlySet<string>; open: (chatId: string) => void }

/** `listed`: the chats of the sidebar (`data.chats`). A list that is read anew every few seconds changes nothing here until what may be opened does. */
export function useTaskChats(now: Here | null, listed: readonly ListedChat[] | undefined, onOpen: ((chat: { nodeId: string; chatId: string; project: string; title: string }) => void) | undefined): TaskChats | null {
  const chats = now && listed && onOpen ? [...taskChats(now, listed).values()] : [];
  const key = JSON.stringify(chats.map(({ machine, id, project, title }) => [machine, id, project, title]));
  const press = useRef(onOpen);      // a new function with each render of the shell
  useEffect(() => { press.current = onOpen; });
  return useMemo(() => {
    const by = new Map((JSON.parse(key) as [string, string, string, string][]).map((c) => [c[1], c]));
    if (!by.size) return null;
    return { may: new Set(by.keys()), open: (id) => { const c = by.get(id); if (c) press.current?.({ nodeId: c[0], chatId: c[1], project: c[2], title: c[3] }); } };
  }, [key]);
}

/** "14:02" today, else with its day, in the phone's own time. */
function whenOf(at: number): string {
  const d = new Date(at * 1000), two = (n: number) => String(n).padStart(2, "0"), time = `${two(d.getHours())}:${two(d.getMinutes())}`;
  return d.toDateString() === new Date().toDateString() ? `At ${time}.` : `On ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} at ${time}.`;
}

export interface ActivityCardProps {
  row: ActivityRow;
  /** Kept outside the list by `row.key`, like every other row's. */
  open: boolean;
  onOpen: (key: string) => void;
  tasks: TaskChats | null;
}
export const ActivityCard = memo(function ActivityCard({ row, open, onOpen, tasks }: ActivityCardProps) {
  const may = !!row.chat && !!tasks?.may.has(row.chat);
  const shown = useMemo(() => {
    const { chat, at, ...rest } = row;
    return { ...rest, note: [row.note, at === undefined ? "" : whenOf(at)].filter(Boolean).join(" "), ...(may ? { chat } : {}) };
  }, [row, may]);
  return <EventRowView row={shown} open={open} onOpen={onOpen} onOpenChat={may ? tasks?.open : undefined} />;
});
