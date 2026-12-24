/** A pin belongs to one chat, including when several chats are mounted in a grid.
 *  Transcript buttons and Session share a query. Only the panel renders the saved
 *  words, so an old pin doesn't have to mount its turn until you jump to it. */
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpLeft, ChevronRight, ListTodo, Pin, PinOff } from "lucide-react";
import { api, type MessagePin } from "../api";
import { main } from "../lib/queries";
import { stripViews } from "../lib/dataview";
import { dropNoPath, parseFrame, promptLabel } from "../lib/multi";
import { requestReveal } from "../lib/reveal";
import { hhmm, useClock12 } from "../lib/surfaces";
import { Attachments } from "./Attachments";
import { sourceKey } from "../lib/followups";
import { SaveFollowUp } from "./ButlerFollowups";
import { Markdown } from "./Markdown";
import { notify } from "./hud/Notifications";
import "./MessagePins.css";

const key = (turn: string, seq: number | null) => `${turn}:${seq ?? "prompt"}`;
const Pins = createContext<{ session: string; saved: Set<string> } | null>(null);

export function useMessagePins(session?: string | null) {
  return useQuery({ ...main.messagePins({ session: session ?? "" }), enabled: !!session });
}

export function PinProvider({ session, children }: { session?: string | null; children: ReactNode }) {
  const { data } = useMessagePins(session);
  const value = useMemo(() => session && data
    ? { session, saved: new Set(data.map((p) => key(p.turn, p.seq))) } : null, [session, data]);
  return <Pins.Provider value={value}>{children}</Pins.Provider>;
}

function PinButton({ session, turn, seq, pinned, inPanel }: {
  session: string; turn: string; seq: number | null; pinned: boolean; inPanel?: boolean;
}) {
  const [saving, setSaving] = useState(false);
  const label = pinned ? "Unpin message" : "Pin message to Session";
  const Icon = inPanel ? PinOff : Pin;
  return (
    <button type="button" className="msg-pin" aria-label={label} title={label}
      aria-pressed={inPanel ? undefined : pinned} disabled={saving}
      onClick={async (e) => {
        e.stopPropagation();
        setSaving(true);
        try { await api.pinMessage(session, turn, seq, !pinned); }
        catch { notify("error", pinned ? "Couldn’t remove the pin" : "Couldn’t pin this message"); }
        finally { setSaving(false); }
      }}>
      <Icon size={14} fill={pinned && !inPanel ? "currentColor" : "none"} aria-hidden />
    </button>
  );
}

export function PinMessage({ turn, seq, copies }: {
  turn: string; seq: number | null | undefined; copies?: number[];
}) {
  const pins = useContext(Pins);
  if (!pins || !turn || seq === undefined) return null;
  // A text block pinned as it streamed can now be drawn as a result.
  const source = pins.saved.has(key(turn, seq)) ? seq
    : copies?.find((s) => pins.saved.has(key(turn, s))) ?? seq;
  return <PinButton session={pins.session} turn={turn} seq={source} pinned={pins.saved.has(key(turn, source))} />;
}

type Jump = (turn: string, key?: string) => void;

function PinnedRow({ session, pin, onJump, butler, task }: { session: string; pin: MessagePin; onJump: Jump; butler?: string; task?: number }) {
  const [follow, setFollow] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const h12 = useClock12();
  const { kind, turn, seq, at, attachments } = pin;
  const prompt = kind === "prompt" || kind === "steer";
  const frame = prompt ? parseFrame(pin.text) : null;
  const mine = prompt && (!frame || frame.kind === "user");
  const author = mine ? "You" : kind === "question" ? "Question" : frame?.from ?? "Agent";
  const text = prompt ? (frame?.body ?? dropNoPath(pin.text)) : stripViews(pin.text);
  const preview = promptLabel(text).trim().slice(0, 320).replace(/^#{1,6} +/, "").replace(/\*\*(.+?)\*\*/g, "$1")
    || (attachments.length ? "Attachment" : "View in chat");
  const date = at != null ? new Date(at * 1000) : null;
  const expand = expanded ? "Collapse message" : "Expand message";
  return (
    <div className="msg-pin-row">
      <div className="msg-pin-head">
        <button type="button" className="msg-pin-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
          aria-label={expand} title={expand}>
          <ChevronRight size={13} aria-hidden />
          <strong>{author}</strong>
          {at != null && date && <time title={date.toLocaleString()}>
            {date.toDateString() === new Date().toDateString() ? hhmm(at, h12)
              : date.toLocaleDateString(undefined, { month: "short", day: "numeric" })}
          </time>}
        </button>
        {butler && <button className="msg-pin" type="button" aria-label="Save as follow-up" title="Save as a follow-up on the Butler’s board"
          aria-expanded={follow} onClick={() => setFollow(!follow)}><ListTodo size={15} aria-hidden /></button>}
        <button className="msg-pin" type="button" aria-label="Show in chat" title="Show in chat"
          onClick={() => onJump(turn, requestReveal(turn, seq))}>
          <ArrowUpLeft size={16} aria-hidden />
        </button>
        <PinButton session={session} turn={turn} seq={seq} pinned inPanel />
      </div>
      {butler && follow && <SaveFollowUp session={butler} source={sourceKey(turn, seq)} task={task}
        onClose={(saved) => { setFollow(false); if (saved) notify("info", "Saved to the Butler’s Follow-ups"); }} />}
      {expanded ? (
        <div className="msg-pin-body">
          {text && <Markdown breaks={mine}>{text}</Markdown>}
          {!text && !attachments.length && <span>Use Show in chat to open the original view.</span>}
          {!!attachments.length && <Attachments items={attachments} />}
        </div>
      ) : (
        <button type="button" className="msg-pin-preview" aria-expanded={false} onClick={() => setExpanded(true)}>
          {preview}
        </button>
      )}
    </div>
  );
}

export function PinnedMessages({ session, pins, onJump, open, onToggle, butler, task }: {
  butler?: string; task?: number;
  session: string; pins: MessagePin[]; onJump: Jump; open: boolean; onToggle: () => void;
}) {
  return (
    <section className="sq-isl sq-tcard msg-pins">
      <button type="button" className="sq-head" aria-expanded={open} onClick={onToggle}>
        <Pin size={13} aria-hidden /><span className="sq-lab caps">Pinned messages</span>
        <span className="sq-cap">{pins.length}</span>
        <span className="sq-chev" aria-hidden><ChevronRight size={12} strokeWidth={2.6} /></span>
      </button>
      {open && pins.map((pin) =>
        <PinnedRow key={key(pin.turn, pin.seq)} session={session} pin={pin} onJump={onJump} butler={butler} task={task} />)}
    </section>
  );
}
