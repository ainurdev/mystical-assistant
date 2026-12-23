import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode, type RefObject } from "react";
import { LookoutScene } from "./hud/LookoutScene";
import { turnEnding } from "../lib/ending";
import { useQuery } from "@tanstack/react-query";
import { main } from "../lib/queries";
import { flushSync } from "react-dom";
import { defaultRangeExtractor, useVirtualizer, type Range } from "@tanstack/react-virtual";
import type { AccountInfo, CardAnswer, RivendellJob, SessionStatus, SlashCommand, TurnOutcome } from "../api";
import type { PendingRequest, Turn } from "../chat";
import type { HudSettings } from "../lib/theme";
import { RunStream, TURN_TAIL } from "./RunStream";
import { MysticalNote, PromptBubble } from "./PromptBubble";
import { mysticalNote, viaTag } from "../lib/sender";
import { followed } from "../lib/spinsource";
import { openSession } from "../lib/devicerun";
import { GitFork } from "lucide-react";
import { JobPlate } from "./JobPlate";
import { Markdown, type OpenFile } from "./Markdown";
import { Attachments } from "./Attachments";
import { PinMessage, PinProvider } from "./MessagePins";
import { CONTINUED, ckId, RESTART_NUDGE } from "../lib/checkpoints";
import { bgView, seamOf } from "../lib/clisignals";
import { Spinner } from "./ui";
import { openSettings } from "../lib/opensettings";
import { updateClaude } from "../lib/restart";
import { anchorAt, type Anchor, type Rows } from "../lib/scrollmem";
import { hhmm, useClock12 } from "../lib/surfaces";
import { RuneSpirit } from "./hud/RuneSpirit";
import { UnfinishedPlate } from "./TeamBar";
import { LimitBlock, LimitCredits, useLeaveIt, type LimitLive } from "./LimitCard";
import { limitNudge } from "../lib/limit";
import { dropNoPath, parseFrame, promptLabel } from "../lib/multi";
import { IncomingNote } from "./MultiRows";
import { PicTurn } from "../lib/nav";
import { paint, rangesIn, settle, targetOf } from "../lib/findmark";
import { clearFind, getFind, onFind, useFind, type Find } from "../lib/reveal";
import { inTerminal, typing } from "../lib/shortcuts";

/** The virtualizer's window plus the last row: a running turn's WORK zone feeds the live row
 *  (LiveRow), which has to keep going while you read an older turn. Module scope: the
 *  virtualizer memoizes on this function. */
const keepLast = (range: Range) => {
  const r = defaultRangeExtractor(range);
  return range.count && !r.includes(range.count - 1) ? [...r, range.count - 1] : r;
};

// The plates draw a prompt that ran a /command as one (PromptBubble, lib/slash
// leadCommand), checked against the project's command list: one read per project,
// shared by every plate and the prompt box (lib/queries). A plate never asks again
// on its own; the prompt box's re-read reaches it.
const NO_CMDS: SlashCommand[] = [];
function useCommands(project?: string | null): SlashCommand[] {
  return useQuery({ ...main.commands({ project: project || undefined }), staleTime: Infinity }).data?.commands ?? NO_CMDS;
}

/** Why a failed turn failed. The whole point of the feature: before this, an
 *  interrupted or silent turn rendered as literally nothing — no events, no
 *  runtime, so not even a row — and 384 error turns in the real store could not
 *  say which of them had actually delivered their answer. `delivered` and
 *  `interrupted` are good news, so they are not painted as errors. */
/** bridge/outcomes.py's labels are capitals ("API OVERLOADED"); the spine reads them as a
 *  sentence and the other looks set them back in capitals (.doutcome-l). Names keep theirs. */
const sentenceCase = (s: string) =>
  (s.charAt(0) + s.slice(1).toLowerCase()).replace(/\bapi\b/gi, "API").replace(/\bclaude code\b/gi, "Claude Code").replace(/\bclaude\b/gi, "Claude");

function OutcomeBadge({ outcome }: { outcome: TurnOutcome }) {
  const good = outcome.code === "delivered" || outcome.code === "interrupted";
  const tone = good ? "var(--warn)" : "var(--err)";
  return (
    <div className="doutcome ml-[var(--rail)] flex flex-col gap-0.5" data-code={outcome.code} data-good={good || undefined}>
      <span
        className="self-start border px-1.5 py-px text-[length:var(--t95)] tracking-[1px]"
        style={{ color: tone, borderColor: "color-mix(in srgb, currentColor 40%, transparent)" }}
      >
        {/* on the session's spine the node is the glyph and the label reads in sentence case (spine.css) */}
        <span className="doutcome-g">{good ? "◇ " : "✕ "}</span><span className="doutcome-l">{sentenceCase(outcome.label)}</span>
      </span>
      <span className="text-[length:var(--t95)] opacity-70" style={{ color: tone }}>
        {outcome.detail}
      </span>
      {/* The detail says "check ACCOUNTS" and, until this button, left you to
       *  find them: the dead login is the one failure the user can fix from
       *  here, so the way in sits on the badge that reports it. */}
      {outcome.code === "auth" && (
        <button
          type="button"
          onClick={() => openSettings("aimgmt")}
          className="mt-0.5 self-start border px-1.5 py-px text-[length:var(--t95)] tracking-[1px] hover:bg-accent"
          style={{ color: "var(--acc)", borderColor: "color-mix(in srgb, currentColor 40%, transparent)" }}
        >
          OPEN SETTINGS ▸ ACCOUNTS
        </button>
      )}
      {/* An agent's login is gone: Settings opens on that agent and starts its
       *  sign-in; the turn resumes once it lands (runner.resume_after_agent_login). */}
      {outcome.code === "agent_login" && outcome.agent && (
        <button
          type="button"
          onClick={() => openSettings("aimgmt", `agent:${outcome.agent}`)}
          className="mt-0.5 self-start border px-1.5 py-px text-[length:var(--t95)] tracking-[1px] hover:bg-accent"
          style={{ color: "var(--acc)", borderColor: "color-mix(in srgb, currentColor 40%, transparent)" }}
        >
          SIGN IN ▸
        </button>
      )}
      {outcome.code === "outdated" && (
        <button
          type="button"
          onClick={() => void updateClaude()}
          className="mt-0.5 self-start border px-1.5 py-px text-[length:var(--t95)] tracking-[1px] hover:bg-accent"
          style={{ color: "var(--acc)", borderColor: "color-mix(in srgb, currentColor 40%, transparent)" }}
        >
          UPDATE CLAUDE & RESTART
        </button>
      )}
    </div>
  );
}

