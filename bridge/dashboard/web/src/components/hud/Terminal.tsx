import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type MutableRefObject, type ReactNode, type RefObject } from "react";
import { AgentGrid, type MainCard } from "../AgentGrid";
import { TicketBrief, TicketList, TicketPart } from "./TicketMap";
import { AgentsView } from "../AgentsView";
import { ChatSearch } from "../ChatSearch";
import { openSession as openAgentSession } from "../../lib/devicerun";
import { promptLabel } from "../../lib/multi";
import { useMultiOn, useTreeRows } from "../../lib/multistore";
import { ProjectTile } from "../ui/ProjectTile";
import { SpunFrom, type SpunFromInfo } from "../SpinOffCard";
import { type AccountInfo, type CardAnswer, type DevServerInfo, type EnrichedSession, type NextItem, type SessionBrief, type SessionStatus } from "../../api";
import type { Turn } from "../../chat";
import type { Anchor } from "../../lib/scrollmem";
import { projectName, projectTint } from "../../lib/surfaces";
import { isJob } from "../../lib/jobs";
import { ChatImagesScope } from "../../lib/chatimages";
import { useAiFeatures } from "../../lib/ai";
import { SelectionPop } from "../SelectionPop";
import { chatPad, hairline } from "../../lib/shell";
import { useLoadingPhase } from "../../lib/loadingPhase";
import type { HudSettings } from "../../lib/theme";
import { Transcript, type TranscriptNav } from "../Transcript";
import type { LimitLive } from "../LimitCard";
import type { OpenFile } from "../Markdown";
import { HistoryView } from "../HistoryView";
import { NextView } from "../NextView";
import { FreshPanel, type FreshLocal } from "../FreshPanel";
import { ViewTabs, type View } from "./ViewTabs";
import { ScrollRail } from "./Checkpoints";
import { PrChip } from "./PrChip";
import { TaskChip } from "./TaskChip";
import { ChatChromeContext } from "../../lib/chatchrome";
import { HEAD_DEFAULT, fadeBand, fadeMask } from "../../lib/headlook";
import { isDeviceRun } from "../../lib/devicerun";
import { readOnly } from "../../lib/team";
import { DeviceTile } from "../DeviceRunPlate";
import { EarlierPlate, TeamTile } from "../TeamBar";
import { LiveHostCtx, type LiveHost } from "../LiveRow";

/** The header is an island this far in from the chat column's top and sides;
 *  16 clears the ScrollRail on the right edge. */
const ISLE_TOP = 8, ISLE_X = 16;
/** The island's bottom with only its header row: where a prompt counts as
 *  passed, the moment the island starts covering it. Parked at the top nothing
 *  has, so the LAST row stays folded. */
const ISLE_EDGE = ISLE_TOP + 40 + 2;
/** Height of the LAST row the island opens once a prompt has slid under it.
 *  Open, the island covers ISLE_EDGE + PEEK_H of the scroller: what
 *  `scroll-mt-[86px]` on the transcript's anchors (RunStream's: 94) clears. */
const PEEK_H = 28;

const FRESH_QUOTES = [
  "the prompt is blank, the potential is not.",
  "speak, and I shall translate intent into diffs.",
  "idle, but never asleep — what shall we ship?",
  "every great commit starts with an empty line.",
  "no tasks queued; the oracle grows restless.",
  "feed me an error and watch the sparks fly.",
  "a quiet terminal is a dangerous thing. let us fix that.",
  "ready to conjure — name your bug.",
];

function basename(rel: string | null | undefined): string | null {
  if (!rel) return null;
  const clean = rel.replace(/\/+$/, "");
  if (clean === "" || clean === "/") return "/";
  return projectName(clean);
}

// The assistant's idle expressions. Eyes + mouth are simple glowing primitives;
// faces are crossfaded (not morphed) so any shape pairs read smoothly.
const FACE_TEAL = "var(--acc)";
const EYE_GLOW = "0 0 8px var(--acc)";
type EyeV = "open" | "round" | "line" | "happy";
type MouthV = "smile" | "grin" | "flat" | "o";

function Eye({ v }: { v: EyeV }) {
  if (v === "happy") // an upward ∩ arc — a content squint
    return <span style={{ width: 13, height: 7, border: `2px solid ${FACE_TEAL}`, borderBottom: 0, borderRadius: "11px 11px 0 0", boxShadow: EYE_GLOW }} />;
  if (v === "line")
    return <span style={{ width: 12, height: 3, borderRadius: 3, background: FACE_TEAL, boxShadow: EYE_GLOW }} />;
  if (v === "round")
    return <span className="still-scene" style={{ width: 12, height: 12, borderRadius: "50%", background: FACE_TEAL, boxShadow: EYE_GLOW, animation: "eyeblink 5s infinite" }} />;
  return <span className="still-scene" style={{ width: 9, height: 13, borderRadius: 3, background: FACE_TEAL, boxShadow: EYE_GLOW, animation: "eyeblink 5s infinite" }} />;
}
function Mouth({ v }: { v: MouthV }) {
  if (v === "o")
    return <span style={{ width: 9, height: 9, border: `2px solid ${FACE_TEAL}`, borderRadius: "50%", opacity: 0.9 }} />;
  if (v === "flat")
    return <span style={{ width: 16, height: 2, borderRadius: 2, background: FACE_TEAL, opacity: 0.75 }} />;
  if (v === "grin")
    return <span style={{ width: 26, height: 13, border: `2px solid ${FACE_TEAL}`, borderTop: 0, borderRadius: "0 0 16px 16px", opacity: 0.9 }} />;
  return <span style={{ width: 22, height: 10, border: `2px solid ${FACE_TEAL}`, borderTop: 0, borderRadius: "0 0 14px 14px", opacity: 0.85 }} />;
}
const FACES: { eyeL: EyeV; eyeR: EyeV; mouth: MouthV }[] = [
  { eyeL: "open", eyeR: "open", mouth: "smile" },   // friendly
  { eyeL: "happy", eyeR: "happy", mouth: "grin" },  // delighted
  { eyeL: "round", eyeR: "round", mouth: "o" },     // curious
  { eyeL: "line", eyeR: "line", mouth: "flat" },    // calm
  { eyeL: "open", eyeR: "line", mouth: "smile" },   // a wink
];

/** The empty-session intro: the mystical assistant face, a rotating quote and
 *  a blinking "awaiting your command" caret, then FreshPanel — where the
 *  project stands and what is open off its default branch. Mounted whenever a
 *  project is known; unlike the strips it replaced, it does not wait on an AI switch. */
