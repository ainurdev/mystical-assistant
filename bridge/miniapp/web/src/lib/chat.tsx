import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type ReactNode,
  type RefObject,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./api";
import { hideQuiet } from "./butler";
import type {
  AnswerSelection,
  SecretAnswer,
  EffortLevel,
  ModelId,
  PendingRequest,
  Profile,
  RunEvent,
  RunPick,
  SessionBrief,
  StoreTurn,
  SwitchScope,
  Transcript,
  TurnOutcome,
} from "./api";
import { usePersistentState } from "./persistentState";
import { lastOpen, rememberOpen } from "./lastopen";
import { modelOptions, runPicks, snapModel } from "./models";
import { spendingSlot } from "./accounts";
import { useExperimental, withHelperFields } from "./multi";
import { withName } from "../components/ImageLightbox";
import { sameChat, type OpenChat } from "./pasted";
import { Voice, Waiting, afterSend, type Put } from "./voice";
import { phoneDeps } from "./voicedeps";
import { onTelegramAway } from "./telegram";

export interface Attachment {
  id: string;
  name: string;
  dataUrl?: string; // present for just-attached images; absent for loaded history
  // Upload-dir path of a rehydrated one, fetched back through /api/attachment —
  // so reopening a session shows the screenshots you sent, not just a count.
  path?: string;
}

export interface Turn {
  sent_by?: string | null;
  quiet?: boolean; // a Butler check-in with nothing for you (lib/butler hideQuiet)
  id: string; // == store turn id == job id
  prompt: string;
  attachments: Attachment[];
  jobId: string;
  events: RunEvent[];
  status: "running" | "done" | "error";
  pending: PendingRequest[];
  // null/undefined = default Claude account; 'claude:<slot>' | 'opencode:<provider>'
  runtime?: string | null;
  started?: number; // epoch seconds — the run monitor's clock
  // Total tokens this turn spent; null = never reported (unknown, not free).
  tokens?: number | null;
  // Why it failed, on an error turn only (bridge/outcomes.py). Compared by
  // .code, never by reference: the server sends a fresh object every poll and
  // the merge below leans on object identity to skip re-rendering past turns.
  outcome?: TurnOutcome | null;
}

/** A store turn's total token spend, or null when nothing was ever reported.
 *  Null and 0 are different answers: "we don't know" versus "none". */
function tokensOf(st: StoreTurn): number | null {
  const parts = [st.tok_in, st.tok_out, st.tok_cache_w, st.tok_cache_r];
  if (parts.every((n) => n == null)) return null;
  return parts.reduce((a: number, n) => a + (n ?? 0), 0);
}

export function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** Unresolved permission/question events are the actionable pending requests
 *  (derived from the transcript, so no separate live "pending" list is needed). */
function derivePending(events: RunEvent[]): PendingRequest[] {
  const resolved = new Set<string>();
  for (const e of events) {
    if (e.type === "permission_resolved" || e.type === "question_answered" || e.type === "secret_answered")
      resolved.add(e.request_id);
  }
  const out: PendingRequest[] = [];
  for (const e of events) {
    if (e.type === "permission" && !resolved.has(e.request_id))
      out.push({
        request_id: e.request_id,
        kind: "permission",
        tool_name: e.tool_name,
        summary: e.summary,
      });
    else if (e.type === "question" && !resolved.has(e.request_id))
      out.push({
        request_id: e.request_id,
        kind: "question",
        tool_name: "AskUserQuestion",
        questions: e.questions,
      });
    else if (e.type === "secret_request" && !resolved.has(e.request_id))
      out.push({
        request_id: e.request_id,
        kind: "secret",
        tool_name: "request_secret",
        gateway: true,
      });
  }
  return out;
}

function seqOf(e: RunEvent): number | undefined {
  return (e as { seq?: number }).seq;
}

/** Merge a transcript (full turn list + event delta) into the current turns,
 *  upserting turns by id and appending events by session-level seq. Everything
 *  is seq-keyed, so the active turn never mixes cursor spaces (and an optimistic
 *  turn already present by job id is updated, never duplicated). */
