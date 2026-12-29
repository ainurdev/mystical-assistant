/* The composer's left side: attach, how the chat runs, what waits in the queue. It fills
   ChatBody's `extras`; everything it opens rises as a sheet of its own. */
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import type { ModelAsk, ModelHandoff } from "../../../shared/actionPalette/index.ts";
import { controlRights } from "../../../shared/node/index.ts";
import { sayMode, type ChatSession, type Snapshot } from "../../../shared/sessions/index.ts";
import type { ChatExtras } from "../sessions";
import { Icon, Tap, Txt, useLook } from "../sidebar";
import { AttachSheet, filesLabel, StagedFiles } from "./Files";
import { Glyph, TAP, useStore } from "./parts";
import { shownRun } from "./mode.ts";
import type { PhoneControls } from "./phone.ts";
import { waitingIn, type Queue } from "./queue.ts";
import { QueueSheet } from "./QueueSheet";
import type { ShowMessage } from "./Find";
import { modelName, RunSheet, type ReviewAgent } from "./RunSheet";
import { elsewhere, plural } from "./words.ts";

const EVERY_MS = 10_000;
/** Below this the bar has room for the mode only. */
const NARROW = 190;

/** Where the stop of a queue's turn is looked at first. */
type ReviewStop = (now: Snapshot, job: string) => void;
/** Beside the chat's Stop: it stops one turn, not what was queued. `waits` null: this phone can't see the queue now. */
export function StopNote({ waits, onPause }: { waits: number | null; onPause?: () => void }) {
  const { c } = useLook();
  if (waits === 0) return null;
  return (
    <View testID="stop-note" style={{ paddingHorizontal: 8, paddingTop: 4 }}>
      <Txt size={13} lead={1.35} color={c.warn}>{waits === null ? "After Stop, prompts queued earlier, or a helper's message, can still start work." : "After Stop, the next waiting prompt can start by itself."}</Txt>
      {onPause && <Tap label="Pause the queue first" onPress={onPause} style={{ minHeight: TAP, justifyContent: "center" }}><Txt size={13.5} w="600" color={c.acc}>Pause the queue first…</Txt></Tap>}
    </View>
  );
}

function QueueLine({ queue, now, desktop, mode, controls, onReviewStop }: { queue: Queue; now: Snapshot; desktop: string; mode: string; controls: PhoneControls; onReviewStop?: ReviewStop }) {
  const { c, theme } = useLook();
  const q = useStore(queue), [open, setOpen] = useState<"" | "list" | "pause">("");
  const live = now.turn.state === "live", online = now.link === "online", doubt = !!now.draft.unsure?.queue;
  // Read when a turn starts or ends, and now and then while one runs: others add to it too.
  const at = JSON.stringify([(now.chat as { cwd?: unknown } | null)?.cwd, now.chat?.node, now.chat?.project]), asked = useRef<string | null>(null);
  useEffect(() => {
    if (!online) return;
    void queue.read(asked.current !== at);
    asked.current = at;
    if (!live) return;
    const t = setInterval(() => { if (!queue.get().reading) void queue.read(); }, EVERY_MS);
    return () => clearInterval(t);
  }, [queue, online, live, now.turn.id, at]);
  // Only what was drawn counts as seen: Queue goes there or nowhere.
  const to = live ? q.to : null, key = to?.key ?? null;
  useEffect(() => { queue.saw(key); }, [queue, key]);
  const waits = waitingIn(q.list).length, failed = q.list?.items.filter((i) => i.status === "failed").length ?? 0;
  const text = [waits ? `${waits} waiting` : "", q.list?.paused ? "paused" : "", failed ? `${failed} didn't finish` : ""].filter(Boolean).join(", ") || (doubt ? "Look at the queue" : "");
  return (
    <>
      {!!to && <Txt testID="queue-place" size={13} lead={1.35} color={c.txm} style={{ paddingHorizontal: 8, paddingTop: 4 }}>{`Queue waits on ${desktop} and starts only here: ${to.words}`}</Txt>}
      {!!text && (
        <Tap label={`Queue on ${desktop}: ${text}`} onPress={() => setOpen("list")} style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: TAP, paddingHorizontal: 10, borderRadius: theme.radius.m }}>
          <Glyph name="queue" size={18} color={c.txm} />
          <Txt size={13.5} color={q.list?.paused || failed || doubt ? c.warn : c.txm} style={{ flexShrink: 1 }}>{text}</Txt>
          <Icon name="chevron-right" size={16} color={c.txd} />
        </Tap>
      )}
      {live && <StopNote waits={!q.list || q.problem ? null : q.list.paused ? 0 : waits} onPause={q.list && !q.list.paused && !q.problem ? () => setOpen("pause") : undefined} />}
      <QueueSheet queue={queue} desktop={desktop} open={!!open} first={open === "pause" ? "pause" : undefined} live={live && !now.turn.lingering} mode={mode}
        others={async () => (now.chat ? controls.others(now.nodeId, now.chat) : null)} onReviewStop={onReviewStop && ((job) => onReviewStop(now, job))} onClose={() => setOpen("")} />
    </>
  );
}

