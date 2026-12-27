/* The transcript, from its end. The list is drawn upside down, so a chat of thousands of events
   opens on its newest line without measuring what came before, and older pages join at the far
   end without moving what you read. Whether it follows what is new: follow.ts. */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, View, type FlatListInstance, type ViewProps } from "react-native";
import { guidanceOf } from "../../../shared/cardDetails/index.ts";
import type { ChatSession, Snapshot } from "../../../shared/sessions/index.ts";
import { emptyWords } from "../../../shared/sessions/index.ts";
import { foldKey, shownRows } from "../../../shared/butlerActivity/index.ts";
import { endingContext } from "../../../shared/turnOutcomes/index.ts";
import type { Activity } from "../butlerActivity";
import type { EventRowViewProps } from "../eventRows";
import { RowPin, useAim } from "../messagePins";
import { Button, LaneDot, Tap, Txt, useLook } from "../sidebar";
import type { Picture } from "../../../shared/gallery/index.ts";
import { createFollow, keepsPlace, listEvents, type Follow } from "./follow";
import { Glyph, TAP } from "./glyph";
import { guarded } from "../screenRecovery";
import { picturesByRow, type ByRow } from "./pictureRows";
import { AllPictures, RowView as Row } from "./rows";

/** An entry that can't be drawn doesn't take the chat with it. */
const RowView = guarded("row", Row, (p) => [p.row.key]);

const Place = createContext<Follow | null>(null);
/** The list's own cell, which also tells what grew and where a press was. */
function Cell({ cellKey, onLayout, item: _, index: __, ...rest }: ViewProps & { cellKey: string; item: unknown; index: number }) {
  const place = useContext(Place), was = useRef<{ width: number; height: number } | null>(null);
  return (
    <View {...rest} onTouchEnd={() => place?.pressed(cellKey)} onLayout={(e) => {
      onLayout?.(e);
      const { y, width, height } = e.nativeEvent.layout, old = was.current;
      was.current = { width, height };
      // At another width every row has another height, and none of them was opened.
      if (old && old.width === width && old.height !== height) place?.grew(cellKey, y, old.height, height);
    }} />
  );
}

/** What goes on right now, in a line. Null between turns. */
export function liveLine(s: Snapshot, desktop: string): { text: string; lane: "work" | "ask" | "watch" | "lost" } | null {
  const { turn } = s;
  if (turn.state === "unclear") return { lane: "lost", text: `Asking ${desktop} what became of this turn…` };
  if (turn.state !== "live") return null;
  if (s.link === "offline" || s.link === "retrying") return { lane: "lost", text: "Working when last seen. What happened since isn't known." };
  if (turn.stopping) return { lane: "work", text: "Asked to stop. It hasn't stopped yet." };
  if (s.cards.length) return { lane: "ask", text: "Waiting for your answer" };
  if (turn.lingering) return { lane: "watch", text: "Answered. Background work still runs." };
  return { lane: "work", text: turn.boot ? `${turn.boot[0]?.toUpperCase()}${turn.boot.slice(1)}…` : "Working…" };
}