/** The agent's side of the chat: a hairline down the 18px gutter every card in a
 *  turn already indents past. The diamonds on it belong to the messages — each
 *  prose bubble and the RESULT box draws its own where it starts (RailNode in
 *  RunStream) — so the rail marks where the agent spoke, not just that it did.
 *  Drawn in WIRE only: the Chat Elements sheet gives the spine to 2A alone, and
 *  the other four say the same thing their own way (a stamped edge, a 3px rule
 *  on the row, a §, or nothing). */
export function AgentRail() {
  return (
    // Flat, not a gradient: a turn runs to thousands of pixels, so anything
    // that fades out is invisible for most of its own length.
    // Geometry and colour both live in .agent-rail (index.css): the spine is
    // 2A WIRE's, and a language cannot take it off an inline rule.
    <span aria-hidden className="agent-rail" />
  );
}

type Respond = (
  requestId: string,
  opts: { behavior?: "allow" | "deny"; answers?: CardAnswer[] },
) => void;

/** Where a turn a bridge restart cut goes on (design-drafts/cli-signals row 7):
 *  Claude Code carried it on by itself (recovery.CONTINUED), so nothing was
 *  sent and no plate draws, only this centred line joining the two halves of
 *  the work (lib/clisignals seamOf). It spins until the run says anything.
 *  Declined, it turns warn and offers today's nudge as Carry on, which goes
 *  the composer's way (queued behind a running turn), or Leave it. */
function Seam({ seam, turnId, last, onSend }: {
  seam: NonNullable<ReturnType<typeof seamOf>>;
  turnId: string;
  /** The session's last turn: past it, you moved on and the buttons go. */
  last: boolean;
  onSend?: (text: string) => void;
}) {
  const h12 = useClock12();
  const [left, leave] = useLeaveIt("hud-seam-left", turnId);
  const [sent, setSent] = useState(false);
  return (
    <>
      <div className="dseam" data-k={seam.k}>
        {seam.k === "picking" ? <Spinner className="h-[10px] w-[10px] flex-none border-[1.5px] opacity-100" /> : <span aria-hidden>↪</span>}
        <b>{seam.at != null ? `${seam.lead} ${hhmm(seam.at, h12)}` : seam.lead.replace(/ at$/, "")}</b>
        <span>· {seam.rest}</span>
      </div>
      {seam.k === "declined" && last && !left && !sent && onSend && (
        <div className="dseam-acts">
          <button type="button" className="dlimit-btn" data-strong onClick={() => { setSent(true); onSend(RESTART_NUDGE); }}
            title="Send the nudge: carry on where the restart cut it, not from the start">↻ Carry on</button>
          <button type="button" className="dlimit-btn" data-quiet onClick={leave}>Leave it</button>
        </div>
      )}
    </>
  );
}

/** One turn, exactly as it has always rendered — prompt bubble, attachments,
 *  then everything the agent did hung off one rail. The virtualizer mounts and
 *  unmounts these whole; RunStream's own content-visibility cards keep the
 *  within-turn cost flat while one is mounted. */
