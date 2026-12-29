/* One chat, step by step: what can be done with it, the look before the yes, and what came of it.
   Used on a page of its own and inside the archived chats. */
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { View } from "react-native";
import { badTitle, cleanTitle, fieldStart, nameHidden, tagLabel, TITLE_MAX, whyNamed, type ChatAction, type ChatReview, type ManagedChat, type ManageOutcome, type ManageProblem } from "../../../shared/chatManagement/index.ts";
import { Field, Note, useAct } from "../projects/parts";
import { Button, Group, Label, PickRow, Txt, useLook } from "../sidebar";
import type { Management } from "./manage";
import { Fact, Go, Page, Trouble, useAsked, useAway, useHere } from "./parts";

export interface ChatHooks {
  /** That desktop's lists changed, or may have: read them again. Called once for each change that was sent. */
  onChanged: (chat: { nodeId: string; chatId: string }) => void;
  /** A person closed the page of a chat they just archived: leave it if it is the one on screen. */
  onArchived?: (chat: ManagedChat) => void;
  /** Go to this chat. */
  onOpen?: (chat: ManagedChat) => void;
}
export interface ChatStepsProps extends ChatHooks {
  open: boolean; manage: Management; nodeId: string; chatId: string;
  /** The desktop's name as the sidebar shows it. */
  desktop: string;
  /** Where the first step's Back leads. Left out: the page closes. */
  onBack?: () => void;
  onClose: () => void;
  /** Opens copying and moving for this chat (chatCopyMove). Left out: not offered. */
  onCopyMove?: () => void;
}

type Step = { k: "menu" } | { k: "rename"; /** The field began empty, as for a job. */ empty: boolean } | { k: "review"; review: ChatReview } | { k: "stopped"; problem: ManageProblem; action: ChatAction } | { k: "after"; review: ChatReview; outcome: ManageOutcome };

const verb = (a: ChatAction): string => (a.do === "rename" ? "Rename" : a.do === "restore" ? "Reopen" : a.as === "done" ? "Archive as done" : "Archive as abandoned");
const TITLES = { menu: "Manage chat", rename: "Rename chat", stopped: "Not changed", after: "Manage chat" } as const;

