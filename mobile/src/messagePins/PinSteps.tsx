/* One change of one pin: the look before the yes, and what came of it. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Modal, View, type HostInstance } from "react-native";
import { canAskAgain, pinName, sayPinProblem, sayScope, sayUnfit, type Pin, type PinBoard, type PinOutcome, type PinProblem, type PinRef, type PinReview, type ShownRow, type Unfit } from "../../../shared/messagePins/index.ts";
import { useHold } from "../chatLinks/holds";
import { Button, Group, Label, Txt, useLook } from "../sidebar";
import { SheetFrame } from "../sidebar/sheets";
import { whenOf } from "./when";

export type PinAsk = { k: "row"; row: ShownRow; /** What the row stood for when it was pressed. */ ref: PinRef; pinned: boolean } | { k: "pin"; pin: Pin } | { k: "why"; why: Unfit };
type Step = { k: "asking" } | { k: "look"; review: PinReview } | { k: "sending"; review: PinReview } | { k: "no"; problem: PinProblem } | { k: "after"; review: PinReview; outcome: PinOutcome };

export function PinSteps({ open, board, ask, desktop, onClose }: { open: boolean; board: PinBoard; ask: PinAsk; desktop: string; onClose: () => void }) {
  const [there, setThere] = useState(open), [step, setStep] = useState<Step>({ k: "asking" }), head = useRef<HostInstance>(null), turn = useRef(0);
  if (open && !there) setThere(true);
  const pinned = ask.k === "row" && ask.pinned;
  const look = () => {
    if (ask.k === "why") return;
    const mine = ++turn.current;
    setStep({ k: "asking" });
    void board.review(ask.k === "row" ? { row: ask.row, ref: ask.ref, pinned: ask.pinned } : { pin: ask.pin, pinned: false }).then((r) => {
      if (mine === turn.current) setStep(r.ok ? { k: "look", review: r.value } : { k: "no", problem: r.problem });
    });
  };
  const latest = useRef(look);
  useEffect(() => { latest.current = look; });
  useEffect(() => { if (open) latest.current(); return () => { turn.current++; }; }, [open, ask, board]);
  const yes = (review: PinReview) => {
    const mine = ++turn.current;
    setStep({ k: "sending", review });
    void board.confirm(review, { confirmed: true }).then((r) => { if (mine === turn.current) setStep(r.ok ? { k: "after", review, outcome: r.value } : { k: "no", problem: r.problem }); });
  };
  useHold(there);
  if (!there) return null;
  // While the one request is out, Back and the cross wait: what became of it would be lost.
  const close = () => { if (step.k !== "sending") onClose(); };
  const buttons = (...all: ReactNode[]) => <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 14 }}>{all}</View>;
  let title = pinned ? "Pin this message?" : "Unpin this message?", body: ReactNode;
  if (ask.k === "why") { title = "Not pinned from here"; body = <Say>{sayUnfit(ask.why, desktop)}</Say>; }
  else if (step.k === "asking") body = <Say>{`Looking at it on ${desktop}…`}</Say>;
  else if (step.k === "no") {
    title = "Not changed";
    body = <><Say tone="warn">{sayPinProblem(step.problem, desktop)}</Say>{buttons(canAskAgain(step.problem) && <Button key="again" label="Look again" onPress={look} />, <Button key="close" label="Close" onPress={onClose} />)}</>;
  } else if (step.k === "after") {
    const { outcome, review } = step;
    title = outcome.state === "unsure" ? "Not known" : review.pinned ? "Pinned" : "Unpinned";
    body = (
      <>
        <Say tone={outcome.state === "unsure" ? "warn" : "plain"}>{outcome.state === "unsure" ? `${sayPinProblem({ kind: "uncertain", message: "" }, review.desktop)} It may still arrive.` : `${review.pinned ? "Pinned" : "Unpinned"} on ${review.desktop}.${outcome.read ? " The answer was lost, but the pins show the change." : ""}`}</Say>
        {buttons(outcome.state === "unsure" && <Button key="again" label="Look again" onPress={look} />, <Button key="close" primary label="Close" onPress={onClose} />)}
      </>
    );
  } else {
    const { review } = step, sending = step.k === "sending";
    body = (
      <>
        <Group>
          <Fact first name="Message">{`${pinName({ kind: review.ref.kind }, { at: "here", row: "" })}${review.at === null ? "" : `, ${whenOf(review.at)}`}`}</Fact>
          <Fact name="Where">{`Turn ${review.turn} of ${review.turns} in this chat`}</Fact>
          <Fact name="Desktop">{review.desktop}</Fact>
        </Group>
        <Label>What this changes</Label>
        {sayScope(review).map((s) => <Say key={s}>{s}</Say>)}
        {buttons(<Button key="no" label="Cancel" disabled={sending} onPress={onClose} />, <Button key="yes" primary label={sending ? `Asking ${review.desktop}…` : review.pinned ? "Pin" : "Unpin"} disabled={sending} onPress={() => yes(review)} />)}
      </>
    );
  }
  return (
    <Modal transparent visible animationType="none" statusBarTranslucent navigationBarTranslucent supportedOrientations={["portrait", "landscape"]} onRequestClose={close}>
      <SheetFrame open={open} title={title} titleRef={head} back={false} top={step.k} onBack={close} onClose={close} onShown={() => {}} onGone={() => setThere(false)}>{body}</SheetFrame>
    </Modal>
  );
}

export function Say({ tone = "plain", children }: { tone?: "plain" | "warn"; children: string }) {
  const { c, theme } = useLook();
  return (
    <View accessible accessibilityLiveRegion="polite" style={tone === "warn" ? { marginVertical: 6, padding: 12, borderWidth: 1, borderColor: c.warn, borderRadius: theme.radius.m, backgroundColor: c.panel3 } : { paddingVertical: 5, paddingHorizontal: 2 }}>
      <Txt size={14} lead={1.45} color={tone === "warn" ? c.txb : c.txm}>{children}</Txt>
    </View>
  );
}
function Fact({ name, first, children }: { name: string; first?: boolean; children: string }) {
  const { c } = useLook();
  return (
    <View accessible style={{ gap: 2, paddingHorizontal: 12, paddingVertical: 10, borderTopWidth: first ? 0 : 1, borderTopColor: c.line }}>
      <Txt size={13} color={c.txd}>{name}</Txt><Txt color={c.txh}>{children}</Txt>
    </View>
  );
}
