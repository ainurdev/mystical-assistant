/* The chat's pinned messages, for the Session tab. It names each by its kind, its time and its turn, and
   never by its words: those are in the chat, one tap away. */
import { useMemo, useState } from "react";
import { View } from "react-native";
import { closedFor, keyOf, numbered, pinName, placeOf, sayClosed, sayPinProblem, sayPlace, sayUnfit, type ChatRecord, type Pin, type PinBoard, type PinBoards, type Place } from "../../../shared/messagePins/index.ts";
import { Button, Group, Label, Txt, useLook } from "../sidebar";
import { PinGlyph } from "./glyph";
import { PinSteps, Say, type PinAsk } from "./PinSteps";
import { useBoard, usePins } from "./RowPins";
import { whenOf } from "./when";

export interface PinnedMessagesProps {
  boards: PinBoards; nodeId: string; chatId: string; desktop: string;
  record: ChatRecord | null;
  /** Whether the chat has older turns, or is reading some. */
  older: "none" | "more" | "loading";
  /** One page of older turns: ChatSession.loadOlder. One tap, one page. */
  onOlder: () => void;
  /** Leave this panel: the chat under it goes to the message. */
  onGo: () => void;
}

export function PinnedMessages({ boards, nodeId, chatId, desktop, record: given, older, onOlder, onGo }: PinnedMessagesProps) {
  const record = given?.nodeId === nodeId && given.chatId === chatId ? given : null, board = useBoard(boards, nodeId, chatId, record), now = usePins(board);
  const [ask, setAsk] = useState<{ what: PinAsk; on: boolean; board: PinBoard } | null>(null), closed = record ? closedFor(record) : "unread";
  const listed = useMemo(() => (record && now ? now.pins.map((pin) => ({ pin, place: placeOf(record, pin) })) : []), [record, now]);
  if (!board || !now || closed || !record) return closed === "received" ? null : <><Label>Pinned messages</Label><Say>{sayClosed(closed || "unread", desktop)}</Say></>;
  const turnOf = (p: Pin) => record.turns.findIndex((t) => t.id === p.turn) + 1;
  const editor = numbered(record.chat);
  return (
    <>
      <Label>Pinned messages</Label>
      {editor && <Say>{sayUnfit("numbered", desktop)}</Say>}
      {now.doubt && <Say tone="warn">{`${sayPinProblem({ kind: "uncertain", message: "" }, desktop)} Asked for: ${now.doubt.pinned ? "pin" : "unpin"}. It may still arrive.`}</Say>}
      {now.problem && <Say tone="warn">{sayPinProblem(now.problem, desktop)}</Say>}
      {now.state === "old" && <Say>{`As this phone last read them. ${record.online ? "" : `Changes need a connection to ${desktop}.`}`.trim()}</Say>}
      {now.state === "reading" && !listed.length && <Say>{`Asking ${desktop}…`}</Say>}
      {now.state === "ready" && !listed.length && <Say>{editor ? "No message is pinned in this chat." : "No message is pinned in this chat. Pin one with the pin under it."}</Say>}
      {!!listed.length && (
        <Group>
          {listed.map(({ pin, place }, i) => (
            <PinRow key={keyOf(pin)} first={!i} pin={pin} place={place} turn={turnOf(pin)} turns={record.turns.length} desktop={desktop} online={record.online} older={older} onOlder={onOlder}
              onGo={() => { board.aim(pin); onGo(); }} onUnpin={() => setAsk({ what: { k: "pin", pin }, on: true, board })} />
          ))}
        </Group>
      )}
      {!!now.more && <Say>{`${now.more} more are on ${desktop}.`}</Say>}
      {(now.state === "old" || (now.state === "none" && !!now.problem)) && record.online && <View style={{ alignItems: "flex-start", paddingTop: 8 }}><Button label="Read again" onPress={() => void board.read()} /></View>}
      {ask?.board === board && <PinSteps open={ask.on} board={board} ask={ask.what} desktop={desktop} onClose={() => setAsk({ ...ask, on: false })} />}
    </>
  );
}

function PinRow({ pin, place, turn, turns, desktop, online, first, older, onOlder, onGo, onUnpin }: {
  pin: Pin; place: Place; turn: number; turns: number; desktop: string; online: boolean; first: boolean; older: "none" | "more" | "loading"; onOlder: () => void; onGo: () => void; onUnpin: () => void;
}) {
  const { c } = useLook(), name = pinName(pin, place), where = sayPlace(place, desktop);
  const facts = [pin.at === null ? "" : whenOf(pin.at), turn ? `turn ${turn} of ${turns}` : "", pin.files ? `${pin.files} ${pin.files === 1 ? "file" : "files"}` : ""].filter(Boolean).join(", ");
  return (
    <View style={{ paddingHorizontal: 12, paddingVertical: 10, gap: 8, borderTopWidth: first ? 0 : 1, borderTopColor: c.line }}>
      <View accessible style={{ flexDirection: "row", gap: 10 }}>
        <View style={{ paddingTop: 2 }}><PinGlyph on size={16} color={place.at === "here" ? c.acc : c.txd} /></View>
        <View style={{ flex: 1, gap: 2 }}>
          <Txt w="500" color={c.txh}>{name}</Txt>
          {!!facts && <Txt size={13} color={c.txd}>{facts}</Txt>}
          {!!where && <Txt size={13} lead={1.4} color={c.txm}>{where}</Txt>}
        </View>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {place.at === "here" && <Button label="Show in chat" onPress={onGo} />}
        {place.at === "older" && older !== "none" && <Button label={older === "loading" ? "Reading…" : "Read up to 20 earlier turns"} disabled={!online || older === "loading"} onPress={onOlder} />}
        {/* Only what the chat shows can be told apart by the person who removes it. */ place.at === "here" && <Button label="Unpin" disabled={!online} onPress={onUnpin} />}
      </View>
    </View>
  );
}