function TurnBlock({
  turn, prev, next, isActive, isLast, promptIdx, hud, liveTurns, boot, who, unfinishedBy,
  onRespond, onRunCommand, onQuote, onOpenFile, onAnswer, askDocked, job, jobTitle, cmds, limit, logins, sessionId,
  bg, session, onSend, savers,
}: {
  /** The last turn answered and Claude Code still runs background tasks in its
   *  process (lib/clisignals bgView): MONITORING, the lookout plays where the
   *  working indicator sat (LookoutScene). */
  bg?: { n: number; since: number; desc: string } | null;
  /** The open session: a credits card's Run now hands its work over. */
  session?: string | null;
  /** Send a prompt the composer's way: a declined seam's Carry on. */
  onSend?: (text: string) => void;
  /** The Savers trials this session drew the saver in: its prompts' tag. */
  savers?: string[];
  turn: Turn;
  /** The session it's in, for what a card has to read back (a report). */
  sessionId?: string | null;
  /** The turn before it, whose run your prompt's tag compares against. */
  prev?: Turn;
  /** The turn after it: a usage limit's receipt says how the work went on. */
  next?: Turn;
  /** The open session parked on a usage limit — on the last turn only. */
  limit?: LimitLive | null;
  /** The Claude logins, so a limit can name them. */
  logins: AccountInfo[];
  /** The project's command list, for the plate (useCommands). */
  cmds: SlashCommand[];
  /** The teammate whose device run this turn is: their name signs the prompt,
   *  in the device-run blue. */
  who?: string;
  /** Who sent this session while this turn was still running: it says so where its answer would be. */
  unfinishedBy?: string;
  isActive: boolean;
  /** What the live turn is waiting on before its first token, or null. */
  boot?: string | null;
  isLast: boolean;
  /** Index into the session's turns — what the sticky peek reads to name
   *  the turn the top edge is inside. */
  promptIdx: number;
  hud?: HudSettings;
  liveTurns?: Set<string>;
  onRespond: Respond;
  onRunCommand?: (command: string) => void;
  onQuote?: (text: string) => void;
  onOpenFile?: OpenFile;
  onAnswer?: (text: string) => void;
  askDocked?: boolean;
  /** The Rivendell job behind the session (lib/jobs), on its first turn only. */
  job?: RivendellJob | null;
  jobTitle?: string | null;
}) {
  // Answered, with background tasks still running: not working, whatever the
  // turn row says (it closes when the process does).
  const working = isActive && turn.status === "running" && turn.pending.length === 0 && !bg;
  // Stable, so RunStream's memo holds across polls.
  // The job arrives as a new object each poll, so it is keyed by its contents.
  const jobKey = job?.kind ? JSON.stringify(job) : "";
  const view = useMemo(() => (jobKey ? { job: JSON.parse(jobKey) as RivendellJob, prompt: turn.prompt } : null), [jobKey, turn.prompt]);
  // Claude Code carrying on the turn a restart cut (recovery.CONTINUED): a seam
  // where a plate would be, and the cut turn before it loses its badge.
  const seam = seamOf(prev, turn);
  const carriedOn = next?.prompt === CONTINUED;
  // A declined continuation said nothing of its own: the seam is all of it.
  const replied = seam ? turn.status === "running" || turn.events.some((e) => e.type !== "resume")
    : turn.events.length > 0 || turn.status === "running" || !!turn.runtime;
  // Sent from this page a moment ago: your prompt rises into place, its WORK
  // card a beat behind (RunStream). Read at mount, so a turn you come back to is
  // simply there.
  const [sent] = useState(() => !!liveTurns?.has(turn.id) && turn.status === "running" && !turn.events.length);
  // The usage limit (LimitCard): the turn it cut off gives its error answer and
  // badge to the limit's card or receipt, and a turn the bridge sent to carry the
  // work on draws no plate — those words aren't yours. The two then read as one
  // stretch of work (data-limit / data-cont in index.css).
  const limitHit = turn.outcome?.code === "limit";
  // Stopped on credits_required: its card (LimitCredits) says it, CLI's words and all.
  const credits = turn.outcome?.code === "credits";
  const nudge = limitNudge(turn.prompt);
  // The bridge's own prompts (lib/sender): a Mystical note, not your plate. A Claude
  // continuation (CONTINUED) has its seam and a Rivendell job its plate instead.
  const note = !seam && !nudge && !job ? mysticalNote(turn) : null;
  // A Follow turn (bridge/spinoff_follow.py, sent_by mystical:spinoff-follow): the Source checking
  // its spin-offs. Its prompt is the bridge's, so it never draws; its work is reading them, so
  // once it has answered only the Answer draws, tagged with each spin-off it covers (MYS-13).
  const follow = note?.kind === "spinoff-follow";
  const spinTags = useMemo(() => {
    const spins = follow ? followed(turn.prompt) : [];
    return spins.length ? spins.map((k) => (
      <button key={k.id} type="button" className="res-spin" title={`Open ${k.label}`} onClick={() => openSession(k.id)}>
        <GitFork size={11} strokeWidth={2.2} aria-hidden />{k.label} stopped
      </button>
    )) : undefined;
  }, [follow, turn.prompt]);
  const pin = <PinMessage turn={turn.id} seq={null} />;
  const found = useFind(turn.id, "prompt")?.n ?? 0;
  // ⇄: the channel handing this turn another agent's words (lib/multi parseFrame).
  const frame = parseFrame(turn.prompt);
  const events = useMemo(() => {
    if (follow && turn.status !== "running" && turn.events.some((e) => e.type === "result"))
      return turn.events.filter((e) => e.type === "result");
    if (!limitHit && !credits) return turn.events;
    // The CLI's sentence comes as the error result, and often as a text event too.
    const said = new Set(turn.events.flatMap((e) => (e.type === "result" && e.is_error ? [e.result.trim()] : [])));
    return turn.events.filter((e) => !(e.type === "result" && e.is_error)
      && !(e.type === "error" && (/limit/i.test(e.message) || (credits && /credit|extra usage/i.test(e.message))))
      && !(e.type === "text" && said.has(e.text.trim())));
  }, [turn.events, turn.status, follow, limitHit, credits]);
  const ending = isLast && !limitHit && !credits && !carriedOn && !who ? turnEnding(turn) : null;
  return (
    // data-ctx-*: the dashboard's right-click menu reads the nearest one of
    // these off the target chain, so a click anywhere inside a turn resolves to
    // that turn rather than the terminal pane wrapping it.
    // `dturn` / `dprompt` / `dreply` are inert outside DOSSIER (display:contents
    // on the wrapper), where they make a turn one card: prompt, work, answer.
    // PicTurn: a picture viewer opened in this turn names it in the URL (lib/nav usePic).
    <PicTurn.Provider value={turn.id}>
    <div id={ckId(turn.id)} className="dturn flex flex-col gap-2 scroll-mt-[86px]"
      data-ctx-type="turn" data-ctx-id={turn.id} data-last={isLast || undefined}
      data-limit={(limitHit || credits) && limitNudge(next?.prompt) ? "" : undefined} data-cont={nudge || seam ? "" : undefined}
      data-cut={carriedOn ? "" : undefined}
      data-ctx-label={promptLabel(turn.prompt || "reply").replace(/\s+/g, " ").slice(0, 60)}>
      <div className="dprompt" data-job={job ? "" : undefined} data-who={who ? "" : undefined}
        style={sent ? { animation: "streamIn .34s cubic-bezier(.2,.8,.2,1) backwards" } : undefined}>
        {turn.prompt && turn.sent_by !== "mystical:butler-follow" && !nudge && !seam && !follow && (
          <div data-prompt-idx={promptIdx}>
            {note ? <MysticalNote note={note} text={dropNoPath(turn.prompt)} at={turn.started} found={found} />
              : job ? <JobPlate job={job} prompt={turn.prompt} at={turn.started} title={jobTitle} found={found} />
              : frame && frame.kind !== "user" ? <IncomingNote frame={frame} at={turn.started} pin={pin} />
              : <PromptBubble pin={pin} text={frame ? frame.body : dropNoPath(turn.prompt)} at={turn.started} runtime={turn.runtime} run={turn} prev={prev} commands={cmds} who={who} via={viaTag(turn.sent_by)} savers={savers} found={found} />}
          </div>
        )}
        {turn.attachments && turn.attachments.length > 0 && (
          <>
            {!turn.prompt && pin}
            <Attachments items={turn.attachments} />
          </>
        )}
      </div>
      {seam && <Seam seam={seam} turnId={turn.id} last={isLast} onSend={onSend} />}
      {/* position:relative is safe here — the ImageLightbox portals to body. */}
      {replied && (
        <div className="dreply relative space-y-1.5">
          <AgentRail />
          {(events.length > 0 || turn.status === "running") && (
            <RunStream
              events={events}
              boot={isActive ? boot : null}
              pending={turn.pending as PendingRequest[]}
              onRespond={isActive ? onRespond : undefined}
              animate={liveTurns?.has(turn.id) ?? false}
              turnId={turn.id}
              tokens={turn.tokens ?? null}
              openResults={hud?.openResults ?? false}
              foldsOpen={hud?.foldsOpen ?? false}
              compact={hud?.layout === "compact"}
              turnStarted={turn.started}
              onRunCommand={onRunCommand}
              onQuote={onQuote}
              onOpenFile={onOpenFile}
              // Only the last finished turn can be replied to — a chip on an
              // older answer would send its question back out of order.
              onAnswer={isLast && turn.status === "done" ? onAnswer : undefined}
              askDocked={askDocked}
              ended={turn.status !== "running"}
              unfinished={!!unfinishedBy}
              readOnly={!!who}
              working={working}
              hud={hud}
              view={view}
              bgN={bg?.n}
              bgSince={bg?.since}
              bgDesc={bg?.desc}
              sessionId={sessionId}
              turnNo={promptIdx + 1}
              runtime={turn.runtime}
              elapsed={turn.elapsed}
              answerTag={spinTags}
            />
          )}
        </div>
      )}
      {/* The newest turn's ending, in the look you picked for the work (LookoutScene):
          an SOS for a failure, the lights out for a stop. Only the last turn: it
          is the session's state until the next one, and the row marks it too. */}
      {ending && <LookoutScene kind={ending} hud={hud} at={turn.elapsed ?? undefined}
        detail={turn.outcome ? sentenceCase(turn.outcome.label) : undefined} />}
      {limitHit ? <LimitBlock turn={turn} next={next} live={limit} logins={logins} />
        : credits ? <LimitCredits turn={turn} next={next} session={session} logins={logins} />
        : turn.outcome && !carriedOn && <OutcomeBadge outcome={turn.outcome} />}
      {unfinishedBy && <UnfinishedPlate who={unfinishedBy} />}
    </div>
    </PicTurn.Provider>
  );
}