export function Transcript({ session, now, desktop, events, activity, limitRow = false, local, sends = 0 }: { /** How often Send was pressed here. */ sends?: number; /** Puts this phone's own copies in their places. */ local?: (all: readonly Picture[]) => readonly Picture[]; session: ChatSession; now: Snapshot; desktop: string; events?: Pick<EventRowViewProps, "slots" | "onOpenChat" | "detail" | "under">; activity: Activity; limitRow?: boolean }) {
  const { c, theme, height } = useLook();
  const list = useRef<FlatListInstance>(null);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [far, setFar] = useState(false);
  /** Null while it follows. Else the newest row there was when it stopped. */
  const [away, setAway] = useState<{ newest: Snapshot["rows"][number] | undefined } | null>(null);
  const data = useMemo(() => [...shownRows(now.rows, activity.gate)].reverse(), [now.rows, activity.gate]);
  const pictures = useMemo(() => local?.(now.pictures) ?? now.pictures, [now.pictures, local]);
  const [under, setUnder] = useState<{ rows: unknown; pictures: unknown; by: ByRow }>({ rows: null, pictures: null, by: new Map() });
  let by = under.by;
  if (under.rows !== now.rows || under.pictures !== pictures) setUnder({ rows: now.rows, pictures, by: by = picturesByRow(now.rows, pictures, by) });
  const { link, access, cards, chat } = now;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- of the chat and its cards only what the words depend on
  const context = useMemo(() => endingContext({ link, access, cards, chat }, desktop, limitRow), [link, access, cards.length > 0, chat?.origin, chat?.node, desktop, limitRow]);
  const extra = useMemo(() => ({ open, context, by }), [open, context, by]);
  const newest = useRef(data[0]);
  useEffect(() => { newest.current = data[0]; });
  const [place] = useState(() => createFollow({
    to: (offset, animated) => list.current?.scrollToOffset({ offset, animated }), changed: (on) => setAway(on ? null : { newest: newest.current }),
    later: (run) => { requestAnimationFrame(run); }, now: Date.now,
  }));
  const [hears] = useState(() => listEvents(place));
  useEffect(() => { if (sends) place.sent(height); }, [place, sends]); // eslint-disable-line react-hooks/exhaustive-deps -- a screen that turns is no Send
  // A screen reader presses without a touch, so a card says it here as well.
  const flip = useCallback((key: string) => { place.pressed(); setOpen((o) => { const n = new Set(o); if (!n.delete(key)) n.add(key); return n; }); }, [place]);
  const line = liveLine(now, desktop), missed = useAim(list, data, place.aimed);
  // A question to answer here says itself that it waits, right under this. Any other card, or none, leaves it to this line.
  const card = now.cards[0]?.ref.card, live = line?.lane === "ask" && access === "drive" && card?.kind === "question" && !guidanceOf(card, desktop) ? null : line;
  const top = now.older !== "none" || access === "none" ? null
    : now.history === "last_turn" ? `This phone's access on ${desktop} doesn't include the history of a chat. Only what it saw itself is here.`
      : now.madeHere ? `Started on this phone. ${desktop} doesn't notify you about it, and doesn't carry it on after a restart.` : null;
  return (
    <AllPictures.Provider value={pictures}>
    <Place.Provider value={place}>
    <View style={{ flex: 1 }}>
      <FlatList ref={list} testID="transcript" inverted data={data} extraData={extra} keyExtractor={(r) => r.key}
        renderItem={({ item }) => <RowPin row={item}><RowView row={item} pictures={by.get(item.key)} open={open.has(foldKey(item, activity.gate))} onOpen={flip} {...events} activity={activity} context={item.k === "end" ? context : undefined} /></RowPin>} onScrollToIndexFailed={missed}
        initialNumToRender={12} maxToRenderPerBatch={12} windowSize={9} keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled"
        maintainVisibleContentPosition={keepsPlace(!away)} CellRendererComponent={Cell}
        onLayout={(e) => place.sized(e.nativeEvent.layout.height)} onContentSizeChange={(_, h) => place.filled(h)} {...hears}
        onEndReachedThreshold={1.5} onEndReached={() => void session.loadOlder()}
        scrollEventThrottle={16} onScroll={(e) => { const { y } = e.nativeEvent.contentOffset; place.scrolled(y); setFar(y > 600); }}
        contentContainerStyle={{ paddingHorizontal: 14, paddingTop: 16, paddingBottom: 8 }}
        ListHeaderComponent={live && (
          <View accessible accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: 10, marginTop: 14 }}>
            <LaneDot lane={live.lane} /><Txt size={14} color={c.txm} style={{ flex: 1 }}>{live.text}</Txt>
          </View>
        ) || undefined}
        ListFooterComponent={
          now.older === "loading" ? <Txt size={13} color={c.txd} style={{ textAlign: "center", paddingVertical: 14 }}>Reading earlier messages…</Txt>
            : now.older === "more" ? <View style={{ alignItems: "center", paddingVertical: 8 }}><Button label="Earlier messages" onPress={() => void session.loadOlder()} /></View>
              : top ? <Txt size={13} lead={1.45} color={c.txd} style={{ paddingTop: 12 }}>{top}</Txt> : undefined
        } />
      {!data.length && (
        <View pointerEvents="none" style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, alignItems: "center", justifyContent: "center", padding: 28 }}>
          <Txt color={c.txd} lead={1.45} style={{ textAlign: "center" }}>
            {emptyWords(now, desktop)}
          </Txt>
        </View>
      )}
      {(far || (away && data[0] !== away.newest)) && (
        <Tap label="Go to the newest message" onPress={place.go}
          style={{ position: "absolute", right: 12, bottom: 10, width: TAP, height: TAP, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.l, backgroundColor: c.panel }}>
          <Glyph name="arrow-down" color={c.txb} />
        </Tap>
      )}
    </View>
    </Place.Provider>
    </AllPictures.Provider>
  );
}
