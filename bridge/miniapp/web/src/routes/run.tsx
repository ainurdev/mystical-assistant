import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoute } from "@tanstack/react-router";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ChevronDown } from "lucide-react";
import { rootRoute } from "./root";
import { useChat, type Attachment } from "../lib/chat";
import { api, type PendingRequest } from "../lib/api";
import { stickToBottom } from "../lib/stick";
import { useLoadingPhase } from "../lib/loadingPhase";
import { anchorAt, recall, remember, type Anchor } from "../lib/scrollmem";
import { RunStream, ToolImage, TURN_TAIL } from "../components/RunStream";
import { SpinOffBar } from "../components/SpinOffBar";
import { RecsCard } from "../components/RecsCard";
import { recCardsOf } from "../lib/recs";
import { SelectionPop } from "../components/SelectionPop";
import { DesignPane } from "../components/DesignPane";
import { createPortal } from "react-dom";
import { Composer } from "../components/Composer";
import { Banner, Skeleton } from "../components/ui";
import { AgentsPill } from "../components/AgentsPill";
import { SuggestNewSessionCard } from "../components/SuggestNewSessionCard";
import { ImageLightbox, MediaThumb, isFileUrl, isVideo, type Shown } from "../components/ImageLightbox";
import { PromptText } from "../components/ChatImage";
import { ContextChip, GoalNote, GoalPill, PolicyChip } from "../components/GoalPill";
import { RunMonitor } from "../components/RunMonitor";
import { AgentBar, type AgentTab } from "../components/AgentSwitch";
import { AgentGrid } from "../components/AgentGrid";
import { IncomingNote } from "../components/MultiRows";
import { dropNoPath, parseFrame, resumeLine } from "../lib/frame";
import { providerName, useChannel } from "../lib/multi";
import { useChatBg } from "../lib/toolwidget";
import { hhmm } from "../lib/utils";

// Shared empty list — a fresh `[]` per render would defeat RunStream's memo.
const NO_PENDING: PendingRequest[] = [];

const SKELETON_TURNS = [{ width: "70%", cards: 3 }, { width: "45%", cards: 2 }];

/** What a transcript looks like before it arrives: your bubble on the right, the
 *  reply hanging off its rail on the left. Shaped like the real thing so the
 *  turns that replace it don't reflow the page, and so a heavy session reads as
 *  "this one is big" rather than "this one is stuck". Widths are fixed per row —
 *  randomising them makes it shimmer differently on every poll-driven render. */
