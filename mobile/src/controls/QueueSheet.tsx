/* A chat's queue: what runs, what waits and in which order, and what became of the rest. Only
   what the desktop says it takes for a row is offered (`can`). */
import { useEffect, useState } from "react";
import { TextInput, View } from "react-native";
import type { Chat, QueueItem } from "../../../shared/node/index.ts";
import { withoutReport } from "../../../shared/deviceRuns/index.ts";
import { sayMode } from "../../../shared/sessions/index.ts";
import { makerLabel } from "../shell/chatLabel.ts";
import { Button, Icon, Label, Tap, Txt, useLook } from "../sidebar";
import { LinkRow, Note, Sheet, TAP, useStore } from "./parts";
import { ownEnded, waitingIn, type Queue } from "./queue.ts";
import type { Shown } from "./rows.ts";
import { plural, takes } from "./words.ts";

const EVERY_MS = 4000;
/** Chats offered to move a prompt to. */
const MOST = 20;
/** By the sidebar's rule: a chat's own title can be the start of a message that isn't for show. */
const nameOf = (x: Chat): string => makerLabel(x, x.title ?? "") || "Untitled chat";

/** A second question, about one row. `chats`: null while they are read. */
type Sure = { id: string; what: "remove" | "stop" | "again" | "pause" | "clear" } | { id: string; what: "move"; chats: Chat[] | null; why?: string; to?: Chat; /** Where it would run there. Undefined: that desktop can't say. Null: asked. */ at?: Shown | null };
interface Editing { item: QueueItem; text: string; changed: boolean }