function mergeDelta(prev: Turn[], t: Transcript): Turn[] {
  const map = new Map<string, Turn>(prev.map((x) => [x.id, x]));
  const storeSeq = new Map<string, number>();
  const touched = new Set<string>();

  for (const st of t.turns) {
    storeSeq.set(st.id, st.seq);
    const ex = map.get(st.id);
    // Prefer client-held attachments (just-sent, with data: URLs we can render);
    // otherwise rehydrate from the store's upload paths, which run.tsx loads back
    // through /api/attachment (a pruned one falls back to the count).
    const fromStore = (): Attachment[] =>
      st.attachments.map((p, i) => ({
        id: `${st.id}-a${i}`, name: p.split("/").pop() || p, path: p,
      }));
    if (ex) {
      // Keep the same object when nothing changed: identity is what lets the
      // memoized RunStream skip every past turn on a long session's 1.5s poll.
      const attachments =
        ex.attachments.length || !st.attachments.length ? ex.attachments : fromStore();
      const prompt = ex.prompt || st.prompt;
      if (ex.status !== st.status || ex.prompt !== prompt || ex.attachments !== attachments
          || ex.runtime !== st.runtime || ex.sent_by !== st.sent_by || ex.outcome?.code !== st.outcome?.code) {
        map.set(st.id, { ...ex, status: st.status, prompt, attachments, runtime: st.runtime, sent_by: st.sent_by,
                         tokens: tokensOf(st), outcome: st.outcome });
      }
      if (ex.status !== st.status) touched.add(st.id);   // a turn ending clears its pending
    } else {
      map.set(st.id, {
        id: st.id,
        prompt: st.prompt,
        sent_by: st.sent_by,
        attachments: fromStore(),
        jobId: st.id,
        events: [],
        status: st.status,
        pending: [],
        runtime: st.runtime,
        started: st.started,
        tokens: tokensOf(st),
        outcome: st.outcome,
      });
    }
  }

  for (const ev of t.events) {
    const turn = map.get(ev.turn_id);
    if (!turn) continue;
    if (turn.events.some((e) => seqOf(e) === ev.seq)) continue;
    // A Butler's card can reach a turn before the page that holds the rest of it does.
    const last = turn.events[turn.events.length - 1];
    const at = last && (seqOf(last) ?? -1) > ev.seq ? turn.events.findIndex((e) => (seqOf(e) ?? Infinity) > ev.seq) : turn.events.length;
    map.set(ev.turn_id, { ...turn, events: [...turn.events.slice(0, at), ev, ...turn.events.slice(at)] });
    touched.add(ev.turn_id);
  }

  for (const id of touched) {
    const turn = map.get(id)!;
    // Only a live turn can be blocked on you: once it ends nothing is listening
    // for the answer (the respond endpoint 409s), so it is history, not a card.
    const pending = turn.status === "running" ? derivePending(turn.events) : [];
    if (pending.length || turn.pending.length) map.set(id, { ...turn, pending });
  }

  const out = [...map.values()];
  out.sort(
    (a, b) =>
      (storeSeq.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
      (storeSeq.get(b.id) ?? Number.MAX_SAFE_INTEGER),
  );
  // Nothing changed (an idle poll) — keep the old array so nothing re-renders.
  if (out.length === prev.length && out.every((x, i) => x === prev[i])) return prev;
  return out;
}

export interface HeldPrompt {
  text: string;
  attachments: Attachment[];
  reason: string;
  title: string | null;
}

export interface ChatContextValue {
  /** The active project, where a chat's images go before it has a session. */
  project: string | null;
  turns: Turn[];
  draft: string;
  setDraft: (v: string) => void;
  /** After `sent` went out: empties the box of it, and only of it. */
  clearSent: (sent: string) => void;
  draftAttachments: Attachment[];
  /** Only if `into` is still the open chat once they're read; false if not. */
  addAttachments: (files: File[], into: OpenChat) => Promise<boolean>;
  /** The chat open now, and whether one from before still is. Read live, so work that
   *  outlasts the Composer (it unmounts on another page) asks about now, not then. */
  openChat: () => OpenChat;
  stillOpen: (chat: OpenChat) => boolean;
  /** The draft as it is now, for the same reason. */
  readDraft: () => string;
  /** The microphone (lib/voice). Here and not in the Composer, which unmounts on another page
   *  while words may still be on their way. */
  voice: Voice;
  /** The message box, whichever Composer has it. */
  boxRef: RefObject<HTMLTextAreaElement | null>;
  /** Why an image didn't make it into the draft. */
  imgErr: string | null;
  setImgErr: (e: string | null) => void;
  removeAttachment: (id: string) => void;
  activeTurn: Turn | null;
  isRunning: boolean;
  /** What the live turn is waiting on before its first token, or null. */
  boot: string | null;
  // The open session's AI is working — a live bridge turn OR a native (VS Code)
  // session being written to right now (from the unified status map).
  sessionWorking: boolean;
  pending: PendingRequest[];
  sendError: ApiError | null;
  model: ModelId;
  setModel: (m: ModelId) => void;
  models: { id: ModelId; label: string }[];
  effort: EffortLevel | "";
  setEffort: (e: EffortLevel | "") => void;
  // The open session's Output style ("" = Not set) and its pick (bridge/outputstyles.py).
  style: string;
  setStyle: (s: string) => void;
  perm: string;
  setPerm: (p: string) => void;
  // Server-side profiles (bridge/profiles.py). undefined = still loading, or a
  // bridge too old for the route (its 404) — either way the PROFILE row hides.
  profiles: Profile[] | undefined;
  profileId: string;
  // What the provider picker offers (bridge profiles.offered_providers); undefined on an older bridge.
  providers: { id: string; label: string }[] | undefined;
  // True when it took. `scope` is how much history a provider switch sends along.
  pickProfile: (id: string, scope?: SwitchScope) => Promise<boolean>;
  // A non-404 profiles load failure, or the last pick's error (incl. a 409 —
  // the session already ran on another agent). Cleared by the next success.
  profilesError: string | null;
  // Knobs set by hand in the open session, over its bound profile (bridge
  // profiles.brief) — model | permission_mode | effort. [] when unbound or
  // nothing overridden; the composer dots the matching pill.
  overrides: string[];
  // Who runs the open session: "claude", or another agent's preset id (its
  // profile's). Another agent's model/mode/effort ids are its own, so the
  // composer hides Claude's pickers and nothing of theirs is sent.
  sessionAgent: string;
  // The Claude login the open session is spending (bridge brief `slot`): the
  // usage strip and SYSTEM's limits show its windows. null = another agent.
  sessionSlot: number | null;
  sessions: SessionBrief[];
  sessionId: string | null;
  /** The open session's brief, the one the pickers read; undefined until it loads.
   *  The only source for a helper, which no list carries. */
  openBrief: SessionBrief | undefined;
  /** The EXPERIMENTAL switch (lib/multi): off, every multi-agent thing draws nothing. */
  experimental: boolean;
  selectSession: (id: string) => void;
  /** Open a helper, from its chat or from anywhere else in the list. */
  openHelper: (id: string, project?: string | null) => void;
  openSessionInProject: (project: string, id: string) => Promise<void>;
  send: () => Promise<void>;
  runPrompt: (text: string, attachments: Attachment[]) => Promise<void>;
  compact: () => Promise<void>;
  stop: () => Promise<void>;
  respond: (
    requestId: string,
    opts: { behavior?: "allow" | "deny"; answers?: (AnswerSelection | SecretAnswer)[] },
  ) => Promise<boolean>;
  /** The open session's transcript hasn't arrived yet (first load or a switch). */
  loadingSession: boolean;
  /** Older turns exist server-side beyond the loaded tail. */
  hasOlder: boolean;
  olderLoading: boolean;
  loadOlder: () => Promise<void>;
  /** First turn whose events are loaded — turns before it stay hidden. */
  renderFrom: string | null;
  /** Filled by the run route's virtualized transcript; used by jumpToTurn. */
  transcriptNav: MutableRefObject<{ jumpToTurn: (turnId: string) => boolean } | null>;
  /** Jump to a turn, auto-loading older pages until it exists. */
  jumpToTurn: (turnId: string) => Promise<void>;
  /** Open a chat, whatever its project, at one of its turns. */
  openAtTurn: (id: string, turnId: string, project?: string | null) => void;
  /** `butler`: the new chat is a Butler (bridge/butler.py), made so as it is minted. */
  newChat: (opts?: { butler?: boolean }) => Promise<void>;
  /** A new chat in another repo: minted there, then opened with the repo made
   *  active (the switcher's NEW CHAT IN …). The active repo just calls newChat. */
  newChatIn: (project: string, opts?: { butler?: boolean }) => Promise<void>;
  held: HeldPrompt | null;
  heldBusy: boolean;
  checking: boolean;
  heldStartNew: () => Promise<void>;
  heldContinue: () => Promise<void>;
  heldDismiss: () => void;
}

const ChatContext = createContext<ChatContextValue | null>(null);

export function ChatProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [rawTurns, setTurns] = useState<Turn[]>([]);
  const turns = useMemo(() => hideQuiet(rawTurns), [rawTurns]);
  const [draft, setDraft] = useState("");
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const boxRef = useRef<HTMLTextAreaElement>(null);
  // Spoken words that aren't in a draft yet; `landed` goes up when some came.
  const [waiting] = useState(() => new Waiting(() => localStorage));
  const [landed, setLanded] = useState(0);
  const putsRef = useRef<Put[]>([]);      // where they went since the last send, for clearSent
  const [voice] = useState(() => new Voice({ ...phoneDeps, land: (session, text) => { waiting.add(session, text); setLanded((n) => n + 1); } }));
  const [imgErr, setImgErr] = useState<string | null>(null);
  const [draftAttachments, setDraftAttachments] = useState<Attachment[]>([]);
  const [sendError, setSendError] = useState<ApiError | null>(null);
  // A prompt the relevance guardrail held back — still client-side, nothing ran.
  const [held, setHeld] = useState<HeldPrompt | null>(null);
  const [heldBusy, setHeldBusy] = useState(false);
  // /api/run is in flight. Normally ~instant, but a relevance check makes it
  // block for ~10s — without this the composer looks dead after Send.
  const [checking, setChecking] = useState(false);
  const [sessions, setSessions] = useState<SessionBrief[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  // The session resolver below hasn't settled yet, so "no turns" means "not
  // fetched", not "empty chat". Flips on failure too — never spin forever.
  const [resolving, setResolving] = useState(true);
  // Model, mode and effort belong to the open session: its row is the source
  // of truth (bridge profiles.brief), loaded below when it opens and followed
  // when another device picks for it, or its profile is edited. The persisted
  // triple only remembers the last pick on this phone — what a session that
  // never ran from a composer starts on (lib/models.runPicks).
  const [defModel, setDefModel] = usePersistentState<ModelId>("miniapp:model:v1", "opus");
  const [model, setModelState] = useState<ModelId>(defModel);
  const [defEffort, setDefEffort] = usePersistentState<EffortLevel | "">("miniapp:effort:v1", "");
  const [effort, setEffortState] = useState<EffortLevel | "">(defEffort);
  const [defPerm, setDefPerm] = usePersistentState<string>("miniapp:perm:v1", "");
  // The Output style is the session's alone: no phone default, so a new session starts Not
  // set and a folder's own style (communication's Comms) holds until you pick.
  const [style, setStyleState] = useState("");
  const [perm, setPermState] = useState<string>(defPerm);
  const fileIdRef = useRef(0);
  const seqRef = useRef(0);
  // Turns of the last few sessions, so switching back to one is a paint rather
  const sessionIdRef = useRef<string | null>(null); // current session, for stale-free reads
  const visitRef = useRef(0);   // up each time a chat is left (lib/pasted OpenChat)
  const openChat = (): OpenChat => ({ session: sessionIdRef.current, visit: visitRef.current });
  // Older turns exist beyond what's loaded (tail loading). `from` = first loaded
  // turn (the render cut), `seq` = oldest loaded event seq (next page's `before`).
  // A server without tail support never sends the fields, so this stays inert.
  const [older, setOlder] = useState<{ has: boolean; seq: number | null; from: string | null; loading: boolean }>(
    { has: false, seq: null, from: null, loading: false });
  const olderRef = useRef(older);
  // The ref leads the state rather than mirroring it at render time: the
  // checkpoint walk in jumpToTurn reads it again a frame after loadOlder
  // resolves — before React has necessarily re-rendered — and a stale
  // `loading: true` there ended the walk half way to the checkpoint.
  const putOlder = (o: typeof older) => { olderRef.current = o; setOlder(o); };
  // The run route's virtualized transcript registers its jump surface here so
  // the checkpoints sheet (rendered from the root layout) can navigate it.
  const transcriptNav = useRef<{ jumpToTurn: (turnId: string) => boolean } | null>(null);
  // A notification's panel button opens "?s=<session>&p=<repo>" (bridge/telegram.py
  // panel_kb). Held until the project switch lands, so the auto-resolver below
  // can't race it and drop us on the repo's latest session instead.
  const pinnedRef = useRef<string | null>(null);
  // The helper opened by hand. The lists leave helpers out, so the resolver would
  // take "not in this repo's list" for a chat that's gone, and move you off it.
  const helperRef = useRef<string | null>(null);
  const experimental = useExperimental();

  const stateQuery = useQuery({
    queryKey: ["state"],
    queryFn: () => api.getState(),
    refetchInterval: 5000,
  });
  const project = stateQuery.data?.project?.rel ?? null;
  // Model picker options — the live list served from /api/state (Models API).
  const models = modelOptions(stateQuery.data?.models);
  // A pick the server's list doesn't offer (aliases while the Models API cache
  // is cold, full ids once it warms) moves to its family's model — on screen
  // only: neither the session nor this phone's default is rewritten. Nothing
  // snaps before /api/state lands; modelOptions' FALLBACK is no list to snap to.
  useEffect(() => {
    const to = snapModel(model, stateQuery.data?.models);
    if (to) setModelState(to);
  }, [stateQuery.data?.models, model]);

  // This project's briefs on the same 5s beat as /api/state, for the open
  // session's picks: one made on another device lands here before this phone
  // sends over it. `sessions` (the resolver's copy) covers a session minted
  // since the last poll.
  const briefsQ = useQuery({
    queryKey: ["sessions", project],
    queryFn: () => api.listSessions(project as string),
    enabled: project !== null,
    refetchInterval: 5000,
  });
  // Profiles change only on the dashboard (editing stays there) — polled on
  // the same beat as the briefs, so a project default or an edit reaches the
  // open composer without a reload. A bridge too old for the route 404s.
  const profilesQ = useQuery({
    queryKey: ["profiles"],
    queryFn: () => api.profiles(),
    refetchInterval: 5000,
  });
  const profilesLoadErr = profilesQ.error instanceof ApiError && profilesQ.error.status === 404
    ? null : profilesQ.error instanceof Error ? profilesQ.error.message : null;
  const [pickProfileErr, setPickProfileErr] = useState<string | null>(null);
  // The open session's PROFILE pick. The bridge binds it whatever the session
  // has run on before (another agent excepted: a 409, whose message says so)
  // and answers with its new brief — the pickers follow from that.
  async function pickProfile(pid: string, scope?: SwitchScope): Promise<boolean> {
    if (!sessionId) return false;
    const sid = sessionId;
    try {
      const { session } = await api.setSessionProfile(sid, pid, scope);
      setSessions((prev) => prev.map((s) => (s.id === sid ? session : s)));
      // `brief` reads the 5s poll's copy first, so the answer goes there too:
      // the pill and the usage strip move now, not on the next beat.
      qc.setQueryData<{ sessions: SessionBrief[] }>(["sessions", project], (d) =>
        d && { ...d, sessions: d.sessions.map((s) => (s.id === sid ? session : s)) });
      setPickProfileErr(null);
      return true;
    } catch (e) {
      setPickProfileErr(e instanceof Error ? e.message : "Failed to set profile.");
      return false;
    }
  }
  // A pick: shown now, remembered as this phone's default, and saved to the
  // open session as the triple the picker shows (a fresh session would otherwise
  // keep the bridge's mode under a picker showing yours). `half` is what you
  // actually picked, and the only half a running turn is switched to
  // (runner.apply_run_settings): a model pick must not carry a mode the picker
  // merely shows into a live turn, and turn Bypass on there. A bridge too old
  // for the route 404s; the pick still rides the next /api/run, as before.
  function pickRun(m: ModelId, p: string, e: EffortLevel | "", half: RunPick) {
    if (sessionAgent !== "claude") return;   // no pickers there; never a Claude pick on an agent
    setModelState(m);
    setPermState(p);
    setEffortState(e);
    setDefModel(m);
    setDefPerm(p);
    setDefEffort(e);
    if (!sessionId) return;
    const sid = sessionId;
    void api.setRunSettings(sid, { model: m, permission_mode: p || undefined, effort: e, pick: half })
      // Auto (blank) on a session bound to a profile follows the profile's
      // effort: show what will run, not the pick.
      .then((r) => {
        if (half === "effort" && r.effort !== undefined && sessionIdRef.current === sid)
          setEffortState((r.effort ?? "") as EffortLevel | "");
      })
      .catch(() => {});
  }
  const setModel = (m: ModelId) => pickRun(m, perm, effort, "model");
  const setPerm = (p: string) => pickRun(model, p, effort, "permission_mode");
  const setEffort = (e: EffortLevel | "") => pickRun(model, perm, e, "effort");
  // A style pick is saved alone, and applies from the session's next turn.
  function setStyle(st: string) {
    if (sessionAgent !== "claude" || !sessionId) return;
    setStyleState(st);
    const sid = sessionId;
    void api.setRunSettings(sid, { style: st, pick: "style" })
      // Not set on a session whose profile has a style follows the profile's: show what will run.
      .then((r) => { if (r.style !== undefined && sessionIdRef.current === sid) setStyleState(r.style ?? ""); })
      .catch(() => {});
  }

  const lastTurn = turns.length ? turns[turns.length - 1] : null;
  const activeTurn = lastTurn && lastTurn.status === "running" ? lastTurn : null;
  const isRunning = activeTurn !== null;
  // A secret card only draws with the switch on; off, it can't be what you're waiting on.
  const pending = useMemo(() => {
    const all = activeTurn?.pending ?? [];
    return experimental ? all : all.filter((p) => p.kind !== "secret");
  }, [activeTurn?.pending, experimental]);

  // Unified status (shared ["running"] cache with ActiveSessions / the header). Tells
  // us when the open session is a live native (VS Code) session so we both stream
  // its transcript and show a working indicator, even with no bridge turn.
  const runningQuery = useQuery({
    queryKey: ["running"],
    queryFn: () => api.getRunning(),
    refetchInterval: 4000,
  });
  const sessionWorking =
    (sessionId ? runningQuery.data?.status?.[sessionId]?.state : undefined) === "working";

  function openSession(id: string) {
    seqRef.current = 0;
    // From null it's a new chat getting its id, not a move.
    if (sessionIdRef.current !== null && sessionIdRef.current !== id) visitRef.current++;
    sessionIdRef.current = id;
    setImgErr(null);
    pinnedRef.current = null;   // an explicit pick outranks the deep link
    setTurns([]);
    putOlder({ has: false, seq: null, from: null, loading: false });
    setSessionId(id);
    setHeld(null);          // a card about the session we're leaving
  }

  // Open a session that may live in a different repo: switch the active project
  // first (so a resume runs in the right cwd), then load it by id. The transcript
  // poll keys off the id, so it loads regardless of the active project.
  async function openSessionInProject(proj: string, id: string) {
    openSession(id);
    try {
      await api.select(proj);
    } catch {
      return; // repo gone/invalid: transcript still viewable, project unchanged
    }
    void qc.invalidateQueries({ queryKey: ["state"] });
  }

  function refresh() {
    if (sessionId) void qc.invalidateQueries({ queryKey: ["transcript", sessionId] });
    // Run state just changed server-side (send/respond/stop) — refetch status now
    // instead of letting the 4s ["running"] poll show this session idle meanwhile.
    void qc.invalidateQueries({ queryKey: ["running"] });
  }

  // Fetch the page of turns before the oldest loaded one and prepend it.
  // mergeDelta does the prepending for free: older turns already exist (empty)
  // and their events fill in. seqRef is untouched on purpose — an older page's
  // next_cursor is the live head, not a forward delta marker.
  async function loadOlder() {
    const o = olderRef.current;
    const forId = sessionId;
    if (!forId || !o.has || o.loading || o.seq == null) return;
    putOlder({ ...o, loading: true });
    try {
      const t = await api.getSession(forId, 0, { tail: 3, before: o.seq });
      if (sessionIdRef.current !== forId) return;   // switched away mid-flight
      setTurns((prev) => mergeDelta(prev, t));
      putOlder({ has: !!t.has_older, seq: t.oldest_seq ?? o.seq,
                 from: t.tail_from ?? null, loading: false });
    } catch { putOlder({ ...olderRef.current, loading: false }); }
  }

  // Jump the transcript to a turn, loading older pages until its row exists —
  // the checkpoints sheet lists every turn while only the tail is loaded.
  async function jumpToTurn(turnId: string) {
    // A prepend only reaches the nav a render later, so a pass with nothing left
    // to page in waits a frame and tries again: giving up on the first attempt
    // after the last page landed short of the checkpoint every time.
    for (let idle = 0; idle < 30;) {
      if (transcriptNav.current?.jumpToTurn(turnId)) return;
      if (olderRef.current.has && !olderRef.current.loading) await loadOlder();
      else idle++;
      await new Promise((r) => requestAnimationFrame(() => r(null)));
    }
  }

  // Cold open from a Telegram notification: land on the session it was about.
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const [s, p] = [q.get("s"), q.get("p")];
    if (!s) return;
    if (p) void openSessionInProject(p, s);
    else openSession(s);
    pinnedRef.current = s;             // set last: openSession clears the pin
  }, []);

  // Cold open with no notification to follow: back to the chat you were last in,
  // its repo included. The resolver below can't do this — it only ever sees the
  // active project, and the bridge forgets that on restart (see lib/lastopen), so
  // it would start you somewhere else entirely. Checked against that repo's list
  // first: a chat deleted since must fall through to the default, not strand us
  // on a dead id.
  const [restoring, setRestoring] = useState(() => lastOpen() !== null);
  useEffect(() => {
    const was = lastOpen();
    if (!was || pinnedRef.current) { setRestoring(false); return; }  // a deep link outranks it
    void (async () => {
      try {
        const { sessions: list } = await api.listSessions(was.project);
        if (list.some((s) => s.id === was.id)) {
          await openSessionInProject(was.project, was.id);
          pinnedRef.current = was.id;   // hold the resolver until the repo switch lands
        }
      } catch { /* repo gone — the resolver's default stands */ }
      setRestoring(false);
    })();
  }, []);

  // Resolve the current session for the active project (latest, or create one).
  useEffect(() => {
    if (!project || restoring) return;
    let cancelled = false;
    (async () => {
      try {
        const { sessions: list } = await api.listSessions(project);
        if (cancelled) return;
        setSessions(list);
        if (pinnedRef.current) {
          // Deep-linked session: hold the view until its repo is the active one.
          if (list.some((s) => s.id === pinnedRef.current)) pinnedRef.current = null;
          return;
        }
        // Keep an explicitly-opened session (e.g. from History) when the active
        // project changes; only auto-resolve when the current one isn't here.
        if (sessionIdRef.current && list.some((s) => s.id === sessionIdRef.current))
          return;
        if (sessionIdRef.current && sessionIdRef.current === helperRef.current) return;
        if (list.length) {
          openSession(list[0].id);
        } else {
          const { session } = await api.createSession(project);
          if (cancelled) return;
          setSessions([session]);
          openSession(session.id);
        }
      } catch {
        /* leave current state */
      } finally {
        if (!cancelled) setResolving(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [project, restoring]);

  // Load + live-poll the current session's transcript (session-seq cursor).
  const transcriptQ = useQuery({
    queryKey: ["transcript", sessionId],
    enabled: sessionId !== null,
    queryFn: async () => {
      const forId = sessionId as string;
      // First load asks for the tail only (3 event-bearing turns keeps the
      // worst measured session's payload ~53KB gzipped); polls stay unwindowed
      // forward deltas.
      const first = seqRef.current === 0;
      const t = await api.getSession(forId, seqRef.current, first ? { tail: 3 } : undefined);
      // A session switch (openSession) resets seqRef/turns and changes the key,
      // but this in-flight fetch for the OLD session must not merge into the new
      // one's list or clobber its cursor. Bail if we've since switched away.
      if (sessionIdRef.current !== forId) return t;
      setTurns((prev) => mergeDelta(prev, t));
      seqRef.current = t.next_cursor;
      if (first && t.has_older !== undefined)
        putOlder({ has: !!t.has_older, seq: t.oldest_seq ?? null, from: t.tail_from ?? null, loading: false });
      return t;
    },
    // A Butler's idle chat still gets cards: a task that waited starts, a queued message goes out.
    refetchInterval: isRunning || sessionWorking ? 1500
      : (briefsQ.data?.sessions ?? sessions).find((s) => s.id === sessionId)?.butler ? 6000 : false,
  });
  // The open session's picks: its brief, else — archived, or opened from History
  // in a repo whose list this phone hasn't polled — the row its transcript
  // carries, so a send can't save this phone's defaults over the session's own.
  // Keyed on the values, so a poll that left before a pick made here can't put
  // the old one back.
  const rawBrief = briefsQ.data?.sessions.find((s) => s.id === sessionId)
    ?? sessions.find((s) => s.id === sessionId)
    ?? (transcriptQ.data?.session?.id === sessionId ? transcriptQ.data?.session : undefined);
  // The open session's profile, which the pickers read through (runPicks).
  const boundProfile = profilesQ.data?.profiles.find((p) => p.id === rawBrief?.profile_id) ?? null;
  const brief = rawBrief && experimental ? withHelperFields(rawBrief, boundProfile) : rawBrief;
  const sessionAgent = brief?.agent ?? "claude";
  const sessionSlot = spendingSlot(brief);
  useEffect(() => {
    if (!brief) return;
    const r = runPicks(brief, { model: defModel, perm: defPerm, effort: defEffort }, boundProfile);
    setModelState(r.model);
    setPermState(r.perm);
    setEffortState(r.effort as EffortLevel | "");
    setStyleState(brief.style ?? "");
  }, [sessionId, brief?.model, brief?.permission_mode, brief?.effort, brief?.style, brief?.profile_id,
      brief?.overrides?.join(), boundProfile?.model, boundProfile?.mode, boundProfile?.effort]);

  // Remember it for a cold start: the brief's repo, not the active one, which lags a
  // beat behind the session during a switch. A helper remembers its chat: no list can
  // find a helper to reopen it, and its chat is the way back to it.
  const parentId = brief?.parent_session ?? null;
  useEffect(() => {
    const proj = sessions.find((s) => s.id === sessionId)?.project ?? project;
    if (sessionId && sessionId === helperRef.current && !parentId) return;   // its row hasn't come yet
    const id = parentId ?? sessionId;
    if (id && proj) rememberOpen(id, proj);
  }, [sessionId, sessions, project, parentId]);

  // The very first fetch for this session — a poll refetch keeps the transcript
  // on screen, so only the load with nothing to show yet counts as loading. Each
  // term can end: no project (the resolver never runs) falls through to the
  // empty state rather than spinning forever.
  const loadingSession =
    stateQuery.isLoading || (project !== null && resolving) || transcriptQ.isLoading;

  // The turn to show once the chat it is in is the one open and read. Another chat meanwhile drops it.
  const turnAsk = useRef<{ session: string; turn: string } | null>(null);
  const [turnTick, setTurnTick] = useState(0);
  function openAtTurn(id: string, turnId: string, proj?: string | null) {
    if (id !== sessionId) {
      if (proj && proj !== project) void openSessionInProject(proj, id);
      else openSession(id);
    }
    turnAsk.current = { session: id, turn: turnId };
    setTurnTick((n) => n + 1);
  }
  useEffect(() => {
    const ask = turnAsk.current;
    if (!ask) return;
    if (ask.session !== sessionId) {
      if (sessionIdRef.current !== ask.session) turnAsk.current = null;
      return;
    }
    if (loadingSession) return;
    turnAsk.current = null;
    void jumpToTurn(ask.turn);
  }, [turnTick, sessionId, loadingSession]);

  async function addAttachments(files: File[], into: OpenChat) {
    const added: Attachment[] = [];
    for (const file of files) {
      // The name rides in the data URL, so a .csv reaches the upload dir as a
      // .csv instead of being guessed into a .png the model can't read.
      const dataUrl = withName(await readAsDataUrl(file), file.name);
      added.push({ id: `att-${fileIdRef.current++}-${file.name}`, name: file.name, dataUrl });
    }
    if (!sameChat(into, openChat())) return false;
    setDraftAttachments((prev) => [...prev, ...added]);
    return true;
  }

  function removeAttachment(id: string) {
    setDraftAttachments((prev) => prev.filter((a) => a.id !== id));
  }

  // Start a run for an arbitrary prompt on the current session. `onSent` fires
  // once the run is accepted (used by send() to clear the draft). `opts.sessionId`
  // targets a session React state doesn't know about yet (just created); `force`
  // skips the "unrelated to this session?" check.
  async function runPrompt(
    text: string,
    attachments: Attachment[],
    onSent?: () => void,
    // agent: a session just created for this prompt, whose brief no list has yet.
    opts?: { force?: boolean; sessionId?: string; agent?: string },
  ) {
    const sid = opts?.sessionId ?? sessionId;
    if (!text || !sid) return;
    // `/goal <objective>` sets this session's goal and a bare `/goal` clears it:
    // the bridge's own command (goals.set_by_user), never a prompt for Claude.
    const goalCmd = /^\/goal\b\s*([\s\S]*)$/.exec(text.trim());
    if (goalCmd) {
      setSendError(null);
      try {
        await api.setGoal(sid, goalCmd[1].trim());
        onSent?.();
        void qc.invalidateQueries({ queryKey: ["goal", sid] });
        refresh();
      } catch (e) {
        setSendError(e instanceof ApiError ? e : new ApiError(0, "Couldn't set the goal."));
      }
      return;
    }
    if (!opts?.sessionId && (isRunning || pending.length > 0)) return;
    setSendError(null);
    setChecking(true);
    // This phone's picks are Claude's: an agent session gets none (the bridge
    // refuses a Claude model there) and runs on its own profile's.
    const target = briefsQ.data?.sessions.find((s) => s.id === sid) ?? sessions.find((s) => s.id === sid)
      ?? (sid === sessionId ? brief : undefined);
    const claude = (opts?.agent ?? target?.agent ?? "claude") === "claude";
    try {
      const res = await api.run(
        text,
        attachments.map((a) => a.dataUrl ?? "").filter(Boolean),
        project ?? undefined,
        sid,
        claude ? model : undefined,
        (claude && effort) || undefined,
        (claude && perm) || undefined,
        opts?.force,
      );
      // Held: this looks like different work from the session it would resume.
      // Nothing ran — park it on the card (draft untouched, so Dismiss is a no-op).
      if ("suggest_new" in res) {
        setHeld({ text, attachments, reason: res.reason, title: res.suggested_title });
        return;
      }
      setHeld(null);
      onSent?.();
      // The run saved these picks to the session (/api/run); mirror that here,
      // or a session minted for this prompt reads as never-run until the next
      // poll and the picker flips to this phone's defaults meanwhile.
      setSessions((prev) => prev.map((s) => (s.id === sid
        ? { ...s, model, permission_mode: perm || s.permission_mode, effort: effort || null } : s)));
      setTurns((prev) => [
        ...prev,
        {
          id: res.job_id,
          prompt: text,
          attachments,
          jobId: res.job_id,
          events: [],
          status: "running",
          pending: [],
          started: Date.now() / 1000,
        },
      ]);
      refresh();
    } catch (e) {
      if (e instanceof ApiError) setSendError(e);
      else setSendError(new ApiError(0, "Failed to start run."));
    } finally {
      setChecking(false);
    }
  }

  // Words can land in the box while a request is out: only what was sent goes.
  const clearSent = (sent: string) => {
    const puts = putsRef.current;
    putsRef.current = [];
    setDraft((d) => afterSend(d, sent, puts));
  };
  function clearDraft(sent: string) {
    clearSent(sent);
    setDraftAttachments([]);
  }

  async function send() {
    await runPrompt(draft.trim(), draftAttachments, () => clearDraft(draft));
  }

  // The held prompt's three exits. "Start new" routes it to a fresh session
  // pre-named with the suggested title; both re-sends force so the check isn't
  // paid twice. Dismiss just drops the card — the draft was never cleared.
  async function heldStartNew() {
    const h = held;
    if (!h || !project) return;
    setHeld(null);
    setHeldBusy(true);
    try {
      // Same run dir as the session it split off from: a worktree session's
      // offshoot belongs on that branch, not in the main checkout.
      const { session } = await api.createSession(
        project, h.title ?? undefined,
        sessions.find((s) => s.id === sessionId)?.cwd ?? undefined);
      setSessions((prev) => [session, ...prev]);
      openSession(session.id);
      await runPrompt(h.text, h.attachments, () => clearDraft(h.text),
                      { force: true, sessionId: session.id, agent: session.agent ?? "claude" });
    } catch {
      setSendError(new ApiError(0, "Failed to start a new session."));
    } finally {
      setHeldBusy(false);
    }
  }

  async function heldContinue() {
    const h = held;
    if (!h) return;
    setHeld(null);
    await runPrompt(h.text, h.attachments, () => clearDraft(h.text), { force: true });
  }

  // Compact the conversation to reclaim context. `/compact` is a Claude Code
  // slash command honored on the resumed session (verified over stream-json).
  async function compact() {
    await runPrompt("/compact", []);
  }

  async function respond(
    requestId: string,
    opts: { behavior?: "allow" | "deny"; answers?: (AnswerSelection | SecretAnswer)[] },
  ): Promise<boolean> {
    if (!activeTurn) return false;
    try {
      await api.respond(activeTurn.id, {
        request_id: requestId,
        behavior: opts.behavior,
        answers: opts.answers,
      });
    } catch {
      return false; // the card hands the button back instead of spinning forever
    }
    refresh();
    return true;
  }

  useEffect(() => {
    if (isRunning || sessionId === null) return;
    const t1 = setTimeout(() => qc.invalidateQueries({ queryKey: ["transcript", sessionId] }), 2500);
    const t2 = setTimeout(() => qc.invalidateQueries({ queryKey: ["transcript", sessionId] }), 6000);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [isRunning, sessionId, qc]);

  async function stop() {
    if (!activeTurn) return;
    try {
      await api.interrupt(activeTurn.id, 0);
    } catch {
      /* 404/409: the poll reconciles */
    }
    refresh();
  }

  async function newChat(opts?: { butler?: boolean }) {
    if (!project) return;
    setSendError(null);
    // The empty chat opens now and the session is minted behind it: over the
    // tunnel the POST is a visible round trip, and until it lands you'd be
    // staring at the session you just left. `resolving` is what the transcript
    // reads as "still coming" — same as the initial resolve.
    visitRef.current++;
    sessionIdRef.current = null;
    setSessionId(null);
    setTurns([]);
    setResolving(true);
    try {
      const { session } = await api.createSession(project, undefined, undefined, opts?.butler);
      setSessions((prev) => [session, ...prev]);
      openSession(session.id);
    } catch {
      /* ignore */
    } finally {
      setResolving(false);
    }
  }

  async function newChatIn(proj: string, opts?: { butler?: boolean }) {
    if (proj === project) return newChat(opts);
    setSendError(null);
    visitRef.current++;
    sessionIdRef.current = null;
    setSessionId(null);
    setTurns([]);
    setResolving(true);
    try {
      // Minted before the switch, so when the resolver sees the new repo's list
      // the open session is already on it and it keeps it.
      const { session } = await api.createSession(proj, undefined, undefined, opts?.butler);
      setSessions((prev) => [session, ...prev]);
      await openSessionInProject(proj, session.id);
    } catch {
      /* ignore */
    } finally {
      setResolving(false);
    }
  }

  function selectSession(id: string) {
    if (id === sessionId) return;
    openSession(id);
  }

  function openHelper(id: string, proj?: string | null) {
    helperRef.current = id;
    if (id === sessionId) return;
    if (proj && proj !== project) void openSessionInProject(proj, id);
    else openSession(id);
  }

  useLayoutEffect(() => voice.moved(sessionId), [voice, sessionId]);
  useEffect(() => {
    const hidden = () => { if (document.hidden) voice.gone("app"); };
    document.addEventListener("visibilitychange", hidden);
    const undo = onTelegramAway(() => voice.gone("app"));
    window.addEventListener("pagehide", voice.close);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      undo();
      window.removeEventListener("pagehide", voice.close);
    };
  }, [voice]);
  // Into the box once their chat is the open one, and not under a prompt that is going out or held
  // back: they are the next message's.
  const settled = !checking && !held && !heldBusy;
  useEffect(() => {
    const got = settled ? waiting.take(sessionId, draftRef.current) : null;
    if (got === null) return;
    putsRef.current.push({ before: draftRef.current, after: got });
    draftRef.current = got;
    setDraft(got);
    requestAnimationFrame(() => { if (boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight; });
  }, [waiting, landed, sessionId, settled]);

  const value: ChatContextValue = {
    turns,
    hasOlder: older.has,
    olderLoading: older.loading,
    loadOlder,
    renderFrom: older.from,
    transcriptNav,
    jumpToTurn,
    openAtTurn,
    project,
    draft,
    setDraft,
    clearSent,
    draftAttachments,
    addAttachments,
    openChat,
    stillOpen: (chat) => sameChat(chat, openChat()),
    readDraft: () => draftRef.current,
    voice,
    boxRef,
    imgErr,
    setImgErr,
    removeAttachment,
    activeTurn,
    isRunning,
    boot: (isRunning && transcriptQ.data?.boot) || null,
    sessionWorking,
    pending,
    sendError,
    model,
    setModel,
    models,
    effort,
    setEffort,
    style,
    setStyle,
    perm,
    setPerm,
    profiles: profilesQ.data?.profiles,
    profileId: brief?.profile_id ?? "",
    providers: profilesQ.data?.providers,
    pickProfile,
    profilesError: pickProfileErr ?? profilesLoadErr,
    overrides: brief?.overrides ?? [],
    sessionAgent,
    sessionSlot,
    sessions,
    sessionId,
    openBrief: brief,
    experimental,
    selectSession,
    openHelper,
    openSessionInProject,
    send,
    runPrompt,
    compact,
    stop,
    respond,
    loadingSession,
    newChat,
    newChatIn,
    held,
    heldBusy,
    checking,
    heldStartNew,
    heldContinue,
    heldDismiss: () => setHeld(null),
  };

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}

export function useChat(): ChatContextValue {
  const ctx = useContext(ChatContext);
  if (!ctx) throw new Error("useChat must be used within ChatProvider");
  return ctx;
}
