/* Round an open chat, inside its <ChatPins>: takes a person from a found message to its place in the transcript.
   What it finds is worked out in shared/messagePins/jump.ts; the row is marked and scrolled to like a pin's.
   Any touch in the chat, a letter in the draft, another page over it or leaving it lets go, and nothing scrolls later. */
import { useContext, useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { AppState, View } from "react-native";
import { canJumpAgain, findMessage, LOST, rowOf, sayJump, type ChatRecord, type Jumps } from "../../../shared/messagePins/index.ts";
import type { ChatSession } from "../../../shared/sessions/index.ts";
import { Button, Txt, useLook } from "../sidebar";
import { PinsHere, usePins } from "./RowPins";

export function FoundJump({ jumps, nodeId, chatId, desktop, session, record, readable, front, children }: {
  jumps: Jumps; nodeId: string; chatId: string; desktop: string; session: ChatSession | null;
  /** The chat as it is at that moment, with this phone's access as last heard. */
  record: () => ChatRecord | null;
  /** Whether this phone may read this chat now, by the latest word from anywhere in the app. */
  readable: () => boolean;
  /** The chat is what the person looks at: no panel, sheet or page over it. */
  front: boolean; children: ReactNode;
}) {
  const { c } = useLook(), ctx = useContext(PinsHere), board = ctx?.board ?? null, aim = usePins(board)?.aim ?? null;
  const any = useSyncExternalStore(jumps.subscribe, jumps.get), jump = any?.message.nodeId === nodeId && any.message.chatId === chatId ? any : null;
  const now = useRef({ record, readable });
  useEffect(() => { now.current = { record, readable }; });

  useEffect(() => {
    if (!session || jump?.step.k !== "looking") return;
    let on = true, wake = () => {};
    const draft = session.getSnapshot().draft.text;
    void findMessage({
      record: () => (now.current.readable() ? now.current.record() : null), project: () => session.getSnapshot().project, read: () => session.open(), loadOlder: () => session.loadOlder(() => now.current.readable()),
      loading: () => session.getSnapshot().older === "loading",
      changed: () => new Promise((ok) => { const off = session.subscribe(() => wake()); wake = () => { off(); ok(); }; }),
    }, jump.message, jump.said, () => on && session.getSnapshot().draft.text === draft).then((step) => { if (on) { if (step) jumps.step(jump, step); else jumps.end(jump); } });
    return () => { on = false; wake(); };
  }, [jumps, jump, session]);
  // Only once the row is in what is drawn: the session knows a page a moment before the list does.
  const target = jump?.step.k === "here" ? jump.step.ref : null;
  useEffect(() => {
    if (!jump || !target || !ctx || !rowOf(ctx.record, target)) return;
    ctx.board.aim({ ...target, found: true });
    jumps.end(jump);
  }, [jumps, jump, target, ctx]);

  const letGo = () => { const at = jumps.get(); if (at?.step.k === "looking" || at?.step.k === "here") jumps.end(at); board?.leave(); };
  const drop = useRef(letGo);
  useEffect(() => { drop.current = () => { jumps.end(); board?.leave(); }; });
  useEffect(() => { if (!front) drop.current(); }, [front, jump]);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => { if (s === "background") drop.current(); });
    return () => { sub.remove(); jumps.end(); };
  }, [jumps]);

  // A row far back takes a while to be drawn, and so to be scrolled to.
  const lost = !jump && !!aim?.found && aim.at === "lost", going = !jump && !!aim?.found && aim.at === "going", step = jump?.step ?? (going ? { k: "looking" as const } : undefined);
  const again = () => { if (jump) jumps.ask(jump.message, jump.said); else if (aim) board?.aim(aim); };
  return (
    <>
      {(step || lost) && (
        <View testID="found-jump" style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, paddingHorizontal: 14, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: c.line, backgroundColor: c.panel2 }}>
          <View accessible accessibilityLiveRegion="polite" style={{ flex: 1, minWidth: 180 }}><Txt size={14} lead={1.4} color={c.txm}>{step ? sayJump(step, desktop) : LOST}</Txt></View>
          {(lost || (step && canJumpAgain(step))) && <Button label={step?.k === "further" ? "Read on" : "Try again"} onPress={again} />}
          <Button label={step?.k === "looking" || step?.k === "here" ? "Stop" : "Dismiss"} onPress={() => { jumps.end(); board?.aim(null); }} />
        </View>
      )}
      <View style={{ flex: 1 }} onTouchStart={letGo}>{children}</View>
    </>
  );
}
