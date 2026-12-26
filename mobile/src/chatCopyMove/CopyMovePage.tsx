/* Copy or move one chat, step by step: what can be done, where to, the look before the yes, and what came of it. */
import { useRef, useState, type ReactNode } from "react";
import { View } from "react-native";
import { WORKTREE_MOVE, WRONG_COPY, type CopyMoveAction, type CopyMoveOutcome, type CopyMoveProblem, type CopyMoveReview, type Place, type PlacedOne } from "../../../shared/chatCopyMove/index.ts";
import { Fact, Go, Page, Trouble, useAsked, useAway, useHere } from "../chatManagement/parts";
import type { Management } from "../chatManagement/manage";
import { Field, Note, useAct } from "../projects/parts";
import { Button, Group, Label, Txt, useLook } from "../sidebar";
import type { CopyMove } from "./copyMove";

export interface CopyMovePageProps {
  open: boolean; copyMove: CopyMove; manage: Management; nodeId: string; chatId: string;
  /** The desktop's name as the sidebar shows it. */
  desktop: string;
  /** Where the first step's Back leads, such as #87's page. Left out: the page closes. */
  onBack?: () => void;
  onClose: () => void;
  /** That desktop's lists changed, or may have: read them again. */
  onChanged: (chat: { nodeId: string; chatId: string }) => void;
  /** Go to this chat: the new copy, or the one that moved. */
  onOpen?: (chat: PlacedOne) => void;
}

type Step = { k: "menu" } | { k: "pick" } | { k: "worktree" } | { k: "review"; review: CopyMoveReview }
  | { k: "stopped"; problem: CopyMoveProblem; action: CopyMoveAction } | { k: "after"; review: CopyMoveReview; outcome: CopyMoveOutcome };
const TITLES = { menu: "Copy or move", pick: "Move to which project?", worktree: "Move to a worktree", stopped: "Not changed", after: "Copy or move" } as const;

export function CopyMovePage({ open, copyMove, manage, nodeId, chatId, desktop, onChanged, ...on_ }: CopyMovePageProps) {
  const here = useHere(), onClose = here(on_.onClose), onBack = on_.onBack && here(on_.onBack), onOpen = on_.onOpen && here(on_.onOpen);
  const chats = copyMove.at(nodeId), now = useAsked(`${nodeId}/${chatId}`, () => chats.look(chatId)), act = useAct(), wave = useRef(0);
  const [step, setStep] = useState<Step>({ k: "menu" }), [sent, setSent] = useState(false);
  const go = (to: Step) => { wave.current++; setStep(to); };
  const menu = () => { go({ k: "menu" }); now.again(); };
  useAway(manage, () => { copyMove.suspend(); if (!sent && step.k === "review") go({ k: "menu" }); }, now.again);

  const on = now.value?.desktop ?? desktop;
  const look = (action: CopyMoveAction) => {
    const mine = ++wave.current;
    // Gone back meanwhile: what comes in then is for a step nobody is on.
    act.run(() => chats.review(chatId, action), (r) => { if (mine === wave.current) setStep(r.ok ? { k: "review", review: r.value } : { k: "stopped", problem: r.problem, action }); });
  };
  const yes = (review: CopyMoveReview) => {
    setSent(true);
    act.run(() => chats.confirm(review, { confirmed: true }), (r) => {
      setSent(false);
      onChanged({ nodeId, chatId });
      setStep(r.ok ? { k: "after", review, outcome: r.value } : { k: "stopped", problem: r.problem, action: review.action });
    });
  };
  const back = step.k === "menu" || step.k === "after" ? onBack : step.k === "review" && step.review.action.do === "move" ? () => go({ k: "pick" }) : menu;

  let body: ReactNode;
  if (step.k === "review") body = <Look review={step.review} busy={act.busy} onNo={menu} onYes={() => yes(step.review)} />;
  else if (step.k === "stopped") body = <Stopped problem={step.problem} desktop={on} onAgain={() => (step.problem.kind === "stale" ? menu() : look(step.action))} />;
  else if (step.k === "after") body = <After {...step} onAgain={menu} onOpen={onOpen && ((c) => { onClose(); onOpen(c); })} onClose={onClose} />;
  else if (step.k === "worktree") body = <Worktree />;
  else if (now.problem) body = <Trouble problem={now.problem} desktop={on} onAgain={now.again} />;
  else if (!now.value) body = <Note say>{`Asking ${desktop}…`}</Note>;
  else if (step.k === "pick") body = <Pick copyMove={copyMove} nodeId={nodeId} chatId={chatId} desktop={on} busy={act.busy} onPick={(to) => look({ do: "move", to })} />;
  else {
    const { chat, canChange, missing, readOnly, noCopy, noMove } = now.value;
    body = (
      <>
        <Label>This chat</Label>
        <Group>
          <Fact first name="Name">{chat.name}</Fact>
          <Fact name="Project">{missing ? `${chat.projectName}, whose folder is gone` : chat.projectName}</Fact>
          <Fact name="Works in">{chat.folder || "That desktop didn't say"}</Fact>
        </Group>
        <Label>{`On ${on}`}</Label>
        {readOnly ? <Note>{readOnly}</Note> : !canChange ? <Note>{`Copying and moving need full access on ${on}. Someone can change this phone's access there, under Paired devices.`}</Note> : (
          <Group>
            <Go first label="Copy this chat" sub={noCopy ?? "A new chat with the same messages. This one stays."} disabled={act.busy || !!noCopy} onPress={() => look({ do: "copy" })} />
            <Go label="Move to another project" sub={noMove ?? "Its own project folder is gone. No files move."} disabled={act.busy || !!noMove} onPress={() => go({ k: "pick" })} />
            <Go label="Move to a worktree" sub="Done on the desktop. See how." disabled={act.busy} onPress={() => go({ k: "worktree" })} />
          </Group>
        )}
        {act.busy && <Note say>{`Checking on ${on} what this would touch…`}</Note>}
      </>
    );
  }
  const title = step.k === "review" ? (step.review.action.do === "copy" ? "Copy this chat?" : "Move this chat?") : TITLES[step.k];
  return <Page open={open} title={title} on={on} top={step.k} busy={sent && act.busy} onBack={back} onClose={onClose}>{body}</Page>;
}

