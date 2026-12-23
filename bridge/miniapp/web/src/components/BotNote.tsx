import { useLayoutEffect, useRef, useState } from "react";
import {
  ArchiveRestore, Bot, ChevronRight, Clock, MailCheck, MessageCircleCheck, RotateCcw, Send, TriangleAlert, type LucideIcon,
} from "lucide-react";
import { botLine, botMore, botWords, type BotAct } from "../lib/butleract";
import "./botnote.css";

// What the Butler did to an agent, where it happened in the chat: who, and the first line of what it
// said. The note opens to all of it, as it was sent (picked by the user from three designs, 2026-12-23).
// Plain text, not Markdown: it shows what the agent got. Same file in both apps.

const ICON: Record<string, LucideIcon> = {
  started: Bot, queued: Clock, added: Clock, held: Clock, sent: Send, delivered: MailCheck,
  resumed: RotateCcw, reopened: ArchiveRestore, answered: MessageCircleCheck, failed: TriangleAlert,
};

const LONG = 1200;   // past this, a second way to close it sits at the end
// The transcript unmounts a turn you scroll away from: what you opened stays open when it's back.
const opened = new Set<string>();

export function BotNote({ ev, at, onOpen }: { ev: BotAct; at?: number; onOpen: (session: string, project?: string | null) => void }) {
  const [open, setOpen] = useState(() => opened.has(ev.id));
  const [cut, setCut] = useState(false);
  const line = useRef<HTMLSpanElement>(null);
  const w = botWords(ev);
  const Icon = ICON[ev.action] ?? Bot;
  const first = botLine(ev);
  useLayoutEffect(() => {
    const el = line.current;
    if (!el) return;
    const look = () => setCut(el.scrollWidth > el.clientWidth + 1);
    look();
    const ro = new ResizeObserver(look);
    ro.observe(el);
    return () => ro.disconnect();
  }, [first, open]);
  const flip = () => {
    if (open) opened.delete(ev.id); else opened.add(ev.id);
    setOpen(!open);
  };
  const more = open || cut || botMore(ev);
  const title = <><span className="bn-n">#{ev.n}</span> <span className="bn-name">{ev.title}</span></>;
  const time = at ? new Date(at * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false }) : "";
  return (
    <div className="bn" data-tone={w.tone} role="group" aria-label={`${w.verb} #${ev.n} ${ev.title}`}>
      <div className="bn-head">
        <Icon size={15} strokeWidth={2} aria-hidden className="bn-icon" />
        <span className="bn-verb">{w.verb}</span>
        {ev.session ? (
          <button type="button" className="bn-task" title={`Open the session of #${ev.n}`} onClick={() => onOpen(ev.session!, ev.project)}>{title}</button>
        ) : <span className="bn-task">{title}</span>}
        <span className="bn-why">{[w.why, time].filter(Boolean).join(" · ")}</span>
      </div>
      {ev.error ? <p className="bn-err">{ev.error}</p> : null}
      {first ? (
        <div className="bn-note" data-open={open || undefined}>
          {open ? (
            <div className="bn-said" id={`bn-${ev.id}`}>
              {ev.said?.trim() ? ev.said.trim() : ev.qa?.map((x, i) => (
                <p key={i} className="bn-qa"><span>{x.q}</span>{x.a}</p>
              ))}
              {(ev.said?.length ?? 0) > LONG ? <button type="button" className="bn-less" onClick={flip}>Show less</button> : null}
            </div>
          ) : <span ref={line} className="bn-line">{first}</span>}
          {more ? (
            <button type="button" className="bn-tog" aria-expanded={open} aria-controls={open ? `bn-${ev.id}` : undefined}
              aria-label={`${open ? "Hide" : "Show"} the full ${w.label}`} onClick={flip}>
              <ChevronRight size={15} aria-hidden />
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