function FreshState({ project, branch, run, onOpenRun, local, step, leaving, onLeft }: {
  project: string | null;
  branch?: string | null;
  run?: DevServerInfo | null;
  onOpenRun?: () => void;
  local: FreshLocal;
  /** What a session being made waits on (a worktree being cut), said on the prompt line. */
  step?: string | null;
  /** The first turn has landed: the screen lifts off where it stood, over it. */
  leaving?: boolean;
  onLeft?: () => void;
}) {
  const [qi, setQi] = useState(0);
  const [face, setFace] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setQi((q) => q + 1), 7200);
    return () => clearInterval(id);
  }, []);
  // Drift through expressions on a long, unhurried interval.
  useEffect(() => {
    const id = setInterval(() => setFace((f) => (f + 1) % FACES.length), 10000);
    return () => clearInterval(id);
  }, []);
  return (
    <div onAnimationEnd={(e) => { if (e.target === e.currentTarget && e.animationName === "freshleave") onLeft?.(); }}
      style={{ height: "100%", minHeight: 330, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 14, textAlign: "center", animation: "mfadeup .5s ease backwards",
               // out of the flow at the spot it held (the content box's top), so the turn takes its place under it
               ...(leaving && { position: "absolute", top: ISLE_EDGE + 12, left: 0, right: 0, height: "auto", pointerEvents: "none", animation: "freshleave .2s cubic-bezier(.2,.8,.2,1) both" }) }}>
      <div style={{ position: "relative", width: 112, height: 112, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <svg viewBox="0 0 100 100" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", overflow: "visible", opacity: 0.5 }}>
          <circle className="still-scene" cx="50" cy="50" r="46" fill="none" stroke="var(--acc)" strokeWidth="1" strokeDasharray="5 9" style={{ transformOrigin: "50px 50px", animation: "introspin 11s linear infinite" }} />
          <circle className="still-scene" cx="50" cy="50" r="38" fill="none" stroke="color-mix(in srgb, var(--purple) 40%, transparent)" strokeWidth="1" strokeDasharray="3 13" style={{ transformOrigin: "50px 50px", animation: "introspinr 16s linear infinite" }} />
        </svg>
        <div className="still-scene" style={{ position: "relative", width: 72, height: 72, borderRadius: "50%", border: "1.5px solid color-mix(in srgb, var(--acc) 50%, transparent)", background: "radial-gradient(circle at 50% 36%,color-mix(in srgb, var(--acc) 16%, transparent),color-mix(in srgb, var(--panel2) 60%, transparent))", boxShadow: "0 0 28px color-mix(in srgb, var(--acc) 18%, transparent),inset 0 0 22px color-mix(in srgb, var(--acc) 10%, transparent)", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 10, animation: "bob 4.5s ease-in-out infinite" }}>
          {/* Expressions are stacked and crossfaded so the face dissolves
              between moods on the 10s interval rather than popping. */}
          <div style={{ position: "relative", width: 60, height: 42 }}>
            {FACES.map((f, i) => (
              <div key={i} aria-hidden style={{
                position: "absolute", inset: 0, display: "flex", flexDirection: "column",
                alignItems: "center", justifyContent: "center", gap: 9,
                opacity: i === face ? 1 : 0, transition: "opacity 1.3s ease",
              }}>
                <div style={{ display: "flex", gap: 16, alignItems: "center", height: 14 }}>
                  <Eye v={f.eyeL} /><Eye v={f.eyeR} />
                </div>
                <Mouth v={f.mouth} />
              </div>
            ))}
          </div>
        </div>
        <span className="still-scene" style={{ position: "absolute", top: 4, right: 8, color: "var(--purple)", fontSize: "var(--t13)", animation: "twinkle 3s infinite" }}>✦</span>
        <span className="still-scene" style={{ position: "absolute", bottom: 10, left: 4, color: "var(--acc)", fontSize: "var(--t10)", animation: "twinkle 4s infinite .5s" }}>✦</span>
        <span className="still-scene" style={{ position: "absolute", top: 26, left: -2, color: "var(--ok)", fontSize: "var(--t9)", animation: "twinkle 3.5s infinite 1s" }}>+</span>
      </div>
      <div style={{ maxWidth: 450 }}>
        <div className="caps" style={{ fontSize: "var(--t95)", letterSpacing: 3, color: "var(--txl)", marginBottom: 13 }}>
          {basename(project) || "workspace"} · fresh session
        </div>
        <div className="fresh-quote" style={{ fontSize: "var(--t16)", lineHeight: 1.55, color: "var(--txh)", fontStyle: "italic", minHeight: 50 }}>
          {/* the glow is a scene and pauses when the page is still; the entrance must not, or a quote
              that rotates in then would stay invisible */}
          <span key={qi} style={{ display: "inline-block", animation: "quotein .75s cubic-bezier(.2,.85,.25,1) backwards" }}>
            <span className="still-scene" style={{ animation: "quoteglow 7.2s ease-in-out infinite" }}>“{FRESH_QUOTES[qi % FRESH_QUOTES.length]}”</span>
          </span>
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 9, color: "var(--txd)", fontFamily: "'JetBrains Mono',monospace", fontSize: "var(--t12)" }}>
        <span className="fresh-pfx" style={{ color: "var(--purple)" }}>~ ❯</span>
        <span className="still-scene" style={{ letterSpacing: 2, background: "linear-gradient(90deg,var(--txl) 0%,var(--txl) 28%,#9fe9dd 50%,var(--txl) 72%,var(--txl) 100%)", backgroundSize: "200% 100%", WebkitBackgroundClip: "text", backgroundClip: "text", WebkitTextFillColor: "transparent", color: "transparent", animation: "awaitsweep 3s linear infinite" }}>{step || "awaiting your command"}</span>
        <span className="still-scene" style={{ width: 7, height: 14, background: "var(--acc)", display: "inline-block", boxShadow: "0 0 8px color-mix(in srgb, var(--acc) 70%, transparent)", animation: "caretbreath 1.5s ease-in-out infinite" }} />
      </div>
      {project && (
        <FreshPanel project={project} branch={branch} run={run}
                    onOpenRun={onOpenRun} local={local} />
      )}
    </div>
  );
}

/** The "channel tuning" loading state: a held, unstable scanline (the collapsed
 *  channel) that stays until the transcript is ready — then the viewport blooms open.
 *  Replaces a spinner so the channel-change transition spans the whole load.
 *
 *  `step` names the wait when we know it (a worktree being cut, a child starting):
 *  seconds of "TUNING SIGNAL…" reads as a hang, the same reason RunStream's boot
 *  row exists. Without one it stays generic. */
function ChannelTuning({ step }: { step?: string | null }) {
  return (
    <div style={{ height: "100%", minHeight: 330, position: "relative", overflow: "hidden", animation: "mfadeup .3s ease backwards" }}>
      <div aria-hidden style={{ position: "absolute", left: 0, right: 0, top: "50%", height: 2, transform: "translateY(-50%)", background: "var(--acc)", boxShadow: "0 0 20px 2px color-mix(in srgb, var(--acc) 80%, transparent), 0 0 4px var(--acc)", animation: "chanline 1.15s ease-in-out infinite" }} />
      <span style={{ position: "absolute", left: 0, right: 0, top: "calc(50% + 30px)", textAlign: "center", fontSize: "var(--t10)", letterSpacing: 3, background: "linear-gradient(90deg,var(--txl) 0%,var(--txl) 28%,#9fe9dd 50%,var(--txl) 72%,var(--txl) 100%)", backgroundSize: "200% 100%", WebkitBackgroundClip: "text", backgroundClip: "text", WebkitTextFillColor: "transparent", animation: "awaitsweep 2.4s steps(19) infinite", textTransform: "uppercase" }}>{step || "TUNING SIGNAL…"}</span>
    </div>
  );
}

/** The project's running app, in the header's caption. A dev server the bridge
 *  owns (the RUN bar, or the model's Run tool) is the one thing about this session
 *  that is alive outside the transcript — so it says the port and opens the
 *  TERMINAL tab, which is where its logs and the STOP button live. */
function RunChip({ run, onClick }: { run: DevServerInfo; onClick?: () => void }) {
  const [hov, setHov] = useState(false);
  const live = run.status === "running";
  const c = live ? "var(--ok)" : "var(--err)";
  return (
    <button
      onClick={onClick} disabled={!onClick}
      title={`${live ? "running" : "exited"}${run.cmd ? ` · ${run.cmd}` : ""} — open the terminal`}
      onMouseEnter={() => setHov(true)} onMouseLeave={() => setHov(false)}
      className="np-run"
      style={{
        display: "inline-flex", alignItems: "center", gap: 5, flex: "none",
        fontFamily: "var(--mono)", fontSize: "var(--t9)", padding: 0, border: 0,
        appearance: "none", background: "transparent", cursor: onClick ? "pointer" : "default",
        color: hov ? "var(--txb)" : c,
      }}>
      <span style={{ width: 5, height: 5, borderRadius: "50%", background: c, flex: "none", boxShadow: live ? `0 0 6px ${c}` : "none", animation: live ? "twinkle 2s ease-in-out infinite" : "none" }} />
      {live ? (run.port ? `:${run.port}` : "RUNNING") : "EXITED"}
    </button>
  );
}