function Pick({ copyMove, nodeId, chatId, desktop, busy, onPick }: { copyMove: CopyMove; nodeId: string; chatId: string; desktop: string; busy: boolean; onPick: (key: string) => void }) {
  const own = copyMove.at(nodeId), list = useAsked(`${nodeId}/${chatId}`, () => own.targets(chatId)), [find, setFind] = useState("");
  if (list.problem) return <Trouble problem={list.problem} desktop={desktop} onAgain={list.again} />;
  if (!list.value) return <Note say>{`Asking ${desktop}…`}</Note>;
  const want = find.trim().toLowerCase(), shown = list.value.filter((p) => `${p.projectName}\n${p.folder}`.toLowerCase().includes(want));
  return (
    <>
      <Note>{`Projects on ${desktop}. You see everything that changes before it does.`}</Note>
      {list.value.length > 8 && <Field label="Find a project" value={find} onChange={setFind} code disabled={busy} />}
      {busy && <Note say>{`Checking on ${desktop} what this would touch…`}</Note>}
      {shown.length ? (
        <View style={{ paddingTop: 12 }}>
          <Group>{shown.map((p, i) => <Go key={p.project} first={!i} label={p.projectName} sub={p.folder} disabled={busy} onPress={() => onPick(p.project)} />)}</Group>
        </View>
      ) : <Note say>{want ? "No project has that in its name or folder." : `${desktop} has no other project. Add one there or from this phone first.`}</Note>}
    </>
  );
}

function Worktree() {
  return (
    <>
      <Label>On the desktop</Label>
      {WORKTREE_MOVE.steps.map((s, i) => <Note key={s}>{`${i + 1}. ${s}`}</Note>)}
      <Label>Why not from here</Label>
      <Note>{WORKTREE_MOVE.why}</Note>
    </>
  );
}

const at = (p: Place): string => `${p.projectName}\n${p.folder || "That desktop didn't say which folder"}`;

/** Everything a yes rests on: the desktop, the chat, from where to where, and what comes with it. */
function Look({ review: { desktop, chat, action, title, to, notes }, busy, onYes, onNo }: { review: CopyMoveReview; busy: boolean; onYes: () => void; onNo: () => void }) {
  const copy = action.do === "copy";
  return (
    <>
      <Label>What changes</Label>
      <Group>
        <Fact first name="Desktop">{desktop}</Fact>
        <Fact name="Chat">{`${chat.name}\nid …${chat.chatId.slice(-6)}`}</Fact>
        {copy && <Fact name="The new chat's name">{chat.job ? `The name this chat has on ${desktop}, with “(copy)” after it. It can be the first words of ${chat.continued ? "a" : "the"} job's prompt, so it isn't shown here.` : title}</Fact>}
        <Fact name={copy ? "Original works in" : "From"}>{at(chat)}</Fact>
        <Fact name={copy ? "Copy works in" : "To"}>{at(to)}</Fact>
      </Group>
      <Label>Good to know</Label>
      {notes.map((n) => <Note key={n}>{n}</Note>)}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 14 }}>
        <Button label="Cancel" disabled={busy} onPress={onNo} />
        <Button primary label={busy ? `Asking ${desktop}…` : copy ? "Copy" : "Move"} disabled={busy} onPress={onYes} />
      </View>
    </>
  );
}

