/* Explain or translate a passage of an answer: one quiet row under the answer, and the page it opens.

   The row says nothing of the answer and asks nobody. The page stands round the chat and not in the row,
   which leaves the list when it scrolls away. All rules are in shared/chatAside; this file keeps the steps
   and takes everything away when the chat, the access or the app goes. Nothing is kept past the page. */
import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import { languageOf, type Action, type At, type Answer, type ChatAside, type Gate, type Language, type Proposal, type Range, type Ready, type Reply, type Said, type Why } from "../../../shared/chatAside/index.ts";
import { Icon, Tap, Txt, useLook } from "../sidebar";
import { AsidePage } from "./AsidePage";

export interface Pick { part: number | null; range: Range | null; action: Action; around: boolean; language: Language }
/** Where the page is. `asked`: the yes was given, so Back doesn't lead to a second one. */
export type Step =
  | { k: "looking" }
  | { k: "pick"; ready: Ready; trouble?: Why }
  | { k: "review"; ready: Ready; proposal: Proposal; waits?: boolean; trouble?: Why }
  | { k: "asked"; proposal: Proposal }
  | { k: "said"; proposal: Proposal; reply: Reply }
  | { k: "why"; why: Why; action: Action | null };

interface Room { on: boolean; open(answer: Answer): void }
const Ctx = createContext<Room | null>(null);

export interface ChatAsideHostProps {
  /** createChatAside({ link, blocksOf }), once for the app, outside render. */
  aside: ChatAside;
  nodeId: string; chatId: string;
  /** Their names, for what is said. */
  desktop: string; chat: string;
  /** gateOf(…), from the open chat's Snapshot. Null while the desktop hasn't said, and for a chat that is closed here. */
  gate: Gate | null;
  /** The phone's language, "nl-NL": the first pick to translate into. */
  locale?: string;
  children: ReactNode;
}

export function ChatAsideHost({ aside, nodeId, chatId, desktop, chat, gate, locale, children }: ChatAsideHostProps) {
  const at = useMemo<At>(() => ({ nodeId, chatId }), [nodeId, chatId]);
  // A chat that is only out of reach stays the same chat. Every other change ends what is open.
  const online = gate?.ask === "yes", may = online || gate?.ask === "offline", of = may ? JSON.stringify([nodeId, chatId, gate.project]) : null;
  const first = (): Pick => ({ part: null, range: null, action: "explain", around: true, language: languageOf(locale) });
  const [open, setOpen] = useState<{ answer: Answer; of: string } | null>(null), [step, setStep] = useState<Step>({ k: "looking" }), [pick, setPick] = useState<Pick>(first);
  const [hidden, setHidden] = useState(AppState.currentState !== "active");
  /** Every answer belongs to the press that asked for it. */
  const turn = useRef(0);
  const clear = useCallback(() => { turn.current++; setOpen(null); setStep({ k: "looking" }); setPick(first()); }, [locale]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = open && open.of === of ? open : null;
  useEffect(() => { if (open && !shown) clear(); }, [open, shown, clear]);
  useEffect(() => () => { turn.current++; }, []);
  useEffect(() => aside.onEnd((id) => { if (id === null || id === nodeId) clear(); }), [aside, nodeId, clear]);
  useEffect(() => {
    // Inactive is an iPhone's way out, when it takes the picture for its list of apps: nothing may be on it.
    const sub = AppState.addEventListener("change", (s) => { setHidden(s !== "active"); if (s === "background") aside.pause(); });
    return () => sub.remove();
  }, [aside]);

  const look = (answer: Answer) => {
    if (!gate) return;
    const mine = ++turn.current;
    setStep({ k: "looking" });
    void aside.check(at, gate, answer).then((r) => {
      if (mine !== turn.current) return;
      if (!r.ok) return setStep({ k: "why", why: r.why, action: null });
      const { on, parts } = r.value;
      if (!on.explain && !on.translate) return setStep({ k: "why", why: "off", action: null });
      setPick((p) => ({ ...p, action: on[p.action] ? p.action : on.explain ? "explain" : "translate", part: parts.length === 1 ? 0 : p.part !== null && p.part < parts.length ? p.part : null }));
      setStep({ k: "pick", ready: r.value });
    });
  };
  const review = () => {
    if (step.k !== "pick" || pick.part === null || !pick.range) return;
    const { part, range, action, around, language } = pick, r = aside.propose(step.ready, { action, part, range, around, language });
    setStep(r.ok ? { k: "review", ready: step.ready, proposal: r.value } : r.why === "late" ? { k: "why", why: r.why, action } : { ...step, trouble: r.why });
  };
  const confirm = () => {
    if (step.k !== "review" || !online) return;
    const { proposal } = step, mine = ++turn.current;
    setStep({ k: "asked", proposal });
    void aside.confirm(proposal).then((r) => {
      if (mine !== turn.current) return;
      // Still on its way with the last one: this proposal is as good as before.
      setStep(r.ok ? { k: "said", proposal, reply: r.value } : r.why === "busy" ? { ...step, trouble: "busy" } : { k: "why", why: r.why, action: proposal.action });
    });
  };
  const back = () => {
    if (step.k === "review") setStep({ k: "pick", ready: step.ready });
    else if (step.k === "pick" && pick.part !== null && step.ready.parts.length > 1) { setStep({ k: "pick", ready: step.ready }); setPick({ ...pick, part: null, range: null }); }
    else clear();
  };

  const start = useRef<(answer: Answer) => void>(() => undefined);
  useEffect(() => { start.current = (answer) => { if (!of) return; clear(); setOpen({ answer, of }); look(answer); }; });
  const room = useMemo<Room>(() => ({ on: online, open: (answer) => start.current(answer) }), [online]);
  return (
    <Ctx.Provider value={room}>
      {children}
      {shown && <AsidePage step={step} pick={pick} desktop={desktop} chat={chat} online={online} hidden={hidden}
        onPick={(p) => { setPick((was) => ({ ...was, ...p })); if (step.k === "pick" && step.trouble) setStep({ k: "pick", ready: step.ready }); }}
        onReview={review} onConfirm={confirm} onAgain={() => look(shown.answer)} onBack={back} onClose={clear} />}
    </Ctx.Provider>
  );
}

/** Under one answer. Nothing where no host stands round it. `said`: from saidIn, for a row made of a `text` event and no other. */
export const AskAside = memo(function AskAside({ text, said }: { text: string; said: Said | undefined }) {
  const { c } = useLook(), room = useContext(Ctx);
  if (!room?.on || !said) return null;
  return (
    <Tap label="Explain or translate" hint="Lets you pick words of the answer above" onPress={() => room.open({ text, said })}
      style={{ flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: 6, minHeight: 48, paddingVertical: 6, paddingRight: 10 }}>
      <Txt size={13} color={c.txm} style={{ flexShrink: 1 }}>Explain or translate</Txt>
      <Icon name="chevron-right" size={16} color={c.txd} />
    </Tap>
  );
});