type Row = { kind: "turn"; turn: Turn } | { kind: "working" };

const NO_LOGINS: AccountInfo[] = [];
const NO_EVENTS: Turn["events"] = [];

/** Imperative surface for checkpoint navigation — the virtualized list can't
 *  be driven by getElementById, because the target usually isn't mounted. */
export interface TranscriptNav {
  /** Scroll a turn's row into view (then the sub-anchor inside it once
   *  mounted). false = the turn isn't in the rendered list — unloaded behind
   *  the tail cut, or unknown. */
  jumpToTurn: (turnId: string, subAnchorId?: string) => boolean;
  /** Bring a search hit's words into view (lib/findmark settle). false as jumpToTurn. */
  find: (f: Find, hold: () => void, missing: () => void) => boolean;
  /** Row start offset in scroll coordinates; null when not in the list. */
  turnTop: (turnId: string) => number | null;
  /** Where the reader is right now, as something that survives a re-render of
   *  the whole list: null when there's nothing on screen to name. */
  anchor: () => Anchor | null;
}

export function Transcript({
  turns,
  activeId,
  boot,
  who,
  onRespond,
  liveTurns,
  trailingWorking,
  hud,
  onRunCommand,
  onQuote,
  onOpenFile,
  onAnswer,
  askDocked,
  hasOlder,
  olderLoading,
  onLoadOlder,
  renderFrom,
  scrollRef,
  sessionKey,
  navRef,
  restoringRef,
  correctingRef,
  job,
  jobTitle,
  project,
  top,
  unfinished,
  limit,
  logins = NO_LOGINS,
  status,
  onSend,
  savers,
}: {
  turns: Turn[];
  activeId: string | null;
  /** What the live turn is waiting on before its first token, or null. */
  boot?: string | null;
  /** A teammate's device run: who asked, signing its first turn's prompt. */
  who?: string;
  onRespond: Respond;
  liveTurns?: Set<string>;
  trailingWorking?: boolean;
  hud?: HudSettings;
  onRunCommand?: (command: string) => void;
  onQuote?: (text: string) => void;
  onOpenFile?: OpenFile;
  onAnswer?: (text: string) => void;
  /** The open ask sits on the prompt box (AskDock). */
  askDocked?: boolean;
  hasOlder?: boolean;
  olderLoading?: boolean;
  onLoadOlder?: () => void;
  renderFrom?: string | null;
  /** The scroller (Terminal's mscroll div) the virtualizer windows against. */
  scrollRef?: RefObject<HTMLDivElement | null>;
  /** Session identity — resets the ctrl-F full mount on switch. */
  sessionKey?: string | null;
  /** Filled with the checkpoint-navigation surface while mounted. */
  navRef?: MutableRefObject<TranscriptNav | null>;
  /** Non-null while the caller is scrolling back to a remembered place. */
  restoringRef?: RefObject<Anchor | null>;
  /** Set true for the frame after a scroll correction of ours — the scroll
   *  event it fires is not the reader's. */
  correctingRef?: MutableRefObject<boolean>;
  /** The Rivendell job behind this session, if one started it: its first turn
   *  draws as the job's plate (JobPlate). */
  job?: RivendellJob | null;
  jobTitle?: string | null;
  /** The session's project, whose command list the plates read. */
  project?: string | null;
  /** Above the first turn: a session a teammate sent shows the hop before theirs here. */
  top?: ReactNode;
  /** Turns still running when a teammate sent the session, and who sent it. */
  unfinished?: { turns: string[]; by: string } | null;
  /** The open session, when it is parked on a usage limit: its last turn's live card. */
  limit?: LimitLive | null;
  /** The Claude logins (/local/accounts), so a limit can name them. */
  logins?: AccountInfo[];
  /** The open session's status: answered with background tasks still running,
   *  its last turn rests and says so (lib/clisignals bgView). */
  status?: SessionStatus | null;
  /** Send a prompt the composer's way (queued behind a running turn). */
  onSend?: (text: string) => void;
  /** The Savers trials this session drew the saver in (Transcript.savers). */
  savers?: string[];
}) {
  const cmds = useCommands(project);
  const back = bgView(status);
  const bg = useMemo(() => (back ? { n: back.n, since: back.since, desc: back.desc } : null), [back?.n, back?.since, back?.desc]); // eslint-disable-line react-hooks/exhaustive-deps
  // Tail loading: turns always ship whole but only the last few carry events.
  // Turns before the cut would render as prompt bubbles with missing bodies —
  // worse than absent — so they hide behind the "load older" control.
  const cut = renderFrom ? turns.findIndex((t) => t.id === renderFrom) : 0;
  const visible = (cut > 0 ? turns.slice(cut) : turns).filter((t) => !t.quiet);

  const rows = useMemo<Row[]>(() => {
    const r: Row[] = visible.map((turn) => ({ kind: "turn", turn }));
    // Native (VS Code) live session: no turn is ever "running", so the working
    // state comes from the unified status map instead of turn.status.
    if (trailingWorking) r.push({ kind: "working" });
    return r;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- visible derives from turns+renderFrom
  }, [turns, renderFrom, trailingWorking]);

  // Measured heights survive unmount so a revisited turn is estimated exactly
  // right — the same "wrong only once" property content-visibility gave the
  // cards, one level up. Keyed by turn id, so it also survives session switches
  // back and forth within one mount.
  const sizesRef = useRef(new Map<string, number>());
  // While a jump settles, scroll anchoring is off (see below). ponytail: a
  // deadline, not a "landed" signal — scrollToIndex doesn't report one.
  const jumpT = useRef(0);
  const reaim = useRef(() => {});   // cancels the last jump's pending re-aims
  const keyOf = (r: Row) => (r.kind === "turn" ? r.turn.id : "__working");

  // Ctrl-F escape hatch: browser find only sees mounted rows, so the shortcut
  // mounts everything (synchronously, so the DOM is complete before the find
  // bar opens) and Escape or a session switch returns to the windowed list.
  const [fullMount, setFullMount] = useState(false);
  const fullRef = useRef(fullMount);
  fullRef.current = fullMount;
  useEffect(() => { setFullMount(false); }, [sessionKey]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (inTerminal(e.target)) return;   // a shell's Ctrl+F (a character forward)
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "f") {
        if (!fullRef.current) flushSync(() => setFullMount(true));
      } else if (e.key === "Escape" && fullRef.current) {
        setFullMount(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef?.current ?? null,
    getItemKey: (i) => keyOf(rows[i]),
    // ~20px/event: the 2608-event session measures 47k px, i.e. chip folding
    // compresses a turn to well under one card per event. The cache replaces
    // the guess with truth after first mount.
    estimateSize: (i) => sizesRef.current.get(keyOf(rows[i]))
      // Capped: a turn's work sits in zones that are shut unless opened, so a
      // 400-event turn draws nothing like 400 rows and its full length would
      // guess ~7x too tall.
      ?? Math.min(20000, 80 + (rows[i].kind === "turn"
        ? Math.min(rows[i].turn.events.length, TURN_TAIL) * 20 : 0)),
    overscan: 2,
    rangeExtractor: keepLast,
    // A row that measures moves the scroll (shouldAdjust… below) right then, inside
    // the ResizeObserver callback, but the rows under it took their new `top` only
    // when React next rendered. Between the two the page was painted with the scroll
    // already moved and the rows not: everything slid by the correction, then back.
    // A frame on a fast machine; on a slow one (4x CPU throttle in
    // tools/wheel-probe.mjs) the 2-3k px of a page of older turns landing stood on
    // screen for over 150ms. Written straight to the DOM instead, the rows move in
    // the same callback as the scroll. "position", not the default transform: rows
    // are placed by `top` (see the render below).
    directDomUpdates: true,
    directDomUpdatesMode: "position",
    // A jump aims a turn at the list's top, which sits under Terminal's content
    // padding (62px). This lowers it to 86px, clear of the header island with
    // its LAST row open: the line scroll-mt-[86px] draws for scrollIntoView.
    scrollPaddingStart: 24,
    measureElement: (el, entry) => {
      // LAYOUT size, never getBoundingClientRect: that one is post-transform,
      // and rows mount while the panel's entrance animation (enterZoom / mpop)
      // still has the column at scale(.9-.98). Every turn then cached ~3% short,
      // a transform settling fires no ResizeObserver to correct it, and each
      // turn slid up over the gap under it — 22px of spacing landing as 6-17.
      const h = entry?.borderBoxSize?.[0]?.blockSize ?? (el as HTMLElement).offsetHeight;
      const k = el.getAttribute("data-key");
      if (k) sizesRef.current.set(k, h);
      return h;
    },
  });
  // A row above the viewport re-measuring (streamed content settling, an image
  // loading) must not slide what you're reading — this is the replacement for
  // the hand-rolled scroll anchoring App.tsx used to do. An instance field in
  // @tanstack/virtual-core 3.14, not a constructor option.
  //
  // Except while we're scrolling back to a remembered place: the row you land
  // *inside* measures right after, and this correction reads that growth as
  // "content above you got taller" and pushes you the whole height of the turn —
  // to the bottom of a one-megaturn session. During a restore the anchor owns
  // the scroll position.
  //
  // A checkpoint jump is the same story: it aims at estimated offsets, the rows
  // it lands among mount and measure, and the overscan rows *above* the target
  // report the growth as "content above you got taller" — which walked a jump to
  // turn 5 down to turn 12. scrollToIndex re-aims itself as rows measure, so
  // it, not this, owns the scroll while a jump is settling.
  //
  // Only rows ENTIRELY above the top edge count as "above you". The live turn,
  // once taller than the viewport, starts above the edge and ends below it: its
  // streamed chunks land below you (nothing above moved, yet this pushed you
  // down by each one), and a fold shutting above the edge is already compensated
  // by the browser's own scroll anchoring — in-flow content inside a row is its
  // job, and doing it again here threw the view up by twice the fold, to the
  // very top of a short session. Measured on the live dashboard: a 200px shrink
  // above the edge moved the view 400px. A row re-placed by `top` doesn't
  // trigger the browser's anchoring (an ancestor's `top` changing suppresses
  // it; measured in Chrome and WebKit), so the fully-above case is ours alone.
  //
  // And only against a scroll offset the virtualizer actually has: it learns
  // the position from scroll events, which land a frame after App sets
  // scrollTop on a landing or a jump. A correction computed against the
  // previous session's offset scrolled to (stale + delta), which clamped to the
  // top of the session just opened.
  //
  // Each correction is flagged for App's follow policy (correctingRef): the
  // scroll event it fires is ours, not a gesture to stop following on.
  //
  // When you last scrolled UP yourself: a wheel or a drag, never one of our own
  // corrections (correctingRef). Not the virtualizer's scrollDirection: the push
  // that keeps your place when older turns page in is itself a scroll down, so
  // right after a page-in, as the new rows trade guessed heights for real ones,
  // it reads "forward".
  const upAt = useRef(0);
  const ownResize = useRef(false);        // the page-in effect below resizes a row and counts the growth itself
  useEffect(() => {
    const el = scrollRef?.current;
    if (!el) return;
    let prev = el.scrollTop;
    const onScroll = () => {
      const y = el.scrollTop;
      if (!correctingRef?.current) { if (y < prev - 0.5) upAt.current = performance.now(); else if (y > prev + 0.5) upAt.current = 0; }
      prev = y;
    };
    const onWheel = (e: WheelEvent) => { if (e.deltaY < 0) upAt.current = performance.now(); else if (e.deltaY > 0) upAt.current = 0; };
    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("wheel", onWheel, { passive: true });
    return () => { el.removeEventListener("scroll", onScroll); el.removeEventListener("wheel", onWheel); };
  }, [scrollRef, correctingRef]);
  virtualizer.shouldAdjustScrollPositionOnItemSizeChange = (item, _delta, instance) => {
    const el = scrollRef?.current;
    const offset = instance.scrollOffset;
    if (ownResize.current || restoringRef?.current || Date.now() <= jumpT.current || !el || offset == null) return false;
    if (Math.abs(offset - el.scrollTop) > 1) return false;
    // While you scroll UP through a turn that straddles the top edge, its growth
    // is above you too. Its cards above the edge are skipped at a 60px guess
    // (.vskip-card's content-visibility) until they near the viewport, then draw
    // at their real height: an answer measured 864px, so every row under the turn
    // dropped 804px in one frame (a slow scroll up, 2026-12-16). Rows entirely
    // above the edge were the only ones counted. Not the last row: that is the
    // live turn, whose growth is the stream landing below you.
    const upThrough = performance.now() - upAt.current < 600 && item.index < rows.length - 1;
    if (upThrough ? item.start >= offset : item.end > offset) return false;
    if (correctingRef) {
      correctingRef.current = true;
      // The scroll event lands in the next frame; a correction clamped to no
      // movement fires none, so the flag must not wait for one.
      requestAnimationFrame(() => requestAnimationFrame(() => { correctingRef.current = false; }));
    }
    return true;
  };

  // Older turns paged in (the button, or the scroll-up below) land ABOVE what
  // you're reading. The virtualizer only compensates for rows that change size,
  // not for rows inserted before the first one, so every older row's height
  // went on top of your scroll position and the page you had in view slid down
  // out of sight. Before the paint, push the scroll down by exactly how far the
  // previously-first row moved: the list's own top (the LOAD OLDER control
  // leaves once there's nothing left) plus everything now above it. Rows still
  // on an estimate settle later through shouldAdjust… above, which needs the
  // virtualizer's offset to agree with the scroller, hence the sync.
  const listRef = useRef<HTMLDivElement | null>(null);
  // The list is also the virtualizer's container: directDomUpdates writes its height.
  const listRefs = useCallback((n: HTMLDivElement | null) => { listRef.current = n; virtualizer.containerRef(n); }, [virtualizer]);
  const laid = useRef<{ session?: string | null; first: string | null; start: number; top: number }>({ first: null, start: 0, top: 0 });
  useLayoutEffect(() => {
    const el = scrollRef?.current;
    const was = laid.current;
    const first = rows.length ? keyOf(rows[0]) : null;
    const top = listRef.current?.offsetTop ?? 0;
    if (el && listRef.current && was.session === sessionKey && was.first && first !== was.first) {
      const i = rows.findIndex((r) => keyOf(r) === was.first);
      // The rows just mounted measured in their ref callbacks, but the offsets
      // are memoized: this re-reads them, or the shift uses the estimates.
      // A page can end mid-turn, so the turn that was first also gains its own
      // earlier events and grows at its TOP, above what you read. Its new height
      // reached the virtualizer only a frame later (ResizeObserver), and as a row
      // whose top is on screen it was never counted: everything jumped down by it
      // once per such page (941px, 2026-12-16). Measured here, before the paint,
      // and added to the push.
      let grew = 0;
      const node = i > 0 ? listRef.current.querySelector<HTMLElement>(`:scope > [data-key="${CSS.escape(was.first)}"]`) : null;
      const cached = i > 0 ? virtualizer.measurementsCache[i]?.size : undefined;
      if (node && cached != null) {
        const h = node.offsetHeight;
        if (h > 0 && Math.abs(h - cached) > 0.5) {
          ownResize.current = true;
          try { virtualizer.resizeItem(i, h); } finally { ownResize.current = false; }
          sizesRef.current.set(was.first, h);
          grew = h - cached;
        }
      }
      virtualizer.getTotalSize();
      const now = i > 0 ? virtualizer.measurementsCache[i]?.start : undefined;
      if (now != null) {
        const delta = now + grew + top - (was.start + was.top);
        if (delta) {
          el.scrollTop += delta;
          virtualizer.scrollOffset = el.scrollTop;
          if (correctingRef) {
            correctingRef.current = true;
            requestAnimationFrame(() => requestAnimationFrame(() => { correctingRef.current = false; }));
          }
        }
      }
    }
    laid.current = { session: sessionKey, first, start: virtualizer.measurementsCache[0]?.start ?? 0, top };
  });

  // Scrolling up toward the top pages the next older turns in by itself, a
  // screen ahead of you, so the history reads as one list rather than a stack
  // of pages behind a button. Only on the way up: an open that lands near the
  // top of a short session doesn't page on its own.
  useEffect(() => {
    const el = scrollRef?.current;
    if (!el || !hasOlder || olderLoading || !onLoadOlder || fullMount) return;
    let prev = el.scrollTop;
    const onScroll = () => {
      const y = el.scrollTop;
      if (y < prev && y < el.clientHeight) onLoadOlder();
      prev = y;
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [scrollRef, hasOlder, olderLoading, onLoadOlder, fullMount]);

  // Checkpoint navigation. In full-mount mode everything is in the DOM, so the
  // plain scrollIntoView path is both available and exact; windowed, the row is
  // scrolled to by index and the sub-anchor refined once it has mounted.
  useEffect(() => {
    if (!navRef) return;
    const rowIndex = (turnId: string) =>
      rows.findIndex((r) => r.kind === "turn" && r.turn.id === turnId);
    // Full mount (ctrl-F) has every row in the DOM and no virtual items, so the
    // two readers below measure rects instead — reported in the same frame the
    // virtualizer uses, i.e. against the content origin rather than the viewport.
    // Without this both returned null, so a find left the place unsaved and the
    // next session switch landed at the bottom.
    const domRows = (el: HTMLElement): Rows => {
      const origin = el.getBoundingClientRect().top - el.scrollTop;
      return [...el.querySelectorAll<HTMLElement>("[data-key]")].map((r) => {
        const b = r.getBoundingClientRect();
        return { key: r.getAttribute("data-key") ?? "", start: b.top - origin, end: b.bottom - origin };
      });
    };
    navRef.current = {
      jumpToTurn: (turnId, subAnchorId) => {
        jumpT.current = Date.now() + 1000;
        if (fullRef.current) {
          const el = document.getElementById(subAnchorId ?? ckId(turnId));
          el?.scrollIntoView({ behavior: "smooth", block: "start" });
          return !!el;
        }
        const i = rowIndex(turnId);
        if (i < 0) return false;
        virtualizer.scrollToIndex(i, { align: "start" });
        // scrollToIndex aims off estimated heights for rows never drawn, and for
        // the second after a jump nothing compensates the rows above as they
        // measure (shouldAdjust… above), so a landing drifted a turn or two
        // short. Re-aim at the anchor itself once it has mounted, a few times
        // inside that second — unless you take the scroll back first.
        // A jump that lands on top of another one (⌥↓ held, two taps) drops
        // the first one's re-aims, or the view swings back to it.
        reaim.current();
        const el = scrollRef?.current;
        let live = true;
        const aim = () => { if (live) document.getElementById(subAnchorId ?? ckId(turnId))?.scrollIntoView({ block: "start" }); };
        const timers = [window.setTimeout(aim, 300), window.setTimeout(aim, 800)];
        const yours = () => { live = false; timers.forEach(clearTimeout); el?.removeEventListener("wheel", yours); el?.removeEventListener("pointerdown", yours); };
        el?.addEventListener("wheel", yours, { passive: true, once: true });
        el?.addEventListener("pointerdown", yours, { once: true });
        window.setTimeout(yours, 900);
        reaim.current = yours;
        requestAnimationFrame(() => requestAnimationFrame(aim));
        return true;
      },
      find: (f, hold, missing) => {
        const el = scrollRef?.current;
        if (!el || rowIndex(f.turn) < 0) return false;
        reaim.current();
        // An earlier jump's scrollToIndex goes on aiming at its own row for as long as rows
        // measure (virtual-core reconcileScroll); there is no public way to call it off.
        (virtualizer as unknown as { scrollState: unknown }).scrollState = null;
        reaim.current = settle({
          scroller: el, find: f, missing,
          rowTop: () => navRef.current?.turnTop(f.turn) ?? null,
          hold: () => { jumpT.current = Date.now() + 200; hold(); },
        });
        return true;
      },
      turnTop: (turnId) => {
        const el = scrollRef?.current;
        if (fullRef.current)
          return el ? domRows(el).find((r) => r.key === turnId)?.start ?? null : null;
        const i = rowIndex(turnId);
        if (i < 0) return null;
        // The row's own start, the frame anchor() reads. getOffsetForIndex takes off
        // scrollPaddingStart (it's a jump's aim), so a restore landed 24px higher on
        // every switch away and back.
        virtualizer.getTotalSize();
        return virtualizer.measurementsCache[i]?.start ?? null;
      },
      anchor: () => {
        const el = scrollRef?.current;
        if (!el) return null;
        return anchorAt(
          fullRef.current ? domRows(el) : virtualizer.getVirtualItems()
            .map((v) => ({ key: String(v.key), start: v.start, end: v.end })),
          el.scrollTop);
      },
    };
    return () => { navRef.current = null; };
  }, [navRef, rows, virtualizer]);

  // The found words stay lit while their find is up. Looked for again whenever something
  // under the scroller changes: a range dies with the text node it was in (lib/findmark).
  // A split's other panes run this too, so only the one that lit them puts them out.
  useEffect(() => {
    const el = scrollRef?.current;
    if (!el) return;
    let raf = 0, lit = false;
    const look = () => {
      raf = 0;
      const f = getFind();
      const target = f && f.session === sessionKey ? targetOf(f) : null;
      const ranges = f && target ? rangesIn(target, f.q) : [];
      if (ranges.length || lit) paint(ranges);
      lit = ranges.length > 0;
    };
    const soon = () => { if (getFind() || lit) raf ||= requestAnimationFrame(look); };
    const mo = new MutationObserver(soon);
    mo.observe(el, { childList: true, characterData: true, subtree: true });
    const off = onFind(soon);
    const onEsc = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented && !typing(e.target)) clearFind(); };
    window.addEventListener("keydown", onEsc);
    soon();
    return () => {
      mo.disconnect(); off(); cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onEsc);
      if (lit) paint([]);
    };
  }, [scrollRef, sessionKey]);
  useEffect(() => () => reaim.current(), []);

  if (!turns.length) {
    return <RuneSpirit variant="block" />;
  }

  const blockFor = (row: Row, index: number) =>
    row.kind === "turn" ? (
      <TurnBlock
        turn={row.turn}
        prev={visible[index - 1]}
        next={visible[index + 1]}
        limit={row.turn.id === turns[turns.length - 1]?.id ? limit : null}
        logins={logins}
        bg={row.turn.id === turns[turns.length - 1]?.id ? bg : null}
        session={sessionKey}
        onSend={onSend}
        savers={savers}
        isActive={row.turn.id === activeId}
        sessionId={sessionKey}
        boot={boot}
        isLast={index === visible.length - 1}
        promptIdx={turns.indexOf(row.turn)}
        job={cut + index === 0 ? job : null}
        jobTitle={jobTitle}
        cmds={cmds}
        who={row.turn.id === turns[0]?.id ? who : undefined}
        unfinishedBy={unfinished?.turns.includes(row.turn.id) ? unfinished.by : undefined}
        hud={hud}
        liveTurns={liveTurns}
        onRespond={onRespond}
        onRunCommand={onRunCommand}
        onQuote={onQuote}
        onOpenFile={onOpenFile}
        onAnswer={onAnswer}
        askDocked={askDocked}
      />
    ) : (
      // Working with no running turn to hang it on (a native session's run, or a
      // queued prompt the next poll brings): the live WORK card, empty.
      <RunStream events={NO_EVENTS} working boot="working" hud={hud} animate />
    );

  const olderButton = hasOlder && (
    <div className="flex justify-center pb-1">
      <button
        type="button"
        onClick={onLoadOlder}
        disabled={olderLoading}
        className="border border-border px-3 py-1 text-[length:var(--t11)] tracking-[1px] text-muted-2 hover:text-foreground-bright disabled:opacity-50"
      >
        {olderLoading ? "LOADING OLDER…" : "▲ LOAD OLDER TURNS"}
      </button>
    </div>
  );

  // Full mount (ctrl-F): the list as it was before virtualization — every turn
  // in normal flow, cards' own content-visibility carrying the weight.
  if (fullMount || !scrollRef) {
    return (
      <PinProvider session={sessionKey}>
        <div className="flex flex-col gap-3">
          {top}
          {olderButton}
          {rows.map((row, i) => (
            <div key={keyOf(row)} data-key={keyOf(row)}>{blockFor(row, i)}</div>
          ))}
        </div>
      </PinProvider>
    );
  }

  // Virtualized: only the rows near the viewport exist. A row is placed by
  // `top`, never translateY: browsers resolve position: sticky without
  // transforms, so inside a row translated by its start an open WORK zone's
  // header (index.css) pinned that many px early and rode its zone's foot. pb-3
  // lives on the wrapper (absolute rows can't share a flex gap) so
  // measureElement counts the spacing a row owns.
  return (
    <PinProvider session={sessionKey}>
      {top}
      {olderButton}
      <div ref={listRefs} style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
        {virtualizer.getVirtualItems().map((vi) => {
          const row = rows[vi.index];
          return (
            <div
              key={vi.key}
              data-index={vi.index}
              data-key={keyOf(row)}
              ref={virtualizer.measureElement}
              className="pb-3"
              style={{ position: "absolute", top: vi.start, left: 0, width: "100%" }}
            >
              {blockFor(row, vi.index)}
            </div>
          );
        })}
      </div>
    </PinProvider>
  );
}