function Stopped({ problem, desktop, onAgain }: { problem: CopyMoveProblem; desktop: string; onAgain: () => void }) {
  if (problem.kind !== "held") return <Trouble problem={problem} desktop={desktop} onAgain={onAgain} />;
  return (
    <View style={{ gap: 8, paddingTop: 12, alignItems: "flex-start" }}>
      <Note say tone="care">This chat stays as it is. Nothing was sent.</Note>
      {problem.reasons.map((r) => <Note key={r}>{r}</Note>)}
      <Button label="Look again" onPress={onAgain} />
    </View>
  );
}

function After({ review, outcome, onAgain, onOpen, onClose }: { review: CopyMoveReview; outcome: CopyMoveOutcome; onAgain: () => void; onOpen?: (c: PlacedOne) => void; onClose: () => void }) {
  const { c } = useLook(), { desktop, title, to } = review, copy = review.action.do === "copy", named = review.chat.job ? "of the name the copy would get" : `called “${title}”`;
  const row = { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 6 } as const, col = { gap: 8, paddingTop: 14, alignItems: "flex-start" } as const;
  if (outcome.state === "unsure") {
    const { seen } = outcome;
    return (
      <View style={col}>
        <Note say tone="care">{`${desktop}'s answer was lost, so it isn't known whether this was done. It was not sent again.`}</Note>
        <Note>{copy
          ? seen ? `There is a new chat ${named} now (id …${seen.chatId.slice(-6)}). It may be the copy, but this phone can't confirm that, so it doesn't open it for you. Find it in the list and compare it with this chat before you write in it. Your unsent words and files stay here.` : `No new chat ${named} was seen. It may still turn up, so look at the list before you copy again.`
          : seen ? `When this phone looked just now, the chat was in ${seen.projectName}, ${seen.folder || "in a folder that desktop didn't name"}. The move may still arrive. This phone then holds your messages until you agree to the new folder in the chat's Project tab.` : "The chat couldn't be read either."}</Note>
        <View style={row}>
          <Button label="Look at this chat again" onPress={onAgain} />
          <Button primary label="Close" onPress={onClose} />
        </View>
      </View>
    );
  }
  const { chat } = outcome;
  return (
    <View style={col}>
      <Txt size={17} w="700" lead={1.4} color={c.txb} accessibilityRole="alert" accessibilityLiveRegion="assertive">
        {outcome.state === "copied" ? `Copied on ${desktop}. ${chat.job ? `This phone calls the new chat “${chat.name}”.` : review.chat.job ? "" : `The new chat is called “${chat.name}”.`}` : `Moved on ${desktop}. The chat is in ${chat.projectName} now.`}
      </Txt>
      {outcome.state === "copied" && outcome.wrong && <Note say tone="care">{WRONG_COPY[outcome.wrong]}</Note>}
      {outcome.state === "moved" && <>
        {outcome.read && <Note>The answer was lost, but the chat shows the change.</Note>}
        {!outcome.asReviewed && <Note say tone="care">{`It isn't where you chose: that was ${to.folder}, and it is in ${chat.folder || "a folder that desktop didn't name"}. Look at it before you write in it.`}</Note>}
        <Note tone={outcome.ready ? "quiet" : "care"}>{outcome.ready ? `Nothing was sent. Your next message works in ${chat.folder}, when you press Send.`
          : "Nothing was sent. Look at its new folder in the chat's Project tab and agree to it there. Until then this phone sends nothing to this chat, and keeps your unsent words and files."}</Note>
      </>}
      <View style={row}>
        {onOpen && !(outcome.state === "copied" && outcome.wrong) && <Button label={copy ? "Go to the copy" : "Go to the chat"} onPress={() => onOpen(chat)} />}
        <Button primary label="Close" onPress={onClose} />
      </View>
    </View>
  );
}