export function ChatSteps({ open, manage, nodeId, chatId, desktop, onChanged, ...on_ }: ChatStepsProps) {
  const here = useHere(), onClose = here(on_.onClose), onBack = on_.onBack && here(on_.onBack), onArchived = on_.onArchived && here(on_.onArchived), onOpen = on_.onOpen && here(on_.onOpen), onCopyMove = on_.onCopyMove && here(on_.onCopyMove);
  const at = `${nodeId}/${chatId}`, chats = manage.at(nodeId), { stars } = manage;
  const now = useAsked(at, () => chats.look(chatId)), act = useAct();
  const [step, setStep] = useState<Step>({ k: "menu" }), [name, setName] = useState(""), [note, setNote] = useState<string | null>(null), [sent, setSent] = useState(false);
  useSyncExternalStore(stars.subscribe, stars.version);
  useAway(manage, () => { if (!act.busy) setStep((s) => (s.k === "review" ? { k: "menu" } : s)); }, now.again);

  const chat = now.value?.chat ?? null, on = now.value?.desktop ?? desktop;
  const menu = () => { setStep({ k: "menu" }); now.again(); };
  const look = (action: ChatAction) => act.run(() => chats.review(chatId, action), (r) => setStep(r.ok ? { k: "review", review: r.value } : { k: "stopped", problem: r.problem, action }));
  const go = (review: ChatReview) => {
    setSent(true);
    act.run(() => chats.confirm(review, { confirmed: true }), (r) => {
      setSent(false);
      // Also after a problem: what was on screen may be old.
      onChanged({ nodeId, chatId });
      setStep(r.ok ? { k: "after", review, outcome: r.value } : { k: "stopped", problem: r.problem, action: review.action });
    });
  };
  const gone = step.k === "after" && step.outcome.state === "done" && step.outcome.chat.hidden ? step.outcome.chat : null;
  const leave = (how: () => void) => () => { how(); if (gone) onArchived?.(gone); };
  const back = step.k === "menu" || step.k === "after" ? onBack && leave(onBack) : menu;

  let body: ReactNode;
  if (step.k === "review") body = <Look review={step.review} busy={act.busy} onNo={menu} onYes={() => go(step.review)} />;
  else if (step.k === "stopped") body = <Trouble problem={step.problem} desktop={on} onAgain={() => (step.problem.kind === "stale" ? menu() : look(step.action))} />;
  else if (step.k === "after") body = <After {...step} busy={act.busy} onAgain={menu} onReopen={() => look({ do: "restore" })} onOpen={onOpen && ((c) => { onClose(); onOpen(c); })} onClose={leave(onClose)} />;
  else if (now.problem) body = <Trouble problem={now.problem} desktop={on} onAgain={now.again} />;
  else if (!chat) body = <Note say>{`Asking ${desktop}…`}</Note>;
  else if (step.k === "rename") {
    // A chat whose title turns out to be one not to show has no field with it either.
    const hid = nameHidden(chat), typed = hid && !step.empty ? "" : name, why = badTitle(typed), same = cleanTitle(typed) === chat.title, left = TITLE_MAX - [...cleanTitle(typed)].length;
    body = (
      <>
        {hid && <Note>{`${whyNamed(chat, on)} Type a new name to replace it there. Nothing changes before you have looked at it and said yes${chat.job ? `, and this phone goes on calling the chat “${chat.name}”` : ""}.`}</Note>}
        <Field label={hid ? `New name on ${on}` : "Name"} value={typed} onChange={(s) => { setName(s); setStep({ k: "rename", empty: hid }); }} disabled={act.busy} />
        <Note say={!!typed && !!why} tone={typed && why ? "bad" : "quiet"}>{typed && why ? why : same ? "This is its name now." : `${left} characters left.`}</Note>
        <Buttons no="Cancel" yes={act.busy ? "Checking…" : "Review"} busy={act.busy} disabled={!!why || same} onNo={menu} onYes={() => look({ do: "rename", title: typed })} />
      </>
    );
  } else {
    const can = now.value!.canManage && !chat.copy, starred = stars.has({ nodeId, chatId });
    body = (
      <>
        <Label>This chat</Label>
        <Group>
          <Fact first name="Name">{chat.name}</Fact>
          <Fact name="Project">{chat.projectName}</Fact>
          <Fact name="Where it shows">{chat.hidden ? `Archived: ${tagLabel(chat.tag)}` : `In the lists of ${on}`}</Fact>
        </Group>
        {nameHidden(chat) && <Note>{`${whyNamed(chat, on)}`}</Note>}
        <Label>Only on this phone</Label>
        <Group>
          <PickRow first kind="switch" label="Star" sub="Puts it first in your lists here. The desktop doesn't get this star, nor this phone the desktop's." on={starred}
            onPress={here(() => { setNote(null); void stars.set({ nodeId, chatId }, !starred).then((ok) => { if (!ok) setNote("This phone couldn't save the star."); }); })} />
        </Group>
        {!!note && <Note say tone="bad">{note}</Note>}
        <Label>{`On ${on}`}</Label>
        {can ? (
          <Group>
            <Go first label="Rename" disabled={act.busy} onPress={() => { setName(fieldStart(chat)); setStep({ k: "rename", empty: nameHidden(chat) }); }} />
            {chat.hidden
              ? <Go label="Reopen" sub="Puts it back in the lists. Starts nothing." disabled={act.busy} onPress={() => look({ do: "restore" })} />
              : <>
                <Go label="Archive as done" sub="Out of the lists. Everything in it stays." disabled={act.busy} onPress={() => look({ do: "hide", as: "done" })} />
                <Go label="Archive as abandoned" sub="The same, marked as given up." disabled={act.busy} onPress={() => look({ do: "hide", as: "abandoned" })} />
                {onCopyMove && <Go label="Copy or move" sub="A second chat from this one, or another project." disabled={act.busy} onPress={onCopyMove} />}
              </>}
          </Group>
        ) : <Note>{chat.copy ? "This is a copy of a chat on another machine. Rename or archive it on that machine." : `Renaming and archiving need full access on ${on}. Someone can change this phone's access there, under Paired devices.`}</Note>}
        {act.busy && <Note say>{`Checking on ${on} what this would touch…`}</Note>}
      </>
    );
  }
  return (
    <Page open={open} title={step.k === "review" ? `${verb(step.review.action)}?` : TITLES[step.k]} on={on} top={step.k} busy={sent && act.busy} onBack={back} onClose={leave(onClose)}>{body}</Page>
  );
}