export function Terminal({
  view, onView, selected, activeProject, machineProject, branch, turns, activeId, onRespond,
  scrollRef, contentRef, atBottom, onJumpBottom, onJumpTo, composer, onOpenFromHistory, onStartNext, freshLocal,
  liveTurns, trailingWorking, boot,
  loading, sessionId, hud, onRunCommand, onQuote, onOpenFile, onAnswer, askDocked,
  hasOlder, olderLoading, onLoadOlder, renderFrom, navRef, restoringRef, correctingRef,
  run, onOpenRun, onDropFiles, chrome, onSendText, onSteerText, onStopTurn, onArchive, onStartHere, teamMe, paused, onTogglePause,
  limit, logins, status, savers, gridMain, statusAll, superTitle, spunFrom,
}: {
  /** The open spin-off's chat, for its way back (SpinOffCard SpunFrom). */
  spunFrom?: SpunFromInfo | null;
  /** Every session's status: TICKETS colours a super session's ticket rows from it. */
  statusAll?: Map<string, SessionStatus>;
  /** The open ticket session's super session, for its way back. */
  superTitle?: string;
  /** The chat behind the open session, as the grid's main card: null with no multi-agent chats. */
  gridMain?: MainCard | null;
  view: View;
  onView: (v: View) => void;
  selected: SessionBrief | null;
  /** Your Rivendell id (TEAM): the earlier turns of a session sent back to you read as yours. */
  teamMe?: string | null;
  activeProject?: string | null;
  /** The open chat's project on the machine it lives on or runs on, when that is another
   *  one ("@<node>/<path there>", lib/machine): where the fresh screen's git, the task
   *  and the PR chips read. Its name and tile stay the chat's own. */
  machineProject?: string | null;
  branch?: string | null;
  model: string;
  turnCount: number;
  turns: Turn[];
  activeId: string | null;
  onRespond: (requestId: string, opts: { behavior?: "allow" | "deny"; answers?: CardAnswer[] }) => void;
  scrollRef: RefObject<HTMLDivElement | null>;
  contentRef: RefObject<HTMLDivElement | null>;
  atBottom: boolean;
  onJumpBottom: () => void;
  /** Go to a turn, and with an event's seq to that event in it (ChatSearch). */
  onJumpTo?: (turnId: string, seq?: number) => void;
  composer: ReactNode;
  onOpenFromHistory: (s: EnrichedSession) => void;
  onStartNext: (item: NextItem) => void;
  /** The fresh screen's LOCAL readout: sessions, their states, and its two actions. */
  freshLocal: FreshLocal;
  liveTurns?: Set<string>;
  trailingWorking?: boolean;
  /** What the live turn is waiting on before its first token, or null. */
  boot?: string | null;
  loading?: boolean;
  sessionId?: string | null;
  hud?: HudSettings;
  /** Older turns exist server-side; render the "load older" control. */
  hasOlder?: boolean;
  olderLoading?: boolean;
  onLoadOlder?: () => void;
  /** First turn whose events are loaded — turns before it stay hidden. */
  renderFrom?: string | null;
  /** Checkpoint navigation surface, filled by the Transcript while mounted. */
  navRef?: MutableRefObject<TranscriptNav | null>;
  restoringRef?: RefObject<Anchor | null>;
  correctingRef?: MutableRefObject<boolean>;
  /** Re-run a transcript command in this project's TERMINAL tab. */
  onRunCommand?: (command: string) => void;
  onQuote?: (text: string) => void;
  onOpenFile?: OpenFile;
  onAnswer?: (text: string) => void;
  /** The open ask sits on the prompt box (AskDock): the transcript marks where it was asked. */
  askDocked?: boolean;
  /** Move a typed session's stage — the rail's jumps and a gate's APPROVE. */
  /** Open a fresh typed session from a report card (PROBE -> FIX, and friends). */
  /** The dev server the bridge is running for this project, if any. */
  run?: DevServerInfo | null;
  /** Open this project's TERMINAL tab (the run bar, logs and STOP). */
  onOpenRun?: () => void;
  /** Files dropped on a fresh session's screen — the composer's attachments. */
  onDropFiles?: (files: FileList) => void;
  /** Shell chrome folded in at the header's end — SHIP, the radio, clock &
   *  weather, the bell — while the right panel is collapsed to its rail and
   *  its column has no room for them. */
  chrome?: ReactNode;
  /** The PR chip's SEND buttons: a message to this session, queued if it's mid-turn. */
  onSendText?: (text: string) => void;
  /** Into the running turn when there is one, else a new turn: what the Agents view's box sends. */
  onSteerText?: (text: string) => void;
  /** Stop the running turn (the Agents view's "Stop everything", the live row's Stop). */
  onStopTurn?: () => void;
  /** The queue's hold: the live row's Pause (LiveRow). */
  paused?: boolean;
  onTogglePause?: () => void;
  /** PrChip's RESOLVE IN A NEW SESSION: a fresh session in this session's checkout. */
  onStartHere?: (text: string) => void;
  /** The PR chip's ARCHIVE SESSION, after a merge. */
  onArchive?: () => void;
  /** The open session, parked on a usage limit: the transcript's live card. */
  limit?: LimitLive | null;
  /** The Claude logins, for the limit's names. */
  logins?: AccountInfo[];
  /** The open session's status: answered with background tasks still running, the transcript says so. */
  status?: SessionStatus | null;
  /** The Savers trials the open session drew the saver in: its prompts' tag. */
  savers?: string[];
}) {
  const sessionProject = selected?.project ?? activeProject ?? null;
  const gitProject = machineProject ?? sessionProject;
  // A teammate's device run (lib/devicerun) or a session a teammate sent (lib/team):
  // read only, signed by whose it is.
  const deviceRun = isDeviceRun(selected?.origin);
  const theirs = readOnly(selected?.origin);
  const who = deviceRun ? selected?.device?.by || "A teammate" : theirs ? selected?.team?.from.name || "A teammate" : undefined;
  const tint = projectTint(sessionProject);
  const projectLabel = basename(sessionProject);
  const [projHov, setProjHov] = useState(false);
  const [brHov, setBrHov] = useState(false);
  const [titleHov, setTitleHov] = useState(false);
  const [cntHov, setCntHov] = useState(false);
  const isChat = view === "chat";
  // Multi-agent chats (plan §6): the switch appears once a chat has agents, and a
  // helper's session wears the path back to its chat. A chat with none draws neither.
  const multiOn = useMultiOn();
  const aiFeatures = useAiFeatures();
  const helperChat = selected?.parent_session ?? null;
  const chatId = helperChat ?? sessionId ?? null;
  const agentRows = useTreeRows(multiOn ? chatId : null);
  const [gridFor, setGridFor] = useState<string | null>(null);
  // GRID is for Mystical's own helpers; AGENTS for Claude's sub-agents (components/AgentsView). Each
  // shows only in a chat that has that kind, and a chat remembers whether you left it on AGENTS.
  const hasAgents = multiOn && !!chatId && agentRows.some((r) => r.kind !== "subagent");
  // `asked`: the composer's "Agents view" pill opened it (hud:agents-view). The pill knows a chat has
  // sub-agents from its own roster, so the way in doesn't wait on the sidebar's tree having loaded.
  const [asked, setAsked] = useState<string | null>(null);
  const hasSubs = multiOn && !!sessionId && !helperChat && (asked === sessionId || agentRows.some((r) => r.kind === "subagent"));
  const grid = isChat && hasAgents && gridFor === chatId;
  const teamKey = sessionId ? `mystical.agents-view.${sessionId}` : "";
  const [teamOn, setTeamOn] = useState(false);
  useEffect(() => { try { setTeamOn(!!teamKey && localStorage.getItem(teamKey) === "1"); } catch { setTeamOn(false); } }, [teamKey]);
  // TICKETS (a super session) takes the transcript's place too: a CHAT or AGENTS pick ends a TICKETS one.
  const setTeam = (on: boolean) => { setTeamOn(on); if (sessionId) setLivePick({ id: sessionId, on: false }); try { if (on) localStorage.setItem(teamKey, "1"); else localStorage.removeItem(teamKey); } catch { /* private mode */ } };
  const team = isChat && hasSubs && teamOn && !grid;
  useEffect(() => {
    const open = () => { if (!sessionId) return; setAsked(sessionId); setGridFor(null); setTeamOn(true); try { localStorage.setItem(`mystical.agents-view.${sessionId}`, "1"); } catch { /* private mode */ } };
    window.addEventListener("hud:agents-view", open);
    return () => window.removeEventListener("hud:agents-view", open);
  }, [sessionId]);
  const subsWorking = agentRows.filter((r) => r.kind === "subagent" && r.status === "running").length;
  // Opening a helper or the chat from a card lands on its conversation.
  const openedFrom = useRef(sessionId);
  useEffect(() => {
    if (openedFrom.current !== sessionId) { openedFrom.current = sessionId; setGridFor(null); }
  }, [sessionId]);
  // ...even the one already open: a card for it has nothing else to change.
  useEffect(() => {
    const toChat = () => setGridFor(null);
    window.addEventListener("hud:open-session", toChat);
    return () => window.removeEventListener("hud:open-session", toChat);
  }, []);
  // A super session (the flow that made a ticket set) opens on TICKETS while its tickets
  // build or merge; CHAT | TICKETS switches, and the strip's Sessions button asks for TICKETS.
  const tset = selected?.tickets;
  const [livePick, setLivePick] = useState<{ id: string; on: boolean } | null>(null);
  const tkLive = isChat && !grid && !team && !!tset && !!sessionId
    && (livePick?.id === sessionId ? livePick.on : tset.status === "building" || tset.status === "merging");
  useEffect(() => {
    const on = (e: Event) => { if (sessionId) { setTeam(false); setLivePick({ id: sessionId, on: !!(e as CustomEvent).detail }); } };
    window.addEventListener("hud:tickets-live", on);
    return () => window.removeEventListener("hud:tickets-live", on);
  }, [sessionId]);
  const empty = isChat && turns.length === 0;
  // COMPACT: the nameplate leaves the header for the composer's control row,
  // and the header shrinks to a pill of readouts on the right.
  const compact = hud?.layout === "compact";
  // COMPACT's composer lays the nameplate's pieces out itself; DEFAULT
  // keeps it whole, as the row it always was.
  const flat = compact;
  // SETTINGS ▸ CHAT ▸ HEADER (lib/headlook). BAR stretches COMPACT's readouts
  // across the column's top; `pill` is COMPACT as the pill it always was.
  const head = hud?.head ?? HEAD_DEFAULT;
  const pill = compact && head.shape === "pill";
  // The header row's bottom edge: COMPACT's row is 34 tall, DEFAULT's 40.
  const isleBottom = compact ? ISLE_TOP + 34 + 2 : ISLE_EDGE;
  // A fresh session's whole screen is a drop target: a file dragged anywhere on
  // it lands where a drop on the prompt box would. Files only — a row or text
  // drag passes through untouched.
  const [dropping, setDropping] = useState(false);
  const fileDrag = (e: DragEvent) => empty && !!onDropFiles && e.dataTransfer.types.includes("Files");

  // The sticky peek names the turn you are *inside*: the last prompt that has
  // slid under the bar, not the session's last one. Two things fall out of that.
  // Scrolling back through an old turn peeks that turn's prompt, so the bar is a
  // section header rather than a permanent footnote about the tail. And at the
  // top of the transcript nothing has passed yet, so there is no bar to bury the
  // first message under. The cut-off is the bar's own bottom edge, so a prompt
  // counts as passed exactly when the island starts covering it.
  const [peekIdx, setPeekIdx] = useState<number | null>(null);
  useEffect(() => {
    const root = scrollRef.current;
    if (!isChat || empty || !root) { setPeekIdx(null); return; }
    let raf = 0;
    // Re-queried every measure rather than observed once: with the transcript
    // virtualized, prompts mount and unmount under you, and an observer bound to
    // one element goes stale the moment its row is recycled — which is exactly
    // how the old peek got stuck showing the tail at the top of the scroll.
    const measure = () => {
      raf = 0;
      const edge = root.getBoundingClientRect().top + isleBottom;
      let best: number | null = null;
      for (const el of root.querySelectorAll<HTMLElement>("[data-prompt-idx]")) {
        if (el.getBoundingClientRect().top >= edge) continue;
        const i = Number(el.dataset.promptIdx);
        if (best === null || i > best) best = i;
      }
      setPeekIdx(best);
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(measure); };
    measure();
    root.addEventListener("scroll", onScroll, { passive: true });
    // Streaming output grows the content under a pinned scroll position, which
    // moves prompts across the edge without a scroll event.
    const ro = new ResizeObserver(onScroll);
    if (contentRef.current) ro.observe(contentRef.current);
    return () => {
      root.removeEventListener("scroll", onScroll);
      ro.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [scrollRef, contentRef, view, empty, turns.length, isleBottom]);

  // What the bar says. Held past the point the bar hides so leaving the top of a
  // turn is a fade-out, not a blank bar sliding away.
  const held = useRef<{ text: string; label: string } | null>(null);
  const peeked = peekIdx !== null ? turns[peekIdx] : null;
  if (peeked?.prompt?.trim()) {
    held.current = {
      text: promptLabel(peeked.prompt.trim()),
      label: `${(peekIdx ?? 0) + 1}/${turns.length}`,
    };
  }
  // No LAST row beside a pill (it has no row to fold out of), nor when HEADER ▸ LAST LINE is off.
  const showPeek = !empty && !pill && head.last && peekIdx !== null && !!held.current;
  // HEADER ▸ FADE: a mask on the scroller, so the words fade into whatever ground is behind them.
  const bandAt = (peek: boolean) => fadeBand(head.fade, isleBottom + (peek ? PEEK_H : 0), pill);
  // HEADER ▸ HIDE WHILE READING: the island slides away while you scroll down,
  // and back on any scroll up, near the top, or when the pointer nears it.
  const isleRef = useRef<HTMLDivElement | null>(null);
  const crumbRef = useRef<HTMLDivElement | null>(null);
  const [tucked, setTucked] = useState(false);
  const tuckOn = head.hide && isChat && !empty && !grid && !team && !tkLive;
  useEffect(() => {
    const root = scrollRef.current;
    if (!tuckOn || !root) { setTucked(false); return; }
    let last = root.scrollTop;
    const on = () => {
      const y = root.scrollTop, d = y - last;
      last = y;
      if (y < 80 || d < -4) setTucked(false);
      // Off the tail only: following a streaming reply scrolls down too, and that isn't reading.
      else if (d > 4 && root.scrollHeight - y - root.clientHeight > 40 && !isleRef.current?.matches(":focus-within") && !crumbRef.current?.matches(":focus-within")) setTucked(true);
    };
    setTucked(false);
    root.addEventListener("scroll", on, { passive: true });
    return () => root.removeEventListener("scroll", on);
  }, [scrollRef, tuckOn, view, sessionId]);
  // COMPACT CHAT with nothing to read out draws no readouts pill.
  const readoutsShown = !(compact && isChat && !chrome && !hasAgents && !hasSubs && !tset);
  // A helper's or a ticket's way back. DEFAULT keeps it in the nameplate; COMPACT puts it in the
  // header, never in the prompt box (.mystical/design-drafts/ticket-back-in-header, A · OWN PILL):
  // its own pill on the left, or the bar's left end.
  const crumbs = helperChat || selected?.ticket_of || spunFrom ? (
    <>
      {helperChat && (
        <button type="button" className="ma-crumb" title={`Back to ${gridMain?.title || "its chat"}`} onClick={() => openAgentSession(helperChat)}>
          <span aria-hidden>‹</span> <span className="ma-crumb-t">{gridMain?.title || "chat"}</span>
        </button>
      )}
      {selected?.ticket_of && (
        <button type="button" className="ma-crumb" title={`Back to ${superTitle || "the session it is a part of"}`} onClick={() => openAgentSession(selected.ticket_of!)}>
          <span aria-hidden>‹</span> <span className="ma-crumb-t">{superTitle || "its session"}</span>
          {sessionId && <TicketPart superId={selected.ticket_of} sessionId={sessionId} />}
        </button>
      )}
      {spunFrom && (
        // A spin-off's way back: the chat whose card started it, and that chat's project when it isn't this one's.
        <button type="button" className="ma-crumb" title={`Back to ${spunFrom.title}, where it was spun off`} onClick={() => openAgentSession(spunFrom.id)}>
          <span aria-hidden>‹</span> <span className="ma-crumb-t">{spunFrom.title}</span>
          {spunFrom.project && spunFrom.project !== selected?.project
            ? <span className="ma-crumb-p">· <ProjectTile project={spunFrom.project} />{projectName(spunFrom.project)}</span> : null}
        </button>
      )}
    </>
  ) : null;
  // COMPACT's crumb pill floats over CHAT only; HIST and NEXT stack their island in the flow.
  const crumbPill = pill && isChat && !!crumbs;
  // The island holds the readouts, and COMPACT's crumb when it has no pill of its own.
  const islandShown = readoutsShown || (compact && !!crumbs && !crumbPill);
  // A tucked header is gone, and a header that isn't there gets no fade.
  const isleShown = islandShown || crumbPill;
  const band = isleShown && !tucked ? bandAt(showPeek) : null;
  // The words' top padding clears the band at rest, without the LAST row, so
  // that row opening (or the header tucking) never moves the transcript.
  const restTo = isleShown ? bandAt(false)?.to ?? 0 : 0;

  // Presentation only: whether the load has run long enough to be worth showing.
  // The retune below still gates on the raw `loading`, which is what actually
  // says the new transcript has landed.
  const slowLoad = useLoadingPhase(loading ?? false);

  // A session that takes a while to open would otherwise sit as the new header
  // over the old chat with nothing to say it is loading. Mark the swap on the
  // click commit and CSS dims the outgoing transcript and sweeps a hairline —
  // both on a delay, so an open that lands first is still the plain soft cut
  // below. `!loading` is what makes this order-independent with the release
  // effect: on the landing commit this one bails whichever runs first.
  const swapRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (!isChat || !loading || empty) return; // empty: nothing worth holding
    const wrap = swapRef.current;
    if (wrap) wrap.dataset.swapping = "1";
  }, [sessionId, view, loading, empty]);

  // Session swap: the session you left stays on screen until the new transcript
  // lands (App holds its turns), then the new one fades up in its place. Fires on
  // content-land (loading→false), NOT on the click, so it's one soft cut instead of
  // a blank and a pop. Was a CRT retune — collapse to a scanline, bloom open with a
  // glitch — which read as a fault rather than a transition.
  const tunedFor = useRef<string | null>(null);
  const firstTune = useRef(true);
  // Whether the view last landed on the fresh screen: a fresh screen handing
  // over to another (New's blank to the session made for it) stays put.
  const tunedEmpty = useRef(false);
  useLayoutEffect(() => {
    if (!isChat || loading) return; // wait until the new transcript has landed
    // Release the hold in the same commit the new turns render in, so the dim
    // lifting and the fade-up below read as one motion.
    const wrap = swapRef.current;
    if (wrap) delete wrap.dataset.swapping;
    const wasEmpty = tunedEmpty.current;
    tunedEmpty.current = empty;
    if (tunedFor.current === (sessionId ?? null)) return; // already retuned this session
    const el = scrollRef.current;
    if (!el) return;
    tunedFor.current = sessionId ?? null;
    if (firstTune.current) { firstTune.current = false; return; } // initial load: enterZoom covers it
    if (wasEmpty && empty) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    el.animate(
      [
        { opacity: 0, transform: "translateY(6px)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 220, easing: "cubic-bezier(.2,.8,.2,1)" },
    );
  }, [sessionId, loading, view, scrollRef, empty]);

  // A prompt sent from the fresh screen: the screen lifts off over your turn
  // rising in (Transcript), rather than cutting to it. The same FreshState, so
  // its quote holds while it goes; anything else that ends it (a switch, which
  // loads first) still cuts.
  const fresh = empty && !loading;
  const [freshWas, setFreshWas] = useState(fresh);
  const [leaving, setLeaving] = useState(false);
  if (freshWas !== fresh) {
    setFreshWas(fresh);
    if (freshWas && isChat && turns.length > 0 && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) setLeaving(true);
  }
  useEffect(() => { setLeaving(false); }, [sessionId]);

  // The transcript itself, so both readings of it — the page and the board —
  // render the same scroller, the same virtualiser and the same rails.
  const [liveHost, setLiveHost] = useState<HTMLElement | null>(null);
  const [liveRows, setLiveRows] = useState(0);
  const [onRow] = useState(() => (d: number) => setLiveRows((n) => n + d));
  const live = useMemo<LiveHost>(() => ({ host: liveHost, atBottom, onJump: onJumpBottom,
    onStop: theirs ? undefined : onStopTurn, paused, onTogglePause: theirs ? undefined : onTogglePause, onRow }),
  [liveHost, atBottom, onJumpBottom, theirs, onStopTurn, paused, onTogglePause, onRow]);
  // A live row on screen holds the turn's Pause/Stop, so the prompt box's own give way (spine.css .pb-hold).
  const rowShown = liveRows > 0 && !(grid || tkLive || team);
  useLayoutEffect(() => {
    if (!rowShown) return;
    document.body.dataset.liverow = "";
    return () => { delete document.body.dataset.liverow; };
  }, [rowShown]);
  const body = (
    <div ref={swapRef} className="swapwrap" data-liverow={liveRows ? "" : undefined} style={{ position: "relative", display: grid || tkLive || team ? "none" : "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
      <div aria-hidden className="swapline" />
      {dropping && (
        <div aria-hidden style={{ position: "absolute", inset: 10, zIndex: 7, pointerEvents: "none", display: "flex", alignItems: "flex-end", justifyContent: "center", paddingBottom: 26, border: "1px dashed color-mix(in srgb, var(--acc) 55%, transparent)", background: "color-mix(in srgb, var(--acc) 5%, transparent)", fontSize: "var(--t10)", letterSpacing: 3, color: "var(--acc)" }}>
          DROP TO ATTACH
        </div>
      )}
      {/* OUTPUT STYLE is the whole session's idiom, not just its widgets: one
          attribute here and the ledger, the agent block, your prompt and the
          reply's own tables all answer to it (index.css, THE SESSION'S IDIOM). */}
      {/* --isle-b: where an open WORK zone's header pins (index.css, DOSSIER): level with the
          compact pill, which then floats over the plate's right end (data-isle=pill hides those
          chips while pinned); under the island bar and its LAST row otherwise */}
      <div ref={scrollRef} data-style="dossier" data-isle={pill && !restTo ? "pill" : "bar"} className="mscroll mscroll-bare bound" style={{ ...({ "--isle-b": `${pill ? restTo || ISLE_TOP : isleBottom + 6 + (showPeek ? PEEK_H : 0)}px` } as CSSProperties),
          // Faded, a pinned WORK header waits below the fade, not level with the pill.
          ...(band ? { maskImage: fadeMask(band), WebkitMaskImage: fadeMask(band) } : {}), flex: 1, minHeight: 0, padding: "0 18px", fontFamily: "'JetBrains Mono',monospace", fontSize: "var(--t13)", lineHeight: 1.6, overflowWrap: "break-word" }}
        onDragOver={(e) => { if (!fileDrag(e)) return; e.preventDefault(); if (!dropping) setDropping(true); }}
        // relatedTarget is where the drag went: still inside, it only crossed a child
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false); }}
        onDrop={(e) => { if (!fileDrag(e)) return; e.preventDefault(); setDropping(false); onDropFiles?.(e.dataTransfer.files); }}>
        {/* Top padding clears the island so the first prompt starts
            below it: parked at the top nothing has slid under it, so the
            LAST row stays folded and the transcript opens on its first
            message, not on a header repeating it. */}
        <div ref={contentRef} style={{ minHeight: "100%", padding: `${Math.max(ISLE_EDGE + 12, restTo)}px 0 16px`, position: "relative" }}>
          {/* A switch that lands inside the delay renders neither: no
              scanline for a load that's already over, and no FreshState
              flashing in front of a transcript that's about to arrive. */}
          {empty && slowLoad ? (
            <ChannelTuning step={boot} />
          ) : empty && loading ? null : empty || leaving ? (
            <FreshState project={gitProject} branch={branch} run={run} onOpenRun={onOpenRun} local={freshLocal}
              step={empty ? boot : null} leaving={!empty} onLeft={() => setLeaving(false)} />
          ) : null}
          {empty ? null : (
            // Your own chat's plates can load what you typed; a teammate's session, a
            // device run, a job or a helper was briefed by someone else (MdImage).
            <ChatImagesScope remote={!theirs && !deviceRun && !selected?.parent_session && !(selected && isJob(selected))}>
            {multiOn ? <SelectionPop root="[data-chat-read]" onQuote={theirs ? undefined : onQuote} canTranslate={aiFeatures.translate !== false} canExplain={aiFeatures.explain !== false} /> : null}
            <div data-chat-read="" style={{ display: "contents" }}>
            <LiveHostCtx.Provider value={live}>
            <SpunFrom.Provider value={spunFrom ?? null}>
            <Transcript agentSession={!!selected?.agent && selected.agent !== "claude"} turns={turns} activeId={activeId} boot={boot} who={who} onRespond={onRespond} liveTurns={liveTurns} trailingWorking={trailingWorking} hud={hud} onRunCommand={theirs ? undefined : onRunCommand} onQuote={theirs ? undefined : onQuote} onOpenFile={onOpenFile} onAnswer={theirs ? undefined : onAnswer} askDocked={!theirs && !!askDocked} hasOlder={hasOlder} olderLoading={olderLoading} onLoadOlder={onLoadOlder} renderFrom={renderFrom} scrollRef={scrollRef} sessionKey={sessionId} navRef={navRef} restoringRef={restoringRef} correctingRef={correctingRef}
              job={selected && isJob(selected) && selected.job?.kind ? selected.job : null} jobTitle={selected?.title} project={sessionProject}
              top={theirs && selected?.team?.earlier
                ? <EarlierPlate share={selected.team.share} facts={selected.team.earlier} by={selected.team.from.name} me={teamMe} />
                : selected?.ticket_of && sessionId ? <TicketBrief superId={selected.ticket_of} sessionId={sessionId} superTitle={superTitle} /> : undefined}
              unfinished={theirs && selected?.team?.unfinished?.length ? { turns: selected.team.unfinished, by: selected.team.from.name } : null}
              limit={theirs ? null : limit} logins={logins}
              status={status} onSend={theirs ? undefined : onSendText} savers={savers} />
            </SpunFrom.Provider>
            </LiveHostCtx.Provider>
            </div>
            </ChatImagesScope>
          )}
          {/* the running turn's current action, the chat's last row (LiveRow): sticky, so it stays when you scroll up */}
          <div ref={setLiveHost} className="live-host" />
        </div>
      </div>
      {!empty && <ScrollRail turns={turns} scrollRef={scrollRef} />}
      {/* Scrolled off the tail — the way back down. Hidden while parked at
          the bottom, where new output already follows on its own. Stays
          mounted and fades, so a toggle mid-scroll never pops or replays
          the mount animation. visibility drops it from the tab order and
          hit-testing while hidden. */}
      {!empty && (
        <button
          type="button" className="jump-latest caps" onClick={onJumpBottom} title="jump to latest"
          style={{
            position: "absolute", right: 20, bottom: 14, zIndex: 6,
            display: "flex", alignItems: "center", gap: 6, cursor: "pointer",
            padding: "5px 10px", fontFamily: "'JetBrains Mono',monospace",
            fontSize: "var(--t9)", letterSpacing: 1.5, color: "var(--acc)",
            background: "color-mix(in srgb, var(--panel2) 92%, transparent)",
            border: "1px solid color-mix(in srgb, var(--acc) 34%, transparent)",
            boxShadow: "0 6px 20px rgba(0,0,0,.45), 0 0 14px color-mix(in srgb, var(--acc) 14%, transparent)",
            backdropFilter: "blur(6px)",
            opacity: atBottom ? 0 : 1,
            transform: atBottom ? "translateY(5px)" : "none",
            visibility: atBottom ? "hidden" : "visible",
            transition: "opacity .22s ease, transform .22s ease, visibility .22s",
          }}
        >
          <span style={{ fontSize: "var(--t11)", lineHeight: 1 }}>↓</span>Latest
        </button>
      )}
      {/* Last, so the whole outgoing session recedes behind it, transcript
          and rail alike. Only .swapline sits above. */}
      <div aria-hidden className="swapscrim" />
    </div>
  );

  // The session's own header: a nameplate. The title has a line to itself and
  // the row's whole width; project, branch and the running app are its caption
  // underneath. Each of those opens its own menu (the title and the branch the
  // session's, the project name the project's), so the row carries no links of
  // its own. The ledger names its numbers, and the only border left is the way
  // back to CHAT from HIST or NEXT: a hairline separates meta, a border marks an
  // action.
  // data-ctx-* is what right-click reads; a click re-fires it as a contextmenu
  // anchored under the element, so none of these menus is right-click-only.
  const openMenu = (e: { currentTarget: HTMLElement }) => {
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.dispatchEvent(new MouseEvent("contextmenu",
      { bubbles: true, clientX: r.left, clientY: r.bottom }));
  };
  // COMPACT hands this to the composer. Under TABS and CONSOLE (`flat`)
  // the root and the caption row become display:contents, so each piece is its
  // own flex item of the composer's layout, and the project tile gets a button
  // of its own to lead the title with.
  const nameplate = (
      <div className="nameplate" style={flat ? { display: "contents" } : { display: "flex", flexDirection: "column", justifyContent: "center", gap: 3, flex: "0 1 auto", minWidth: 0 }}>
        {flat && sessionProject && (
          <button className="np-tile" title="project — analyze, design system, new session here"
            data-ctx-type="project" data-ctx-id={sessionProject} data-ctx-label={projectLabel ?? undefined} onClick={openMenu}
            style={{ display: "inline-flex", alignItems: "center", flex: "none", padding: 0, border: 0, appearance: "none", background: "transparent", cursor: "pointer" }}>
            {/* FLINT draws the tile; the HUD themes hide .ptile and mark a project by its tint dot */}
            <span className="pdot" style={{ width: 5, height: 5, borderRadius: "50%", background: tint.color, flex: "none" }} />
            {deviceRun ? <DeviceTile /> : theirs ? <TeamTile /> : <ProjectTile project={sessionProject} />}
          </button>
        )}
        <button
          className="np-title-btn"
          title={helperChat ? "a helper of this chat" : sessionId ? "session — rename, star, move to a worktree…" : undefined}
          data-ctx-type={sessionId && !helperChat ? "session" : undefined}
          data-ctx-id={helperChat ? undefined : sessionId ?? undefined}
          data-ctx-label={selected?.title || undefined}
          disabled={!sessionId || !!helperChat}
          onClick={openMenu}
          onMouseEnter={() => setTitleHov(true)} onMouseLeave={() => setTitleHov(false)}
          style={{ display: "flex", alignItems: "baseline", gap: 7, minWidth: 0, maxWidth: "100%", padding: 0, border: 0, appearance: "none", background: "transparent", fontFamily: "inherit", textAlign: "left", cursor: sessionId ? "pointer" : "default" }}>
          <span className="np-title" style={{ fontSize: "var(--t13)", lineHeight: "16px", letterSpacing: ".3px", color: "var(--txb)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}>
            {selected?.title || "new session"}
          </span>
          {sessionId && !helperChat && <span aria-hidden style={{ flex: "none", fontSize: "var(--t9)", color: titleHov ? "var(--txb)" : "var(--txl)" }}>▾</span>}
        </button>
        <div className="np-meta" style={flat ? { display: "contents" } : { display: "flex", alignItems: "center", gap: 9, height: 12, minWidth: 0, overflow: "hidden" }}>
          {!compact && crumbs}
          <button
            className="np-proj"
            title={sessionProject ? "project — analyze, design system, new session here" : undefined}
            data-ctx-type={sessionProject ? "project" : undefined}
            data-ctx-id={sessionProject ?? undefined}
            data-ctx-label={projectLabel ?? undefined}
            disabled={!sessionProject}
            onClick={openMenu}
            onMouseEnter={() => setProjHov(true)} onMouseLeave={() => setProjHov(false)}
            // flex 0 1 auto + the ellipsised name: the project and branch names
            // give way before the PR chip does, so a long pair never pushes
            // the chip out of the caption row.
            style={{ display: "inline-flex", alignItems: "center", gap: 6, flex: "0 1 auto", minWidth: 0, fontFamily: "var(--mono)", fontSize: "var(--t9)", color: projHov ? "var(--txb)" : "var(--txm)", border: 0, padding: 0, appearance: "none", background: "transparent", cursor: sessionProject ? "pointer" : "default" }}>
            {/* The per-project tint dot is the only colour identifying the project now. */}
            <span className="pdot" style={{ width: 5, height: 5, borderRadius: "50%", background: tint.color, flex: "none" }} />
            {!flat && sessionProject && <ProjectTile project={sessionProject} />}
            <span className="np-name" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>{projectLabel || "—"}</span>
          </button>
          {branch && (
            <>
              <span className="np-sep" style={hairline(9)} />
              {/* The session menu again: "move to a new worktree" lives there,
                  and the branch you're on is where you notice you want it. */}
              <button
                className="np-branch"
                title={sessionId ? "session branch — session actions" : "session branch"}
                data-ctx-type={sessionId ? "session" : undefined}
                data-ctx-id={sessionId ?? undefined}
                data-ctx-label={branch}
                disabled={!sessionId}
                onClick={openMenu}
                onMouseEnter={() => setBrHov(true)} onMouseLeave={() => setBrHov(false)}
                style={{ display: "inline-flex", alignItems: "center", gap: 5, flex: "0 1 auto", minWidth: 0, fontFamily: "var(--mono)", fontSize: "var(--t9)", color: brHov ? "var(--purple-h)" : "var(--purple-d)", border: 0, padding: 0, appearance: "none", background: "transparent", cursor: sessionId ? "pointer" : "default" }}>
                <span style={{ color: "var(--purple-g)" }}>⎇</span><span className="np-name" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>{branch}</span>
              </button>
            </>
          )}
          {/* The branch's Rivendell task (rivendell-task-check.md). Draws nothing,
              hairline included, off a board or with nothing to push. */}
          {branch && gitProject && (
            <TaskChip project={gitProject} branch={branch} busy={!!activeId} onSend={onSendText} />
          )}
          {/* The branch's PR (review loop B/C). Draws nothing, hairline included,
              until the bridge reports one. */}
          {branch && sessionId && gitProject && onSendText && onArchive && onStartHere && (
            <PrChip project={gitProject} branch={branch} sessionId={sessionId} title={selected?.title ?? ""}
              inWorktree={!!selected?.worktree} busy={!!activeId} onSend={onSendText} onArchive={onArchive} onStartHere={onStartHere} />
          )}
          {run && (
            <>
              <span className="np-sep" style={hairline(9)} />
              <RunChip run={run} onClick={onOpenRun} />
            </>
          )}
        </div>
      </div>
  );
  // ⊞ PROJECT is gone: what its window held lives on the right rail
  // (FILES, BRANCHES, DESIGN) and in SETTINGS (Skills, Projects ▸ Project map).
  const readouts = (
      <div className="isle-reads" style={{ display: "flex", alignItems: "center", gap: 10, flex: "none" }}>
        {isChat && !empty && sessionId && multiOn && onJumpTo && head.search && <ChatSearch sessionId={sessionId} turns={turns} onJump={onJumpTo} />}
        {/* One switch for every view of this chat: there were two, each with its own CHAT. */}
        {isChat && (hasAgents || hasSubs || (!!tset && !!sessionId)) && (
          <span className="ma-viewsw" role="group" aria-label="Chat views">
            <button type="button" aria-pressed={!grid && !team && !tkLive} onClick={() => { setGridFor(null); setTeam(false); if (tset && sessionId) setLivePick({ id: sessionId, on: false }); }} className="caps">Chat</button>
            {hasSubs && <button type="button" aria-pressed={team} onClick={() => { setGridFor(null); setTeam(true); }} title="This chat's sub-agents: who's working, what they're doing, what they said" className="caps">Agents{subsWorking ? ` ${subsWorking}` : ""}</button>}
            {hasAgents && <button type="button" aria-pressed={grid} onClick={() => setGridFor(chatId)} className="caps">Grid</button>}
            {!!tset && sessionId && (
              <button type="button" aria-pressed={tkLive} onClick={() => { setGridFor(null); setTeam(false); setLivePick({ id: sessionId, on: true }); }}
                title={`This chat's parts: ${tset.done} of ${tset.total} done`} className="caps">
                Parts {tset.done}/{tset.total}
                <i aria-hidden className="vs-prog" style={{ "--p": `${tset.total ? (100 * tset.done) / tset.total : 0}%` } as CSSProperties} />
              </button>
            )}
          </span>
        )}
        <ViewTabs view={view} onView={onView} />
        {chrome && (
          <>
            {!isChat && <span style={hairline(11)} />}
            {chrome}
          </>
        )}
      </div>
  );
  const header = compact ? (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 10, padding: "0 16px", height: 34, flex: "none", minWidth: 0 }}>
      {!crumbPill && crumbs && <>{crumbs}<span style={{ flex: 1, minWidth: 12 }} /></>}
      {readouts}
    </div>
  ) : (
    <div className="chathead" style={{ display: "flex", alignItems: "center", gap: 14, padding: "0 12px", height: 40, flex: "none", minWidth: 0 }}>
      {nameplate}
      <span style={{ flex: 1, minWidth: 12 }} />
      {readouts}
    </div>
  );

  // The header is an island. In CHAT it floats over the transcript, which runs
  // to the column's top edge and scrolls under it, and the LAST line folds into
  // it as a second row instead of being a band of its own. HIST and NEXT keep
  // the same island in the flow, so their lists never slide under it. `.panel`
  // makes it the theme's own card: brackets and hard corners in the HUD themes,
  // a soft radius in the reading ones. The blur sits on a layer of its own so
  // it isn't the containing block for anything fixed inside the row.
  // The header keeps the column's measure: its gutters with the transcript, none in the Agents view.
  const isleGutter = team ? "0px" : chatPad;
  // What the crumb pill shares with the island: glass, edge, and the tuck.
  const isleShell = { "data-glass": head.glass, "data-tucked": tucked || undefined, inert: tucked || undefined };
  const isleLook: CSSProperties = {
    zIndex: 12, flex: "none",
    transform: tucked ? `translateY(calc(-100% - ${ISLE_TOP + 2}px))` : undefined, opacity: tucked ? 0 : undefined,
    transition: "transform .22s cubic-bezier(.2,.8,.2,1), opacity .18s ease",
    border: "1px solid color-mix(in srgb, var(--acc) 20%, transparent)",
    boxShadow: "0 10px 28px var(--shadow-pop)",
  };
  const isleGlass = <div aria-hidden className="isle-glass" style={{ position: "absolute", inset: 0, borderRadius: "inherit", background: `color-mix(in srgb, var(--panel) ${pill ? 97 : 88}%, transparent)`, backdropFilter: "blur(10px) saturate(1.15)" }} />;
  // A ticket's (or a helper's) way back, top-left, opposite the readouts pill.
  const crumbIsle = crumbPill && (
    // The two pills split the header's measure 40/60, less a gap, so they never meet.
    <div ref={crumbRef} className="isle isle-pill" {...isleShell} style={{
      position: "absolute", top: ISLE_TOP, left: `calc(${isleGutter} + ${ISLE_X}px)`, maxWidth: `calc((100% - 2 * (${isleGutter} + ${ISLE_X}px)) * 0.4 - 8px)`,
      ...isleLook, borderRadius: 999,
    }}>
      {isleGlass}
      <div style={{ position: "relative", display: "flex", alignItems: "center", gap: 10, height: 34, padding: "0 16px", minWidth: 0 }}>{crumbs}</div>
    </div>
  );
  const island = (
    // `isle` / `isle-glass`: VOID re-inks both (index.css) — the border and the
    // glass are inline here, and a theme can only outrank an inline rule by name.
    // COMPACT: the same island shrink-wrapped to its readouts and parked on the
    // right as a pill — a thing that holds numbers, not a bar pretending to be
    // the column's top edge. No corner brackets: they belong to a rectangle.
    // HEADER ▸ GLASS rides data-glass (index.css); tucked, it slides up out of the column.
    <div ref={isleRef} className={pill ? "isle isle-pill" : "panel isle"} {...isleShell} style={{
      ...(pill
        ? isChat
          ? { position: "absolute", top: ISLE_TOP, right: `calc(${isleGutter} + ${ISLE_X}px)`, maxWidth: `calc((100% - 2 * (${isleGutter} + ${ISLE_X}px)) * ${crumbPill ? 0.6 : 1})` }
          : { position: "relative", alignSelf: "flex-end", margin: `${ISLE_TOP}px ${ISLE_X}px 0` }
        : isChat
          ? { position: "absolute", top: ISLE_TOP, left: `calc(${isleGutter} + ${ISLE_X}px)`, right: `calc(${isleGutter} + ${ISLE_X}px)` }
          : { margin: `${ISLE_TOP}px ${ISLE_X}px 0` }),
      ...isleLook,
      borderRadius: pill ? 999 : undefined,
    }}>
      {isleGlass}
      <div style={{ position: "relative" }}>
        {header}
        {isChat && !empty && !pill && head.last && (
          // Stays mounted and folds: mounting it on the crossing popped a row
          // into place mid-scroll. A fixed height is what lets the observer's
          // edge and the anchors' scroll-margin agree on where the island ends.
          <div aria-hidden={!showPeek || undefined} style={{ height: showPeek ? PEEK_H : 0, opacity: showPeek ? 1 : 0, overflow: "hidden", transition: "height .26s cubic-bezier(.2,.8,.2,1), opacity .2s ease" }}>
            <div style={{ height: PEEK_H, boxSizing: "border-box", padding: "0 12px", borderTop: "1px solid color-mix(in srgb, var(--acc) 12%, transparent)", display: "flex", alignItems: "center", gap: 10 }}>
              {held.current && (
                // Keyed on the text so moving to another turn crossfades the
                // line instead of swapping it under you.
                <div key={held.current.text} style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0, flex: 1, animation: "tickfade .22s ease backwards" }}>
                  <span style={{ width: 2, height: 12, background: "var(--purple-g)", flex: "none" }} />
                  <span style={{ fontSize: "var(--t9)", letterSpacing: 1.4, color: "var(--purple-g)", flex: "none" }}>LAST</span>
                  {/* Dimmer than the transcript it points at — it's a pointer, not the text. */}
                  <span style={{ color: "var(--txd)", fontSize: "var(--t11)", minWidth: 0, flex: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{held.current.text}</span>
                  <button
                    type="button" onClick={onJumpBottom} title="jump to latest" tabIndex={showPeek ? 0 : -1}
                    onMouseEnter={() => setCntHov(true)} onMouseLeave={() => setCntHov(false)}
                    style={{ appearance: "none", border: 0, background: "transparent", cursor: "pointer", padding: 0, fontFamily: "var(--mono)", fontSize: "var(--t95)", color: cntHov ? "var(--txb)" : "var(--txl)", flex: "none", fontVariantNumeric: "tabular-nums" }}
                  >↓ {held.current.label}</button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div
      data-ctx-type="terminal"
      // The centre column carries no frame of its own: the sidebars' hairlines
      // already say where it starts, and a border here would draw them twice.
      // Pinned to the centre track: a row with no column is placed before the
      // auto-placed side columns, and would take the first track from SESSIONS.
      data-bg={hud?.chatBg ?? "none"}
      data-layout={compact ? "compact" : "default"}
      data-tklive={tkLive || undefined}
      // The Agents view takes the column edge to edge: a split's padding rule leaves it alone (index.css).
      data-team={team ? "" : undefined}
      // A tucked header comes back when the pointer nears the column's top.
      onMouseMove={tucked ? (e) => { if (e.clientY - e.currentTarget.getBoundingClientRect().top < 64) setTucked(false); } : undefined}
      style={{ position: "relative", gridColumn: 2, backgroundColor: "color-mix(in srgb, var(--panel2) 60%, transparent)", display: "flex", flexDirection: "column", minHeight: 0, minWidth: 0, overflow: "hidden",
        // The gutters are a reading measure for the transcript. The Agents view is three panes, and takes the column.
        paddingInline: team ? 0 : chatPad, animation: "enterZoom .65s cubic-bezier(.2,.8,.2,1) backwards .12s" }}
    >
      {/* COMPACT CHAT with no chrome and no crumb has nothing left to hold: no empty pill. */}
      {islandShown && island}
      {crumbIsle}

      {view === "history" ? (
        <div style={{ minHeight: 0, flex: 1, overflowY: "auto" }}>
          <HistoryView onOpen={onOpenFromHistory} />
        </div>
      ) : view === "next" ? (
        <div style={{ minHeight: 0, flex: 1, overflowY: "auto" }}>
          <NextView onStart={onStartNext} />
        </div>
      ) : (
        <>
          {body}
          {grid && chatId && <AgentGrid sessionId={chatId} main={gridMain ?? null} top={compact ? ISLE_TOP + 40 : ISLE_EDGE + 8} />}
          {tkLive && sessionId && <TicketList key={sessionId} top={compact ? ISLE_TOP + 40 : ISLE_EDGE + 8} sessionId={sessionId} status={statusAll ?? new Map()} onOpenSession={openAgentSession} />}
          {team && sessionId && <AgentsView sessionId={sessionId} top={compact ? ISLE_TOP + 40 : ISLE_EDGE + 8} running={!!activeId}
            onSay={(text) => (onSteerText ?? onSendText)?.(text)} onStop={() => onStopTurn?.()} onChat={() => setTeam(false)} />}
          {/* The Agents view has its own box, which says what each message will do: the composer would only compete with it. */}
          {!team && (
            <ChatChromeContext.Provider value={{ compact, lead: compact ? nameplate : null, sendKey: hud?.sendKey ?? "enter" }}>
              {composer}
            </ChatChromeContext.Provider>
          )}
        </>
      )}
    </div>
  );
}
