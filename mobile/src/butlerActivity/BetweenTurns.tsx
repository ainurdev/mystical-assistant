/* Below a Butler's transcript: what it did on the machine it works on, where this chat's own desktop hasn't it, or one
   line that there may be more. Shut at first, and only to read. Rules: shared/butlerActivity/between.ts. */
import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { ScrollView, View } from "react-native";
import type { Between, Missing } from "../../../shared/butlerActivity/index.ts";
import type { ChatSession } from "../../../shared/sessions/index.ts";
import { Button, Icon, Tap, Txt, useLook } from "../sidebar";
import { ActivityCard, type Activity } from "./ActivityCard";

const AT_ONCE = 20;
function sayMissing(why: Missing, name: string | null): string {
  const at = `Newer activity may be on ${name ?? "the machine this Butler works on"}.`;
  switch (why) {
    case "unpaired": return `${at} This phone isn't paired with it.`;
    case "access": return `${at} This phone's access there doesn't show it.`;
    case "offline": return `${at} It doesn't answer now.`;
    case "unsure": return `${at} This phone can't tell which chat there belongs to this one.`;
    case "unread": return `${at} This phone couldn't read its answer.`;
  }
}

export function BetweenTurns({ session, between, activity }: { session: ChatSession; between: Pick<Between, "of">; activity: Activity }) {
  const { c, height } = useLook(), at = useMemo(() => between.of(session), [between, session]);
  const now = useSyncExternalStore(at.subscribe, at.get);
  const [shown, setShown] = useState(false), [most, setMost] = useState(AT_ONCE), [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const flip = useCallback((key: string) => setOpen((o) => { const n = new Set(o); if (!n.delete(key)) n.add(key); return n; }), []);
  if (now.k === "none" || activity.gate.hidden) return null;
  const edge = { borderTopWidth: 1, borderTopColor: c.line, backgroundColor: c.panel2 } as const;
  if (now.k === "may") return <View testID="between-turns" style={{ paddingHorizontal: 14, paddingVertical: 8, ...edge }}><Txt size={13} lead={1.4} color={c.txm}>{sayMissing(now.why, now.name)}</Txt></View>;
  const { rows, name } = now, title = `${rows.length} more from ${name}`, left = rows.length - most;
  return (
    <View testID="between-turns" style={edge}>
      <Tap label={`${title}, what this Butler did there`} state={{ expanded: shown }} onPress={() => setShown(!shown)} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, paddingHorizontal: 14 }}>
        <Icon name="concierge-bell" size={18} color={c.txm} /><Txt size={14} w="600" color={c.txh} style={{ flex: 1 }}>{title}</Txt><Icon name={shown ? "chevron-down" : "chevron-right"} size={18} />
      </Tap>
      {shown && (
        <ScrollView persistentScrollbar style={{ maxHeight: height * 0.4 }} contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 12 }}>
          <Txt size={13} lead={1.4} color={c.txm}>{[`What this Butler did on ${name}, in the order it happened there. Where each belongs in this chat isn't known.`,
            now.also ? "Some may also stand in earlier messages that aren't loaded." : "", now.behind ? "There may be more." : ""].filter(Boolean).join(" ")}</Txt>
          {left > 0 && <View style={{ alignItems: "center", paddingTop: 10 }}><Button label={`Show ${left} before these`} onPress={() => setMost(most + 2 * AT_ONCE)} /></View>}
          {rows.slice(-most).map((row) => <ActivityCard key={row.key} row={row} open={open.has(`${activity.gate.era}/${row.key}`)} onOpen={flip} activity={activity} />)}
        </ScrollView>
      )}
    </View>
  );
}