function TranscriptSkeleton() {
  return (
    <div aria-hidden className="space-y-3 pt-2">
      {SKELETON_TURNS.map(({ width, cards }, t) => (
        <div key={t} className="space-y-2">
          <div className="flex justify-end">
            <Skeleton className="h-8 rounded-2xl rounded-br-sm" style={{ width }} />
          </div>
          <div className="relative space-y-2 pl-3">
            <span
              aria-hidden
              className="pointer-events-none absolute bottom-0 left-[2px] top-[11px] w-px"
              style={{ background: "color-mix(in srgb, var(--brand-soft) 22%, transparent)" }}
            />
            <span
              aria-hidden
              className="pointer-events-none absolute left-0 top-[3px] h-[6px] w-[6px] rotate-45 border"
              style={{ borderColor: "var(--brand-soft)", background: "var(--tg-bg)" }}
            />
            {Array.from({ length: cards }, (_, i) => (
              <Skeleton key={i} className="h-11" style={{ width: `${92 - i * 14}%` }} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Who ran a turn, for its receipt. No runtime means default Claude, except on the live
 *  turn, whose row may not be filled in yet. */
function agentOfTurn(runtime: string | undefined, isActive: boolean, sessionAgent: string): string {
  if (!runtime) return providerName(isActive ? sessionAgent : "claude");
  if (runtime.startsWith("acp:")) return providerName(runtime.slice(4));
  if (runtime.startsWith("opencode:")) return runtime.split(":")[1];
  return "Claude";
}

/** Who ran a turn, on the line over its reply. */
function runtimeLine(runtime: string, multi: boolean): string {
  if (multi && runtime.startsWith("acp:")) return `\u25c7 ${providerName(runtime.slice(4))}`;
  return runtime.startsWith("opencode:")
    ? `⚡ free agent · ${runtime.split(":")[1]}`
    : `⇄ account ${runtime.split(":")[1]}`;
}

function RunPage({ barKey }: { barKey: string }) {
  const [designBoard, setDesignBoard] = useState<string | null>(null);
  useEffect(() => {
    const open = (e: Event) => setDesignBoard((e as CustomEvent<{ board: string }>).detail.board);
    window.addEventListener("mystical:design", open);
    return () => window.removeEventListener("mystical:design", open);
  }, []);
  const {
    turns, activeTurn, sessionWorking, respond, sendError, sessionId, isRunning, loadingSession, boot,
    runPrompt, draft, setDraft,
    sessions, held, heldBusy, checking, heldStartNew, heldContinue, heldDismiss,
    hasOlder, olderLoading, loadOlder, renderFrom, transcriptNav, sessionAgent,
    experimental, openBrief, openHelper,
  } = useChat();
  // Kimi, Codex…: the limit ladder and compaction are Claude's (the bridge refuses them).
  const onAgent = sessionAgent !== "claude";
  // With the switch on, the capability table answers instead.
  const caps = experimental ? openBrief?.caps : undefined;
  const hasPolicy = caps ? caps.usage : !onAgent;
  const hasContext = caps ? caps.compact : !onAgent;
  const hasGoals = caps ? caps.goals : true;
  const agentWord = caps ? (openBrief?.parent_session && openBrief.title) || providerName(sessionAgent) : "Claude";
  // Opening a delegation row. Through a ref, so the callback that reaches every
  // memoized RunStream never changes.
  const openRef = useRef(openHelper);
  openRef.current = openHelper;
  const openAgent = useCallback((id: string) => openRef.current(id), []);
  // A cached session has its turns already, so this never fires for one; only a
  // transcript that is genuinely still coming gets a skeleton.
  const slowLoad = useLoadingPhase(loadingSession);
  const bottomRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [chatBg] = useChatBg();
  const listRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [parked, setParked] = useState(true);
  // Where the open session was left, held until its turns are on screen — and
  // then a beat longer, because the rows keep measuring after they land and
  // every measurement moves the pixel the anchor points at.
  const restoreTo = useRef<Anchor | null>(null);
  const restoreT = useRef(0);
  const endRestore = useCallback(() => {
    restoreTo.current = null;
    window.clearTimeout(restoreT.current);
    restoreT.current = 0;
  }, []);
  // Reassigned every render: the scroll listener mounts once, but has to save
  // against the session and the rows that are on screen *now*.
  const keepPlace = useRef<() => void>(() => {});
  const [zoom, setZoom] = useState<{ src: string; alt: string; video?: boolean; all: Shown[]; at?: number } | null>(null);
  // Rehydrated attachments arrive as upload-dir paths that only ToolImage ever
  // resolves to bytes; it reports them back here so the lightbox can page
  // through a turn's whole set, not just the one you tapped.
  const [blobs, setBlobs] = useState<Record<string, string>>({});
  /** Everything a turn attached, in the order it was sent, minus what is still
   *  loading or pruned. */
  const shown = (atts: Attachment[]): Shown[] =>
    atts.flatMap((a) =>
      a.dataUrl ? (isFileUrl(a.dataUrl) ? [] : [{ src: a.dataUrl }])
      : a.path && blobs[a.path] ? [{ src: blobs[a.path], video: isVideo(a.path) }]
      : []);
  // The scroller is <main> from the root layout — captured once mounted so the
  // virtualizer (which reads it lazily) sees a real element, not null.
  const [scrollEl, setScrollEl] = useState<HTMLElement | null>(null);
  useEffect(() => { setScrollEl(bottomRef.current?.closest("main") ?? null); }, []);

  // Scroll <main> itself rather than scrollIntoView-ing the end marker: that
  // parks the marker at the scrollport's bottom edge — which is *behind* the
  // fixed composer and tab bar — and stops with the reserved padding still
  // scrollable, which also reads as "scrolled up" to stickToBottom.
  const toBottom = useCallback((behavior?: ScrollBehavior) => {
    const el = bottomRef.current?.closest("main");
    el?.scrollTo({ top: el.scrollHeight, behavior });
  }, []);

  // Opening a session goes back to where you were reading it; one you've never
  // opened (or left parked on the latest) starts at the bottom, as before.
  // Runs on mount too, which is what makes the CHATS/WORK round trip keep the
  // place as well — this page unmounts with the tab.
  useEffect(() => {
    const was = sessionId ? recall(sessionId) : undefined;
    endRestore();
    restoreTo.current = was && was !== "bottom" ? was : null;
    stick.current = !restoreTo.current;
    setParked(stick.current);
  }, [sessionId, endRestore]);

  // The transcript scrolls inside <main>, so that's who we watch. Anchoring
  // against content shifting above the viewport now lives in the virtualizer
  // (shouldAdjustScrollPositionOnItemSizeChange below) — what remains here is
  // the follow policy: when to stick to the bottom.
  useEffect(() => {
    const el = bottomRef.current?.closest("main");
    if (!el) return;
    let prev = el.scrollTop;
    const sync = () => {
      // Mid-restore the scrolling is ours, and the half-settled positions on
      // the way must not be read as you parking somewhere.
      if (restoreTo.current) { prev = el.scrollTop; return; }
      stick.current = stickToBottom(el, prev, stick.current);
      setParked(stick.current);
      prev = el.scrollTop;
      keepPlace.current();
    };
    el.addEventListener("scroll", sync, { passive: true });
    // Touch the transcript mid-restore and it's yours again.
    el.addEventListener("touchstart", endRestore, { passive: true });
    el.addEventListener("wheel", endRestore, { passive: true });
    return () => {
      el.removeEventListener("scroll", sync);
      el.removeEventListener("touchstart", endRestore);
      el.removeEventListener("wheel", endRestore);
    };
  }, [endRestore]);

  // Follow the latest message as the transcript grows, but only while parked.
  const eventCount = turns.reduce((n, t) => n + t.events.length, 0);
  useEffect(() => {
    if (stick.current) toBottom();
  }, [eventCount, turns.length, toBottom]);

  // Tail loading: turns always ship whole but only the last few carry events.
  // Turns before the cut hide behind the LOAD OLDER control (they'd render as
  // bare bubbles with missing bodies otherwise).
  const cutIdx = renderFrom ? turns.findIndex((t) => t.id === renderFrom) : 0;
  const visibleTurns = useMemo(() => (cutIdx > 0 ? turns.slice(cutIdx) : turns).filter((t) => !t.quiet), [turns, cutIdx]);

  // Measured heights survive unmount so a revisited turn is estimated exactly
  // right — same "wrong only once" property the cards' content-visibility has.
  const sizesRef = useRef(new Map<string, number>());
  // While a jump settles, scroll anchoring is off (see below). ponytail: a
  // deadline, not a "landed" signal — scrollToIndex doesn't report one.
  const jumpT = useRef(0);
  const jumpPad = useRef(0);
  // The list sits below the chips/monitor block inside <main>; the virtualizer
  // needs that offset so row coordinates line up with real scroll positions.
  const [listOffset, setListOffset] = useState(0);
  useEffect(() => {
    const list = listRef.current;
    if (!scrollEl || !list) return;
    setListOffset(list.getBoundingClientRect().top
      - scrollEl.getBoundingClientRect().top + scrollEl.scrollTop);
    // The bar over the page appearing moves the list too.
  }, [scrollEl, hasOlder, turns.length > 0, barKey]);

  const virtualizer = useVirtualizer({
    count: visibleTurns.length,
    getScrollElement: () => scrollEl,
    getItemKey: (i) => visibleTurns[i].id,
    // ~20px/event: chip folding compresses far below one card per event; the
    // cache replaces the guess with truth after first mount.
    // Capped the same way the row renders — a 400-event turn mounts its last
    // TURN_TAIL, so estimating off the full length would guess ~7x too tall.
    estimateSize: (i) => sizesRef.current.get(visibleTurns[i].id)
      ?? Math.min(20000, 80 + Math.min(visibleTurns[i].events.length, TURN_TAIL) * 20),
    overscan: 2,
    scrollMargin: listOffset,
    // A jump lands clear of the bar floating over the list: a search hit in a prompt
    // would otherwise land under it. Only while one settles, since a restored place is
    // an offset from the row's own top.
    scrollPaddingStart: experimental && Date.now() < jumpT.current ? jumpPad.current : 0,
    measureElement: (el) => {
      const h = el.getBoundingClientRect().height;
      const k = el.getAttribute("data-key");
      if (k) sizesRef.current.set(k, h);
      return h;
    },
  });
  // A row above the viewport re-measuring must not slide what you're reading —
  // the replacement for the hand-rolled anchor correction this file used to do.
  // Except while we're scrolling back to a remembered place: the row you land
  // *inside* measures right after, and this correction reads that growth as
  // "content above you got taller" and pushes you the whole height of the turn.
  // During a restore the anchor owns the scroll position.
  // A checkpoint jump is the same story: it aims at estimated offsets, the rows
  // it lands among mount and measure, and the overscan rows *above* the target
  // report the growth as "content above you got taller" — which walked a jump to
  // turn 5 down to turn 12. scrollToIndex re-aims itself as rows measure, so
  // it, not this, owns the scroll while a jump is settling.
  virtualizer.shouldAdjustScrollPositionOnItemSizeChange = (item, _delta, instance) =>
    !restoreTo.current && Date.now() > jumpT.current
    && item.start < (instance.scrollOffset ?? 0);

  // An image in a message has its height only once it has loaded. The virtualizer's
  // own observer would catch the row growing a frame later; asking now keeps the rows
  // from overlapping for that frame. What it would never do is follow: this page follows
  // new events, not growth, so while parked at the bottom a picture would push the
  // latest out of view. load doesn't bubble, hence the capture.
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const onLoad = (e: Event) => {
      const img = e.target as Element;
      if (!img.closest?.(".chat-img, .fg-media")) return;
      const row = img.closest<HTMLElement>("[data-index]");
      if (row) virtualizer.measureElement(row);
      // The next frame: the list's height comes from the render that measure causes.
      if (stick.current) requestAnimationFrame(() => toBottom());
    };
    list.addEventListener("load", onLoad, true);
    // A clip shown with the answer has its height from its metadata, not a load.
    list.addEventListener("loadedmetadata", onLoad, true);
    return () => {
      list.removeEventListener("load", onLoad, true);
      list.removeEventListener("loadedmetadata", onLoad, true);
    };
  }, [virtualizer, toBottom]);

  // A card waiting on you is followed by its measured height, not by its event: the event
  // comes while its row is still an estimate, which left Allow and Deny behind the composer.
  // Only while parked, as above, and never mid-restore.
  const waiting = activeTurn?.pending.length ?? 0;
  const listHeight = virtualizer.getTotalSize();
  useEffect(() => {
    if (waiting && stick.current && !restoreTo.current) toBottom();
  }, [waiting, listHeight, toBottom]);

  keepPlace.current = () => {
    // Mid-restore the scrolling is ours, not yours — recording it would
    // overwrite the place we're on the way back to.
    if (!sessionId || !scrollEl || restoreTo.current) return;
    const a: Anchor | null = stick.current ? "bottom" : anchorAt(
      virtualizer.getVirtualItems()
        .map((v) => ({ key: String(v.key), start: v.start, end: v.end })),
      scrollEl.scrollTop);
    if (a) remember(sessionId, a);
  };

  const applyRestore = () => {
    const a = restoreTo.current;
    if (!a || a === "bottom" || !scrollEl) return;
    const i = visibleTurns.findIndex((t) => t.id === a.turn);
    if (i < 0) return;
    const top = virtualizer.getOffsetForIndex(i, "start");
    if (top) scrollEl.scrollTop = top[0] + a.off;
  };

  // The other half: once the turns are on screen and the list has been measured
  // against the scroller (listOffset — row coordinates are wrong without it),
  // scroll back to the turn you were on. A turn we can't find didn't come with
  // the tail, and the bottom is the honest answer to "that place is gone".
  useEffect(() => {
    const a = restoreTo.current;
    if (!a || a === "bottom" || loadingSession || !scrollEl || !listOffset
        || !visibleTurns.length) return;
    if (!visibleTurns.some((t) => t.id === a.turn)) {
      endRestore();
      stick.current = true;
      setParked(true);
      toBottom();
      return;
    }
    if (!restoreT.current) restoreT.current = window.setTimeout(endRestore, 2000);
    applyRestore();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- applyRestore reads refs + this render's rows
  }, [visibleTurns, loadingSession, scrollEl, listOffset, virtualizer, toBottom, endRestore]);

  // Rows measure after they mount, which re-renders this page and moves the
  // anchor's pixel — so re-aim on every render until the window closes.
  useEffect(() => { if (restoreTo.current) applyRestore(); });

  // Let the checkpoints sheet (rendered from the root layout) navigate us.
  useEffect(() => {
    transcriptNav.current = {
      jumpToTurn: (turnId: string) => {
        const i = visibleTurns.findIndex((t) => t.id === turnId);
        if (i < 0) return false;
        jumpT.current = Date.now() + 1000;
        if (experimental && scrollEl) {
          const bar = document.querySelector(".chead")?.getBoundingClientRect().bottom ?? 0;
          jumpPad.current = Math.max(0, bar - scrollEl.getBoundingClientRect().top) + 8;
          virtualizer.options.scrollPaddingStart = jumpPad.current;
        }
        virtualizer.scrollToIndex(i, { align: "start" });
        stick.current = false;
        setParked(false);
        return true;
      },
    };
    return () => { transcriptNav.current = null; };
  }, [visibleTurns, virtualizer, transcriptNav, experimental, scrollEl]);

  return (
    // OUTPUT STYLE is the whole session's idiom, not just its widgets — one
    // attribute here and the bubbles, the agent block and the reply's own
    // tables all answer to it (index.css, THE SESSION'S IDIOM).
    <div ref={contentRef} data-style="stamp" data-bg={chatBg} className="space-y-3 pb-[calc(var(--composer-h,13rem)+0.75rem)]">
      {zoom && <ImageLightbox src={zoom.src} alt={zoom.alt} video={zoom.video} all={zoom.all} at={zoom.at} onClose={() => setZoom(null)} />}

      {/* What this session is for, and what a usage limit does to it. */}
      <div className="flex items-center gap-1.5">
        {hasGoals && <GoalPill sessionId={sessionId} />}
        {hasPolicy && <PolicyChip
          sessionId={sessionId}
          stored={sessions.find((s) => s.id === sessionId)?.fallback_policy ?? null}
        />}
        {hasContext && <ContextChip
          sessionId={sessionId}
          tokens={sessions.find((s) => s.id === sessionId)?.ctx_tokens}
          window={sessions.find((s) => s.id === sessionId)?.ctx_window}
          autocompact={sessions.find((s) => s.id === sessionId)?.autocompact}
        />}
      </div>
      <GoalNote sessionId={sessionId} />

      <RunMonitor />

      {/* Nothing to show yet. A switch that lands inside the delay renders
          neither branch — no skeleton, and no "start a conversation" flashing
          in front of a transcript that is about to arrive. */}
      {turns.length === 0 && (slowLoad ? (
        <TranscriptSkeleton />
      ) : loadingSession ? null : (
        <div className="flex items-center justify-center gap-2 pt-10 text-center text-sm text-[var(--tg-hint)]">
          Start a conversation with {agentWord}.
        </div>
      ))}

      {hasOlder && (
        <div className="flex justify-center pb-1">
          <button
            type="button"
            onClick={() => void loadOlder()}
            disabled={olderLoading}
            className="rounded-full border border-border px-3 py-1 text-[11px] tracking-[1px] text-[var(--tg-hint)] active:opacity-70 disabled:opacity-50"
          >
            {olderLoading ? "LOADING OLDER…" : "▲ LOAD OLDER TURNS"}
          </button>
        </div>
      )}

      {/* Virtualized turn list: only rows near the viewport are mounted. Row
          wrappers are translateY'd (why the lightbox portals to body); pb-3
          stands in for the list gap so measureElement counts row spacing. */}
      {experimental && designBoard ? createPortal(
        // The phone has no room for two panes: the design takes the screen, and Close is the chat.
        <div className="dg-phone">
          <DesignPane board={designBoard} onClose={() => setDesignBoard(null)} onSend={async (text) => {
            // A question waiting on you is answered by your feedback: the card goes, and the agent reads it as its answer.
            const ask = activeTurn?.pending.find((p) => p.kind === "question");
            if (ask) {
              const answers = (ask.questions ?? []).map((q, i) => ({ header: q.header, labels: [], notes: i === 0 ? text : undefined }));
              if (await respond(ask.request_id, { answers })) return "Sent as your answer to the agent's question";
            }
            if (isRunning) {
              setDraft(draft.trim() ? `${draft.replace(/\s+$/, "")}\n\n${text}` : text);
              return "The agent's busy, so it's in your message box";
            }
            void runPrompt(text, []);
            return undefined;
          }} />
        </div>, document.body) : null}
      {experimental ? (
        <SelectionPop root="[data-index]" onQuote={(text) => {
          const q = text.trim().split("\n").map((l) => `> ${l}`).join("\n");
          setDraft(draft.trim() ? `${draft.replace(/\s+$/, "")}\n\n${q}\n\n` : `${q}\n\n`);
        }} />
      ) : null}
      <div ref={listRef} style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
        {virtualizer.getVirtualItems().map((vi) => {
        const turn = visibleTurns[vi.index];
        const i = vi.index;
        const isActive = turn.jobId === activeTurn?.jobId;
        const working = isActive && turn.status === "running"
          && !activeTurn.pending.some((p) => experimental || p.kind !== "secret");
        // A turn another agent's message started: its prompt isn't your words.
        const framed = experimental ? parseFrame(turn.prompt) : null;
        const resumed = experimental ? resumeLine(turn.prompt) : null;
        return (
          <div
            key={vi.key}
            data-index={vi.index}
            data-key={turn.id}
            ref={virtualizer.measureElement}
            className="pb-3"
            data-last={i === visibleTurns.length - 1 ? "" : undefined}
            style={{ position: "absolute", top: 0, left: 0, width: "100%",
                     transform: `translateY(${vi.start - virtualizer.options.scrollMargin}px)` }}
          >
          {/* id: what a checkpoint scrolls to (CheckpointsSheet). */}
          <div id={`turn-${turn.id}`} className="turnbox space-y-2">
            {framed && !framed.own && <IncomingNote from={framed.from} label={framed.label} body={framed.body} />}
            {/* user message */}
            <div className="pbub-row flex justify-end">
              <div className="max-w-[85%] space-y-1">
                {turn.attachments.length > 0 && (
                  <div className="flex flex-wrap justify-end gap-1.5">
                    {turn.attachments.filter((a) => a.dataUrl).map((a) => {
                      const thumb = <MediaThumb src={a.dataUrl as string} alt={a.name} className="h-16 w-16 rounded-lg object-cover" />;
                      return isFileUrl(a.dataUrl as string) ? <Fragment key={a.id}>{thumb}</Fragment> : (
                        <button
                          key={a.id}
                          type="button"
                          // By place: the same picture can be attached twice.
                          onClick={() => setZoom({ src: a.dataUrl as string, alt: a.name, all: shown(turn.attachments),
                            at: shown(turn.attachments.slice(0, turn.attachments.indexOf(a))).length })}
                          aria-label={`Open ${a.name}`}
                          className="block"
                        >
                          {thumb}
                        </button>
                      );
                    })}
                    {/* Rehydrated history: the bytes come back from the upload dir,
                        so a reopened session shows what you sent. One pruned past
                        UPLOAD_KEEP_DAYS falls back to the chip it used to be. */}
                    {turn.attachments.filter((a) => !a.dataUrl && a.path).map((a) => (
                      <ToolImage
                        key={a.id}
                        path={a.path as string}
                        alt={a.name}
                        className="h-16 w-16 rounded-lg object-cover"
                        fallback={<span className="text-xs text-[var(--tg-hint)]">📎 1 image</span>}
                        onZoom={(src, video) => setZoom({ src, alt: a.name, video, all: shown(turn.attachments) })}
                        onSrc={(src) => setBlobs((m) => ({ ...m, [a.path as string]: src }))}
                      />
                    ))}
                  </div>
                )}
                {resumed && <div className="ma-resumed" role="note">↻ {resumed}</div>}
                {turn.prompt && turn.sent_by !== "mystical:butler-follow" && !resumed && !(framed && !framed.own) && (
                  <div className="pbub whitespace-pre-wrap rounded-2xl rounded-br-sm bg-[var(--tg-button)] px-3 py-2 text-sm text-[var(--tg-button-text)]">
                    {experimental ? <PromptText text={framed ? framed.body : dropNoPath(turn.prompt)} /> : dropNoPath(turn.prompt)}
                    {turn.started != null && <span className="pstamp">{hhmm(turn.started)}</span>}
                  </div>
                )}
              </div>
            </div>

            {/* assistant turn — everything it did hangs off one rail, so the
                turn reads as a single reply opposite your bubble instead of a
                flat column of unrelated cards. The diamonds on it belong to the
                messages (RailNode in RunStream), one where each starts. Flat,
                not a gradient: a turn runs to thousands of pixels, so anything
                that fades is invisible for most of its own length. */}
            {(turn.events.length > 0 || turn.status === "running" || turn.runtime) && (
              <div className="tturn relative space-y-2 pl-3">
                <span
                  aria-hidden
                  className="trail pointer-events-none absolute bottom-0 left-[2px] top-[11px] w-px"
                  style={{ background: "color-mix(in srgb, var(--brand-soft) 22%, transparent)" }}
                />
                {turn.runtime && (
                  <div className="text-[11px] text-[var(--tg-hint)]">
                    {runtimeLine(turn.runtime, experimental)}
                  </div>
                )}
                <RunStream
                  events={turn.events}
                  session={sessionId}
                  job={turn.id}
                  live={isActive}
                  turnStarted={turn.started}
                  tokens={turn.tokens ?? null}
                  boot={isActive ? boot : null}
                  pending={isActive ? activeTurn.pending : NO_PENDING}
                  onRespond={isActive ? respond : undefined}
                  // Only the last finished turn can be replied to — a chip on an
                  // older answer would send its question back out of order.
                  // "No" is the exception: nothing to do, so it drops the
                  // session's ASK state instead of paying for a turn.
                  onAnswer={
                    i === visibleTurns.length - 1 && turn.status === "done"
                      ? (text) => void (text === "No" && sessionId
                          ? api.dismissAsk(sessionId)
                          : runPrompt(text, []))
                      : undefined
                  }
                  onWrite={setDraft}
                  ended={turn.status !== "running"}
                  multi={experimental}
                  agent={experimental ? agentOfTurn(turn.runtime ?? undefined, isActive, sessionAgent) : undefined}
                  onOpenAgent={experimental ? openAgent : undefined}
                />
                {experimental && sessionId && turn.status !== "running"
                  ? recCardsOf(turn.events).map((c) => <RecsCard key={`rc${c}`} session={sessionId} card={c} />)
                  : null}
                {experimental && sessionId && turn.status !== "running"
                  ? [...new Set(turn.events.flatMap((e) => (e.type === "spinoffs" ? [e.card] : [])))].map((c) => <SpinOffBar key={c} session={sessionId} card={c} />)
                  : null}
                {working && <div className="text-xs text-[var(--tg-hint)]">Working…</div>}
              </div>
            )}
            {/* Outside the block above on purpose: an interrupted or silent turn
                has no events and no runtime, so that block draws nothing at all
                — the blank row this badge exists to replace. `delivered` and
                `interrupted` are good news and are not painted as errors. */}
            {turn.outcome && (
              <div className="pl-3 pt-1">
                <div
                  className="text-[11px] tracking-[0.5px]"
                  style={{ color: turn.outcome.code === "delivered"
                    || turn.outcome.code === "interrupted" ? "var(--brand)" : "var(--err)" }}
                >
                  {turn.outcome.code === "delivered" || turn.outcome.code === "interrupted"
                    ? "◇ " : "✕ "}{turn.outcome.label}
                </div>
                <div className="text-[11px] text-[var(--tg-hint)]">{turn.outcome.detail}</div>
              </div>
            )}
          </div>
          </div>
        );
        })}
      </div>

      {/* Native (VS Code) live session: no bridge turn is "running", so the
          working state comes from the unified status map. */}
      {sessionWorking && !activeTurn && (
        <div className="text-xs text-[var(--tg-hint)]">Working…</div>
      )}

      {sendError && (
        <Banner tone="error">
          {sendError.busy
            ? `${agentWord} is busy with another task.`
            : sendError.unauthorized
              ? "Unauthorized"
              : "Failed to send."}
        </Banner>
      )}

      {checking && !isRunning && (
        <div className="text-xs text-[var(--tg-hint)]">Checking this fits the session…</div>
      )}

      {held && (
        <SuggestNewSessionCard
          currentTitle={sessions.find((s) => s.id === sessionId)?.title ?? ""}
          reason={held.reason}
          suggestedTitle={held.title}
          busy={heldBusy}
          onStartNew={() => void heldStartNew()}
          onContinue={() => void heldContinue()}
          onDismiss={heldDismiss}
        />
      )}

      <AgentsPill sessionId={sessionId} running={isRunning} />
      <div ref={bottomRef} />

      {/* Scrolled up mid-run: one tap back to the latest, and following resumes. */}
      {!parked && (
        <div
          className="pointer-events-none fixed inset-x-0 z-20 mx-auto flex max-w-screen-sm justify-end px-4"
          style={{ bottom: "calc(var(--tabbar-h) + var(--composer-h, 13rem) + 0.5rem)" }}
        >
          <button
            type="button"
            onClick={() => {
              stick.current = true;
              setParked(true);
              toBottom("smooth");
            }}
            aria-label="Scroll to latest"
            className="pointer-events-auto flex h-9 w-9 items-center justify-center rounded-full border border-border bg-[var(--tg-bg)] text-[var(--tg-hint)] shadow-lg active:opacity-70"
          >
            <ChevronDown size={18} aria-hidden />
          </button>
        </div>
      )}

      <Composer />
    </div>
  );
}

/** The chat's screen. With agents under it, a bar picks between the transcript and
 *  the grid. The transcript unmounts when you go, as it does for any other tab, and
 *  comes back where you left it (lib/scrollmem). */
function RunRoute() {
  const { sessionId, experimental, openBrief } = useChat();
  const [picked, setPicked] = useState<{ sid: string | null; tab: AgentTab }>({ sid: null, tab: "chat" });
  // A tab belongs to the session you picked it in: opening a helper lands on its chat.
  const asked = picked.sid === sessionId ? picked.tab : "chat";
  const { data } = useChannel(sessionId, experimental, asked !== "chat");
  const showTabs = experimental && !!data && (data.rows.length > 0 || data.messages.length > 0);
  const tab: AgentTab = showTabs ? asked : "chat";
  return (
    <>
      <AgentBar
        tab={tab}
        onTab={(t) => setPicked({ sid: sessionId, tab: t })}
        showTabs={showTabs}
        needs={data?.rows.filter((r) => r.needs).length ?? 0}
        held={data?.messages.filter((m) => m.state === "held").length ?? 0}
      />
      {tab === "chat"
        ? <RunPage barKey={`${showTabs}:${experimental && !!openBrief?.parent_session}:${experimental && !!openBrief?.butler}:${experimental && !!openBrief?.butler_of}`} />
        : <AgentGrid tab={tab} />}
    </>
  );
}

export const runRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: RunRoute,
});
