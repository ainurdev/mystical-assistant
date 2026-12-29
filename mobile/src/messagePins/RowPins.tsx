/* Pins inside the chat: a button at a message that can be pinned, and the mark on the one you asked
   to see. The transcript wraps its rows in RowPin; what a row is, and whether it may be pinned, is
   worked out in shared/messagePins. */
import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { AccessibilityInfo, AppState, View, type FlatListInstance, type HostInstance } from "react-native";
import { closedFor, isRowOf, rowPin, type ChatRecord, type PinBoard, type PinBoards, type ShownRow } from "../../../shared/messagePins/index.ts";
import { Tap, Txt, useLook } from "../sidebar";
import { PinGlyph } from "./glyph";
import { PinSteps, type PinAsk } from "./PinSteps";

/** What an open chat hands over: ChatSession.record() with what its snapshot says. Null while it isn't open. */
export type RecordOf = ChatRecord | null;

/** One chat's board while something shows it. Several places share one. */
export function useBoard(boards: PinBoards, nodeId: string, chatId: string, record: RecordOf): PinBoard | null {
  const [board, setBoard] = useState<PinBoard | null>(null);
  useEffect(() => {
    const b = boards.hold(nodeId, chatId);
    setBoard(b);
    return () => { setBoard(null); boards.release(b); };
  }, [boards, nodeId, chatId]);
  const mine = board?.nodeId === nodeId && board.chatId === chatId ? board : null;
  useEffect(() => { if (mine && record) mine.show(record); }, [mine, record]); // it takes none of another desktop's
  // Read on opening, on coming back and on new access. Never on a timer.
  const may = !!record?.online && !closedFor(record);
  useEffect(() => { if (mine && may) void mine.read(); }, [mine, may]);
  return mine;
}
const never = () => () => {};
export const usePins = (board: PinBoard | null) => useSyncExternalStore(board?.subscribe ?? never, () => board?.get() ?? null);

/** Leaving the app makes every review stale. Mount it once, next to the boards. */
export function usePinsAway(boards: PinBoards): void {
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => { if (s === "background") boards.suspend(); });
    return () => sub.remove();
  }, [boards]);
}

/** The open chat's board, and its record as it is drawn. */
export const PinsHere = createContext<{ board: PinBoard; record: ChatRecord; ask: (a: PinAsk) => void } | null>(null);

/** Round a chat's body. The rows inside find their pins through it. */
export function ChatPins({ boards, nodeId, chatId, record, desktop, children }: { boards: PinBoards; nodeId: string; chatId: string; record: RecordOf; desktop: string; children: ReactNode }) {
  const board = useBoard(boards, nodeId, chatId, record), [ask, setAsk] = useState<{ what: PinAsk; on: boolean; board: PinBoard } | null>(null);
  const mine = board && record?.nodeId === board.nodeId && record.chatId === board.chatId && !closedFor(record) ? record : null;
  const value = useMemo(() => (board && mine ? { board, record: mine, ask: (what: PinAsk) => setAsk({ what, on: true, board }) } : null), [board, mine]);
  return (
    <PinsHere.Provider value={value}>
      {children}
      {value && ask?.board === value.board && <PinSteps open={ask.on} board={value.board} ask={ask.what} desktop={desktop} onClose={() => setAsk({ ...ask, on: false })} />}
    </PinsHere.Provider>
  );
}

export function RowPin({ row, children }: { row: ShownRow; children: ReactNode }) {
  const ctx = useContext(PinsHere);
  return ctx ? <Pinned {...ctx} row={row}>{children}</Pinned> : children;
}

