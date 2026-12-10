import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { main, reread } from "../lib/queries";
import { useMultiOn } from "../lib/multistore";
import type { AgentsInfo, SessionStatus } from "../api";
import type { HudSettings } from "../lib/theme";
import { openAgent, rosterSections, setRoster } from "../lib/subagents";
import { bgView } from "../lib/clisignals";
import { SPIN, fmtSince } from "./AgentRun";
import { Spinner } from "./ui";

/** The subagent readout above the composer: how many are working, on what, and
 *  how far through the fan-out this turn is. Click to open a run. Nothing
 *  here is live-state — the roster is derived from the files Claude Code writes,
 *  and an agent only counts as running while its session's process is alive.
 *  Once the turn has answered with tasks still running in the background
 *  (status `background`), it counts those instead, shells too, from Claude
 *  Code's own list: how many, the newest, the bar, the oldest's age. A click
 *  opens an agent's run as a pane beside the chat (components/AgentRun): the
 *  newest one working, else the newest one; with only shells, they're its tooltip. */
export function AgentsPill({
  sessionId,
  running,
  hud,
  bg,
}: {
  sessionId: string | null;
  running: boolean;
  hud?: HudSettings;
  /** The open session's status; only `background` reads here. */
  bg?: SessionStatus | null;
}) {
  const multiOn = useMultiOn();
  const [hov, setHov] = useState(false);
  const [data, setData] = useState<AgentsInfo | null>(null);
  const [tick, setTick] = useState(0);
  const runningRef = useRef(running);
  runningRef.current = running;

  // Polled every 1.5 s while the session or one of its agents runs; read again on a turn's edges.
  const key = main.agents({ session: sessionId ?? "" });
  const q = useQuery({ ...key, enabled: !!sessionId,
    refetchInterval: (qq) => (runningRef.current || (qq.state.data?.running ?? 0) > 0 ? 1500 : false) });
  const edge = useRef(running);
  useEffect(() => {
    if (edge.current === running) return;
    edge.current = running;
    if (sessionId) void reread(key.queryKey);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, sessionId]);
  useEffect(() => {
    const d = q.data;
    if (!d || !sessionId) return;
    setData(d);
    setRoster(d);            // the transcript's AGENT plates read it (lib/subagents)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data]);

  useEffect(() => () => setRoster(null), [sessionId]);

  // Spinner frame + live elapsed, only while something is actually working.
  const working = (data?.running ?? 0) > 0;
  useEffect(() => {
    if (!working) return;
    const id = setInterval(() => setTick((t) => t + 1), 110);
    return () => clearInterval(id);
  }, [working]);

  const back = bgView(bg);
  if (!sessionId || (!back && (!data || data.total === 0))) return null;
  const all = data ? [...data.agents, ...(data.workflows ?? []).flatMap((w) => w.agents)] : [];
  const live = all.filter((a) => a.status === "running");
  const done = data ? data.total - data.running : 0;
  const oldest = live.reduce((m, a) => (a.started_at && a.started_at < m ? a.started_at : m),
                             Number.POSITIVE_INFINITY);
  // The newest one carries the most useful "what is it doing" — the oldest is
  // usually the long tail everyone forgot about.
  const newest = live.reduce<typeof live[number] | null>(
    (m, a) => (!m || a.started_at > m.started_at ? a : m), null);
  const busy = working || !!back;
  // What a click opens: the newest agent working, else the newest one (rosterSections' order).
  const qd = q.data;
  const pick = qd ? (() => {
    const items = rosterSections(qd.agents, qd.workflows ?? [], "").flatMap((x) => x.items);
    return [...items].reverse().find((i) => i.a.status === "running") ?? items.find((i) => i.a.status !== "running") ?? items[0];
  })() : undefined;
  const tint = busy ? "var(--ok)" : "var(--txd)";
  return (
    <>
      <button
        onClick={() => { if (pick) openAgent(pick.key, sessionId, pick.a.description || pick.a.agent_type); }}
        onMouseEnter={() => setHov(true)} onMouseLeave={() => setHov(false)}
        title={back ? bg!.bg!.map((t) => `▶ ${t.desc || t.type}`).join("\n")
          : all.map((a) => `${a.status === "running" ? "▶" : "✓"} ${a.description || a.agent_type}`)
                  .join("\n") || "subagents"}
        style={{ appearance: "none", cursor: "pointer", alignSelf: "flex-start", maxWidth: "100%",
                 display: "inline-flex", alignItems: "center", gap: 8,
                 border: `1px solid color-mix(in srgb, ${tint} ${busy ? 40 : 26}%, transparent)`,
                 background: `color-mix(in srgb, ${tint} ${hov ? 14 : busy ? 8 : 4}%, transparent)`,
                 color: tint, fontFamily: "inherit", fontSize: "var(--t11)",
                 letterSpacing: 0.5, padding: "4px 12px", borderRadius: 999,
                 transition: "background .15s ease, border-color .15s ease" }}
      >
        {back ? (
          <Spinner className="h-[9px] w-[9px] flex-none border-[1.5px] opacity-100" />
        ) : working ? (
          <span style={{ fontFamily: "'JetBrains Mono',monospace", flex: "0 0 auto",
                         width: 9, textAlign: "center" }}>
            {SPIN[tick % SPIN.length]}
          </span>
        ) : (
          <span style={{ width: 6, height: 6, borderRadius: "50%", flex: "0 0 auto",
                         border: `1.5px solid ${tint}`, boxSizing: "border-box" }} />
        )}
        <span style={{ flex: "0 0 auto" }}>
          {back ? `${back.n} in background` : working ? `${data!.running} working` : `${data!.total} agents ran`}
        </span>
        {(back ? back.desc : working && newest?.description) && (
          <span className="pill-desc" style={{ color: "var(--txm)", overflow: "hidden", minWidth: 0,
                         textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {back ? back.desc : newest!.description}
          </span>
        )}
        {busy && (
          <>
            {/* done / total, so a long fan-out reads as progress, not a number */}
            <span style={{ flex: "0 0 auto", width: 34, height: 3, borderRadius: 2,
                           background: "color-mix(in srgb, var(--txd) 35%, transparent)" }}>
              <span style={{ display: "block", height: "100%", borderRadius: 2,
                             width: `${Math.round((back ? back.frac : done / data!.total) * 100)}%`,
                             background: tint, transition: "width .4s ease" }} />
            </span>
            <span style={{ flex: "0 0 auto", color: "var(--txd)",
                           fontVariantNumeric: "tabular-nums" }}>
              {back ? fmtSince(back.oldest) : Number.isFinite(oldest) ? fmtSince(oldest) : ""}
            </span>
          </>
        )}
      </button>
      {/* The way into the Agents view (components/AgentsView), wherever the header's switch is or isn't. */}
      {multiOn && (
        <button type="button" onClick={() => window.dispatchEvent(new CustomEvent("hud:agents-view"))}
          title="Open the Agents view: who's working, what they're doing, what they said"
          style={{ appearance: "none", cursor: "pointer", alignSelf: "flex-start", display: "inline-flex", alignItems: "center", gap: 6,
                   border: "1px solid color-mix(in srgb, var(--acc) 40%, transparent)", background: "color-mix(in srgb, var(--acc) 8%, transparent)",
                   color: "var(--acc)", fontFamily: "inherit", fontSize: "var(--t11)", letterSpacing: 0.5, padding: "4px 12px", borderRadius: 999 }}>
          Agents view ↗
        </button>
      )}
    </>
  );
}
