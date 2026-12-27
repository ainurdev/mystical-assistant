/* A Butler's card in its chat: the row of ../eventRows with its time, and with a way to the agent's chat
   only where that is this Butler's task and may be opened. It shows and opens, and asks no desktop for
   anything. When this phone hears that it may not read here any more, the cards go at once. */
import { memo, useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { View } from "react-native";
import { foldKey, guardOf, isActivity, knownLoss, taskChat, type ActivityRow, type Gate, type Here, type ListedChat, type Seen } from "../../../shared/butlerActivity/index.ts";
import type { EventRow } from "../../../shared/eventRows/index.ts";
import type { ChatSession, Snapshot } from "../../../shared/sessions/index.ts";
import { EventRowView } from "../eventRows";
import { Button, Txt, useLook } from "../sidebar";
import { SentText } from "./SentText";

/** One for the open chat. `gone`: it had cards, and they are hidden. `may`: the keys of the cards that have a button now. */
export interface Activity { gate: Gate; gone: boolean; may: ReadonlySet<string>; open: (row: ActivityRow) => void }
export interface ActivityFrom {
  /** The chat's desktop in `data.machines`; null when it isn't there, undefined while that list is read for the first time. */
  seen: Seen;
  /** `data.chats`. */
  listed: readonly ListedChat[];
  onOpen: ((chat: { nodeId: string; chatId: string; project: string; title: string }) => void) | undefined;
}

const none = () => () => {}, OPEN: Gate = { hidden: false, era: 0 };
export function useActivity(at: { session: ChatSession; now: Snapshot } | null, from: ActivityFrom): Activity {
  const session = at?.session, now: Here | undefined = at?.now, guard = session && guardOf(session), { seen } = from;
  const kept = useSyncExternalStore(guard?.subscribe ?? none, () => guard?.get() ?? OPEN);
  useEffect(() => { guard?.tell(seen); }, [guard, seen]);
  // The guard hears of the list after this drawing, and this drawing may not show them either.
  const lost = !kept.hidden && !!now && knownLoss(now, seen), hidden = kept.hidden || lost, era = kept.era + (lost ? 1 : 0), { unasked } = kept;
  const gate = useMemo((): Gate => ({ hidden, era, ...(unasked ? { unasked } : {}) }), [hidden, era, unasked]);
  const keys = now ? now.rows.flatMap((r) => (r.row && taskChat(r.row, now, seen, gate, from.listed) ? [r.key] : [])).join("\n") : "";
  const gone = hidden && !!now?.rows.some((r) => r.row && isActivity(r.row));
  const latest = useRef(from);
  useEffect(() => { latest.current = from; });
  // Looked up anew at the press: what was drawn may be a moment old.
  const open = useCallback((row: ActivityRow) => {
    if (!session || !guard) return;
    const x = latest.current, c = taskChat(row, session.getSnapshot(), x.seen, guard.get(), x.listed);
    if (c) x.onOpen?.({ nodeId: c.machine, chatId: c.id, project: c.project, title: c.title });
  }, [session, guard]);
  return useMemo(() => ({ gate, gone, may: new Set(keys ? keys.split("\n") : []), open }), [gate, gone, keys, open]);
}

/** In place of the cards, while the chat itself says nothing of what is wrong. */
export function ActivityGone({ onRead }: { onRead: () => void }) {
  const { c } = useLook();
  return (
    <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 8, borderTopWidth: 1, borderTopColor: c.line, backgroundColor: c.panel2 }}>
      <Txt size={13.5} lead={1.4} color={c.txm} style={{ flex: 1, minWidth: 180 }}>What the Butler did isn't shown: this phone's access here has changed.</Txt>
      <Button label="Read this chat again" onPress={onRead} />
    </View>
  );
}

/** "14:02" today, else with its day, in the phone's own time. */
function whenOf(at: number): string {
  const d = new Date(at * 1000), two = (n: number) => String(n).padStart(2, "0"), time = `${two(d.getHours())}:${two(d.getMinutes())}`;
  return d.toDateString() === new Date().toDateString() ? `At ${time}.` : `On ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} at ${time}.`;
}

/** In place of the row's own plain texts. */
const sent = (row: EventRow) => (row.parts?.length ? row.parts.map((p, i) => <SentText key={i} part={p} />) : null);

export interface ActivityCardProps {
  row: ActivityRow;
  /** Kept outside the list by `foldKey`. */
  open: boolean;
  onOpen: (key: string) => void;
  activity: Activity | undefined;
}
export const ActivityCard = memo(function ActivityCard({ row, open, onOpen, activity }: ActivityCardProps) {
  const may = !!activity?.may.has(row.key);
  const shown = useMemo(() => {
    const { chat, at, task: _, ...rest } = row;
    return { ...rest, note: [row.note, at === undefined ? "" : whenOf(at)].filter(Boolean).join(" "), ...(may ? { chat } : {}) };
  }, [row, may]);
  if (!activity || activity.gate.hidden || !isActivity(row)) return null;
  return <EventRowView row={shown} open={open} detail={sent} onOpen={() => onOpen(foldKey({ key: row.key, k: "event", row }, activity.gate))} onOpenChat={may ? () => activity.open(row) : undefined} />;
});