const NO_HANDOFF: Pick<ModelHandoff, "get" | "subscribe"> = { get: () => null, subscribe: () => () => {} };

export function ComposerControls({ controls, now, session, machineName, onShowMessage, onReviewAgent, onReviewStop, onPaste, handoff }: {
  onPaste?: (now: Snapshot) => void; controls: PhoneControls; now: Snapshot; session: ChatSession; machineName?: string; onShowMessage?: ShowMessage; onReviewAgent?: ReviewAgent; onReviewStop?: ReviewStop;
  /** From the palette: opens the Model step of exactly this chat, and picks nothing. */
  handoff?: ModelHandoff;
}) {
  const { c, theme } = useLook();
  const { nodeId, chatId, chat } = now, desktop = now.desktop?.info.name ?? machineName ?? "The desktop";
  const tray = useStore(controls.trays.of(nodeId, chatId));
  const [open, setOpen] = useState<"attach" | "run" | null>(null), [width, setWidth] = useState(0);
  const [seek, setSeek] = useState<ModelAsk | null>(null), asked = useStore(handoff ?? NO_HANDOFF);
  useEffect(() => { const a = asked && handoff?.take(nodeId, chatId); if (a) { setSeek(a); setOpen("run"); } }, [asked, handoff, nodeId, chatId]);
  const turn = now.turn.id, row = useStore(controls.rowOf(nodeId, chatId)), view = useStore(controls.modes.of(nodeId, chatId));
  // The chat's own page leaves out a mode that its profile or the desktop decides; its list row has it,
  // and at `run` only the desktop's settings do.
  const project = chat?.project, unsaid = !!chat && !now.mode.id, profile = chat?.profile_id;
  useEffect(() => { if (unsaid && project !== undefined && now.link === "online") void controls.read(nodeId, { id: chatId, project }); }, [controls, nodeId, chatId, project, unsaid, profile, turn, now.link]);
  const vague = !!chat && now.access === "drive" && now.link === "online" && (!now.mode.id || !now.mode.now), last = useRef(chat);
  useEffect(() => { last.current = chat; });
  useEffect(() => { if (vague) void controls.modes.read(nodeId, chatId, last.current); }, [controls, nodeId, chatId, vague, profile, turn, chat?.model, chat?.effort]);
  // Something may have changed who runs it, or in what: what the chat itself remembers of that goes too.
  const doubt = view.ask?.why, asking = view.ask?.state, held = !!doubt || view.moving, wasHeld = useRef(held);
  useEffect(() => { if (wasHeld.current !== held) { wasHeld.current = held; void session.recheck({ decided: !held }); } }, [held, session]);
  // The question is read by itself once: now, or when nothing can arrive any more. Only a yes ends it.
  const { until } = view, online = now.link === "online", unread = asking === "unread";
  useEffect(() => {
    if (!doubt || !online || view.moving || (!until && !unread)) return;
    // When the wait is over this runs again without `until`, and then reads.
    const t = setTimeout(() => { if (until) controls.modes.sync(nodeId, chatId); else void controls.modes.read(nodeId, chatId, last.current); }, until ? Math.max(0, until - Date.now()) + 50 : 0);
    return () => clearTimeout(t);
    // Not on `unread`: a read that failed isn't repeated by itself.
  }, [controls, nodeId, chatId, doubt, until, online, view.moving]);
  const top = now.cards[0]?.ref.card, card = top && (top.kind === "question" || top.kind === "permission") ? { id: top.request_id, question: top.kind === "question" } : null;
  const waits = card?.id ?? null, meant = tray.answer;
  // The card the files were meant for is gone: they go with a message again.
  useEffect(() => { if (meant !== null && meant !== waits) controls.trays.answerWith(nodeId, chatId, null); }, [controls, nodeId, chatId, meant, waits]);
  useEffect(() => { controls.watching(nodeId, chatId, turn); }, [controls, nodeId, chatId, turn]);

  const { picker, trays } = controls, canPick = !!(picker.photos ?? picker.files ?? onPaste);
  const queue = chat && now.desktop && controlRights(now.desktop.rights.level).queue && !now.noQueue && !elsewhere(chat) ? controls.queue(nodeId, chat) : null;
  const run = shownRun(now, view, row), look = view.ask !== null || view.moving;
  const mode = sayMode(run.mode, desktop, { editor: now.mode.editor, agent: view.ask?.who?.agent || now.mode.who?.agent || row?.agent }), model = modelName(run.model), narrow = width > 0 && width < NARROW;
  const label = run.now || !run.mode ? mode.label : `Started in ${mode.label}`;
  return (
    <View testID="composer-controls" onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {queue && <QueueLine queue={queue} now={now} desktop={desktop} mode={label} controls={controls} onReviewStop={onReviewStop} />}
      {!queue && now.turn.state === "live" && <StopNote waits={null} />}
      <StagedFiles tray={tray} trays={trays} nodeId={nodeId} chatId={chatId} desktop={desktop} draft={now.draft.text} card={card} />
      {tray.busy === "sending" && <Txt size={13} color={c.txd} accessibilityLiveRegion="polite" style={{ paddingHorizontal: 8, paddingTop: 4 }}>{`Sending ${plural(tray.files.length, "file")} to ${desktop}. Large ones take a while.`}</Txt>}
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}>
        {canPick && (
          <Tap label={tray.busy === "reading" ? "Reading the files" : filesLabel(tray.files.length)} disabled={!!tray.busy || now.access !== "drive"} onPress={() => setOpen("attach")}
            style={{ width: 44, height: TAP, alignItems: "center", justifyContent: "center", borderRadius: theme.radius.m }}>
            <Glyph name="paperclip" size={20} color={tray.busy ? c.txd : c.txm} />
          </Tap>
        )}
        {!!chat && (
          <Tap label={`${view.unread ? "This phone can't confirm whether a change is pending. " : view.moving ? "Its profile or agent is being changed. " : look ? "Look at the mode first. " : ""}${label}, ${model}. Change how it runs`} onPress={() => setOpen("run")} style={{ flexShrink: 1, minWidth: 44, minHeight: TAP, justifyContent: "center", paddingHorizontal: 8, borderRadius: theme.radius.m }}>
            <Txt mono size={12.5} lead={1.25} color={mode.tone === "asks" && !look ? c.txm : c.warn} lines={2}>{label}</Txt>
            {look && <Txt size={13} w="600" color={c.warn} accessibilityLiveRegion="polite">{view.unread ? "Can't confirm" : view.moving ? "Being changed…" : "Look at this first"}</Txt>}
            {!narrow && <Txt mono size={12} lead={1.25} color={c.txd} lines={1}>{model}</Txt>}
          </Tap>
        )}
      </View>
      <AttachSheet picker={picker} tray={tray} trays={trays} nodeId={nodeId} chatId={chatId} desktop={desktop} open={open === "attach"} onClose={() => setOpen(null)} onPaste={onPaste && (() => onPaste(now))} />
      <RunSheet controls={controls} queue={queue} now={now} session={session} desktop={desktop} open={open === "run"} seek={seek} onClose={() => { setOpen(null); setSeek(null); }} onShowMessage={onShowMessage} onReviewAgent={onReviewAgent} />
    </View>
  );
}

/** ChatBody's `extras`. Keep the result: a new one each time draws the composer anew. */
export function chatExtras(controls: PhoneControls, o: { machineName?: string; onShowMessage?: ShowMessage; onReviewAgent?: ReviewAgent; onReviewStop?: ReviewStop; /** Pastes the clipboard's picture into this chat. */ onPaste?: (now: Snapshot) => void; handoff?: ModelHandoff } = {}): ChatExtras {
  return {
    options: (now, session) => <ComposerControls controls={controls} now={now} session={session} {...o} />,
    queue: controls.put,
    queueFits: ({ nodeId, chat }) => { const q = chat && controls.queue(nodeId, chat); return q ? { get: () => { const { fits, unfit } = q.get(); return fits === true || (unfit ?? ""); }, subscribe: q.subscribe } : null; },
  };
}
