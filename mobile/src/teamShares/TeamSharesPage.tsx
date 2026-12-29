/* The team shares of one desktop, over the whole screen. Every read is a press: opening the page asks
   for nothing. There is no button here that sends, continues, dismisses, clones or downloads; for
   those it says how the desktop does them. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AppState, Modal, ScrollView, View, type HostInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  ago, apart, isBusy, KIND, n, nameComing, nameGot, nameSent, peopleOf, sayComing, sayFacts, sayOnDesktop, sayOpen, sayRead, sayRelation, sayReview, saySent, saySentMore, sayTag, sentOf,
  type GotName, type OwnChat, type Person, type Received, type Room, type Sent, type SentName, type TeamShares,
} from "../../../shared/teamShares/index.ts";
import { useHold } from "../chatLinks/holds";
import { Button, Group, IconButton, Label, Txt, useLook } from "../sidebar";
import { focusOn, useNow } from "../sidebar/parts";
import { CopyView } from "./CopyView";
import { Asked, Buttons, Care, clockOf, Note, Row, Theirs, useRoom } from "./parts";

export interface TeamSharesPageProps {
  /** createTeamShares({ link }), once for the app, outside render. `sync` keeps it told of the desktops. */
  shares: TeamShares;
  nodeId: string;
  /** desktopName(…): two desktops with one name are told apart in it. */
  desktop: string;
  open: boolean;
  /** Start at what sharing this chat of yours would include. */
  review?: OwnChat | null;
  onClose: () => void;
}
type View_ = { k: "list" } | { k: "got" | "copy" | "sent"; id: string } | { k: "review" };
type Who = (p: Person) => string;

/** Over every button that asks for the list: it has an effect on the desktop. */
function BeforeRead({ desktop }: { desktop: string }) {
  const say = sayRead(desktop);
  return <><Note>{say.does}</Note><Care>{say.deletes}</Care></>;
}

