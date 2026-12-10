/* One of Claude's own sub-agents (bridge/agents.py), as a pane of a Main-area tab
 * (lib/itemtabs `agent`): opened from an AGENT plate's open ↗, the agents pill, or a
 * sidebar row, it docks beside the chat the way a file does (lib/splits openDocked).
 * Its header says what it is and how long it took; under it, its run, drawn by
 * RunStream over its own transcript exactly as the chat draws a turn.
 *
 * It replaced the AGENTS dialog: the roster that dialog kept on its left is the
 * sidebar's agent tree and the plates in the chat, so a pane only needs the one run. */
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { AgentActivity, StoreEvent, StoreTurn } from "../api";
import { main } from "../lib/queries";
import type { HudSettings } from "../lib/theme";
import { hhmm } from "../lib/surfaces";
import { fmtClock, fmtSpan, modelName, rosterSections } from "../lib/subagents";
import { RunStream } from "./RunStream";

export const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

/** Elapsed since an epoch-seconds stamp, as a roster span. */
export const fmtSince = (epochSec: number) =>
  !epochSec ? "" : fmtSpan(Date.now() / 1000 - epochSec);

/** Status glyph: the braille spinner while it runs, a hollow ring once it's
 *  done — the HUD's working vocabulary. A ring, not a tick: a parent that died
 *  leaves its agents done without their having finished. */
function Glyph({ running, frame }: { running: boolean; frame: number }) {
  return <span className="agm-g">{running ? SPIN[frame % SPIN.length] : <i className="agm-ring" />}</span>;
}

/** What the main agent asked, in the AGENT plate's oracle italic — three lines
 *  shut, all of it on a click. A later turn is a message it sent the agent. */
function Brief({ text, first, at }: { text: string; first: boolean; at: number }) {
  const [open, setOpen] = useState(false);
  const lines = text.split("\n").length;
  return (
    <div className="agm-brief" data-open={open || undefined}>
      <div className="agm-bl">{first ? "Brief" : "Message"}<em>from the main agent{at ? ` · ${hhmm(at)}` : ""}</em></div>
      <div className="agm-bt">{text.replace(/\n{2,}/g, "\n")}</div>
      {(lines > 3 || text.length > 280) && (
        <button type="button" className="agm-more" onClick={() => setOpen((o) => !o)}>
          {open ? "clip the brief ↑" : `the whole brief · ${lines} lines ↓`}
        </button>
      )}
    </div>
  );
}

/** One agent's run, drawn the way the chat draws a turn — RunStream over its
 *  own transcript (bridge/agents.agent_activity): the brief, the WORK zone (open
 *  while it runs, hosting the working indicator), the ANSWER. */
function Run({ sessionId, agentId, run, hud }: {
  sessionId: string; agentId: string; run?: string; hud?: HudSettings;
}) {
  const [turns, setTurns] = useState<StoreTurn[]>([]);
  const [events, setEvents] = useState<StoreEvent[]>([]);
  const [running, setRunning] = useState(false);
  const feedRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);           // following the tail until you scroll up

  // Read by cursor (lib/queries meta.extra), each answer's events appended once (meta.take),
  // every second while it runs.
  const cursor = useRef(0);
  const o = main.agentActivity({ session: sessionId, agent: agentId, workflow: run });
  useQuery({
    ...o, staleTime: 0, gcTime: 0,
    refetchInterval: running ? o.refetchInterval : false,
    meta: {
      extra: () => ({ cursor: cursor.current }),
      take: (a: AgentActivity) => {
        cursor.current = a.next_cursor;
        // `?? []`: a bundle copied live ahead of a restart meets the old backend's shape.
        setTurns(a.turns ?? []);
        if (a.events.length) setEvents((prev) => [...prev, ...a.events]);
        setRunning(a.status === "running");
      },
    },
  });

  useEffect(() => {
    // A frame later: RunStream settles its zones in a commit after this one.
    const id = requestAnimationFrame(() => {
      const el = feedRef.current;
      if (el && running && stick.current) el.scrollTop = el.scrollHeight;
    });
    return () => cancelAnimationFrame(id);
  }, [events, running]);

  const byTurn = useMemo(() => {
    const m = new Map<string, StoreEvent[]>();
    for (const e of events) m.set(e.turn_id, [...(m.get(e.turn_id) ?? []), e]);
    return m;
  }, [events]);

  return (
    <div ref={feedRef} className="mscroll agm-scroll" data-style="dossier"
         onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}
         style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: "var(--t13)", lineHeight: 1.6, overflowWrap: "break-word" }}>
      {turns.map((t, i) => {
        const last = i === turns.length - 1;
        const live = running && last;
        const evs = byTurn.get(t.id) ?? [];
        return (
          <div key={t.id} className="dturn flex flex-col gap-2" data-last={last || undefined}>
            {t.prompt ? <Brief text={t.prompt} first={i === 0} at={t.started} /> : null}
            {evs.length > 0 || live ? (
              <div className="dreply relative space-y-1.5">
                <RunStream events={evs} turnId={t.id} turnStarted={t.started} ended={!live} working={live}
                  readOnly hud={hud} openResults={hud?.openResults ?? false}
                  foldsOpen={live || (hud?.foldsOpen ?? false)} compact={hud?.layout === "compact"} />
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

export function AgentRunPane({ sessionId, agentKey, hud }: { sessionId: string; agentKey: string; hud?: HudSettings }) {
  // The session's roster: the same query the agents pill polls, so the two share one read.
  const key = main.agents({ session: sessionId });
  const q = useQuery({ ...key, refetchInterval: (qq) => ((qq.state.data?.running ?? 0) > 0 ? 1500 : false) });
  const sel = useMemo(() => {
    const d = q.data;
    return d ? rosterSections(d.agents, d.workflows ?? [], "").flatMap((s) => s.items).find((i) => i.key === agentKey) : undefined;
  }, [q.data, agentKey]);
  const running = sel?.a.status === "running";
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!running) return;                       // no spinner, no clock, once it's done
    const id = setInterval(() => setTick((t) => t + 1), 110);
    return () => clearInterval(id);
  }, [running]);
  const now = Date.now() / 1000;
  if (!sel) {
    return <div className="agm-pane"><p className="ct-note">{q.isPending ? "Reading the session's agents…" : q.isError ? `Couldn't read the session's agents: ${q.error.message}` : "This agent isn't in its session's roster any more."}</p></div>;
  }
  return (
    <div className="agm-pane">
      <div className="agm-rhead">
        <Glyph running={running} frame={tick} />
        <span className="agm-rt" title={sel.a.description || sel.a.agent_type}>{sel.a.description || sel.a.agent_type}</span>
        <span style={{ flex: 1 }} />
        <span className="agm-facts">
          {[sel.a.agent_type.split(":").pop(), modelName(sel.a.model),
            running ? fmtClock(now - sel.a.started_at) : fmtLong(sel.a.updated_at - sel.a.started_at),
            sel.a.tools ? `${sel.a.tools} tools` : ""].filter(Boolean).join(" · ")}
        </span>
        <span className="agm-chip" data-live={running || undefined}>{running ? "working" : "done"}</span>
      </div>
      <Run key={sel.key} sessionId={sessionId} agentId={sel.a.agent_id} run={sel.run} hud={hud} />
    </div>
  );
}

/** The run header's span, to the second: 14m 02s, 1h 12m. */
function fmtLong(s: number): string {
  s = Math.max(0, Math.round(s));
  return s >= 3600 ? fmtSpan(s) : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
}