function Pinned({ board, record, ask, row, children }: { board: PinBoard; record: ChatRecord; ask: (a: PinAsk) => void; row: ShownRow; children: ReactNode }) {
  const { c, theme } = useLook(), now = usePins(board)!, box = useRef<HostInstance>(null);
  const pin = useMemo(() => rowPin(record, row), [record, row]), aimed = now.aim && isRowOf(record, row, now.aim) ? now.aim.n : 0;
  useEffect(() => { if (aimed && box.current) AccessibilityInfo.sendAccessibilityEvent(box.current, "focus"); }, [aimed]);
  const seqs = pin?.ok ? [pin.ref.seq, ...pin.also] : [], turn = pin?.ok ? pin.ref.turn : "";
  const known = now.state === "ready" || now.state === "old", on = known && now.pins.some((p) => p.turn === turn && seqs.includes(p.seq));
  // One that can't be pinned yet, or isn't an answer, has no button. A repeated one says why; an editor's chat says it once, in the Session tab.
  const why = pin && !pin.ok && pin.why === "twice" ? pin.why : null;
  const label = on ? "Unpin this message" : why ? "Why this message can't be pinned here" : "Pin this message";
  return (
    <View style={aimed ? { borderLeftWidth: 3, borderLeftColor: c.acc, paddingLeft: 8, borderRadius: theme.radius.s } : undefined}>
      {!!aimed && (
        <View ref={box} accessible accessibilityLabel={`The ${now.aim?.found ? "found" : "pinned"} message starts here`} style={{ paddingTop: 12 }}><Txt size={13} w="600" color={c.txm}>{now.aim?.found ? "Found message" : "Pinned message"}</Txt></View>
      )}
      {children}
      {(pin?.ok ? known : why) && (
        <Tap label={label} state={why ? undefined : { selected: on }} disabled={!record.online}
          onPress={() => pin && ask(pin.ok ? { k: "row", row, ref: pin.ref, pinned: !on } : { k: "why", why: pin.why })}
          style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 8, minWidth: 48, minHeight: 48, paddingHorizontal: 6, borderRadius: theme.radius.m, opacity: record.online ? 1 : 0.6 }}>
          <PinGlyph on={on} color={on ? c.acc : c.txd} />
          {on && <Txt size={13} color={c.txm}>{now.state === "old" ? "Pinned when last read" : "Pinned"}</Txt>}
        </Tap>
      )}
    </View>
  );
}

// Longer apart than the transcript's `scrollEventThrottle`, or the list isn't told of every scroll.
const STEP_MS = 120, MISSES = 20, SETTLES = 2;
/** What the list says when a row has no height yet. */
interface Missed { index: number; averageItemLength: number; highestMeasuredFrameIndex: number }
/**
 * For the transcript's own list: brings the message a person asked for into view. It is looked for by its name at each step.
 * Give the result to `onScrollToIndexFailed`, which the list calls inside `scrollToIndex`: rows that were never drawn have no height
 * yet. Then go near, let them be drawn, and try again. A list can only be scrolled as far as its rows were drawn, so a row that is
 * far back takes many steps: it goes on while each one gets further, and gives up after MISSES in a row that didn't:
 * some seconds, for a phone that still draws a hundred new rows.
 * At the end of what was drawn another scroll to the end moves nothing, so the list hears nothing and draws nothing more: each second
 * miss goes back a dozen rows first. Once there it is set right SETTLES times, since the
 * rows round it only get their height now. A new aim, or the board's `leave`, ends it between any two steps.
 * `onAim` is called before it moves the list. It has to stay the same function.
 */
export function useAim(list: RefObject<FlatListInstance | null>, data: readonly ShownRow[], onAim?: () => void) {
  const ctx = useContext(PinsHere), board = ctx?.board ?? null, now = usePins(board), aim = now?.aim ?? null, n = aim?.n ?? 0;
  const at = () => (aim && ctx ? data.findIndex((r) => isRowOf(ctx.record, r, aim)) : -1);
  const latest = useRef(at), missed = useRef<Missed | null>(null);
  useEffect(() => { latest.current = at; });
  useEffect(() => {
    if (!board || !n) return;
    let timer: ReturnType<typeof setTimeout> | undefined, misses = 0, drawn = -1, settles = 0;
    const step = () => {
      const to = board.get().aim, index = latest.current(), on = list.current;
      if (to?.n !== n || to.at !== "going") return;
      if (index < 0 || !on) return board.landed(n, "lost");
      missed.current = null;
      onAim?.();
      on.scrollToIndex({ index, viewPosition: 0.5, animated: false });
      const e = missed.current as Missed | null;
      if (e) {
        if (e.highestMeasuredFrameIndex > drawn) { drawn = e.highestMeasuredFrameIndex; misses = 0; } else if (++misses > MISSES) return board.landed(n, "lost");
        on.scrollToOffset({ offset: e.averageItemLength * (misses % 2 ? Math.max(0, e.highestMeasuredFrameIndex - 12) : e.index), animated: false });
      } else if (++settles > SETTLES) return board.landed(n, "here");
      timer = setTimeout(step, STEP_MS);
    };
    step();
    return () => clearTimeout(timer);
  }, [list, board, n, onAim]);
  return (e: Missed) => { missed.current = e; };
}