export function QueueSheet({ queue, desktop, open, first, live, mode, others, onReviewStop, onClose }: {
  queue: Queue; desktop: string; open: boolean;
  /** Opens on the question whether to pause. */
  first?: "pause";
  /** A turn runs in this chat, so "now" means into that turn. */
  live: boolean;
  /** What this chat runs in, in words. */
  mode: string;
  /** The chats a prompt can move to. */
  others: () => Promise<Chat[] | null>;
  /** Opens the review of stopping this turn, once this sheet is closed. */
  onReviewStop?: (job: string) => void; onClose: () => void;
}) {
  const { c, theme, face } = useLook();
  const now = useStore(queue), { list } = now;
  const [shown, setShown] = useState<string | null>(null), [sure, setSure] = useState<Sure | null>(null), [edit, setEdit] = useState<Editing | null>(null);
  useEffect(() => {
    if (!open) return;
    void queue.read();
    const t = setInterval(() => { if (!queue.get().reading) void queue.read(); }, EVERY_MS);
    return () => clearInterval(t);
  }, [open, queue]);

  // Asked for from beside Stop. It is only a question: nothing pauses until it is answered.
  useEffect(() => { if (open && first === "pause") { setSure({ id: "", what: "pause" }); void queue.recheck(); } }, [open, first, queue]);
  const waiting = waitingIn(list), own = ownEnded(list), running = list?.items.filter((i) => i.status === "running") ?? [];
  const over = list?.items.filter((i) => i.status === "failed" || i.status === "done").reverse() ?? [];
  const stale = !!now.problem, stuck = !!now.busy || stale, held = stuck || !!now.held;
  const close = () => { setSure(null); queue.dismiss(); onClose(); };
  const save = async () => {
    if (!edit) return;
    const got = await queue.edit(edit.item, edit.text);
    if (got.state === "saved") setEdit(null);
    else if (got.state === "changed") { queue.dismiss(); setEdit((e) => e && { ...e, item: got.now, changed: true }); }
  };

  const box = { overflow: "hidden", borderWidth: 1, borderColor: c.line, borderRadius: theme.radius.l, backgroundColor: c.panel3 } as const;
  const move = async (id: string) => {
    setSure({ id, what: "move", chats: null });
    const chats = await others();
    setSure((s) => (s?.id === id && s.what === "move" ? { ...s, chats: chats ?? [], why: chats ? undefined : `${desktop}'s chats couldn't be read.` } : s));
  };
  const choose = async (s: Extract<Sure, { what: "move" }>, to: Chat) => {
    const asked = queue.placeFor(to);
    setSure({ ...s, to, ...(asked ? { at: null } : {}) });
    const at = await asked;
    if (at) setSure((now) => (now?.what === "move" && now.id === s.id && now.to === to ? { ...now, at } : now));
  };
  const ask = (text: string, keep: string, go: string, off: boolean, act: () => void) => (
    <>
      <Txt size={14} lead={1.45} color={c.txm}>{text}</Txt>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Button primary label={keep} onPress={() => setSure(null)} />
        <Button label={go} disabled={off} onPress={() => { setSure(null); act(); }} />
      </View>
    </>
  );
  const next = waiting.length > 0 && !list?.paused;
  const askPause = () => { setSure({ id: "", what: "pause" }); void queue.recheck(); };
  /** What becomes of a paused queue this phone can't start again. */
  const stays = now.resumes === "yes" ? "" : ` ${now.resumes === "no" ? "This phone can't resume it" : "This phone may not be able to resume it"}, because a queued prompt could run in another folder than this chat's. Resume it on ${desktop}, or remove what waits and send it from here when no turn runs.`;
  const second = (i: QueueItem, s: Sure) => {
    let body;
    if (s.what === "move") {
      const { to, chats, why, at } = s;
      body = to ? ask(`Move it to "${nameOf(to)}"? It starts there at once when that chat is free. Mode there: ${sayMode(to.permission_mode, desktop, { agent: to.agent }).label}. ${sayMode(to.permission_mode, desktop, { agent: to.agent }).text}${at === undefined ? "" : ` ${at ? at.words : `Asking ${desktop} where it would run…`}`}`, "Keep it here", "Move it", held || (at !== undefined && !at?.ok), () => void queue.toChat(i, to, at?.ok ? at.key : undefined)) : (
        <>
          <Txt size={14} lead={1.45} color={c.txm}>{why ?? (!chats ? "Reading the other chats…" : chats.length ? "To which chat?" : "This project has no other chat there.")}</Txt>
          {!!chats?.length && <View style={box}>{chats.slice(0, MOST).map((x, n) => <LinkRow key={x.id} first={!n} label={sayMode(x.permission_mode, desktop, { agent: x.agent }).label} value={nameOf(x)} onPress={() => void choose(s, x)} />)}</View>}
          {(chats?.length ?? 0) > MOST && <Txt size={13} color={c.txd}>{`Only the first ${MOST} are shown.`}</Txt>}
          <View style={{ flexDirection: "row" }}><Button label="Keep it here" onPress={() => setSure(null)} /></View>
        </>
      );
    } else if (s.what === "remove") body = ask(i.status === "done" || i.status === "failed" ? "Take it off the list? Its turn stays in the chat." : "Remove it from the queue? Its words are lost.", "Keep it", "Remove", stuck, () => void queue.remove(i));
    else if (s.what === "stop") body = (
      <>
        {ask(`Stop this turn?${next ? ` The next waiting prompt can then start by itself, in ${mode}${now.held ? " and perhaps in another folder" : ""}.` : stale ? " Prompts queued earlier can still start." : ""}`, "Let it run", "Stop it", !!now.busy, () => void queue.stop(i).then((job) => { if (job && onReviewStop) { close(); onReviewStop(job); } }))}
        {next && <View style={{ flexDirection: "row" }}><Button label="Pause the queue first…" disabled={stuck} onPress={askPause} /></View>}
      </>
    );
    else body = ask(`${i.files && !i.mine ? `${desktop} no longer has ${i.files === 1 ? "the file" : `the ${i.files} files`} that went with it, so it would run without. ` : ""}It runs once more in full, in this chat's mode: ${mode}.`, "Don't run it", i.files && !i.mine ? "Run it without files" : "Run it again", held, () => void queue.again(i, { withoutFiles: !!i.files }));
    return <View style={{ gap: 8, paddingHorizontal: 12, paddingBottom: 12 }}>{body}</View>;
  };

  const editor = (e: Editing) => {
    const row = list?.items.find((i) => i.id === e.item.id), lost = !!list && (!row || !takes(row, "rewrite"));
    return (
      <View key={`edit-${e.item.id}`} style={{ gap: 8, padding: 12 }}>
        {e.changed && <Note tone="warn">{`It was changed on ${desktop} since you opened it, so yours isn't saved. It now reads: "${e.item.text}"`}</Note>}
        {lost && <Note tone="warn">It started or was removed, so it can't be changed. Your words are still here to copy.</Note>}
        <TextInput multiline value={e.text} onChangeText={(text) => setEdit({ ...e, text })} editable={!now.busy} accessibilityLabel="The queued prompt"
          selectionColor={c.acc} cursorColor={c.acc} keyboardAppearance={theme.light ? "light" : "dark"} textAlignVertical="top"
          style={[{ minHeight: 96, maxHeight: 220, padding: 12, borderWidth: 1, borderColor: c.acc, borderRadius: theme.radius.m, backgroundColor: c.panel, color: c.txb, fontSize: 16 }, face("400")]} />
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Button primary label={now.busy ? "Saving…" : e.changed ? "Replace it with mine" : "Save"} disabled={stuck || lost || !e.text.trim() || e.text.trim() === e.item.text.trim()} onPress={() => void save()} />
          <Button label={lost ? "Close" : "Don't save"} disabled={!!now.busy} onPress={() => setEdit(null)} />
        </View>
      </View>
    );
  };

  const row = (i: QueueItem, at: number, first: boolean) => {
    // `i` is what is acted on. What came back from a device run is only told of, and not to be edited here: the editor would show it.
    const drawn = withoutReport(i), report = drawn !== i;
    if (edit?.item.id === i.id) return editor(edit);
    const isOpen = shown === i.id, place = i.status === "queued" ? `${at + 1}` : "";
    const below = waiting[at + 1];
    const sub = [
      i.status === "running" ? "Running now" : i.status === "failed" ? (drawn.error ? `Didn't finish: ${drawn.error}` : "Didn't finish") : i.status === "done" ? "Done" : "",
      i.files ? `with ${plural(i.files, "file")}` : "", i.automatic ? "queued by Mystical, read only" : i.mine ? "from this phone" : i.mine === false ? "not from this phone, read only" : "",
    ].filter(Boolean).join(", ");
    const words = drawn.label ?? drawn.text;
    const canUp = i.status === "queued" && at > 0 && takes(i, "reorder"), canDown = i.status === "queued" && !!below && takes(below, "reorder");
    const removes = takes(i, "remove") && (i.status === "queued" || i.automatic === false);
    const any = (takes(i, "rewrite") && !report) || takes(i, "steer") || removes || takes(i, "cancel") || takes(i, "retry") || takes(i, "move") || canUp || canDown;
    return (
      <View key={i.id} style={{ borderTopWidth: first ? 0 : 1, borderTopColor: c.line }}>
        <Tap label={[place && `Number ${place}`, words, sub].filter(Boolean).join(", ")} hint={any ? "Shows what you can do with it" : undefined} state={{ expanded: isOpen, busy: now.busy === i.id }}
          onPress={() => { setSure(null); setShown(isOpen ? null : i.id); }}
          style={{ flexDirection: "row", gap: 10, minHeight: TAP, paddingHorizontal: 12, paddingVertical: 11 }}>
          {!!place && <Txt mono size={13} color={c.txd} style={{ minWidth: 16, paddingTop: 1 }}>{place}</Txt>}
          <View style={{ flex: 1, gap: 3 }}>
            <Txt lead={1.4} color={i.status === "done" ? c.txm : c.txh} lines={isOpen ? undefined : 3}>{words}</Txt>
            {!!sub && <Txt size={13} color={i.status === "failed" ? c.err : i.status === "running" ? c.ok : c.txd}>{sub}</Txt>}
          </View>
          <Icon name={isOpen ? "chevron-down" : "chevron-right"} size={18} color={c.txd} />
        </Tap>
        {isOpen && (sure?.id === i.id ? second(i, sure) : any ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 12, paddingBottom: 12 }}>
            {takes(i, "steer") && <Button label={live && !i.mine ? "Add to the work now" : "Send now"} disabled={held} onPress={() => void queue.sendNow(i)} />}
            {takes(i, "rewrite") && now.edits && !report && <Button label="Edit" disabled={stuck || !!edit} onPress={() => { queue.dismiss(); setEdit({ item: i, text: i.text, changed: false }); }} />}
            {takes(i, "rewrite") && !now.edits && <Txt size={13} lead={1.45} color={c.txd} style={{ width: "100%" }}>{`Its words can't be changed from here: ${desktop} could send the new ones into another folder or a turn that runs. Update Mystical there first.`}</Txt>}
            {takes(i, "bump") && at > 1 && <Button label="Make it the first" disabled={stuck} onPress={() => void queue.first(i)} />}
            {canUp && <Button label="Move up" disabled={stuck} onPress={() => void queue.move(i, "up")} />}
            {canDown && <Button label="Move down" disabled={stuck} onPress={() => void queue.move(i, "down")} />}
            {removes && <Button label="Remove…" disabled={stuck} onPress={() => setSure({ id: i.id, what: "remove" })} />}
            {takes(i, "move") && <Button label="Move to another chat…" disabled={held} onPress={() => void move(i.id)} />}
            {takes(i, "cancel") && <Button label="Stop…" disabled={!!now.busy} onPress={() => setSure({ id: i.id, what: "stop" })} />}
            {takes(i, "retry") && <Button label="Run again…" disabled={held} onPress={() => setSure({ id: i.id, what: "again" })} />}
            {i.mine && i.status === "queued" && !takes(i, "steer") && <Txt size={13} lead={1.45} color={c.txd} style={{ width: "100%" }}>No Send now while a turn is up. It keeps its place and starts by itself after that.</Txt>}
            {i.mine && i.status === "failed" && !takes(i, "retry") && <Txt size={13} lead={1.45} color={c.txd} style={{ width: "100%" }}>It may have run, in part or in full, so it can't be run again from here. Look at the chat first.</Txt>}
          </View>
        ) : <Txt size={13} color={c.txd} style={{ paddingHorizontal: 12, paddingBottom: 12 }}>{i.automatic ? `Mystical queued it itself, so it can only be read here.${i.status === "running" ? " Stop beside your message still stops its turn." : ""}` : i.mine === false ? `It was queued on ${desktop} or by another device, so it can only be read here. Change it there.` : i.mine ? (i.status === "running" ? "It runs now. Stop beside your message stops its turn." : "Nothing can be done with it from here.") : i.can ? "Nothing can be done with it from here." : `${desktop} doesn't say what its queue takes, so it can only be read here.`}</Txt>)}
      </View>
    );
  };
  const loose = edit && !waiting.some((i) => i.id === edit.item.id);

  return (
    <Sheet open={open} title={`Queue on ${desktop}`} tall top={now.note?.tone === "warn" ? now.note.text : now.problem} onClose={close}>
      <View testID="queue">
        {now.problem ? <Note tone="warn" action={<View style={{ flexDirection: "row" }}><Button label={now.reading ? "Reading…" : "Read again"} disabled={now.reading} onPress={() => void queue.read()} /></View>}>
          {list ? `${now.problem} This is the queue as it was last read.` : now.problem}</Note> : null}
        {!!now.note && <Note tone={now.note.tone}>{now.note.text}</Note>}
        {!!now.held && <Note tone="warn">{`${now.held} So nothing here can be made to run from this phone. You can still read, ${now.edits ? "edit, " : ""}order and remove what waits, pause the queue, and stop the turn.`}</Note>}
        {list?.paused && (
          <Note tone="warn" action={<View style={{ flexDirection: "row" }}><Button label="Resume" disabled={held} onPress={() => void queue.resume()} /></View>}>
            {`${waiting.length ? `Paused, so nothing starts by itself, Mystical's own updates included. A running turn goes on.${now.resumes === "yes" ? ` After Resume the next waiting prompt starts at once when the chat is free, in this chat's mode: ${mode}.` : ""}` : "Paused. What is queued now waits until it is resumed, Mystical's own updates included. A running turn goes on."}${stays}`}
          </Note>
        )}
        {!list && !now.problem && <Txt color={c.txd} style={{ paddingVertical: 14 }}>Reading the queue…</Txt>}
        {loose && <View style={[box, { marginTop: 10 }]}>{editor(edit)}</View>}
        {running.length > 0 && <><Label>Running</Label><View style={box}>{running.map((i, n) => row(i, n, !n))}</View></>}
        {!!list && <Label>{waiting.length ? "Waiting, in this order" : "Waiting"}</Label>}
        {!!list && (waiting.length ? <View style={box}>{waiting.map((i, n) => row(i, n, !n))}</View>
          : <Txt size={14} color={c.txd} style={{ paddingHorizontal: 2 }}>Nothing waits. While a turn runs, Queue puts your message here.</Txt>)}
        {waiting.length > 0 && <Txt size={13} lead={1.45} color={c.txd} style={{ paddingTop: 8, paddingHorizontal: 2 }}>{`Each runs in the mode this chat has when it starts, not the one it was queued in. Now: ${mode}.`}</Txt>}
        {!!list && !list.paused && (
          <View style={{ gap: 8, paddingTop: 12 }}>
            {sure?.what === "pause" ? ask(`Pause the queue? The running turn goes on, and nothing that waits starts until someone resumes it. That also holds Mystical's own updates: a Butler here stops hearing of its tasks.${stays}`, "Don't pause", "Pause it", stuck, () => void queue.pause())
              : <View style={{ flexDirection: "row" }}><Button label="Pause the queue…" disabled={stuck} onPress={askPause} /></View>}
          </View>
        )}
        {over.length > 0 && <><Label>Ended</Label><View style={box}>{over.map((i, n) => row(i, n, !n))}</View>
          <View style={{ gap: 8, paddingTop: 10 }}>
            {sure?.what === "clear" ? ask(`Take your ${plural(own.length, "ended prompt")} off this list, one after the other? They can't be run again from here then. Their turns stay in the chat.`, "Keep them", "Clear mine", stuck, () => void queue.clearOwn(own.map((i) => i.id)))
              : own.length > 0 && <View style={{ flexDirection: "row" }}><Button label="Clear mine…" disabled={stuck} onPress={() => setSure({ id: "", what: "clear" })} /></View>}
            {own.length < over.length && <Txt size={13} lead={1.45} color={c.txd} style={{ paddingHorizontal: 2 }}>The others stay: Mystical queued them, or it isn't sure that they are yours.</Txt>}
          </View></>}
      </View>
    </Sheet>
  );
}