function Buttons({ yes, no, busy, disabled, onYes, onNo }: { yes: string; no: string; busy: boolean; disabled?: boolean; onYes: () => void; onNo: () => void }) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 14 }}>
      <Button label={no} disabled={busy} onPress={onNo} />
      <Button primary label={yes} disabled={busy || disabled} onPress={onYes} />
    </View>
  );
}

/** Everything a yes rests on: which desktop, project and chat, what changes, and what stays. */
function Look({ review, busy, onYes, onNo }: { review: ChatReview; busy: boolean; onYes: () => void; onNo: () => void }) {
  const { desktop, chat, action, scope, notes } = review, hid = nameHidden(chat);
  return (
    <>
      <Label>What changes</Label>
      <Group>
        <Fact first name="Desktop">{desktop}</Fact>
        <Fact name="Project">{chat.projectName}</Fact>
        <Fact name={action.do !== "rename" ? "Chat" : hid ? "Its name on this phone" : "Name now"}>{`${chat.name}\nid …${chat.chatId.slice(-6)}`}</Fact>
        {action.do === "rename" && <Fact name={hid ? `New name on ${desktop}` : "New name"}>{action.title}</Fact>}
        <Fact name="Reaches">{scope}</Fact>
      </Group>
      <Label>Good to know</Label>
      {hid && <Note>{`${whyNamed(chat, desktop)}${action.do !== "rename" ? "" : ` The new name takes its place there${chat.job ? ". On this phone the chat keeps this one." : " and here."}`}`}</Note>}
      {notes.map((n) => <Note key={n}>{n}</Note>)}
      <Buttons no="Cancel" yes={busy ? `Asking ${desktop}…` : verb(action)} busy={busy} onNo={onNo} onYes={onYes} />
    </>
  );
}

function After({ review, outcome, busy, onAgain, onReopen, onOpen, onClose }: { review: ChatReview; outcome: ManageOutcome; busy: boolean; onAgain: () => void; onReopen: () => void; onOpen?: (c: ManagedChat) => void; onClose: () => void }) {
  const { c } = useLook(), { desktop, action } = review;
  if (outcome.state === "unsure") {
    return (
      <View style={{ gap: 8, paddingTop: 12, alignItems: "flex-start" }}>
        <Note say tone="care">{`${desktop}'s answer was lost, so it isn't known whether this was done. It was not sent again.`}</Note>
        <Note>{outcome.seen ? `When this phone looked just now, the chat ${nameHidden(outcome.seen) ? `“${outcome.seen.name}” ${outcome.seen.title === review.chat.title ? "still had its old name there" : "had another name there than before"}` : `was still called “${outcome.seen.name}”`} and was ${outcome.seen.hidden ? "archived" : "in the lists"}. The change may still arrive.` : "The chat couldn't be read either."}</Note>
        <Button label="Look at the chat again" onPress={onAgain} />
      </View>
    );
  }
  const { chat, read, startedMeanwhile } = outcome;
  return (
    <View style={{ gap: 8, paddingTop: 16, alignItems: "flex-start" }}>
      <Txt size={17} w="700" lead={1.4} color={c.txb} accessibilityRole="alert" accessibilityLiveRegion="assertive">
        {action.do === "rename" ? nameHidden(chat) ? `${desktop} calls it “${action.title}” now. This phone ${chat.job ? "goes on calling" : "calls"} it “${chat.name}”.` : `It is called “${action.title}” now.` : action.do === "hide" ? `Archived on ${desktop}.` : `Back in the lists of ${desktop}.`}
      </Txt>
      {read && <Note>The answer was lost, but the chat shows the change.</Note>}
      {action.do === "rename" && chat.title !== action.title && <Note tone="care">{nameHidden(chat) ? `Somebody gave it another name on ${desktop} right after.` : `Somebody named it “${chat.name}” right after.`}</Note>}
      {action.do !== "rename" && chat.hidden !== (action.do === "hide") && <Note tone="care">Somebody changed that again right after.</Note>}
      {startedMeanwhile && <Note say tone="care">A turn started in this chat just as it was archived. It goes on out of sight. Reopen the chat to follow it.</Note>}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 6 }}>
        {chat.hidden && action.do === "hide" && <Button label="Reopen" disabled={busy} onPress={onReopen} />}
        {action.do === "restore" && onOpen && <Button label="Go to the chat" onPress={() => onOpen(chat)} />}
        <Button primary label="Close" disabled={busy} onPress={onClose} />
      </View>
    </View>
  );
}