function List({ room, desktop, who, now, onRead, onOpen }: { room: Room; desktop: string; who: Who; now: number; onRead: () => void; onOpen: (v: View_) => void }) {
  const { c } = useLook(), list = room.list?.value ?? null, fresh = list?.inbox.filter((r) => !r.opened && !r.continued) ?? [], seen = list?.inbox.filter((r) => r.opened || r.continued) ?? [];
  const names = nameSent(list?.sent ?? [], room.sources, desktop), came = list && nameGot(list, room, desktop), coming = nameComing(list?.coming ?? []);
  const tones = { ok: c.ok, warn: c.warn, err: c.err, plain: c.txm };
  const got = (r: Received, i: number) => <Row key={r.id} first={!i} mark={sayTag(r)} tone={r.relation === "back" ? c.purple : c.acc} label={came!.get(r)!.label} sub={`${KIND[r.kind]} from ${who(r.from)}, ${ago(r.sentAt, now)}`} onPress={() => onOpen({ k: "got", id: r.id })} />;
  return (
    <>
      {room.list && <Note>{`As ${desktop} said at ${clockOf(room.list.at)}${room.gate.online ? "" : `. It doesn't answer now`}. The team and what you sent can be from an earlier time: ${desktop} answers with what it has and asks Rivendell behind it.`}</Note>}
      {!isBusy(room.asked) && <BeforeRead desktop={desktop} />}
      <Asked slot={room.asked} desktop={desktop} busy={`Asking ${desktop}…`} again="Read again" onAgain={onRead} />
      {!room.asked && <Buttons><Button primary={!list} label={list ? "Read again" : "Read team shares"} onPress={onRead} /></Buttons>}
      {list?.error && <Care>{`${desktop} couldn't ask Rivendell, so its team and what you sent aren't all here. It said: ${list.error}`}</Care>}
      {!!list?.odd && <Care>{`${list.odd === 1 ? "One entry" : `${list.odd} entries`} can't be read by this app and ${list.odd === 1 ? "isn't" : "aren't"} shown. ${desktop} has all of them.`}</Care>}
      {list && (
        <>
          {!!list.coming.length && <><Label>Coming in</Label><Group>{list.coming.map((x, i) => <Row key={x.id} first={!i} label={coming[i]!} sub={sayComing(x, who)} />)}</Group></>}
          <Label>For you</Label>
          {fresh.length ? <Group>{fresh.map(got)}</Group> : <Note>Nothing is waiting for you.</Note>}
          {!!seen.length && <><Label>{`Opened on ${desktop}`}</Label><Group>{seen.map(got)}</Group></>}
          <Label>You sent</Label>
          {list.sent.length ? <Group>{list.sent.map((s, i) => {
            const st = saySent(s, now), name = names.get(s)!, turns = name.why === null ? null : s.facts.turns;
            return <Row key={s.id} first={!i} mark={st.text} tone={tones[st.tone]} label={name.label} sub={`${KIND[s.kind]} to ${who(s.to)}, ${s.state === "queued" ? "asked for" : s.state === "failed" ? "tried" : "sent"} ${ago(s.sentAt, now)}${turns === null ? "" : `, ${n(turns, "turn")}`}`} onPress={() => onOpen({ k: "sent", id: s.id })} />;
          })}</Group> : <Note>{list.error ? "Not known now." : "Nothing in the desktop's list."}</Note>}
          {!!list.people.length && <><Label>Team</Label><Group>{list.people.map((p, i) => <Row key={p.id} first={!i} label={who(p)} sub={p.on ? "Mystical is on" : p.seenAt === null ? "No Mystical linked yet" : `Mystical was last on ${ago(p.seenAt, now)}`} />)}</Group></>}
          <Label>Sharing one of yours</Label>
          <Note>{`Open the chat, then its Session tab, to see what sharing it would include. It is sent on ${desktop}, not from this phone.`}</Note>
        </>
      )}
    </>
  );
}

function GotDetail({ r, name, desktop, who, now, onRead }: { r: Received; name: GotName; desktop: string; who: Who; now: number; onRead: () => void }) {
  const { c } = useLook(), rel = sayRelation(r, desktop, name.own);
  return (
    <View style={{ gap: 12, paddingTop: 10 }}>
      <Txt size={18} w="700" lead={1.3} color={c.txb}>{name.label}</Txt>
      {name.why && <Note>{name.why}</Note>}
      <Note>{`${KIND[r.kind]} from ${who(r.from)}, ${ago(r.sentAt, now)}. ${sayFacts(r.kind, name.facts)}.`}</Note>
      {!!r.facts.unfinished && <Note>Part of it still ran when it was sent.</Note>}
      {rel && <Note>{rel}</Note>}
      {!!r.note && <><Theirs who={`${who(r.from)} wrote with it`} text={r.note} /><Note>It is their message. Nothing in it was done.</Note></>}
      {r.kind === "session" && (r.chat
        ? <><Note>{sayOpen(who(r.from), desktop)}</Note><Buttons><Button primary label="Read the chat here" onPress={onRead} /></Buttons></>
        : <Note>{`${desktop} has no copy of its text.`}</Note>)}
      <View>
        <Label>{`On ${desktop}, not here`}</Label>
        <Group>{sayOnDesktop(r, desktop).map((x, i) => <Row key={x.title} first={!i} label={x.title} sub={x.text} />)}</Group>
      </View>
    </View>
  );
}

function SentDetail({ s, name, desktop, who, now }: { s: Sent; name: SentName; desktop: string; who: Who; now: number }) {
  const { c } = useLook(), st = saySent(s, now);
  return (
    <View style={{ gap: 12, paddingTop: 10 }}>
      <Txt size={18} w="700" lead={1.3} color={c.txb}>{name.label}</Txt>
      {name.why && <Note>{name.why}</Note>}
      <Note>{`${KIND[s.kind]} to ${who(s.to)}, ${s.state === "queued" ? "asked for" : s.state === "failed" ? "tried" : "sent"} ${ago(s.sentAt, now)}.${s.state === "queued" || s.state === "failed" ? "" : ` ${sayFacts(s.kind, name.facts)}.`}`}</Note>
      <Txt w="600" lead={1.4} color={{ ok: c.ok, warn: c.warn, err: c.err, plain: c.txb }[st.tone]}>{st.text}</Txt>
      {!!s.note && <Theirs who="You wrote with it" text={s.note} />}
      {saySentMore(s, desktop).map((t) => <Note key={t}>{t}</Note>)}
    </View>
  );
}

function Review({ room, desktop, who, now, onRead }: { room: Room; desktop: string; who: Who; now: number; onRead: () => void }) {
  const { c } = useLook(), rv = room.review, slot = rv?.slot ?? null, got = slot?.k === "got" ? slot : null, job = rv?.chat.job ? rv.chat.title : null;
  return (
    <View style={{ gap: 10, paddingTop: 10 }}>
      {got ? (
        <>
          <Txt size={18} w="700" lead={1.3} color={c.txb}>{job ?? got.value.title}</Txt>
          <Note>{`As ${desktop} counted it at ${clockOf(got.at)}. Nothing was sent, and this app doesn't send it: the end of this page says how ${desktop} does.`}</Note>
          <Buttons><Button label="Count again" onPress={onRead} /></Buttons>
          {sayReview(got.value, sentOf(room.list, got.value.thread), who, desktop, now, job, !!rv?.chat.continued).map((p) => (
            <View key={p.title} style={{ gap: 8 }}>
              <Label>{p.title}</Label>
              {p.points.map((x) => (x.care ? <Care key={x.text}>{x.text}</Care> : <Note key={x.text}>{x.text}</Note>))}
            </View>
          ))}
        </>
      ) : <Asked slot={slot} desktop={desktop} busy={`${desktop} is going through the chat to count what would go…`} again="Count again" onAgain={onRead} />}
    </View>
  );
}

export function TeamSharesPage({ shares, nodeId, desktop, open, review, onClose }: TeamSharesPageProps) {
  const { c, still } = useLook(), inset = useSafeAreaInsets(), room = useRoom(shares, nodeId), now = useNow(), head = useRef<HostInstance>(null);
  const [at, setAt] = useState<View_[]>([{ k: "list" }]), top = at.at(-1)!, reviewed = review?.id ?? null;
  // Another desktop, another chat to review, or opened anew: from the beginning.
  useEffect(() => { if (open) setAt([reviewed ? { k: "review" } : { k: "list" }]); }, [open, nodeId, reviewed]);
  // Closed or somewhere else, a teammate's text isn't kept.
  useEffect(() => { if (open) return () => { shares.closeCopy(nodeId); shares.closeReview(nodeId); }; }, [open, shares, nodeId]);
  useEffect(() => { const sub = AppState.addEventListener("change", (s) => { if (s === "background") shares.pause(); }); return () => sub.remove(); }, [shares]);
  const step = "id" in top ? `${top.k}/${top.id}` : top.k;
  useEffect(() => { if (open) focusOn(head); }, [open, step]);
  useHold(open);

  const list = room?.list?.value ?? null, who = apart(peopleOf(list));
  const row = top.k === "got" || top.k === "copy" ? list?.inbox.find((r) => r.id === top.id) : undefined, name = list && room && row ? nameGot(list, room, desktop).get(row)! : null, sent = top.k === "sent" ? list?.sent.find((s) => s.id === top.id) : undefined;
  const go = (v: View_) => setAt((was) => [...was, v]);
  const back = at.length > 1 ? () => { if (top.k === "copy") shares.closeCopy(nodeId); setAt((was) => was.slice(0, -1)); } : undefined;
  const title = { list: "Team shares", got: "Sent to you", copy: name?.label ?? "A teammate's chat", sent: "You sent", review: "What sharing would include" }[top.k];
  const gone = !list ? <>
    {room?.asked?.k === "no" && <BeforeRead desktop={desktop} />}
    <Asked slot={room?.asked ?? null} desktop={desktop} busy={`Asking ${desktop}…`} again="Read again" onAgain={() => void shares.read(nodeId)} />
    <Note>What was read before isn't kept. Go back to the list.</Note>
  </> : <Note>{`This isn't in ${desktop}'s list any more. A newer version may have taken its place, or it was dismissed there or ran out. Go back to the list.`}</Note>;
  const copy = room?.copy && row && room.copy.share === row.id ? room.copy : null;

  let body: ReactNode;
  if (!room) body = <Note>{`${desktop} isn't paired with this phone now, so nothing of it is shown.`}</Note>;
  else if (top.k === "list") body = <List room={room} desktop={desktop} who={who} now={now} onRead={() => void shares.read(nodeId)} onOpen={go} />;
  else if (top.k === "got") body = row && name ? <GotDetail r={row} name={name} desktop={desktop} who={who} now={now} onRead={() => { go({ k: "copy", id: row.id }); void shares.openCopy(nodeId, row.id); }} /> : gone;
  else if (top.k === "sent") body = room.list && sent ? <SentDetail s={sent} name={nameSent(room.list.value.sent, room.sources, desktop).get(sent)!} desktop={desktop} who={who} now={now} /> : gone;
  else if (top.k === "copy") body = gone;
  else body = room.review && review && room.review.chat.id === review.id ? <Review room={room} desktop={desktop} who={who} now={now} onRead={() => void shares.review(nodeId, review)} /> : (
    <View style={{ gap: 10, paddingTop: 10 }}>
      <Txt size={18} w="700" lead={1.3} color={c.txb}>{review?.title || "This chat"}</Txt>
      <Note>{`${desktop} goes through the whole chat, its helpers and its pictures, and counts what sharing it would send. That can take it a moment. Only the counts, its title, its project and its branch come to this phone. Nothing goes to anyone, and Rivendell isn't asked.`}</Note>
      {review?.job && <Note>{`That is what this phone calls ${review.continued ? "it" : "the job's chat"}. The title that ${desktop} has for it, and would send, can be the first words of ${review.continued ? "a" : "the"} job's prompt. It comes with the counts and isn't shown here.`}</Note>}
      {review && <Buttons><Button primary label="Count what would go" onPress={() => void shares.review(nodeId, review)} /></Buttons>}
    </View>
  );
  return (
    <Modal visible={open} animationType={still ? "none" : "slide"} onRequestClose={back ?? onClose} statusBarTranslucent navigationBarTranslucent supportedOrientations={["portrait", "landscape"]} onShow={() => { focusOn(head); }}>
      <View testID="team-shares" accessibilityViewIsModal onAccessibilityEscape={back ?? onClose} style={{ flex: 1, backgroundColor: c.canvas, paddingTop: inset.top, paddingLeft: inset.left, paddingRight: inset.right }}>
        <View style={{ flexDirection: "row", alignItems: "center", minHeight: 56, paddingLeft: back ? 2 : 18, paddingRight: 6, borderBottomWidth: 1, borderBottomColor: c.line }}>
          {back && <IconButton icon="chevron-left" label="Back" onPress={back} />}
          <View ref={head} accessible accessibilityRole="header" accessibilityLabel={`${title}, on ${desktop}`} accessibilityState={{ busy: isBusy(room?.asked ?? null) }} style={{ flex: 1, paddingVertical: 6 }}>
            <Txt size={17} w="700" color={c.txb} lines={2}>{title}</Txt>
            <Txt size={13} color={c.info}>{desktop}</Txt>
          </View>
          <IconButton icon="x" label="Close" onPress={onClose} />
        </View>
        {copy && room && row ? (
          <CopyView copy={copy} who={who(row.from)} sender={(b) => who(b.from)} desktop={desktop} bottom={inset.bottom}
            onAgain={() => void shares.openCopy(nodeId, row.id)} onOlder={() => void shares.older(nodeId)} onBefore={() => void shares.readBefore(nodeId)} />
        ) : (
          <ScrollView key={step} style={{ flex: 1 }} contentContainerStyle={{ width: "100%", maxWidth: 640, alignSelf: "center", gap: 4, paddingHorizontal: 16, paddingTop: 8, paddingBottom: inset.bottom + 24 }}>{body}</ScrollView>
        )}
      </View>
    </Modal>
  );
}
