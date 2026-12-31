import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { lazyRouteComponent, useRouter, useRouterState } from "@tanstack/react-router";
import { pathOf, placeOf, type Place } from "./lib/routes";
import { closePopup, extrasNow, hashSearch, openPopup, setExtras } from "./lib/nav";
import { code, main, queryClient, rail, reread, runningHints, settings as setq } from "./lib/queries";
import { defaultNode, deviceChoices, holds, mergeProjects, remoteKey, splitRemoteKey, type NodesInfo } from "./lib/nodes";
import { isRemoteProject, setChatRoute } from "./lib/machine";
import { BookOpen, Timer, Palette, LayoutGrid,
  Activity, FolderTree, Gauge, GitBranch, GitFork, GraduationCap, House, Scale, Users,
  Bot, ChartColumn, GitCommitHorizontal, Image as ImageIcon, SquareTerminal,
} from "lucide-react";
import {
  api,
  req,
  AUTH_REQUIRED,
  TOKEN,
  type CardAnswer,
  type Teammate,
  type CouncilBrief,
  type DashState,
  type EffortLevel,
  type EnrichedSession,
  type GitBadge,
  type GitStatus,
  type Lifecycle,
  type ModelId,
  type RunPick,
  type ProjectMark,
  type SessionBrief,
  type SessionStatus,
  type AccountInfo,
  type RivendellInstance,
  type Received,
  type ShareKind,
  type TeamOverview,
  type InstallStep,
  type Need,
  type NewProjectBody,
  type NewProjectNote,
  type Transcript,
  type TermList,
  type TimedEvent,
} from "./api";
import { modelOptions, latestPerFamily, runPicks, snapModel, DEFAULT_SLOT, loginUsage, spendingSlot, chipWindow, loginWindows, meterWindows } from "./models";
import { meterFor } from "./lib/providerusage";
import type { ProfilesInfo } from "./lib/profiles";
import { agentLabel, agentPickers, NO_PICKS, sendPicks, setAgentLabels, machineName, setMachineNames } from "./lib/agents";
import { latestActivity } from "./lib/multi";
import { multi, useExperimental, useHelperBrief, useTreeWant, type HandoffPreview } from "./lib/multistore";
import { OPEN_SUBAGENT, type OpenSubagent } from "./lib/multiopen";
import { OPEN_AGENT, subagentLabel, openAgent, type OpenAgent } from "./lib/subagents";
import type { MainCard } from "./components/AgentGrid";
import type { ComposerMulti } from "./components/Composer";
import { TalkingPill } from "./components/MultiRows";
import { SwitchDialog } from "./components/SwitchDialog";
import { providerLock, providerRows } from "./lib/providers";
import { activeOf, mergeDelta, withPrompts, withSums, type Turn } from "./chat";
import { leanAsk, settle, type Rows } from "./lib/leanread";
import { ckId, turnRows } from "./lib/checkpoints";
import { cachedChat, keepChat } from "./lib/chatcache";
import { hideQuiet } from "./lib/butler";
import type { Launch, LaunchTask } from "./components/FreshLaunch";
import type { TranscriptNav } from "./components/Transcript";
import { useTelemetry } from "./lib/telemetry";
import { isJob, jobGroup, JOBS_NAME, JOBS_REL, oneShot } from "./lib/jobs";
import { APP_NAME, APP_REL, isClaudeApp } from "./lib/outside";
import { ago, fmtReset, forgetLegacyTints, legacyTints, projectMark, projectName, putProjectMark, setProjectMarks, setProjectNames, setRemoteProjects, setSelfProject,
         useProjectTints } from "./lib/surfaces";
import { noteStyling } from "./lib/stylerun";
import { offerUsageSharing } from "./components/hud/UsageOffer";
import {
  autoBaseFont,
  fontStack,
  isLight,
  family,
  loadSettings,
  sameFamily,
  saveSettings,
  themeCanvas,
  themeDef,
  themeVars,
  themePrad,
  THEME_TOKEN_KEYS,
  RIGHT_TABS,
  type HudSettings,
  type RightTab,
  type ThemeKey,
} from "./lib/theme";
import { useHostVitals, useWeather } from "./lib/ambient";
import { nativeCtxItems } from "./lib/nativeCtx";
import { revealFile, revealItems } from "./lib/revealfile";
import { copySelection, cutSelection, editorFor, pasteInto, selectedText } from "./lib/editorctx";
import { redo, selectAll, undo } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import { useAiFeatures } from "./lib/ai";
import { carryPresets } from "./lib/flowruns";
import { changeFlows } from "./lib/flowsettings";
import { useIntegrations } from "./lib/integrations";
import { useSessionStars, useStickyObj, useStickySet } from "./lib/prefs";
import { SHOW_ALL, shows } from "./lib/sessionfilter";
import type { Show } from "./lib/sessionfilter";
import { nearBottom, stickOnResize, stickToBottom } from "./lib/stick";
import { forget, recall, remember, type Anchor } from "./lib/scrollmem";
import { lastOpen, rememberOpen } from "./lib/lastopen";
import { branchForSession } from "./lib/issuebranch";
import { pushFailedDraft } from "./lib/pushfailed";
import { needsFetch, syncBadge, syncOf } from "./lib/gitsync";
import { chime, pushGranted } from "./lib/push";
import { isLinuxApp, isMacApp, isNativeApp, linuxWindow, macAppearance, macDrag, useMacSettings } from "./lib/mac";
import { watchWco } from "./lib/wco";
import { DEFAULT_WS, saveNodeWorkspaces, saveWorkspaces, switchNodeWorkspace, switchWorkspace, useNodeWorkspaces, useWorkspaces, workspaceOf } from "./lib/workspaces";
import { HIDDEN_WS, sessionWorkspace } from "./lib/folderrules";
import { projectPath } from "./lib/projectpath";
import { ALL, HERE, keyOfNode, keyThere, scoped, scopedSessions, scopeNode, setNodeScope, useNodeScope } from "./lib/nodescope";
import { NodeScopeRow } from "./components/hud/NodeScopeRow";
import { WorkspaceButton, type WsNews } from "./components/hud/WorkspaceButton";
import { TicketMapCard } from "./components/hud/TicketMap";
import { ButlerBoard } from "./components/ButlerBoard";
import { chatToMarkdown } from "./lib/chatmd";
import { ChatImagesScope } from "./lib/chatimages";
import { distinctDirs, fileRefCandidates, resolveFileRef } from "./lib/filepath";
import { Composer } from "./components/Composer";
import { AskDock, type AskMode } from "./components/AskDock";
import { docked } from "./lib/askdock";
import { clearFind, requestReveal, setFind, type Find } from "./lib/reveal";
import { JobBar } from "./components/JobBar";
import { DeviceRunPlate } from "./components/DeviceRunPlate";
import { SuggestNewSessionCard } from "./components/SuggestNewSessionCard";
import { CommandPalette, type Command } from "./components/CommandPalette";
import { ShortcutSheet } from "./components/ShortcutSheet";
import { chord } from "./lib/chord";
import { inField, inTerminal, isMac, nextNeed, pressed, SHORTCUTS, termLets, typing } from "./lib/shortcuts";
import { Brand, LinuxClose, LinuxRailHead, RightCap, Strip } from "./components/hud/Strip";
import { HomePanel, HomeSky } from "./components/hud/HomePanel";
import { skyFor } from "./lib/home";
import { ChangelogButton } from "./components/hud/ChangelogButton";
import { RivendellTasks } from "./components/hud/RivendellTasks";
import { TeamPanel } from "./components/hud/TeamPanel";
import { RivendellTab, type RvLens } from "./components/hud/RivendellTab";
import { UsagePanel } from "./components/hud/UsagePanel";
import { SessionPanel, stepRow } from "./components/hud/SessionPanel";
import { TeamSendSheet, type SendWhat } from "./components/TeamSendSheet";
import { BackPill, TeamBar } from "./components/TeamBar";
import { ProjectPick } from "./components/ProjectPick";
import { setLightboxSend } from "./components/ImageLightbox";
import type { ProjectGroup } from "./components/hud/ProjectsPanel";
import { FilesPanel, requestFileFind } from "./components/hud/FilesPanel";
import { TerminalsPanel, termTitle } from "./components/hud/TerminalsPanel";
import { goneTerms, projectOn, shortWhere, termMachines } from "./lib/termtabs";
import { BranchesPanel, branchMenu, type BranchView } from "./components/hud/BranchesPanel";
import { useAutoClean, useBranches } from "./components/hud/useBranches";
import { branchActivity, branchTree, landable, shownRows } from "./lib/branchrows";
import { LearnPanel, READ_KEY } from "./components/hud/LearnTab";
import { RailRing, RightPanel, useSettling, type PanelTab } from "./components/RightPanel";
import { arrange, moveTo, toggleHidden } from "./lib/rail";
import { DesignPane } from "./components/DesignPane";
import { AutomationsPanel } from "./components/AutomationsPanel";
import { ProjectPanel } from "./components/project/ProjectPanel";
import { projectTile, railTarget, toPage } from "./lib/projectpane";
import { codeWords } from "./lib/completewords";
import { SyncCard } from "./components/SyncCard";
import { OPEN_ITEM, fileLabel, isItem, itemId, itemOf, type Item, type OpenItem } from "./lib/itemtabs";
import { dirtyIds, useAutoDrafts, type Listing as AutoListing } from "./lib/autos";
import type { ItemView, SplitDrop } from "./components/hud/TabStrip";
import { ITEM_DRAG, dragId, dragSays, type ItemDrag } from "./lib/itemdrag";
import { placePane, joinable, titleHeight, closePane, detachPane, evenPair, has as inTree, hit, hostOf, layout, leaves, activate as activateTab, afterClose, moveTab, openDocked, paneOf, placeTab as placePaneTab, tabInto, move as moveLeaf, remove as removeLeaf, resize as resizeSplit, setTree, splitTab, toggleFold, treeOf, type Node as SplitNode, type Rect, type Side } from "./lib/splits";
import { SplitFrame, tabLandAt, type PaneLabel } from "./components/hud/SplitFrame";
import { ChatPane, type PaneChat } from "./components/hud/ChatPane";
import { ProjectTile } from "./components/ui/ProjectTile";
import { siblings, sourceOf } from "./lib/spinfamily";
import type { Jump } from "./components/hud/ItemPanes";
import { FileIcon } from "./lib/fileicon";
import { GitInspector } from "./components/hud/GitInspector";
import type { InspectTarget } from "./lib/gitinspect";
import { fileCount } from "./lib/changedfiles";
import { GitPanel } from "./components/hud/GitPanel";
import { CouncilPanel, councilRead } from "./components/hud/CouncilPanel";
import { blockLine, hero as councilHero, railTile, tileKey } from "./lib/council";
import { ReviewSection } from "./components/hud/ReviewSection";
import { LANE_WORD, resolve, SessionsPanel, type PromptFlag } from "./components/hud/SessionsPanel";
import { Terminal } from "./components/hud/Terminal";
import type { View } from "./components/hud/ViewTabs";
import { lbody, rbody, rightBodyW, shellCols } from "./lib/shell";
import { sideDrag } from "./lib/sidegrip";
import { dropPill, notify, PillHost, setLinks, setNeeds, setNoticeEnv, setNoticeSound, useNeeds } from "./components/hud/Notifications";
import { butlerName } from "./lib/projectbutlers";
import { MoveDock } from "./components/hud/MoveDock";
import { openSettings } from "./lib/opensettings";
import { isDeviceRun } from "./lib/devicerun";
import { startWith } from "./lib/freshlocal";
import { isTeam, readOnly as isReadOnly, seen, SHARED_NAME, SHARED_REL } from "./lib/team";
import { RivendellIcon } from "./lib/rivendellicon";
import { BootIntro } from "./components/hud/BootIntro";
import { count as bootCount, initialBootSteps, markStep, type BootKey } from "./lib/bootsteps";
import type { Tab as SettingsTab } from "./components/hud/SettingsModal";
import { AskDialog, askConfirm, askPrompt } from "./components/ui/Ask";
import { SortFolders } from "./components/hud/SortFolders";
import { confirmLeave, leavePending, leavingOnPurpose, setLeavePending } from "./lib/leaveGuard";
import { RestartIntro, restartBridge } from "./lib/restart";
import { sessionEdits } from "./lib/sessionedits";
import { NativeTips } from "./components/ui/Tip";
import { ContextMenu, type CtxItem, type CtxState } from "./components/hud/ContextMenu";
import type { Tab as AnalyzeTab } from "./components/hud/AnalyzeModal";
import { ToolsModal } from "./components/hud/ToolsModal";
import { MysticalHost } from "./components/hud/MysticalPanel";
import { openMysticalPanel } from "./lib/mysticaldir";
import { InspectorModal } from "./components/hud/InspectorModal";
import { AgentsPill } from "./components/AgentsPill";
import { GoalPill } from "./components/GoalPill";
import { WaitPill } from "./components/WaitPill";
import { ComputerPill } from "./components/ComputerPill";
import { useSessionQueue } from "./components/design/useSessionQueue";
import { flowQueued } from "./lib/route";
import { eject } from "./lib/eject";
import { flowChip, flowGlobals, flowView, runningFlow } from "./lib/flowview";
import { useFlowSettings } from "./lib/flowsettings";
import { useFlow } from "./lib/useFlow";
import { lastCheckOf } from "./lib/kinds";
import { markStartup } from "./lib/reports";
import { Spinner } from "./components/ui";
import { useStableFn } from "./lib/stablefn";
import { boardIn, chatIn, closeAll, closeOthers, closeRight, closeTab, dropPlace, forward, hasTab, isDriven, landing, lastTab, neighbour, noteClosed, notePlace, noteShown, moveBefore, openShown, pinTab, prune, putBack, reopen, tabOf, unpinTab, isLive, type Tab, type TabOp } from "./lib/maintabs";
import { changeTabs, closedTabs, seenTabs, setClosedTabs, setSeenTabs, setTabPlaces, tabPlaces, tabsNow, useMainTabs, useTabBriefs, useTabPlaces } from "./lib/maintabsstore";
import { rowView } from "./lib/lanes";
import { behind } from "../../../../shared/dictation/spacing.ts";
import { TabStrip } from "./components/hud/TabStrip";


// One size for every right-rail icon — the rail's buttons are 38px. At 15px
// these read as grey smudges on the scanlined panel; 18px with a heavier
// stroke is the smallest that stays a recognisable glyph.
const RAIL = { size: 18, strokeWidth: 1.8 } as const;
const NO_GIT: GitStatus = { is_repo: false, branch: "", ahead: 0, behind: 0, dirty: 0, files: [] };

// A rail badge is ~20px wide. Three digits (200 unread lessons) spill over the
// icon next to it, and past ~99 the exact number stopped being the point.
const railCount = (n: number) => (n > 99 ? "99+" : String(n));

// Manage-projects choices survive a reload / bridge restart. HIDE is owned by
// the bridge (project_config.json, GET/POST /local/project*), so it syncs across
// browsers; the localStorage copy is only a cache for the pre-first-poll paint.
// `removed` is what the retired ✕ REMOVE kept in this browser: read once, to
// turn it into a hide, and no longer written.
const MANAGE_KEY = "hud-project-manage";
type ManagePrefs = { hidden: Record<string, boolean>; removed: Record<string, boolean> };

function loadManage(): ManagePrefs {
  try {
    const r = JSON.parse(localStorage.getItem(MANAGE_KEY) || "{}") as Partial<ManagePrefs>;
    return { hidden: r.hidden ?? {}, removed: r.removed ?? {} };
  } catch { return { hidden: {}, removed: {} }; }
}

// Sessions that finished a turn while you were looking elsewhere — flagged DONE
// in the session list until you open them. Persisted so a reload doesn't lose
// "you haven't seen this yet".
const DONE_KEY = "hud-sessions-done";

function loadDone(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(DONE_KEY) || "[]") as string[]); }
  catch { return new Set(); }
}

// Composer text you typed but never sent, per session. Persisted so a reload
// doesn't silently drop it — the DRAFT flags in the session list promise it's
// still there. The tray's files are per session too (App's trays), but not in here.
const DRAFTS_KEY = "hud-session-drafts";
const NO_FILES: string[] = [];

function loadDrafts(): Record<string, string> {
  try {
    const r = JSON.parse(localStorage.getItem(DRAFTS_KEY) || "{}") as unknown;
    if (!r || typeof r !== "object") return {};
    return Object.fromEntries(
      Object.entries(r as Record<string, unknown>)
        .filter(([, v]) => typeof v === "string" && v.trim()),
    ) as Record<string, string>;
  } catch { return {}; }
}

/** The relevance check holds the run for ~10s before anything starts. Loud on
 *  purpose: the quiet one-liner this replaced read as the UI being stuck, and
 *  the prompt line shows exactly what's waiting (and in which session). */
function CheckingBanner({ prompt }: { prompt: string }) {
  return (
    <div
      style={{
        position: "relative", overflow: "hidden", margin: "0 16px 9px", padding: "10px 12px",
        border: "1px solid var(--purple)", background: "color-mix(in srgb, var(--purple) 13%, transparent)",
        boxShadow: "0 0 18px color-mix(in srgb, var(--purple) 22%, transparent)",
        animation: "mpop .18s ease backwards",
      }}
    >
      <span className="awaitline" />
      <div style={{ display: "flex", alignItems: "center", gap: 9, flexWrap: "wrap" }}>
        <span style={{ color: "var(--purple-b)", display: "flex", flex: "none" }}>
          <Spinner className="h-[11px] w-[11px] border" />
        </span>
        <span style={{ fontSize: "var(--t12)", letterSpacing: 2, fontWeight: 600, color: "var(--purple-b)", flex: "none", animation: "twinkle 1.2s ease-in-out infinite" }}>
          CHECKING CONTEXT…
        </span>
        <span style={{ fontSize: "var(--t10)", letterSpacing: 0.5, color: "var(--txd)" }}>
          deciding if this belongs in this session — nothing has run yet
        </span>
      </div>
      <div style={{ marginTop: 7, fontSize: "var(--t11)", color: "var(--txm)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
        <span style={{ color: "var(--purple)" }}>❯ </span>{prompt}
      </div>
    </div>
  );
}

/** Drop one session's entry from a per-session map (same object if absent). */
function omit<T>(map: Record<string, T>, key: string): Record<string, T> {
  if (!(key in map)) return map;
  const next = { ...map };
  delete next[key];
  return next;
}

// A prompt the relevance guardrail parked, with everything needed to route it
// later — the session and project it was written in, not whichever is open when
// the user finally answers the card.
/** The flow a prompt starts, and who picked it (lib/kinds sendPlan). */
type SendFlow = { id: string; by: "you" | "guess"; bold?: boolean };

interface HeldPrompt {
  sid: string;
  project?: string;
  cwd?: string | null;   // the run dir (worktree) it was held in, not just the repo
  text: string;
  images: string[];
  reason: string;
  title: string | null;
  noPath?: boolean;   // Esc had taken the auto pick out: the forced resend still says so
  // A kind's run (lib/kinds): the forced resend still carries its preset and stays one-shot.
  kind?: { picks: { model: string; perm: string; effort: string }; ponytail?: string; style?: string; flow?: SendFlow };
  typed?: string;   // what the user typed, before a kind's command went in front: Dismiss gives that back
}

// Loaded the first time they open (ADR 0006). The router's guard reloads the page
// once when a newer build deleted the piece; a second miss is the root route's
// error screen. Each render sits in its own <Suspense>, or loading one would
// suspend the whole app.
const ItemPanes = lazyRouteComponent(() => import("./components/hud/ItemPanes"), "ItemPanes");
const SettingsModal = lazyRouteComponent(() => import("./components/hud/SettingsModal"), "SettingsModal");
const AnalyzeModal = lazyRouteComponent(() => import("./components/hud/AnalyzeModal"), "AnalyzeModal");


export function App() {
  const labelVersion = useProjectTints(); // re-render on saved project name/colour edits
  const [state, setState] = useState<DashState | null>(null);
  const [sessions, setSessions] = useState<SessionBrief[]>([]);
  // Task chats past the list's 30 days whose Butler still lists: PROJECTS nests them under it, and
  // no other list has them (bridge _sessions_payload old_tasks). An open one joins `sessions`.
  const [oldTasks, setOldTasks] = useState<SessionBrief[]>([]);
  const chatOf = (id: string) => sessions.find((s) => s.id === id) ?? oldTasks.find((s) => s.id === id);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [loadingSession, setLoadingSession] = useState(false); // true from select until its transcript first resolves
  // The project a new session is being made in, until it opens (openBlank): the fresh screen's.
  const [blankIn, setBlankIn] = useState<string | null>(null);
  // Latest transcript fetcher, so answering a permission/question can pull the
  // resolved card in immediately instead of waiting for the next poll tick.
  const refetchTurns = useRef<() => Promise<void>>(async () => {});
  // First list + first state have landed. Until then an empty sessions panel is
  // "still loading", not "you have no projects".
  const [booted, setBooted] = useState(false);
  const [rawTurns, setTurns] = useState<Turn[]>([]);
  const turns = useMemo(() => hideQuiet(rawTurns), [rawTurns]);   // what every reader below gets
  // The Savers trials the open session drew the saver in (its transcript's
  // `savers`): its prompts' tag says so. Kept as is while unchanged, so a poll
  // doesn't redraw the plates.
  const [savers, setSavers] = useState<string[]>([]);
  const turnsRef = useRef(turns);   // for the checkpoint walk, which outlives a render
  turnsRef.current = turns;
  // What the live turn is waiting on before its first token — a status the poll
  // carries, not a recorded event, so it clears itself when the child speaks.
  const [boot, setBoot] = useState<string | null>(null);
  const [view, setView] = useState<View>("chat");
  // "Show me the conversation" — from history, a jump, or a session you just
  // opened. HIST and NEXT are somewhere else to come back from.
  const toChat = () => setView("chat");
  // Which model-spending extras are on: each one owns a tab and a palette entry
  // that don't exist while it's off.
  const ai = useAiFeatures();
  // Which bundled integrations are installed. A plugin that isn't has its routes
  // 404 and its UI gone, so nothing below polls or draws it.
  const plugins = useIntegrations();
  const [statusMap, setStatusMap] = useState<Map<string, SessionStatus>>(new Map());
  const [doneIds, setDoneIds] = useState<Set<string>>(loadDone);
  const [stars, toggleStar] = useSessionStars();
  // The sidebar's filter, owned here because the workspace switch counts by it too.
  const [showKinds, setShowKinds] = useStickyObj<Show>("hud-sessions-show", SHOW_ALL);
  // Owned here because the LEARN tab's badge counts what the LEARN panel marks —
  // two copies of the read set would drift apart (same reason as stars).
  const [lessonsRead, setLessonsRead] = useStickySet(READ_KEY);
  const [gitBadges, setGitBadges] = useState<Map<string, GitBadge>>(new Map());
  // Bumped by the GIT tab's ops (commit, push, fetch) — a 10s poll is too slow to watch a row you
  // just acted on, so the push re-runs the fetch below instead of waiting.
  const [gitNonce, setGitNonce] = useState(0);
  const usage = useQuery(main.usage()).data ?? null;
  const [accounts, setAccounts] = useState<AccountInfo[]>([]);
  // Non-Claude agents: their labels and the options each last advertised,
  // which an agent session's pickers offer. null = not loaded, or a bridge
  // older than them (404) — an agent session then shows no pickers.
  // ponytail: options a TEST or a turn just cached reach the composer on its 60s poll, not at once.
  const acp = useQuery(main.acpAgents()).data ?? null;
  useEffect(() => { if (acp) setAgentLabels(acp.presets); }, [acp]);
  // Server-side profiles and each project's default (bridge/profiles.py). null
  // until the first load; profilesAvailable false = a bridge older than them;
  // profilesError = why the last load failed otherwise (null once one lands).
  const [profiles, setProfiles] = useState<ProfilesInfo | null>(null);
  const [profilesAvailable, setProfilesAvailable] = useState(true);
  const [profilesError, setProfilesError] = useState<string | null>(null);
  const [inject, setInject] = useState<{ text: string; nonce: number }>({ text: "", nonce: 0 });
  // Prompts the relevance guardrail held back — still client-side, nothing ran.
  // Keyed by the session each one was written in: the check takes ~10s, and a
  // card about session A must not appear (or start work) in session B.
  const [heldMap, setHeldMap] = useState<Record<string, HeldPrompt>>({});
  const [heldBusy, setHeldBusy] = useState(false);
  // /local/run is in flight, per session. Normally ~instant, but a relevance
  // check makes it block for ~10s — without this the composer looks dead.
  const [checkingMap, setCheckingMap] = useState<Record<string, string>>({});
  // Typed but not sent, per session. Lives here (not in the composer) so it
  // survives a session switch and the session list can flag it as a DRAFT.
  const [drafts, setDrafts] = useState<Record<string, string>>(loadDrafts);
  // The tray's files (data URLs), per session the same way: a screenshot pasted in one
  // chat never shows in another's box or goes with its prompt or answer.
  // shortcut: memory only (a screenshot is ~1 MB of base64, past localStorage's quota), so a reload drops a tray; IndexedDB if that bites.
  const [trays, setTrays] = useState<Record<string, string[]>>({});
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  // ?skipboot bypasses the intro (handy on revisits + for screenshots).
  const skipBoot = new URLSearchParams(location.search).has("skipboot");
  const [booting, setBooting] = useState(!skipBoot);
  const [showDashboard, setShowDashboard] = useState(skipBoot);
  // The intro's boot log. Each of the five startup fetches below reports into
  // it as it lands, so the lines and the bar are the real load, not a timer.
  const [bootSteps, setBootSteps] = useState(initialBootSteps);
  const markBoot = useCallback((key: BootKey, phase: "ok" | "fail", detail: string) => {
    setBootSteps((prev) => markStep(prev, key, phase, detail));
    if (key === "sessions") markStartup("sidebar rows painted");   // start-up: page (lib/slow.ts); the first one counts
  }, []);
  useEffect(() => { if (showDashboard) markStartup("shell painted"); }, [showDashboard]);
  const introRan = useRef(!skipBoot).current;
  useEffect(() => { if (introRan) markStartup("intro ran", false); }, [introRan]);
  const [toolsFor, setToolsFor] = useState<string | null>(null); // session id
  const [inspectorOpen, setInspectorOpen] = useState(false);
  // Manage-projects bookkeeping (see MANAGE_KEY).
  const [hiddenProjects, setHiddenProjects] = useState<Record<string, boolean>>(() => loadManage().hidden);
  const [legacyRemoved] = useState(() => { const r = loadManage().removed; return Object.keys(r).filter((rel) => r[rel]); });
  // Git repos discovered on disk (org-folder nesting included) — so sessionless
  // projects still show up in the PROJECTS panel.
  const [discovered, setDiscovered] = useState<string[]>([]);
  // rel -> owner/repo of its origin: the folder tree and the GitHub org don't
  // have to agree, and two folders can be two repos of the same name.
  const [projectRemotes, setProjectRemotes] = useState<Record<string, string>>({});

  // HUD chrome state.
  // Where you are is the URL (lib/routes). The functions below read the router at
  // call time, not this render: listeners set up once call them.
  const router = useRouter();
  // The rail's tab a loaded URL names wins over the one this browser kept.
  const [settings, setSettings] = useState<HudSettings>(() => {
    const s = loadSettings();
    const rail = extrasNow(router).rail as RightTab | undefined;
    return rail ? { ...s, rightTab: rail } : s;
  });
  const path = useRouterState({ select: (r) => r.location.pathname });
  const search = useRouterState({ select: (r) => r.location.searchStr });
  const place = placeOf(path);
  // The search (the rail's tab, a pop-up) rides along to the new path.
  const go = (p: Place, replace: boolean) => {
    const to = pathOf(p);
    if (router.state.location.pathname === to) return;
    const q = hashSearch(router);
    if (replace) router.history.replace(to + q); else router.history.push(to + q);
  };
  const placeNow = () => placeOf(router.state.location.pathname);
  // SETTINGS is open while the URL says so; its page is the URL's (a name an
  // older caller used included: the modal maps it and reports the page back).
  const settingsOpen = place.kind === "settings";
  const settingsTab = place.kind === "settings" ? place.page as SettingsTab | undefined : undefined;
  // The session SETTINGS was opened over by a push of ours, so closing can step
  // back instead of stacking a second entry for the same session.
  const settingsOver = useRef<string | null | undefined>(undefined);
  // Opening adds a history entry; moving between its pages replaces it, so back leaves in one step.
  const showSettings = (page?: string) => {
    if (placeNow().kind === "settings") return go({ kind: "settings", page }, true);
    settingsOver.current = sessionIdRef.current;
    go({ kind: "settings", page }, false);
  };
  // `next`: the session to land on, when closing is part of opening another.
  const closeSettings = (next?: string) => {
    if (placeNow().kind !== "settings") return;
    const over = settingsOver.current;
    settingsOver.current = undefined;
    if (next === undefined && over !== undefined && over === sessionIdRef.current) return router.history.back();
    const id = next ?? sessionIdRef.current;
    go(id ? { kind: "session", id } : { kind: "home" }, true);
  };
  const setSettingsOpen = (open: boolean) => open ? showSettings() : closeSettings();
  // The kind presets this browser kept itself go to the bridge once, where every flow's run
  // default now lives (lib/flowruns), and leave the browser once it has answered.
  useEffect(() => {
    void carryPresets(settings.kindPresets, changeFlows, () => patchSettings({ kindPresets: {} })).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Ponytail is this browser's: a setting, so it survives a reload. Model, mode
  // and effort belong to the open session — its brief (the session's own picks
  // over its profile's) is the source of truth, loaded by the effect beside the
  // model picker below. settings.model/perm/effort only remember the last pick
  // made here, which fills what a session has no pick for (runPicks).
  const [model, setModelState] = useState<ModelId>(() => settings.model as ModelId);
  const [permMode, setPermState] = useState<string>(() => settings.perm);
  const [effort, setEffortState] = useState<EffortLevel | "">(() => settings.effort as EffortLevel | "");
  // The session's Output style (bridge/outputstyles.py), from its brief. No device default:
  // a new session starts Not set, so a folder's own style (communication's Comms) holds.
  const [style, setStyleState] = useState("");
  const ponytail = settings.ponytail;
  const setPonytail = (p: string) => patchSettings({ ponytail: p });
  const [analyzeProject, setAnalyzeProject] = useState<string | null>(null);
  // Set only when the modal is opened as a deep-link on a file (sidebar FILES).
  const [analyzeFile, setAnalyzeFile] = useState<{ path: string; branch?: string; line?: number } | null>(null);
  // Same-named files the click could have meant, waiting to be picked between.
  // `root` set: picking one shows it in the OS file manager instead of opening it.
  const [filePick, setFilePick] = useState<{ x: number; y: number; name: string; line?: number; paths: string[]; root?: string } | null>(null);
  // Set only when something opens the modal straight onto a tab (composer MAP).
  const [analyzeTab, setAnalyzeTab] = useState<AnalyzeTab | undefined>(undefined);
  // Set only by re-run on a transcript terminal block — typed into the PTY.
  const [analyzeCommand, setAnalyzeCommand] = useState<string | undefined>(undefined);
  const [ctxMenu, setCtxMenu] = useState<CtxState | null>(null);
  // The browser items we took away by preventDefault()-ing, rebuilt per open.
  const [nativeCtx, setNativeCtx] = useState<{ top: CtxItem[]; page: CtxItem[] }>({ top: [], page: [] });
  const [ctxClosing, setCtxClosing] = useState(false);
  const ctxTimer = useRef<number | null>(null);

  const seqRef = useRef(0);
  // The turn rows the last read left here, which the next one's `rev` names (lib/leanread).
  const rowsRef = useRef<Rows | null>(null);
  // First load asks for the last N event-bearing turns only; the rest stays
  // server-side behind a "load older" control. 3 keeps the worst measured
  // session's first payload at ~53KB gzipped (10 still shipped 81% of it —
  // megaturns cluster at the end).
  const TAIL_TURNS = 3;
  // Older turns exist beyond what's loaded. `from` = first loaded turn (the
  // render cut), `seq` = oldest loaded event seq (the next page's `before` key).
  // A server without tail support never sends the fields, so this stays inert.
  const [older, setOlder] = useState<{ has: boolean; seq: number | null; from: string | null; loading: boolean }>(
    { has: false, seq: null, from: null, loading: false });
  const olderRef = useRef(older);
  // The ref leads the state rather than mirroring it at render time: the
  // checkpoint walk below reads it again a frame after loadOlder resolves —
  // before React has necessarily re-rendered — and a stale `loading: true`
  // there ended the walk half way to the checkpoint it was asked for.
  const putOlder = useCallback((o: typeof older) => { olderRef.current = o; setOlder(o); }, []);
  // The turns on screen belong to the session we just left — held there so a
  // switch doesn't blank the chat. Whatever writes the new session's first
  // turns drops them.
  const staleTurns = useRef(false);
  // A search hit picked in the sidebar, waiting for its chat to be on screen (openHit).
  const hitAsk = useRef<Omit<Find, "n"> | null>(null);
  const [hitTick, setHitTick] = useState(0);
  // The open session, readable from async work that outlives a session switch:
  // a send() awaiting its relevance check must know whether you're still here.
  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;
  // NEEDS YOU as the last poll had it, newest first, for ⌘J.
  const needsRef = useRef<Need[]>([]);
  // A pick: shown now, remembered as this browser's default, and saved to the
  // open session as the three the picker shows — a fresh session would
  // otherwise keep the bridge's mode under a picker showing yours. `half` is
  // what you actually picked, and the only one a running turn is switched to
  // (runner.apply_run_settings): a model pick must not carry a mode the picker
  // merely shows into a live turn, and turn Bypass on there. A bridge too old
  // for the route 404s; the pick still rides the next /local/run, as before.
  const pickRun = (m: ModelId, p: string, e: EffortLevel | "", half: RunPick) => {
    setModelState(m);
    setPermState(p);
    setEffortState(e);
    // An agent's ids are its own: they'd be nonsense as this browser's Claude
    // defaults. Blank there is AGENT DEFAULT, sent so it clears an override.
    if (!agentPick) patchSettings({ model: m, perm: p, effort: e });
    const sid = sessionIdRef.current;
    if (!sid) return;
    void api.setRunSettings(sid, agentPick ? { model: m, permission_mode: p, effort: e, pick: half }
      : { model: m, permission_mode: p || undefined, effort: e, pick: half })
      // Auto (blank) on a session bound to a profile follows the profile's
      // effort: show what will run, not the pick.
      .then((r) => {
        if (half === "effort" && r.effort !== undefined && sessionIdRef.current === sid)
          setEffortState((r.effort ?? "") as EffortLevel | "");
      })
      .catch(() => {});
  };
  const setModel = (m: ModelId) => pickRun(m, permMode, effort, "model");
  const setPermMode = (p: string) => pickRun(model, p, effort, "permission_mode");
  const setEffort = (e: EffortLevel | "") => pickRun(model, permMode, e, "effort");
  // A STYLE pick is saved alone, and applies from the session's next turn.
  const setStyle = (st: string) => {
    setStyleState(st);
    const sid = sessionIdRef.current;
    if (!sid) return;
    void api.setRunSettings(sid, { style: st, pick: "style" })
      // Not set on a session whose profile has a style follows the profile's: show what will run.
      .then((r) => { if (r.style !== undefined && sessionIdRef.current === sid) setStyleState(r.style ?? ""); })
      .catch(() => {});
  };
  // Multi-agent chats: the switch, and the brief of an open helper, which is no row
  // in `sessions` (a helper lists under its chat, never as a chat of its own).
  const experimental = useExperimental();
  const multiOn = experimental.enabled;
  // The design-chat view: the chat beside a board. Left panes step aside, the transcript and the
  // composer stay exactly where they are, so a turn in progress carries on. ?design= opens it.
  // The board belongs to the tab it opened in (lib/maintabs TabPlace, this window's own):
  // it hides when you switch away and comes back with the tab. `looseBoard` is one just
  // asked for (?design=, the event), held until the open chat's tab is known to take it.
  const [looseBoard, setLooseBoard] = useState<string | null>(() => new URLSearchParams(location.search).get("design"));
  const places = useTabPlaces();
  const [designChat, setDesignChat] = useState(() => {
    const saved = Number(localStorage.getItem("design-chat-width"));
    return saved >= 320 ? saved : 480;
  });
  useEffect(() => {
    const open = (e: Event) => setLooseBoard((e as CustomEvent<{ board: string }>).detail.board);
    window.addEventListener("mystical:design", open);
    return () => window.removeEventListener("mystical:design", open);
  }, []);
  const resizeDesign = (e: React.PointerEvent<HTMLDivElement>) => {
    const bar = e.currentTarget;
    bar.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const w = Math.max(320, Math.min(window.innerWidth - 420, ev.clientX));
      setDesignChat(w);
      localStorage.setItem("design-chat-width", String(Math.round(w)));
    };
    const up = () => { bar.removeEventListener("pointermove", move); bar.removeEventListener("pointerup", up); };
    bar.addEventListener("pointermove", move);
    bar.addEventListener("pointerup", up);
  };
  const openHelper = useHelperBrief(sessionId, sessions, multiOn);
  const selected = sessions.find((s) => s.id === sessionId) ?? openHelper;
  const placeTab = selected && selected.id === sessionId ? tabOf(selected) : null;   // never a brief still in for the last chat
  const designBoard = placeTab ? boardIn(places, placeTab) ?? looseBoard : looseBoard;
  const inDesign = multiOn && !!designBoard;
  useEffect(() => {
    if (!placeTab || !looseBoard) return;
    setTabPlaces(notePlace(tabPlaces(), placeTab, { board: looseBoard }));
    setLooseBoard(null);
  }, [placeTab, looseBoard]);
  // The chat each tab last showed (its own, or a helper's), so it comes back with the tab.
  useEffect(() => {
    if (placeTab && sessionId) setTabPlaces(notePlace(tabPlaces(), placeTab, { chat: sessionId }));
  }, [placeTab, sessionId]);
  const closeBoard = () => {
    if (placeTab) setTabPlaces(notePlace(tabPlaces(), placeTab, { board: null }));
    setLooseBoard(null);
  };
  const chatId = selected?.parent_session ?? sessionId;
  useTreeWant("open", chatId ? [chatId] : [], true);
  // A Tab whose session is too old for the list reads its own brief (TabStrip).
  const tabBriefs = useTabBriefs(booted ? sessions : null);
  const briefOf = (id: string) => sessions.find((s) => s.id === id) ?? (openHelper?.id === id ? openHelper : undefined) ?? tabBriefs.get(id) ?? undefined;
  // The profile picker's provider change, waiting on its dialog (SwitchDialog).
  const [switching, setSwitching] = useState<{ sid: string; pid: string; preview: HandoffPreview } | null>(null);
  // The open session runs on another agent: its pickers are that agent's own
  // options (lib/agents), and this device's Claude picks never reach it.
  const agentPick = agentPickers(selected?.agent, selected?.account, acp, selected?.model);
  // The SESSION tab's MODEL/MODE/EFFORT are the composer's knobs, so they show
  // and pick for the open session too; the rest is ours. Not on another agent's
  // session: its ids aren't Claude's, so the tab is this device's defaults there.
  const settingsView = useMemo(() => (agentPick ? settings : { ...settings, model, perm: permMode, effort }),
    [settings, model, permMode, effort, !!agentPick]);
  const patchFromSettings = (p: Partial<HudSettings>) => {
    if (agentPick) { patchSettings(p); return; }
    const { model: m, perm: pm, effort: ef, ...rest } = p;
    // One pick per knob that changes.
    const nm = m || model, np = pm || permMode, ne = (ef ?? effort) as EffortLevel | "";
    if (nm !== model) pickRun(nm, np, ne, "model");
    if (np !== permMode) pickRun(nm, np, ne, "permission_mode");
    if (ne !== effort) pickRun(nm, np, ne, "effort");
    if (Object.keys(rest).length) patchSettings(rest);
  };
  // openBlank drops the open session on purpose while POST /session is in
  // flight. The restore below reads that as "nothing open" and races the mint —
  // when the session list wins you get a flash of the chat you just left before
  // the new one lands. One-shot: the pass openBlank triggers is the only one to
  // skip, so a failed create doesn't leave restore switched off.
  const skipRestore = useRef(false);
  const liveTurns = useRef<Set<string>>(new Set());
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  // Where the session we're opening was left, held until its turns are on
  // screen — there's nothing to scroll to before then. It stays armed while the
  // transcript settles: rows measure and images load for a beat after the turns
  // land, so the pixel the anchor points at keeps moving.
  const restoreTo = useRef<Anchor | null>(null);
  const restoreT = useRef(0);
  // Older pages walked back looking for the remembered turn. Bounded: a restore
  // that never converges would leave keepPlace disarmed for the tab's life.
  const restorePages = useRef(0);
  // The walk advances one page per effect pass, and the effect only re-runs when
  // turns change — so a page that fails to load stalls it with the restore still
  // armed, and nothing would be saved again until a reload. This ends it.
  const pageT = useRef(0);
  // A smooth scroll of ours is in flight — the scroll listener must not read its
  // downward travel as a gesture (mid-glide we're still far from the bottom,
  // which would drop stick and flash the jump button).
  const glideRef = useRef(false);
  // The virtualizer just corrected scrollTop for a row above the viewport
  // re-measuring (Transcript's shouldAdjustScrollPositionOnItemSizeChange). The
  // scroll event that follows is its, not yours: read as a gesture, a backward
  // correction dropped follow and left the view wherever the clamp put it — the
  // top, in a short session.
  const correctingRef = useRef(false);
  // Mirror of stickRef for rendering — the ref drives the auto-scroll (no
  // re-render), the state drives the "jump to latest" button.
  const [atBottom, setAtBottom] = useState(true);
  const jumpVersion = useRef(0);
  // A search hit has the view (jumpTo with a find): nothing follows the latest, however near
  // the end its words stand and whatever still lands, until your hand is on the scroller.
  const findHold = useRef(false);
  const goneT = useRef(0);   // the "couldn't show" toast up now
  const dropFind = useCallback(() => { findHold.current = false; clearFind(); }, []);
  const jumpToBottom = useCallback(() => {
    jumpVersion.current++;
    dropFind();
    stickRef.current = true;
    setAtBottom(true);
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);
  // Glide to the bottom instead of snapping — used when you send a prompt from
  // near the end, so the new prompt slides into view. The ResizeObserver keeps
  // retargeting the animation as the turn renders.
  // ponytail: 700ms is an assumed animation ceiling; swap for `scrollend` if it
  // ever ends late (a stuck flag would freeze stick until the next scroll).
  const glideToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      el.scrollTop = el.scrollHeight;
      return;
    }
    glideRef.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    window.setTimeout(() => { glideRef.current = false; }, 700);
  }, []);

  // AUTO base font size follows the window; a fixed baseFont ignores this.
  const [vp, setVp] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const onResize = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const baseFont = settings.baseFont || autoBaseFont(vp.w, vp.h);
  // One knob for the whole type scale: index.css derives every --tNN from --fs.
  // A split pane's title bar grows with it too: the layout (lib/splits) and the CSS read the same number.
  const SPLIT_TITLE = titleHeight(baseFont), SPLIT_BAR = 5;
  useEffect(() => {
    document.documentElement.style.setProperty("--fs", `${baseFont}px`);
    document.documentElement.style.setProperty("--sp-title-h", `${titleHeight(baseFont)}px`);
  }, [baseFont]);

  // Ambient widgets.
  const host = useHostVitals();
  const { weather, setPlace, setUnit } = useWeather();
  // Server-side per-session prompt queue: lets a new prompt be queued while a
  // turn is in flight (runs after it) instead of forcing a STOP first.
  const queue = useSessionQueue(sessionId);

  const active = activeOf(turns);
  const running = active !== null;
  // The prompt box's FLOW chip: this session's path, read on the turn's edges (lib/useFlow).
  const { flow: boxFlow, set: boxSet, pack: boxPack, act: flowAct } = useFlow(sessionId ?? undefined, !!ai.router,
    loadingSession ? null : `${turns.length}:${turns.at(-1)?.status ?? ""}`, running);
  // The chip's SETTINGS values are the session's flow's NEXT and TICKETS (the FLOWS sheet).
  const flowCfg = useFlowSettings();
  const boxChip = useMemo(() => {
    const g = flowGlobals(boxFlow, flowCfg, ai);
    return flowChip(boxFlow, flowView(boxFlow, turns, boxSet, g.ticketruns), { ...ai, ...g });
  }, [boxFlow, boxSet, turns, ai, flowCfg]);
  // A Rivendell job whose answer is the point (lib/jobs oneShot) shows its job
  // bar instead of the composer, until you ask about it or it already has a
  // follow-up. Asked-about sessions are remembered for this page's life only.
  const [askedJobs, setAskedJobs] = useState<Set<string>>(() => new Set());
  const jobBar = !!selected && isJob(selected) && oneShot(selected.job) && turns.length <= 1 && !askedJobs.has(selected.id);
  const pendingCount = active?.pending.length ?? 0;
  // What the open session waits on you for, docked on the prompt box
  // (components/AskDock): the turn's open card, or the question a finished
  // answer ended on — not a job's (its answer is for its readers) and not one
  // you dismissed. The box answers it while it's there (askMode).
  const [askMode, setAskMode] = useState<AskMode | null>(null);
  const [droppedAsks, setDroppedAsks] = useState<Set<string>>(() => new Set());
  const lastTurnId = turns[turns.length - 1]?.id;
  const dock = useMemo(
    () => docked(turns, !(selected && isJob(selected)) && !(lastTurnId && droppedAsks.has(lastTurnId))),
    [turns, selected, lastTurnId, droppedAsks],
  );
  const dockLive = dock !== null && dock.kind !== "prose";
  const activeProject = state?.project?.rel ?? null;
  // Everything the composer shows is scoped to the open session — a check or a
  // held card belonging to another one stays with that one.
  const checking = sessionId ? checkingMap[sessionId] : undefined;
  const held = sessionId ? heldMap[sessionId] : undefined;
  const draft = (sessionId ? drafts[sessionId] : "") ?? "";
  const tray = (sessionId && trays[sessionId]) || NO_FILES;
  // A draft in the box when a card docks is a prompt you were writing, not an
  // answer: it's set aside until the card is answered, then comes back, its
  // tray with it. Only for a card that arrives while you watch — one already
  // waiting when you open the session may be what the draft is answering.
  const stashedDrafts = useRef<Record<string, { text: string; files: string[] }>>({});
  const seenAsk = useRef<Record<string, string | null>>({});
  const askKey = dock && dock.kind !== "prose" ? dock.requestId : null;
  useEffect(() => {
    if (!sessionId) return;
    const before = seenAsk.current[sessionId];
    seenAsk.current[sessionId] = askKey;
    if (askKey && before === null && (draft.trim() || tray.length)) {
      stashedDrafts.current[sessionId] = { text: draft, files: tray };
      setDraft("");
      setTray(sessionId, () => []);
    } else if (!askKey && sessionId in stashedDrafts.current) {
      const back = stashedDrafts.current[sessionId];
      delete stashedDrafts.current[sessionId];
      if (!draft.trim()) setDraft(back.text);
      if (back.files.length) setTray(sessionId, (f) => [...back.files, ...f]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askKey, sessionId]);
  const openWorking =
    (sessionId ? statusMap.get(sessionId)?.state : undefined) === "working";

  const contextTokens = selected?.ctx_tokens ?? undefined;
  const toolCount = turns.reduce(
    (n, t) => n + t.events.filter((e) => e.type === "tool").length, 0);
  const eventCount = turns.reduce((n, t) => n + t.events.length, 0);
  const tele = useTelemetry({ running, toolCount, eventCount });

  // Tell the bridge what we're wearing, so an agent designing for this app can use the real values
  // (bridge/design_board.py). Read off the themed container, once this theme has been applied.
  useEffect(() => {
    if (!multiOn) return;
    const t = window.setTimeout(() => {
      const el = document.querySelector("[data-fam]:not(html)") ?? document.documentElement;
      const cs = getComputedStyle(el);
      const tokens: Record<string, string> = {};
      for (const k of ["--canvas", "--panel", "--panel2", "--panel3", "--tx", "--txb", "--txh", "--txm", "--txd", "--txf", "--txl",
        "--acc", "--acc-on", "--ask", "--ok", "--warn", "--err", "--info", "--purple", "--tool", "--think", "--border", "--border-bright",
        "--mono", "--prad", "--ui-font"]) {
        const v = cs.getPropertyValue(k).trim();
        if (v) tokens[k] = v;
      }
      if (!tokens["--ui-font"]) tokens["--ui-font"] = cs.fontFamily;
      void req("/local/design-theme", { method: "POST", body: { theme: settings.theme, fam: family(settings.theme), light: isLight(settings.theme), tokens } }).catch(() => undefined);
    }, 400);
    return () => window.clearTimeout(t);
  }, [multiOn, settings.theme, settings.font]);

  // Apply theme: the palette's vars, the family, the glow var, light/dark.
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--glow", settings.glow ? "8px" : "0px");
    // The UA chrome we don't paint — <select> option popups, native scrollbars,
    // autofill — follows color-scheme, so a light theme has to say so or those
    // render light-text-on-dark inside an otherwise white dashboard.
    root.style.colorScheme = isLight(settings.theme) ? "light" : "dark";
    // The native app: its title bar (on the Mac, its alerts and file picker too) follows the same ground.
    macAppearance(isLight(settings.theme));
    // `data-light` drives the light-ground token overrides in index.css — the
    // alpha washes and borders authored for a dark ground are invisible on paper.
    if (isLight(settings.theme)) root.dataset.light = "";
    else delete root.dataset.light;
    // Mirrored on <html> so menus portalled to <body> (ContextMenu, the
    // lightbox, the dialogs) sit under the same [data-theme]/[data-fam] rules
    // as the container they were opened from — a FLINT context menu is a FLINT one.
    root.dataset.theme = settings.theme;
    // Corner radius is per theme and otherwise only on the wrapper: a portal needs it too.
    root.style.setProperty("--prad", themePrad(settings.theme) || "0px");
    root.dataset.fam = family(settings.theme);
    // The Tab strip's look, for the small tab rows inside rail panels (PanelTabs).
    root.dataset.strip = settings.strip;
    // Themes override the design tokens on :root (not just the themed wrapper)
    // so the DERIVED tokens (--primary/--card/--border/--ac-*, defined via
    // var() in :root) re-resolve to the palette too.
    const vars = themeVars(settings.theme);
    for (const k of THEME_TOKEN_KEYS) {
      const v = vars[k];
      if (v != null) root.style.setProperty(k, v);
      else root.style.removeProperty(k);
    }
    saveSettings(settings);
  }, [settings]);

  // Picking a theme also applies its default CRT toggles and chat language
  // (design onPick) — except within a family (AURORA's colours, CLAUDE's
  // accents), which is one profile, so your toggles survive the switch.
  function setTheme(t: ThemeKey) {
    const d = themeDef(t);
    setSettings((s) =>
      sameFamily(s.theme, t)
        ? { ...s, theme: t }
        : { ...s, theme: t, scanlines: d.crt, sweep: d.swp, glow: d.glw });
  }
  function toggleCrt(key: "scanlines" | "sweep" | "glow") {
    setSettings((s) => ({ ...s, [key]: !s[key] }));
  }
  function patchSettings(patch: Partial<HudSettings>) {
    setSettings((s) => ({ ...s, ...patch }));
  }
  function toggleRight() {
    setSettings((s) => ({ ...s, rightOpen: !s.rightOpen }));
  }
  // While the column moves, the right panel and its cap stay where the open
  // layout puts them and the moving edge sweeps over them (RightPanel.tsx):
  // the strip leaves the cap for the chat header only once the column is shut.
  const rightMoving = useSettling(settings.rightOpen);
  const rightShown = settings.rightOpen || rightMoving;
  function toggleLeft() {
    setSettings((s) => ({ ...s, leftOpen: !s.leftOpen }));
  }
  // Tab click: the active tab collapses the sidebar, any other opens on it.
  function pickRightTab(id: string) {
    setSettings((s) => ({ ...s, rightTab: id as RightTab, rightOpen: !(s.rightOpen && s.rightTab === id) }));
  }

  // Every AnalyzeModal open goes through here so a stale file deep-link can't
  // survive into the next (plain) open.
  function openAnalyze(rel: string, file?: { path: string; branch?: string; line?: number }, tab?: AnalyzeTab,
                       command?: string) {
    setAnalyzeFile(file ?? null);
    setAnalyzeTab(tab);
    setAnalyzeCommand(command);
    setAnalyzeProject(rel);
  }

  // Re-run a command from a transcript terminal block: the project's TERMINAL
  // tab, on a live PTY, with the command already typed in.
  function runCommand(command: string) {
    const rel = selected?.project ?? activeProject;
    if (rel) openAnalyze(rel, undefined, "terminal", command);
  }

  // A changed file opens on the GIT tab (diff view) — an editor buffer hides
  // which lines actually changed. Clean files still open in the editor.
  // FILES opens a file in a Main-area tab of its own (lib/itemtabs), its diff first when it has changes.
  function openFileSplit(path: string, side: "right" | "bottom") {
    if (sessionProject) openItemSplit({ kind: "file", project: sessionProject, branch: sessionBranch || undefined, path }, side);
  }
  function openFileFromPanel(path: string, changed: boolean, line?: number) {
    if (sessionProject) openItem({ kind: "file", project: sessionProject, branch: sessionBranch || undefined, path }, { line, mode: changed && !line ? "changes" : undefined });
  }

  // A session opened from outside the sidebar (a notification, ⌘K, NEXT UP,
  // the tray) brings its workspace on screen, so its row is in the list you
  // see. Read-only runs never do: they list in no workspace's projects.
  function revealWorkspace(s: SessionBrief | undefined) {
    if (!s) return;
    // One the sidebar's machine doesn't list (a chat of this machine's while it is on a
    // node, say): the sidebar goes to ALL, where every chat is (lib/nodescope).
    let v = scoped(s, scope, mergedKey);
    if (!v) {
      setNodeScope(ALL);
      v = scoped(s, ALL, mergedKey);
      if (!v || !localWs.set || isReadOnly(v.origin)) return;
      const id = sessionWorkspace(localWs.set, v, jobGroup(v));
      if (id !== localWs.cur && id !== HIDDEN_WS) switchWorkspace(id);
      return;
    }
    if (!ws.set || isReadOnly(v.origin)) return;
    const id = wsOf(v);
    if (id !== ws.cur && id !== HIDDEN_WS) {
      if (onNode) switchNodeWorkspace(onNode, id); else switchWorkspace(id);
    }
  }

  // `fresh`: a session just made, so there are no turns to wait for — the
  // fresh screen New put up stays, with no loading state in between.
  // `reveal`: switch to its workspace (revealWorkspace); off for the boot's
  // reopen, which must leave you on the workspace you picked last.
  function openSession(id: string, fresh = false, reveal = true) {
    if (reveal) revealWorkspace(chatOf(id));
    // Already the open one: re-opening would re-fetch and re-animate the chat
    // to land on what's already on screen.
    if (id === sessionIdRef.current) return;
    hitAsk.current = null;
    dropFind();
    // An old task chat is in `sessions` only while it is the open one (oldTasks).
    const old = queryClient.getQueryData(main.sessions().queryKey)?.old_tasks;
    if (old?.length) setSessions((prev) => {
      const s = prev.some((x) => x.id === id) ? undefined : old.find((x) => x.id === id);
      const rest = prev.filter((x) => x.id === id || !old.some((o) => o.id === x.id));
      return s ? [s, ...rest] : rest.length === prev.length ? prev : rest;
    });
    seqRef.current = 0;
    rowsRef.current = null;
    // `older` is NOT reset here: the outgoing session's turns stay on screen
    // (dimmed) until the new transcript lands, and zeroing `from` now would
    // lift their render cut — every pre-tail prompt mounts above the viewport
    // and the held frame visibly jumps. The landing fetch resets it.
    // Back to where you were reading this session, if we know — otherwise the
    // bottom, which is where a session you've never opened starts.
    // A chat in no tab or pane yet is opening into a new one: it starts on its latest, not
    // where a visit days ago left it. Not the boot's reopen (reveal off), whose tab the
    // strip may not have loaded yet.
    const parent = sessions.find((s) => s.id === id)?.parent_session;
    if (reveal && !hostOf(tabsNow().tabs, id) && !(parent && hostOf(tabsNow().tabs, parent))) forget(id);
    const was = recall(id);
    restoreTo.current = was && was !== "bottom" ? was : null;
    window.clearTimeout(restoreT.current);
    restoreT.current = 0;
    restorePages.current = 0;
    stickRef.current = !restoreTo.current;
    setAtBottom(stickRef.current);
    // A chat this window had on screen a moment ago (the other pane of a split, most often)
    // comes back as it was, and its first read is a delta from there (lib/chatcache).
    const kept = fresh ? undefined : cachedChat(id);
    if (kept) {
      seqRef.current = kept.cursor;
      rowsRef.current = kept.rows ?? null;
      putOlder(kept.older);
      setTurns(kept.turns);
      setBoot(kept.boot ?? null);
      setSavers(kept.savers ?? []);
    }
    staleTurns.current = !kept;
    setLoadingSession(!fresh && !kept);
    setBlankIn(null);
    setSessionId(id);
    setDoneIds((d) => { if (!d.has(id)) return d; const n = new Set(d); n.delete(id); return n; });
  }

  // Point the bridge's active project (the selection Telegram shares) at `rel`
  // without making the UI wait for the round-trip: patch local state now, then
  // let the real response (and the 3s state poll) reconcile.
  function selectProjectBg(rel: string) {
    setState((st) => st ? { ...st, project: { rel, name: projectName(rel) } } : st);
    // The POST rereads the state (lib/queries CHANGES); a failed one puts the last answer back.
    void api.select(rel).catch(() => { const s = queryClient.getQueryData(main.state().queryKey); if (s) setState(s); });
  }

  function selectSession(row: SessionBrief) {
    // The sidebar on a node lists a chat under that node's keys (lib/nodescope): the chat
    // itself is the list's, by its id.
    const s = chatOf(row.id) ?? row;
    openSession(s.id);  // instant — the transcript keys off the id, not the active project
    // A teammate's device run sits in "/", no project of yours: opening it
    // leaves the bridge's active project (Telegram's too) where it was. Nor
    // another machine's chat in a project only it has.
    if (s.project !== activeProject && !isReadOnly(s.origin) && !(s.mirror && s.project.startsWith("@")))
      selectProjectBg(s.project);
  }

  /** A hit in the sidebar's search: its chat, at the words. The jump waits for the chat's own
   *  turns to land (the effect by jumpTo); picking another chat meanwhile drops it. */
  function openHit(row: SessionBrief, hit: { turn: string; seq: number | null; q: string }) {
    const id = chatOf(row.id)?.id ?? row.id;
    selectSession(row);
    toChat();
    setPane(null);
    endRestore();            // the hit is the place, not where you last read
    stickRef.current = false;
    hitAsk.current = { session: id, ...hit };
    setHitTick((n) => n + 1);
  }

  // The native app's menu bar or tray opens a session here in place, the way a
  // notification click does, instead of reloading onto ?s= (DashboardWindow.open,
  // DashboardForm.Open).
  useEffect(() => {
    (window as Window & { __mysticalOpenSession?: (id: string) => boolean }).__mysticalOpenSession = (id) => {
      const s = sessions.find((x) => x.id === id);
      if (s) selectSession(s); else openSession(id);
      return true;
    };
  });

  // The Main area's Tab strip (lib/maintabs, ADR 0008): the bridge keeps one for
  // the Install, and this window shows one of its tabs, its address. Every way
  // the window's place becomes a session (the sidebar, ⌘K, a notification,
  // WAITING ON YOU, a link, back and forward, the boot's reopen, a new session)
  // ends in setSessionId, so the one point that opens a tab is the session on
  // screen changing, below: there is no caller to forget.
  const mainTabs = useMainTabs();
  const drivenPage = useMemo(isDriven, []);
  // A file or document tab (lib/itemtabs) this window shows in place of the chat:
  // its own, like the session on screen, kept across a reload of this window.
  const [pane, setPaneRaw] = useState<string | null>(() => { try { return sessionStorage.getItem("hud-pane"); } catch { return null; } });
  const setPane = (id: string | null) => {
    setPaneRaw(id);
    try { if (id) sessionStorage.setItem("hud-pane", id); else sessionStorage.removeItem("hud-pane"); } catch { /* private mode */ }
  };
  // A line (or the diff) asked for in a file tab; `n` makes asking again for the same line count.
  const [paneJumps, setPaneJumps] = useState<Record<string, Jump>>({});
  // The item tabs this window has shown, newest last: kept mounted so unsaved edits survive a switch.
  const [paneMounted, setPaneMounted] = useState<string[]>([]);
  // Leaving for a session (the sidebar, ⌘K, a notification) leaves the item tab too.
  const paneSid = useRef<string | null>(null);
  useEffect(() => {
    if (paneSid.current && sessionId && paneSid.current !== sessionId) setPane(null);
    if (sessionId) paneSid.current = sessionId;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- setPane is stable in effect
  }, [sessionId]);
  // The tab the chat on screen lives in, known once its brief is: a Helper's is its session's.
  const tabFor = selected ? tabOf(selected) : null;
  const tabBrief = tabFor ? briefOf(tabFor) : undefined;
  // A hidden session (archived, done: opened from HISTORY) shows loose, without a tab.
  const tabLive = isLive(tabBrief);
  // The tab this window showed last: a new tab opens right after it.
  const shownTab = useRef<string | null>(null);
  useEffect(() => {
    if (!tabFor || !tabLive) return;
    const after = shownTab.current;
    shownTab.current = tabFor;
    setSeenTabs(noteShown(seenTabs(), tabFor));   // ⌃Tab's way back, this window's own
    // A chat in another tab's split is already on the strip, in that tab.
    if (!hostOf(tabsNow().tabs, tabFor)) changeTabs((t) => openShown(t, tabFor, tabLive, after));
  }, [tabFor, tabLive]);
  // The strip as drawn: the bridge prunes a tab whose session left, and this
  // drops it at once from a window whose list already says so. Before the
  // first list, every tab draws from this browser's copy.
  const stripTabs = useMemo(() => prune(mainTabs.strip.tabs, (id) => {
    if (isItem(id)) return true;      // a file or a document: it stays until you close it
    const b = briefOf(id);
    // No brief: before the list, or while its own brief is still being read, it draws.
    return b ? !b.archived && !b.lifecycle : !booted || !tabBriefs.has(id);
  }, (id) => isItem(id) || !briefOf(id)?.parent_session),   // a helper sits in its session's split, never names a tab
  // eslint-disable-next-line react-hooks/exhaustive-deps -- briefOf reads sessions, openHelper and tabBriefs
  [mainTabs.strip, sessions, openHelper, booted, tabBriefs]);
  // The item on screen, its own tab or a pane of a split; the tab on screen is the one holding it (lib/splits hostOf).
  // The design view (inDesign) is the chat beside a board: the tab's split and the item it
  // shows step aside for it, untouched, and are back as they were when the board closes.
  const paneId = pane && !inDesign && hostOf(stripTabs, pane) ? pane : null;
  const openTabId = hostOf(stripTabs, paneId)?.session ?? hostOf(stripTabs, tabFor)?.session ?? null;

  // ---- splits: the tab on screen may hold several panes side by side (lib/splits) ----
  const hostTab = openTabId ? stripTabs.find((t) => t.session === openTabId) : undefined;
  // A bar being dragged: the layout as it stands mid-drag, saved to the tab on release.
  const [liveTree, setLiveTree] = useState<SplitNode | null>(null);
  useEffect(() => { setLiveTree(null); }, [openTabId]);
  const tree = hostTab?.split && !inDesign ? liveTree ?? treeOf(hostTab) : null;
  const splitIds = tree ? leaves(tree) : [];
  // Every chat some tab held as of the last render: one a split shows that wasn't among
  // them just joined it, and opens on its latest (ChatPane `fresh`).
  const heldBefore = useRef<Set<string> | null>(null);
  const heldNow = () => new Set(tabsNow().tabs.flatMap((t) => [t.session, ...(t.split ? leaves(treeOf(t)) : [])]));
  heldBefore.current ??= heldNow();
  useEffect(() => { heldBefore.current = heldNow(); });
  // The stage under the strip, measured: the panes are laid out in it.
  // Watched from whenever the element mounts, not from App's mount: behind the boot
  // screen the Main area isn't there yet, and a stage never measured lays out nothing.
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageEl, setStageEl] = useState<HTMLDivElement | null>(null);
  const stageAt = useCallback((el: HTMLDivElement | null) => { stageRef.current = el; setStageEl(el); }, []);
  const [stage, setStage] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = stageEl;
    if (!el || typeof ResizeObserver === "undefined") return;
    const m = () => setStage((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    const ro = new ResizeObserver(m);
    ro.observe(el);
    m();
    return () => ro.disconnect();
  }, [stageEl]);
  const lay = useMemo(() => (tree && stage.w ? layout(tree, stage.w, stage.h, SPLIT_TITLE, SPLIT_BAR) : null), [tree, stage, SPLIT_TITLE]);
  /** Where a pane's content sits in the Main area (under its title bar), or null when it's folded or not on screen. */
  const paneBox = (id: string): CSSProperties | null => {
    const p = lay?.panes.find((q) => q.id === id);
    if (!p || p.folded) return null;
    // The stage starts under the strip (--cap-h): read from CSS, not measured, so a strip that changes height can't leave the panes behind.
    return { position: "absolute", left: p.x, top: `calc(var(--cap-h) + ${p.y + SPLIT_TITLE}px)`, width: p.w, height: Math.max(0, p.h - SPLIT_TITLE) };
  };
  const chatPlace = tree && sessionId && splitIds.includes(sessionId) ? paneBox(sessionId) : null;
  const focusLeaf = tree ? (paneId && splitIds.includes(paneId) ? paneId : sessionId && splitIds.includes(sessionId) ? sessionId : null) : null;
  // Which pane each split tab had last, so coming back to the tab comes back to it (this window's own).
  const splitFocus = useRef<Record<string, string>>({});
  useEffect(() => { if (openTabId && focusLeaf) splitFocus.current[openTabId] = focusLeaf; }, [openTabId, focusLeaf]);
  // A tab dragged down off the strip: where it would land, drawn live.
  const [tabDrop, setTabDrop] = useState<Rect | null>(null);

  // Terminal tabs (lib/termtabs): the lists of the machines they're on name each one (what runs
  // in it, where) and close a tab whose terminal is gone: one that ended while no window showed
  // it, or every one after the bridge restarted. One on screen closes itself (XtermPane).
  const termIds = useMemo(() => stripTabs.flatMap((t) => leaves(treeOf(t))).filter((id) => itemOf(id)?.kind === "term"), [stripTabs]);
  const termTabbed = useMemo(() => new Set(termIds), [termIds]);
  const termNodes = useMemo(() => termMachines(termIds), [termIds]);
  const localTermsQ = useQuery({ ...code.terminals({}), enabled: termNodes.includes("") });
  const nodeTermsQ = useQueries({ queries: termNodes.filter(Boolean).map((id) => code.nodeTerminals({ id })) });
  const termLists: Record<string, TermList | undefined> = { "": localTermsQ.data };
  termNodes.filter(Boolean).forEach((id, i) => { termLists[id] = nodeTermsQ[i]?.data; });
  const termMissing = useRef(new Map<string, number>());
  const termCheck = useRef<() => void>(() => {});
  termCheck.current = () => {
    const { gone, missing } = goneTerms(termIds, termLists, termMissing.current, Date.now());
    termMissing.current = missing;
    for (const id of gone) endTermTab(id);
  };
  const termSig = JSON.stringify([termIds, Object.entries(termLists).map(([k, l]) => [k, l?.v, l?.terminals.map((t) => t.id)])]);
  useEffect(() => {
    termCheck.current();
    if (!termIds.length) return;
    const iv = setInterval(() => termCheck.current(), 5000);
    return () => clearInterval(iv);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- termSig is what they read
  }, [termSig]);

  useEffect(() => {
    setPaneMounted((m) => {
      const kept = m.filter((id) => hostOf(stripTabs, id));
      // Every item in the split on screen is mounted, as is the item tab you're on.
      const want = [...splitIds.filter(isItem), ...(paneId ? [paneId] : [])].filter((id) => !kept.includes(id));
      const next = want.length ? [...kept, ...new Set(want)].slice(-Math.max(12, splitIds.length)) : kept;
      return next.length === m.length && next.every((x, i) => x === m[i]) ? m : next;
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- splitIds follows the tree
  }, [paneId, stripTabs, tree]);

  /** Open an item (a file, a document, a commit, a board, a view, a picture) in a tab of
   *  its own, after the tab on screen, and show it. `label` is what its tab says, kept by
   *  this browser (an id holds what finds the item, not what it's called). */
  function nameItem(id: string, name: string | undefined) {
    if (!name) return;
    try { localStorage.setItem("hud-doc-tab-names", JSON.stringify({ ...JSON.parse(localStorage.getItem("hud-doc-tab-names") || "{}"), [id]: name })); } catch { /* private mode */ }
  }
  function openItem(item: Item, jump?: { line?: number; mode?: "changes" }, label?: string) {
    const id = itemId(item);
    nameItem(id, label || (item.kind === "doc" ? item.name : undefined));
    const host = openTabId;
    if (hostOf(tabsNow().tabs, id)) bringForward(id);
    // A file (FILES, CHANGES, a path in the chat) opens in the tab on screen's files pane: a
    // split on the right the first time, a tab of that pane after. A terminal (Ctrl+`,
    // TERMINALS) the same way in the terminals pane, along the bottom (lib/splits openDocked).
    // A design board joins the files pane too, as a tab beside the files (its header's Focus
    // gives it the whole window: the design view), and so does a sub-agent's run.
    else if ((item.kind === "file" || item.kind === "inspect" || item.kind === "term" || item.kind === "design" || item.kind === "agent") && host)
      changeTabs((t) => setTree(t, host, (n) => openDocked(n, id, item.kind === "term" ? "terminals" : "files")));
    else changeTabs((t) => openShown(t, id, true, openTabId));
    if (jump?.line || jump?.mode) setPaneJumps((j) => ({ ...j, [id]: { ...jump, n: (j[id]?.n ?? 0) + 1 } }));
    toChat();
    setPane(id);
  }
  /** Ctrl+`: a new terminal in the open chat's working tree (its worktree's branch when it has
   *  one, the way TERMINALS' NEW TERMINAL places one), on the chat's machine, as a tab of the
   *  terminals pane along the bottom of the tab on screen (openItem). No project: one in the
   *  home folder. No tab on screen: a tab of its own. */
  async function openTermBelow() {
    const key = sessionProject;
    const node = (key ? splitRemoteKey(key)?.node : null) ?? "";
    const project = projectOn(node, key, mergedProjects);
    const where = project ? { project, ...(!node && sessionBranch ? { branch: sessionBranch } : {}) } : { home: true as const };
    try {
      const t = await api.openTerminal(node, where);
      if (t.error || !t.id) { notify("error", t.error || "Couldn't open a terminal."); return; }
      openItem({ kind: "term", node, id: t.id }, undefined, t.shell || "terminal");
    } catch (e) { notify("error", `Couldn't open a terminal: ${(e as Error).message}`); }
  }
  /** Open an item as a pane of the tab on screen, on `side` of the pane `target` (the one you're in,
   *  by default). One already open elsewhere, in its own tab or a split, moves here (lib/splits
   *  placePane). With no tab on screen to split, it opens as openItem does. */
  function openItemSplit(item: Item, side: Side, target?: string, label?: string) {
    const id = itemId(item);
    const host = openTabId;
    if (!host) { openItem(item, undefined, label); return; }
    nameItem(id, label);
    changeTabs((t) => placePane(t, host, target ?? focusLeaf ?? host, id, side));
    toChat();
    setPane(id);
  }
  // A file or a commit dragged out of a sidebar, or a session or helper out of the left one
  // (lib/itemdrag): over the Main area it shows where it would land, and lands there as a pane
  // of the tab on screen, leaving wherever it was. A helper joins only its own session's tab:
  // over any other there's no preview, the ghost says where it can go, and letting go does nothing.
  const itemDropRef = useRef<(d: ItemDrag) => void>(() => {});
  itemDropRef.current = (d) => {
    if (d.phase === "end") { setTabDrop(null); dragSays(null); return; }
    const el = stageRef.current;
    const r = el?.getBoundingClientRect();
    const over = !!r && d.x >= r.left && d.x <= r.right && d.y >= r.top && d.y <= r.bottom;
    const item = d.item;
    const chat = item.kind === "chat" ? item : null;
    const may = chat && over && openTabId
      ? joinable(stripTabs, openTabId, { id: chat.id, parent: chat.parent, parentTitle: chat.parent ? briefOf(chat.parent)?.title ?? undefined : undefined })
      : { ok: true as const };
    const why = may.ok ? null : may.why;
    // Over a pane's title bar it becomes one of that pane's tabs; anywhere else in a pane, a split.
    const l = over && !why ? tabHit(d.x, d.y) : null;
    const h = over && !why && !l ? dropHit(d.x, d.y, dragId(d.item)) : null;
    if (d.phase === "move") { setTabDrop(l?.rect ?? h?.preview ?? null); dragSays(why); return; }
    setTabDrop(null);
    dragSays(null);
    if (why) return;
    if (l && openTabId) {
      const host = openTabId, id = dragId(item);
      if (item.kind !== "chat") nameItem(id, d.label);
      changeTabs((t) => placePaneTab(t, host, l.pane, id, l.index));
      showLeaf(id);
      return;
    }
    if (chat) {
      if (h && openTabId) { const host = openTabId; changeTabs((t) => placePane(t, host, h.id, chat.id, h.side)); showLeaf(chat.id); }
      else if (over && !openTabId && !chat.parent) showLeaf(chat.id);
      return;
    }
    if (item.kind === "chat") return;
    if (h) openItemSplit(item, h.side, h.id, d.label);
    else if (over && !openTabId) openItem(item, undefined, d.label);
  };
  useEffect(() => {
    const on = (e: Event) => itemDropRef.current((e as CustomEvent<ItemDrag>).detail);
    window.addEventListener(ITEM_DRAG, on);
    return () => window.removeEventListener(ITEM_DRAG, on);
  }, []);
  // Anything in the window (GIT's commit rows, a board, a chart's TAB, the picture viewer) opens a tab this way.
  const openItemRef = useRef(openItem);
  openItemRef.current = openItem;
  useEffect(() => {
    const on = (e: Event) => { const d = (e as CustomEvent<OpenItem>).detail; if (d?.item) openItemRef.current(d.item, undefined, d.label); };
    // A sub-agent (an AGENT plate's open ↗, the agents pill, a sidebar row): its run as a pane
    // beside the chat, docked the way a file opens (components/AgentRun).
    const onAgent = (e: Event) => {
      const d = (e as CustomEvent<OpenAgent>).detail;
      const session = d?.session || sessionIdRef.current;
      if (!d?.agent || !session) return;
      openItemRef.current({ kind: "agent", session, agent: d.agent }, undefined, d.label || subagentLabel(d.agent));
    };
    window.addEventListener(OPEN_ITEM, on);
    window.addEventListener(OPEN_AGENT, onAgent);
    return () => { window.removeEventListener(OPEN_ITEM, on); window.removeEventListener(OPEN_AGENT, onAgent); };
  }, []);
  // Automation tabs holding unsaved work (lib/autos): their tab shows a dot, kept current as you type.
  const autoDirty = dirtyIds(useAutoDrafts());
  /** How an item's tab looks in the strip. */
  const itemView = (id: string): ItemView | null => {
    const it = itemOf(id);
    if (!it) return null;
    if (it.kind === "file" || it.kind === "inspect") {
      const l = fileLabel(it);
      if (it.kind === "inspect") return { name: l.name, sub: l.sub, icon: <FileIcon name={l.name} size={16} />,
        hint: [it.path, l.sub, it.tree, "Read-only"].filter(Boolean).join(" · ") };
      return { name: l.name, sub: l.sub, icon: <FileIcon name={l.name} size={16} />, hint: `${it.path}${it.branch ? ` · ⎇ ${it.branch}` : ""}` };
    }
    let names: Record<string, string> = {};
    try { names = JSON.parse(localStorage.getItem("hud-doc-tab-names") || "{}"); } catch { /* private mode */ }
    const proj = (p: string) => p.replace(/\/+$/, "").split("/").pop() || p;
    if (it.kind === "commit") {
      const short = it.sha.slice(0, 8);
      return { name: names[id] || short, sub: `${short} · ${proj(it.project)}`, icon: <GitCommitHorizontal size={15} strokeWidth={1.8} />, hint: `Commit ${short}${names[id] ? ` · ${names[id]}` : ""}` };
    }
    if (it.kind === "design") return { name: names[id] || "Design board", sub: "design", icon: <Palette size={15} strokeWidth={1.8} />, hint: `Design board ${names[id] ?? it.board}` };
    if (it.kind === "view") return { name: names[id] || "View", sub: "chart · table", icon: <ChartColumn size={15} strokeWidth={1.8} />, hint: names[id] || it.id };
    if (it.kind === "term") {
      const t = termLists[it.node]?.terminals.find((x) => x.id === it.id);
      const name = t ? termTitle(t) : names[id] || "terminal";
      const on = it.node ? queryClient.getQueryData<NodesInfo>(main.nodes().queryKey)?.remotes.find((r) => r.id === it.node)?.name || "another machine" : "";
      return { name, sub: [on, shortWhere(t?.where)].filter(Boolean).join(" · ") || "terminal", icon: <SquareTerminal size={15} strokeWidth={1.8} />,
        hint: `${name}${t?.where ? ` · ${t.where}` : ""}${on ? ` · on ${on}` : ""}` };
    }
    if (it.kind === "auto") {
      // An automation's editor by its name now, or the New tab; ● while something isn't saved.
      const a = it.id === "new" ? null : queryClient.getQueryData<AutoListing>(rail.automations().queryKey)?.automations?.find((x) => x.id === it.id);
      const name = it.id === "new" ? "New automation" : a?.name || names[id] || "Automation";
      return { name: `${autoDirty.has(it.id) ? "● " : ""}${name}`, sub: "automation", icon: <Timer size={15} strokeWidth={1.8} />,
        hint: `${name}${autoDirty.has(it.id) ? " · not saved yet" : ""}` };
    }
    if (it.kind === "council") {
      // GIT ▸ Review's Full report: the chat it reviews, by its title.
      const title = sessions.find((x) => x.id === it.session)?.title || "a chat";
      return { name: names[id] || "Review", sub: title, icon: <Scale size={15} strokeWidth={1.8} />, hint: `Review · ${title}` };
    }
    if (it.kind === "agent") {
      const name = names[id] || subagentLabel(it.agent) || "Agent";
      return { name, sub: "agent", icon: <Bot size={15} strokeWidth={1.8} />, hint: `Agent · ${name}` };
    }
    if (it.kind === "image") {
      const name = it.name || names[id] || it.src.split(/[/?=&]/).filter(Boolean).pop() || "Picture";
      return { name, sub: "picture", icon: <ImageIcon size={15} strokeWidth={1.8} />, hint: name };
    }
    const where = it.key.slice(it.key.indexOf(":") + 1);
    const name = names[id] || where.split("/").pop() || where;
    const folder = it.key.startsWith("page:") ? "wiki" : where.includes("/") ? where.slice(0, where.lastIndexOf("/")) : "docs";
    return { name, sub: folder, icon: <BookOpen size={15} strokeWidth={1.8} />, hint: `${name} · ${where}` };
  };

  /** Bring a tab forward: what opening its session from the sidebar does (the
   *  scroll it was left at, its done mark cleared, the bridge's project, its
   *  workspace in the sidebar). */
  function showTab(id: string) {
    // A split tab comes back to the pane you were in.
    const t = stripTabs.find((x) => x.session === id);
    const f = splitFocus.current[id];
    showLeaf(t?.split && f && inTree(treeOf(t), f) ? f : id);
  }
  /** Make one thing the one on screen: an item (its tab, or its pane in a split), or a chat. */
  /** A press inside a split's other chat: that chat becomes the one you're working in, so the right
   *  sidebar and every panel in it (files, git, branches, docs, the session's own) switch to its
   *  project, branch and machine, as the title bar's press does. It takes the pane's place in the
   *  Main area, so the pressed element is gone after: a press that only reads (a text selection) is
   *  left alone, a click lands first (it runs inside this same event), and a press in the composer's
   *  box hands the caret to the main composer, which is that chat's now. */
  const wantCaret = useRef(false);
  function pressInChatPane(id: string, e: { target: EventTarget }, down: boolean) {
    const t = e.target as Element;
    const typing = !!t.closest("textarea, input, [contenteditable]");
    // A press goes down first and clicks after: typing takes the focus on the way down,
    // everything else on the click, so a button there still does what it says.
    if (down !== typing) return;
    if (id === focusLeaf) return;
    if (!down && (window.getSelection()?.toString() ?? "") !== "") return;
    if (typing) wantCaret.current = true;
    showLeaf(id);
  }
  useEffect(() => {
    if (!wantCaret.current) return;
    wantCaret.current = false;
    window.dispatchEvent(new Event("ask:focus"));
  }, [sessionId]);
  /** A tab behind others in its pane (lib/splits `tabs`), brought to the front of it. */
  function bringForward(id: string) {
    const host = hostOf(tabsNow().tabs, id);
    if (!host?.split) return;
    const p = paneOf(treeOf(host), id);
    if (p && p.id !== id) changeTabs((t) => setTree(t, host.session, (n) => activateTab(n, id)));
  }
  function showLeaf(id: string) {
    bringForward(id);
    toChat();
    if (isItem(id)) { setPane(id); return; }
    setPane(null);
    // The chat the tab last showed in this window: its own, or one of its helpers'.
    const want = chatIn(tabPlaces(), id);
    if (want === sessionIdRef.current) return;
    const s = briefOf(id);
    if (want !== id) {
      openSession(want);
      if (s && s.project !== activeProject && !isReadOnly(s.origin)) selectProjectBg(s.project);
    } else if (s) selectSession(s); else openSession(id);
  }
  /** × on a tab (and a middle-click, Ctrl+W, its menu's Close). Closing the one
   *  on screen brings its right neighbour forward, else its left; closing the
   *  last shows the new-session screen in its project. */
  /** A board's feedback (DesignPane), for the open chat: into the running turn when there is
   *  one, the way the composer's SEND does. A question waiting on you is answered by it: the
   *  card goes, and the agent reads the feedback as its answer. A steer would sit behind
   *  the card until you answered it. */
  function designFeedback(text: string) {
    const ask = active?.pending.find((p) => p.kind === "question");
    const steer = () => { void queue.steer(text, []).then((ok) => { if (!ok) void send(text, [], { force: true }); }, () => void send(text, [], { force: true })); };
    if (!ask) return steer();
    const answers = (ask.questions ?? []).map((q, i) => ({ header: q.header, labels: [], notes: i === 0 ? text : undefined }));
    void respond(ask.request_id, { answers }).then((ok) => { if (ok === false) steer(); });
  }
  /** A terminal's tab or pane, its terminal ended (its shell exited, it was killed, it's gone):
   *  out of the strip as the strip is now, since two terminals in one split can end at once. */
  function endTermTab(id: string) {
    const now = tabsNow().tabs;
    const host = hostOf(now, id);
    if (!host) return;
    const rest = host.split ? leaves(removeLeaf(treeOf(host), id)) : [];
    if (!rest.length) { closeMainTab(host.session, now); return; }
    const next = afterClose(treeOf(host), id);
    changeTabs((t) => closePane(t, host.session, id));
    if (focusLeaf === id) showLeaf(next ?? rest[0]);
  }
  /** × on a pane: out of its tab (the last pane closes the tab). The pane you were in going, the next one takes over. */
  function closeLeaf(id: string) {
    const host = hostOf(stripTabs, id);
    if (!host) return;
    const rest = host.split ? leaves(removeLeaf(treeOf(host), id)) : [];
    if (!rest.length) return closeMainTab(host.session);
    // Its pane's next tab takes over there (lib/splits afterClose), else the next pane.
    const next = afterClose(treeOf(host), id);
    changeTabs((t) => closePane(t, host.session, id));
    if (focusLeaf === id) showLeaf(next ?? rest[0]);
  }
  /** A tab dragged down off the strip into the Main area: it splits the tab on screen there. */
  const dropHit = (x: number, y: number, dragged: string) => {
    const el = stageRef.current;
    if (!el || !openTabId || dragged === openTabId) return null;
    const r = el.getBoundingClientRect();
    const lone = { id: openTabId, x: 0, y: 0, w: r.width, h: r.height, folded: false, dir: null, tabs: [openTabId], dock: false };
    return hit(lay?.panes ?? [lone], x - r.left, y - r.top);
  };
  /** Over a pane's title bar in the tab on screen (a split's): the drop joins that pane's tabs. */
  const tabHit = (x: number, y: number) => (openTabId && lay ? tabLandAt(stageRef.current, x, y) : null);
  const splitDrop: SplitDrop = {
    hover: (id, x, y) => {
      const l = id !== openTabId ? tabHit(x, y) : null;
      const h = l ? null : dropHit(x, y, id);
      setTabDrop(l?.rect ?? h?.preview ?? null);
      return !!(l || h);
    },
    drop: (id, x, y) => {
      const l = id !== openTabId ? tabHit(x, y) : null;
      const h = l ? null : dropHit(x, y, id);
      setTabDrop(null);
      if (l && openTabId) { changeTabs((t) => tabInto(t, openTabId, l.pane, id, l.index)); showLeaf(id); }
      else if (h && openTabId) changeTabs((t) => splitTab(t, openTabId, h.id, id, h.side));
    },
    leave: () => setTabDrop(null),
  };
  /** What a pane's title bar says: an item as its tab would, a chat by its title and project. */
  const paneLabel = (id: string): PaneLabel => {
    const v = itemView(id);
    if (v) {
      // The pane strip only has one line. Keep parallel inspections of the same file distinct.
      const it = itemOf(id);
      const source = it?.kind === "inspect" ? it.sha || v.sub.split("/").pop() : "";
      return { name: source ? v.name + " · " + source : v.name, icon: v.icon, hint: v.hint };
    }
    const b = briefOf(id);
    return { name: b?.title || "untitled session", icon: b ? <ProjectTile project={b.project} /> : null, hint: b ? `${b.title} · ${b.project}` : id };
  };
  function closeMainTab(id: string, tabs: Tab[] = stripTabs) {
    closeMainTabs((t) => closeTab(t, id), tabs);
  }
  /** A close of one tab or many (the tab menu's Close others, Close to the
   *  right, Close all tabs: lib/maintabs, which keep pinned tabs). Each tab that
   *  goes is noted on this window's closed list, right to left, so Ctrl+Shift+T
   *  brings them back left to right, each at its old index. When the open tab
   *  goes, the nearest survivor to its right comes forward, else the last one,
   *  else the new-session screen in its project. */
  function closeMainTabs(op: TabOp, tabs: Tab[] = stripTabs) {
    const rest = op(tabs);
    const gone = tabs.filter((t) => !hasTab(rest, t.session)).map((t) => t.session);
    if (!gone.length) return;
    let closed = closedTabs(), cur = tabs, places = tabPlaces();
    for (const id of [...gone].reverse()) {
      closed = noteClosed(closed, cur, id);     // for Ctrl+Shift+T, this window's own
      cur = closeTab(cur, id);
      places = dropPlace(places, id);           // a closed tab forgets its helper and board
    }
    setClosedTabs(closed);
    changeTabs(op);
    setTabPlaces(places);
    const onScreen = openTabId;
    if (!onScreen || !gone.includes(onScreen)) return;
    const next = forward(tabs, onScreen, rest);
    if (paneId) {
      // An item on screen: the next tab comes forward, else the chat under it.
      setPane(null);
      if (next) showTab(next);
      return;
    }
    shownTab.current = next;
    if (next) showTab(next);
    else openBlank(briefOf(tabFor!)?.project ?? undefined);
  }
  /** + and Ctrl+N: a new session in the open tab's project, in a tab of its own after this one. */
  function newTabSession() {
    const p = (selected?.parent_session && !selected.project ? null : selected?.project) ?? activeProject;
    if (p) void newSession(p);
  }
  /** Ctrl+Shift+T: this window's newest closed tab back in its old place, with
   *  its pin; one whose session has since left (archived, finished, deleted) is skipped. */
  function reopenMainTab() {
    const { tab, closed } = reopen(stripTabs, closedTabs(), (id) => {
      if (isItem(id)) return true;
      const b = briefOf(id);
      return !!b && !b.archived && !b.lifecycle && !b.parent_session;
    });
    setClosedTabs(closed);
    if (!tab) return;
    changeTabs((t) => putBack(t, tab));
    showTab(tab.session);
  }

  /** The Composer of a chat in a split pane that isn't the one you're in (ChatPane): the main
   *  one's, for that pane's session. It sends through the same send() with that session and its
   *  own picks (force: a relevance hold would show its card in the main chat, not here), and
   *  leaves out what belongs to the chat you work in: the ask dock, held cards, flows, file drops. */
  function paneComposer(c: PaneChat, b: SessionBrief | undefined) {
    const pick = agentPickers(b?.agent, b?.account, acp, b?.model);
    const say = (t: string, i: string[]) => void send(t, i, { sessionId: c.id, picks: c.picks, force: true }).then(c.kick);
    return (
      <Composer secondary onLateWords={lateWords} sessionId={c.id} running={c.running} disabled={false}
        model={c.picks.model as ModelId} models={composerModels} usage={spentUsage} meter={agentMeter} effort={c.picks.effort as EffortLevel | ""}
        perm={c.picks.perm} accounts={accounts} agentPick={pick} profile={b?.profile_id ?? ""} overrides={b?.overrides}
        onModel={(m) => c.pick("model", m)} onEffort={(e) => c.pick("effort", e)} onPerm={(p) => c.pick("permission_mode", p)}
        ponytail={ponytail} onPonytail={setPonytail} showPonytail={false}
        draft={drafts[c.id] ?? ""} onDraft={(t) => setDrafts((d) => (t ? { ...d, [c.id]: t } : omit(d, c.id)))}
        images={trays[c.id] || NO_FILES} onImages={setTray}
        contextTokens={b?.ctx_tokens ?? undefined} contextWindow={b?.ctx_window}
        onSend={(t, i) => say(t, i)}
        onSteer={(t, i) => void c.queue.steer(t, i).then((ok) => { if (!ok) say(t, i); })}
        onStop={() => { if (c.activeId) void api.interrupt(c.activeId).then(c.kick, () => {}); }}
        onCompact={(instr) => say(instr ? `/compact ${instr}` : "/compact", [])}
        queued={c.queue.queued}
        paused={c.queue.paused} onTogglePause={c.queue.togglePause} onCancelQueued={(id) => c.queue.remove(id)}
        queueEdit={c.queue.editing} queueReady={c.queue.ready}
        // No PROFILE chip in a pane (profiles left out): switching provider is a dialog of the main chat's.
        onProfile={() => {}}
        project={b?.project} onAccounts={loadAccounts} helper={!!b?.parent_session}
        placeholder={b?.parent_session ? `message ${b.title || "this helper"}…` : `message ${b?.title || "this chat"}…`} />
    );
  }

  // The native app mirrors the page title into the window's (and so ⌘-Tab and
  // Mission Control, the taskbar and Alt-Tab): the open session when SESSION IN
  // THE TITLE is on, else the app's name. A browser tab keeps index.html's title.
  const mac = useMacSettings();
  useEffect(() => {
    if (!isNativeApp()) return;
    const open = mac?.titleFollowsSession ? sessions.find((x) => x.id === sessionId)?.title : "";
    document.title = open || "mystical//assistant";
  }, [mac?.titleFollowsSession, sessionId, sessions]);

  // Mystical.app draws no title of its own: the HUD's top row is the title bar
  // (DashboardWindow sets --mac-titlebar to the bar's height), so a press on the
  // row's bare surface — a cap or the chat header, not a control and not the
  // transcript — drags the window, the way the bar's gaps would.
  useEffect(() => {
    if (!isMacApp()) return;
    const bar = parseInt(getComputedStyle(document.documentElement).getPropertyValue("--mac-titlebar")) || 0;
    const down = (e: MouseEvent) => {
      if (e.button !== 0 || e.clientY > bar) return;
      if ((e.target as Element).closest("button,a,input,textarea,select,[role=button],[role=tab],[contenteditable],.mscroll")) return;
      macDrag();
    };
    window.addEventListener("mousedown", down);
    return () => window.removeEventListener("mousedown", down);
  }, []);

  // The installed PWA with its title bar hidden: the caps take over (lib/wco.ts).
  useEffect(() => watchWco(), []);

  // The Linux window (linux/window.py) has no title bar and WebKitGTK no
  // app-region, so the caps' bare surface (.wco-bar, not a control or a
  // popover) asks the window to drag, and a double-click maximizes — what a
  // title bar does.
  useEffect(() => {
    if (!isLinuxApp()) return;
    const bare = (e: MouseEvent) => {
      const t = e.target as Element;
      return e.button === 0 && !!t.closest?.(".wco-bar")
        && !t.closest("button,a,input,textarea,select,label,[role=button],[contenteditable],[tabindex],.wspop,.mscroll");
    };
    const down = (e: MouseEvent) => { if (bare(e) && e.detail === 1) linuxWindow("drag"); };
    const dbl = (e: MouseEvent) => { if (bare(e)) linuxWindow("maximize"); };
    window.addEventListener("mousedown", down);
    window.addEventListener("dblclick", dbl);
    return () => { window.removeEventListener("mousedown", down); window.removeEventListener("dblclick", dbl); };
  }, []);

  // --- polls (lib/queries: one request per answer, paused while hidden) ---
  const stateQ = useQuery(main.state());
  useEffect(() => {
    if (stateQ.data) setState(stateQ.data);
    if (stateQ.status === "success") markBoot("bridge", "ok", "LINKED");
    else if (stateQ.status === "error") markBoot("bridge", "fail", "OFFLINE");
  }, [stateQ.data, stateQ.status, markBoot]);

  useEffect(() => {
    try { localStorage.setItem(MANAGE_KEY, JSON.stringify({ hidden: hiddenProjects })); }
    catch { /* ignore */ }
  }, [hiddenProjects]);
  // ✕ REMOVE is gone (SETTINGS ▸ Projects): what this browser removed is hidden
  // instead, by the bridge, once. The write above already dropped the old list.
  useEffect(() => { if (legacyRemoved.length) setHidden(legacyRemoved, true); }, [legacyRemoved]);

  // Disk discovery polls like the session list, so a repo cloned or created
  // after load appears on its own — no rescan button, no reload.
  const marksMoved = useRef(false);
  const projectsQ = useQuery(main.projects());
  const refreshProjects = useCallback(() => reread(main.projects().queryKey), []);
  useEffect(() => {
    const p = projectsQ.data;
    if (projectsQ.status === "error") { markBoot("projects", "fail", "NO SCAN"); return; } /* old backend without discovery — panel stays session-derived */
    if (!p) return;
    {
      setDiscovered(p.projects ?? []);
      // The bridge is the source of truth for HIDE; an older backend omits the
      // field, in which case the cached localStorage set stands.
      if (p.hidden) setHiddenProjects(Object.fromEntries(p.hidden.map((rel) => [rel, true])));
      setProjectNames(p.names ?? {}, p.projects ?? []);
      setSelfProject(p.self);
      setProjectMarks(p.marks);
      // First listing from a bridge with marks: the colours this browser
      // picked before marks existed move onto the bridge, once.
      if (p.marks && !marksMoved.current) {
        marksMoved.current = true;
        const legacy = legacyTints(p.projects ?? []);
        void Promise.all(Object.entries(legacy).map(([rel, color]) => {
          const own = projectMark(rel)?.repo;   // the repo's own icon it wears: kept, in that colour
          return api.setProjectSettings({ project: rel }, { mark: own ? { kind: "logo", repo: own, color } : { kind: "letters", color } })
            .then((r) => { if (r.mark !== undefined) putProjectMark(rel, r.mark); });
        }))
          .then(forgetLegacyTints)
          .catch(() => { /* they stand as overrides; the next load tries again */ });
      }
      setProjectRemotes(p.remotes ?? {});
      markBoot("projects", "ok", bootCount((p.projects ?? []).length, "REPO"));
    }
  }, [projectsQ.data, projectsQ.status, markBoot]);

  // Nodes (lib/nodes): the machines this one paired with, and every project each has, merged
  // with this machine's own into one row per project.
  const nodesInfo = useQuery(main.nodes()).data;
  const pairedNodes = nodesInfo?.remotes ?? [];
  const nodeProjectsQ = useQuery({ ...main.nodeProjects(), enabled: pairedNodes.length > 0 });
  const mergedProjects = useMemo(
    () => (pairedNodes.length ? mergeProjects(projectsQ.data, nodeProjectsQ.data?.nodes) : []),
    [pairedNodes.length, projectsQ.data, nodeProjectsQ.data],
  );
  // A project only a node has lists as "name · that node".
  const remoteOnly = useMemo(() => new Map(mergedProjects.filter((p) => p.key.startsWith("@")).map((p) => {
    const at = splitRemoteKey(p.key)?.node ?? "";
    return [p.key, `${p.name} · ${pairedNodes.find((r) => r.id === at)?.name ?? "node"}`] as const;
  })), [mergedProjects, pairedNodes]);
  const nodeName = (id?: string | null) => (id ? pairedNodes.find((r) => r.id === id)?.name : undefined);
  // A turn that ran on another machine says which (lib/agents runtimeBadge).
  useEffect(() => { if (nodesInfo) setMachineNames([nodesInfo.self, ...nodesInfo.remotes]); }, [nodesInfo]);
  // The merged row a project key stands for: its own, or the row a node's "@<node>/<path>"
  // key merged into (the sidebar on a node lists that node's keys, lib/nodescope).
  const rowOf = (key: string) => mergedProjects.find((p) => p.key === key) ?? (() => {
    const r = splitRemoteKey(key);
    return r ? mergedProjects.find((p) => holds(p, r.node, r.rel)) : undefined;
  })();
  // Every node's project names and marks, under this machine's keys for them (lib/surfaces):
  // a project only a node has reads the way that node names it, with its logo.
  useEffect(() => {
    const names: Record<string, string> = {};
    const marks: Record<string, ProjectMark> = {};
    for (const [id, n] of Object.entries(nodeProjectsQ.data?.nodes ?? {})) {
      names[`@${id}`] = n.name;   // its projects root
      for (const [rel, name] of Object.entries(n.names ?? {})) names[remoteKey(id, rel)] = name;
      for (const [rel, m] of Object.entries(n.marks ?? {})) marks[remoteKey(id, rel)] = m.logo ? { ...m, logo: `@${id}:${m.logo}` } : m;
    }
    setRemoteProjects(names, marks);
  }, [nodeProjectsQ.data]);

  // The sidebar's machine (the row above the cap, lib/nodescope): ALL, this one, or a node.
  const scope = useNodeScope(nodesInfo ? pairedNodes.map((r) => r.id) : null);
  const onNode = scopeNode(scope);
  const nodeInfo = onNode ? nodeProjectsQ.data?.nodes?.[onNode] : undefined;
  // Where a node's project merged on ALL: this machine's key for it, else the first node's.
  const mergedKey = useCallback((node: string, rel: string) => mergedProjects.find((p) => holds(p, node, rel))?.key ?? null, [mergedProjects]);

  const sessionsQ = useQuery(main.sessions());
  useEffect(() => {
    const list = sessionsQ.data?.sessions;
    if (sessionsQ.status === "pending") return;
    setBooted(true);
    if (!list) { markBoot("sessions", "fail", "UNREADABLE"); return; }
    // A poll already in flight when a session is created comes back without
    // it and would drop the chat you just opened (startIn/newSession add it
    // optimistically) out of the lists — keep the open one until a poll
    // carries it.
    const old = sessionsQ.data?.old_tasks ?? [];
    setOldTasks(old);
    setSessions((prev) => {
      const sid = sessionIdRef.current;
      const open = sid && !list.some((s) => s.id === sid)
        ? old.find((s) => s.id === sid) ?? prev.find((s) => s.id === sid) : undefined;
      return open ? [open, ...list] : list;
    });
    markBoot("sessions", "ok", bootCount(list.length, "CHAT"));
  }, [sessionsQ.data, sessionsQ.status, markBoot]);
  // The open tab's session finished somewhere else (another window, Telegram, an
  // agent): the bridge drops its tab, and this window brings the neighbour
  // forward the way a close does (right, else left, else the new-session
  // screen), from the strip the tab was last seen in. A tab another window
  // closed by hand leaves its live session on screen, loose.
  const heldTab = useRef<{ id: string; tabs: Tab[] } | null>(null);
  useEffect(() => {
    const tabs = mainTabs.strip.tabs;
    if (!tabFor) { heldTab.current = null; return; }
    if (hasTab(tabs, tabFor)) { heldTab.current = { id: tabFor, tabs }; return; }
    const held = heldTab.current;
    if (held?.id !== tabFor) return;
    const list = sessionsQ.data?.sessions;
    // Still live: closed by hand, or the list hasn't caught up yet (its next poll runs this again).
    if (!list || isLive(list.find((x) => x.id === tabFor))) return;
    heldTab.current = null;
    const next = forward(held.tabs, tabFor, tabs);
    shownTab.current = next;
    if (next) showTab(next);
    else openBlank(briefOf(tabFor)?.project ?? undefined);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- showTab, openBlank and briefOf read this render
  }, [mainTabs.strip, sessionsQ.data, tabFor]);
  /** Read the list again now (after a change), and answer with it. */
  const loadSessions = useCallback(async () => {
    await reread(main.sessions().queryKey);
    return queryClient.getQueryData(main.sessions().queryKey)?.sessions ?? [];
  }, []);

  const projectRel = state?.project?.rel ?? null;
  // Opening the chat you had open, once the first list has answered (or failed).
  const listed = sessionsQ.status !== "pending";
  const askedAtLoad = useRef(place.kind === "session" ? place.id : null);
  useEffect(() => {
    // #/ lands on a tab: wait for the strip's first answer too (or its failure, an older bridge).
    if (!listed || !mainTabs.settled) return;
    const ss = queryClient.getQueryData(main.sessions().queryKey)?.sessions ?? [];
    {
      if (!sessionId) {
        if (skipRestore.current) { skipRestore.current = false; return; }
        // Back to the chat you had open, wherever it lives; one that's gone
        // falls through to the newest here, as before. Opening it is all this
        // takes — every panel reads the *session's* repo, and a run carries it
        // in the request — so a page load leaves the bridge's own selection
        // (which Telegram shares) alone.
        // A URL that names a session (a reload, Rivendell's dashboardUrl, a
        // notification) wins over the one you had open.
        // #/s/<id> (an old ?s= link arrives as one, router.tsx) — used once: a
        // session closing later falls through to the rest, as before.
        const asked = askedAtLoad.current;
        // Kept while the list is empty (a failed first answer): the next run still opens it.
        if (ss.length) askedAtLoad.current = null;
        // Else the strip's (lib/maintabs landing): the last tab this browser
        // showed, else the first tab, else the new-session screen. A strip the
        // bridge never saved (version 0, empty: the first load after tabs
        // came) takes the chat you had open, as before, and it gets the first tab.
        const strip = tabsNow();
        // An old task chat (oldTasks) reopens too, though no list has it.
        const known = [...ss, ...(queryClient.getQueryData(main.sessions().queryKey)?.old_tasks ?? [])];
        const live = prune(strip.tabs, (id) => known.some((s) => s.id === id && !s.archived && !s.lifecycle));
        const lands = strip.version === 0 && !strip.tabs.length ? lastOpen() : landing(live, lastOpen());
        const was = known.find((s) => s.id === asked) ?? known.find((s) => s.id === lands);
        // Reopening what you had open keeps the workspace you picked last; a
        // URL that names a session brings that session's workspace.
        if (was) {
          openSession(was.id, false, false);
          if (asked && was.id === asked) revealWorkspace(was);
        }
        // A helper is in no list, so a link naming one (a notification) asks for it.
        if (asked && was?.id !== asked) {
          multi.brief(asked).then((r) => { if (r.session.parent_session) openSession(asked, false, false); }, () => {});
        }
        // Nothing to reopen (or the list never landed) — say so, or the intro
        // would wait on a transcript fetch that is never going to happen.
        else markBoot("chat", "ok", "NONE");
        if (!was) markStartup("first turn painted");   // no chat to open: none is coming
      }
    }
  // The list's own answers don't re-run it: only the first, a session closing, or the project moving.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listed, mainTabs.settled, projectRel, sessionId, markBoot]);

  // The open session is the URL: opening one adds a history entry. One that
  // follows no session (the load, the fresh screen, an archived chat's successor)
  // replaces it, so back never lands on a session that isn't there. Under
  // SETTINGS the URL stays SETTINGS; closing it names the session.
  const prevSid = useRef<string | null>(null);
  useEffect(() => {
    const was = prevSid.current;
    prevSid.current = sessionId;
    if (!sessionId) return;
    const now = placeNow();
    if (now.kind === "settings" || (now.kind === "session" && now.id === sessionId)) return;
    go({ kind: "session", id: sessionId }, was === null || now.kind === "home");
  // eslint-disable-next-line react-hooks/exhaustive-deps -- go and placeNow read the router
  }, [sessionId]);
  // And back: back, forward or an edited URL opens the session it names. The
  // load's own URL is the restore effect's (it waits for the list).
  const lastPath = useRef(path);
  useEffect(() => {
    if (path === lastPath.current) return;
    lastPath.current = path;
    if (place.kind !== "settings") settingsOver.current = undefined;
    if (place.kind !== "session" || place.id === sessionIdRef.current) return;
    const s = sessions.find((x) => x.id === place.id);
    if (s) selectSession(s); else openSession(place.id);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new path opens anything
  }, [path]);

  // The rail's tab is the URL's `rail`, kept by replacing: moving between tabs
  // adds no history. An entry back or forward lands on gets today's tab written
  // over its old one, rather than the tab moving under you.
  useEffect(() => {
    setExtras(router, { rail: settings.rightTab }, true);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- router is stable
  }, [settings.rightTab, search]);

  // The project window is the URL's `analyze`, or `edit` on the file its editor
  // has open (onFile, below). Opening pushes an entry, so back closes it; closing
  // steps back off it. Only a change acts: on the load, the URL opens it (below).
  const analyzeWas = useRef({ project: analyzeProject, file: analyzeFile });
  useEffect(() => {
    const was = analyzeWas.current;
    analyzeWas.current = { project: analyzeProject, file: analyzeFile };
    if (was.project === analyzeProject && was.file === analyzeFile) return;
    const p = extrasNow(router).popup;
    const shown = p?.kind === "analyze" || p?.kind === "edit";
    if (!analyzeProject) { if (shown) closePopup(router); return; }
    const want = analyzeFile ? { kind: "edit" as const, project: analyzeProject, path: analyzeFile.path }
      : { kind: "analyze" as const, project: analyzeProject };
    if (shown) setExtras(router, { popup: want }, true); else openPopup(router, want);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- router is stable
  }, [analyzeProject, analyzeFile]);
  // And back: a reload or forward opens it on the URL's file, back closes it.
  // shortcut: a reload opens the file in the checked-out branch, not a worktree's
  // the FILES deep-link named; carry the branch in `edit` if that bites.
  useEffect(() => {
    const p = extrasNow(router).popup;
    if ((p?.kind === "analyze" || p?.kind === "edit") && !analyzeProject) {
      openAnalyze(p.project, p.kind === "edit" ? { path: p.path } : undefined);
    } else if (p?.kind !== "analyze" && p?.kind !== "edit" && analyzeProject) setAnalyzeProject(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new URL opens or closes it
  }, [search]);

  // The other half: the chat on screen is the one to come back to next time.
  useEffect(() => {
    // A helper isn't in the list a reload reopens from: its chat is what comes back.
    if (sessionId) rememberOpen(selected?.parent_session ?? sessionId);
  }, [sessionId, selected?.parent_session]);

  // The open session's transcript (lib/queries main.session): read on open, then every 1.5 s
  // while the session is producing output, paused while the page is hidden. Its cursor rides in
  // meta.extra and each delta merges once, in order, in meta.take (mergeDelta dedups by seq, so a
  // read that lands twice is harmless). A turn starting or ending reads at once (the effect
  // below), which also catches the final delta the moment a turn completes.
  const firstAsk = useRef(false);
  const askedRows = useRef<Rows | null>(null);
  const liveRead = main.session({ id: sessionId ?? "" });
  const liveQ = useQuery({
    ...liveRead, enabled: !!sessionId, staleTime: 0, gcTime: 0,
    // A Butler's idle chat still gets cards: a task that waited starts, a queued message goes out
    // (bridge/butler_activity.py). At ChatPane's idle pace.
    refetchInterval: running || openWorking ? liveRead.refetchInterval : selected?.butler ? 6000 : false,
    meta: {
      extra: () => {
        firstAsk.current = seqRef.current === 0;
        askedRows.current = rowsRef.current;
        // Going back to where you were reading: the first page reaches it.
        const to = restoreTo.current;
        return { cursor: seqRef.current, ...leanAsk(askedRows.current),
                 ...(firstAsk.current ? { tail: TAIL_TURNS, upto: to && to !== "bottom" ? to.turn : undefined } : {}) };
      },
      take: (got: Transcript) => {
        if (sessionIdRef.current !== sessionId) return;   // an answer for the session just left
        const { t, rows } = settle(got, askedRows.current);
        rowsRef.current = rows;
        const first = firstAsk.current;
        const held = staleTurns.current;
        staleTurns.current = false;
        setTurns((prev) => mergeDelta(held ? [] : prev, t));
        // A pinned card's reply may have come from a phone or another node.
        if (!first && sessionId && t.events.some((e) => e.type === "question_answered"))
          void reread(main.messagePins({ session: sessionId }).queryKey);
        setBoot(t.boot ?? null);
        setSavers((p) => (p.join() === (t.savers ?? []).join() ? p : t.savers ?? []));
        seqRef.current = t.next_cursor;
        // Every first fetch resets `older` — including to the zero state when
        // the server doesn't speak tail — because openSession left the previous
        // session's values in place to keep the held frame's cut stable.
        if (first)
          putOlder(t.has_older !== undefined
            ? { has: !!t.has_older, seq: t.oldest_seq ?? null, from: t.tail_from ?? null, loading: false }
            : { has: false, seq: null, from: null, loading: false });
        markBoot("chat", "ok", bootCount(t.turns.length, "TURN"));
        markStartup("first turn painted");
        setLoadingSession(false);
      },
    },
  });
  refetchTurns.current = async () => { await queryClient.refetchQueries({ queryKey: liveRead.queryKey, exact: true }); };
  useEffect(() => {
    if (sessionId) void reread(liveRead.queryKey);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the key is the session's
  }, [sessionId, running, openWorking]);
  useEffect(() => {
    if (!liveQ.errorUpdatedAt) return;
    // Never landed: drop the previous session's turns rather than pass them
    // off as this one's.
    if (staleTurns.current) {
      staleTurns.current = false;
      setTurns([]);
      putOlder({ has: false, seq: null, from: null, loading: false });
    }
    markBoot("chat", "fail", "NO TRANSCRIPT");
    markStartup("first turn painted");
    setLoadingSession(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once per failed read
  }, [liveQ.errorUpdatedAt]);

  // What's on screen, for coming back to it at once (lib/chatcache): not while it's
  // still the session left's (staleTurns) or the open one hasn't landed.
  useEffect(() => {
    if (!sessionId || staleTurns.current || loadingSession) return;
    keepChat(sessionId, { turns: rawTurns, cursor: seqRef.current, older: olderRef.current, rows: rowsRef.current, boot, savers });
  }, [sessionId, rawTurns, older, boot, savers, loadingSession]);

  // Fetch the page of turns before the oldest loaded one and prepend it.
  // mergeDelta does the prepending for free: older turns already exist in the
  // full turns list (empty), their events just fill in, and turn order comes
  // from store seq. seqRef is untouched on purpose — this response's
  // next_cursor is the live head, not a forward delta marker.
  const loadOlder = useCallback(async (tail = TAIL_TURNS, upto?: string) => {
    const o = olderRef.current;
    // staleTurns: mid-swap `older` still describes the session being left —
    // paging with its seq against the new session id would merge nonsense.
    if (!sessionId || staleTurns.current || !o.has || o.loading || o.seq == null) return;
    putOlder({ ...o, loading: true });
    try {
      const asked = rowsRef.current;
      const { t } = settle(await api.transcript(sessionId, 0, { tail, before: o.seq, upto, ...leanAsk(asked) }), asked);
      if (sessionIdRef.current !== sessionId) return;   // switched away mid-flight
      setTurns((prev) => mergeDelta(prev, t));
      putOlder({ has: !!t.has_older, seq: t.oldest_seq ?? o.seq,
                 from: t.tail_from ?? null, loading: false });
    } catch {
      if (sessionIdRef.current === sessionId) putOlder({ ...olderRef.current, loading: false });
    }
  }, [sessionId]);

  // What a lean read leaves for after the first paint: the outlines of the turns whose events
  // aren't here, for the TURNS tab. Once per open; a chat back from lib/chatcache has them.
  const lacksSums = !loadingSession && !!rowsRef.current && rawTurns.some((t) => !t.sum && !t.events.length && t.status !== "running");
  useEffect(() => {
    if (!sessionId || !lacksSums) return;
    let live = true;
    api.chatOutline(sessionId).then((r) => { if (live && r.sums) setTurns((prev) => withSums(prev, r.sums!)); })
      .catch(() => { /* the tab's rows go without an answer line until the next open */ });
    return () => { live = false; };
  }, [sessionId, lacksSums]);
  // The whole words of a check-in's prompt (StoreTurn.prompt_cut), read when you reach for one:
  // copy, send again, or the TURNS search.
  const promptsAsk = useRef<{ id: string; got: Promise<Record<string, string>> } | null>(null);
  const wholePrompts = useCallback((): Promise<Record<string, string>> => {
    if (!sessionId) return Promise.resolve({});
    if (!turnsRef.current.some((t) => t.prompt_cut)) return Promise.resolve(Object.fromEntries(turnsRef.current.map((t) => [t.id, t.prompt])));
    if (promptsAsk.current?.id === sessionId) return promptsAsk.current.got;
    const got = api.chatPrompts(sessionId).then((r) => {
      const all = r.prompts ?? {};
      if (sessionIdRef.current !== sessionId) return {};   // you moved on: nothing may land in another chat
      setTurns((prev) => withPrompts(prev, all));
      return all;
    });
    const ask = { id: sessionId, got };
    promptsAsk.current = ask;
    const over = () => { if (promptsAsk.current === ask) promptsAsk.current = null; };
    got.then(over, () => { over(); notify("error", "Couldn’t read that prompt. Try again."); });
    return got;
  }, [sessionId]);

  const endRestore = useCallback(() => {
    restoreTo.current = null;
    window.clearTimeout(restoreT.current);
    restoreT.current = 0;
    window.clearTimeout(pageT.current);
    pageT.current = 0;
  }, []);

  // Checkpoint navigation into the virtualized transcript. A jump to a turn
  // hidden behind the tail cut loads older pages until its row exists, then
  // scrolls to it — so the checkpoint list keeps covering the whole session
  // even though only its tail is loaded.
  const transcriptNav = useRef<TranscriptNav | null>(null);
  const jumpTo = useCallback(async (turnId: string, key?: string, find?: Find) => {
    const version = ++jumpVersion.current;
    const session = sessionIdRef.current;
    endRestore();
    if (find) findHold.current = true; else dropFind();
    dropPill(goneT.current);   // the last match's, not this one's
    const gone = () => { goneT.current = notify("error", "Couldn’t show that match.", undefined, {
      sub: "It’s in a part of the chat that isn’t drawn as text, or it’s no longer there." }); };
    const sub = key ? ckId(turnId, key) : undefined;
    // A page just merged reaches the nav a render or two later, so a pass that
    // misses waits a frame and tries again instead of giving up — and pages
    // again only while the turn is still behind the render cut: paging in that
    // gap prepended more turns under the jump and landed it a turn short.
    // A hit can be newer than the turns this window kept (lib/chatcache), so it waits out a read.
    for (let idle = 0; idle < (find ? 150 : 30);) {
      if (version !== jumpVersion.current || session !== sessionIdRef.current) return;
      if (find && !findHold.current) return;   // you took the scroll while it was paging
      // Prepending a page while parked at the bottom can re-arm follow.
      // Disarm on each attempt, especially the one that actually scrolls:
      // the resize observer runs after it and would snap back to the end.
      stickRef.current = false;
      setAtBottom(false);
      const ids = turnsRef.current.map((t) => t.id);
      const { from, has, loading, seq } = olderRef.current;
      const dest = ids.indexOf(turnId);
      // The turn can be drawn before the page with the event in it is here.
      const cut = find?.seq != null && dest >= 0 && has && seq != null && find.seq < seq
        && !turnsRef.current[dest].events.some((e) => (e as TimedEvent).seq === find.seq);
      if (!cut && (find ? transcriptNav.current?.find(find, () => { stickRef.current = false; }, gone)
        : transcriptNav.current?.jumpToTurn(turnId, sub))) return;
      const distance = Math.max(from && dest >= 0 ? ids.indexOf(from) - dest : 0, cut ? 1 : 0);
      if (distance > 0 && has && !staleTurns.current) {
        // A pin can be hundreds of turns back. Batch the walk, limiting the
        // response size, and stop if a failed page didn't move the cursor.
        if (!loading) {
          await loadOlder(Math.min(30, Math.max(TAIL_TURNS, distance)));
          if (version !== jumpVersion.current || session !== sessionIdRef.current) return;
          if (olderRef.current.has && olderRef.current.seq === seq) {
            notify("error", "Couldn’t load older messages. Try again.");
            return;
          }
        }
      } else idle++;
      await new Promise((r) => requestAnimationFrame(() => r(null)));
    }
    if (find) gone();
  }, [endRestore, loadOlder, dropFind]);

  // The words picked in the sidebar's search, once the chat they're in is the one on screen
  // (openHit). A place that changed some other way since drops them.
  useEffect(() => {
    const h = hitAsk.current;
    if (!h) return;
    if (h.session !== sessionId) { hitAsk.current = null; return; }
    if (staleTurns.current || loadingSession) return;
    hitAsk.current = null;
    // A linked passage names its place; only a search has words to light.
    if (h.q) void jumpTo(h.turn, undefined, setFind(h));
    else void jumpTo(h.turn, requestReveal(h.turn, h.seq));
  }, [hitTick, sessionId, turns, loadingSession, jumpTo]);

  // ⌥↑ / ⌥↓: the previous / next of your turns, the SESSION tab open or not. A
  // turn you're halfway down takes you back to its own start first. Not inside
  // a text field, where the same keys move the caret a paragraph — but from the
  // message box while it's empty (lib/shortcuts typing), where the cursor sits.
  useEffect(() => {
    if (view !== "chat") return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
      if (e.defaultPrevented || typing(e.target)) return;
      const to = stepRow(turnRows(turns), scrollRef.current, transcriptNav.current, e.key === "ArrowUp" ? -1 : 1);
      if (!to) return;
      e.preventDefault();
      void jumpTo(to);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view, turns, jumpTo]);

  // Remember the place in the open session on every scroll, so leaving it keeps
  // it. Parked at the bottom is a place too — it's what brings you back to the
  // latest instead of to wherever you last read. Mid-restore the scrolling is
  // ours, not yours, so it isn't recorded.
  const keepPlace = useCallback((stick: boolean) => {
    const sid = sessionIdRef.current;
    if (!sid || restoreTo.current) return;
    const a = stick ? "bottom" : transcriptNav.current?.anchor();
    if (a) remember(sid, a);
  }, []);

  // Aim at the remembered turn. Called again on every content resize until we
  // actually land on it: a freshly opened transcript is mostly estimated, so the
  // first attempt scrolls past the end and clamps — and a clamp to the bottom is
  // exactly what re-arms follow and drags you back down.
  const applyRestoreRef = useRef(() => {});
  const applyRestore = useCallback(() => {
    const a = restoreTo.current;
    const el = scrollRef.current;
    if (!a || a === "bottom" || !el) return;
    const top = transcriptNav.current?.turnTop(a.turn);
    if (top == null) return;
    // On a cold load the turn's height is a guess, and a place deep in a tall turn is past its
    // end: aimed at blindly, the view lands turns below, where that one never draws to measure.
    // So its start first, then as far into it as it is tall so far; each growth aims again.
    const row = el.querySelector<HTMLElement>(`[data-key="${CSS.escape(a.turn)}"]`);
    el.scrollTop = row ? top + Math.min(a.off, Math.max(0, row.offsetHeight - 1)) : top;
    if (!row) requestAnimationFrame(() => { if (restoreTo.current === a) applyRestoreRef.current(); });
  }, []);
  applyRestoreRef.current = applyRestore;

  useEffect(() => {
    const el = scrollRef.current;
    const content = contentRef.current;
    if (!el || !content) return;
    let prev = el.scrollTop;
    // Anchoring against content shifting above the viewport now lives in the
    // transcript virtualizer (shouldAdjustScrollPositionOnItemSizeChange in
    // Transcript.tsx) — a row above you re-measuring adjusts scroll there.
    // What remains here is the follow policy: when to stick to the bottom.
    // Your hand on the scroller: a wheel, a touch, a press (the scrollbar is the scroller's own),
    // a scrolling key. Only a move of yours stops following the latest. The browser moves the
    // view by itself too: a chat opening swaps the last one's tall transcript for rows still on
    // their estimates, the content shrinks, the scroll clamps upward and fires a scroll event.
    // Read as you scrolling up, that dropped follow, and the rows measuring to their real height
    // then left the chat wherever the clamp had put it: the top, or anywhere, by the heights.
    let handAt = 0, pressed = false;
    const hand = () => { handAt = performance.now(); };
    const press = () => { pressed = true; hand(); };
    const lift = () => { if (pressed) { pressed = false; hand(); } };
    const keyHand = (e: KeyboardEvent) => {
      if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(e.key)) hand();
    };
    el.addEventListener("wheel", hand, { passive: true });
    el.addEventListener("touchmove", hand, { passive: true });
    el.addEventListener("pointerdown", press);
    window.addEventListener("pointerup", lift);
    window.addEventListener("keydown", keyHand);
    // Your hand on this scroller, not a key in the search box: a search hit lets the view go.
    const release = (e: Event) => { if (!(e instanceof KeyboardEvent) || !typing(e.target)) findHold.current = false; };
    const keyRelease = (e: KeyboardEvent) => { if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(e.key)) release(e); };
    el.addEventListener("wheel", release, { passive: true });
    el.addEventListener("touchmove", release, { passive: true });
    el.addEventListener("pointerdown", release);
    window.addEventListener("keydown", keyRelease);
    const held = () => {
      prev = el.scrollTop;
      stickRef.current = false;
      setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight <= 1);
      keepPlace(false);
    };
    const yours = () => pressed || performance.now() - handAt < 600;
    const sync = () => {
      // Keep `prev` fresh through a glide or a restore, or the first flick up
      // afterwards still reads as "scrolled down" against a stale mark.
      // staleTurns: what's on screen belongs to the session being left — a
      // move there must not flip stick or be remembered under the new id.
      if (glideRef.current || restoreTo.current || staleTurns.current) { prev = el.scrollTop; return; }
      if (correctingRef.current) { correctingRef.current = false; prev = el.scrollTop; return; }
      if (findHold.current) { held(); return; }
      // Not yours: it can re-arm follow by landing on the end (stickOnResize), never drop it.
      const stick = yours() ? stickToBottom(el, prev, stickRef.current) : stickOnResize(el, stickRef.current);
      prev = el.scrollTop;
      stickRef.current = stick;
      setAtBottom(stick);           // no-op re-render-wise unless it flipped
      keepPlace(stick);
    };
    el.addEventListener("scroll", sync, { passive: true });
    // An answer is landing (`landed` below): it aims the view itself.
    let landing = false;
    // Content grew/shrank: pull to the bottom if we were parked there, otherwise
    // re-check (a shrink can land us back at the bottom on its own).
    const ro = new ResizeObserver(() => {
      // The held frame during a session swap is not ours to move — no follow,
      // no restore-aiming against rows that belong to the session being left.
      // The landing commit repositions (stick or restore) once the new turns
      // are what's on screen.
      if (staleTurns.current) { prev = el.scrollTop; return; }
      // Still on our way back to where you were reading: re-aim, and let none of
      // the follow policy below see the half-settled positions on the way.
      if (restoreTo.current) { applyRestore(); prev = el.scrollTop; return; }
      if (landing) { prev = el.scrollTop; return; }
      if (findHold.current) { held(); return; }
      if (!stickRef.current) {
        // Content moved, not you — so this can only re-arm follow by landing
        // exactly on the end (see stickOnResize). Running the gesture test here
        // let a nudge up inside the 80px band re-stick, and the next streamed
        // chunk yanked the view back to the bottom.
        const stick = stickOnResize(el, stickRef.current);
        prev = el.scrollTop;
        stickRef.current = stick;
        setAtBottom(stick);
        keepPlace(stick);
      }
      else if (glideRef.current) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      else el.scrollTop = el.scrollHeight;
    });
    ro.observe(content);
    // Opening a fold where it is (a WORK zone, one of its chapters, a step's
    // drawer: anything in the chat that says aria-expanded) is reading what's
    // there, not waiting for the latest. Parked at the bottom, the snap above
    // pulled the view down by every pixel the fold grew, so the zone you opened
    // slid up out of reach and then dropped you on its end. The cards you answer
    // stay out of it: a question's note field opening at the live end is still
    // followed into view. Only the ref, so the click doesn't render the app once
    // more; the resize that follows sets the jump button.
    const reading = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== "Enter" && e.key !== " ") return;
      const t = e.target as Element;
      if (t.closest?.("[aria-expanded]") && !t.closest(".chatcard")) stickRef.current = false;
    };
    el.addEventListener("click", reading);
    el.addEventListener("keydown", reading);
    // Touch the scroller mid-restore or mid-landing and it's yours again — 2s of
    // re-aiming (or an answer's glide) would otherwise fight you.
    const giveUp = () => { endRestore(); landing = false; };
    el.addEventListener("wheel", giveUp, { passive: true });
    el.addEventListener("touchstart", giveUp, { passive: true });
    // An answer landing live (RunStream FinalResult) is drawn whole at its full
    // height. Followed, the snap above would leave you on its last line. Move
    // the view once instead: glide its first line to the jump line (86px =
    // Terminal's 62px padding + Transcript's scrollPaddingStart), or to the end
    // when it fits. If you're reading elsewhere, nothing moves. The glide
    // re-aims every frame. The box starts out skipped (.vskip-card's
    // content-visibility) at a 60px guess, and the WORK plate above it is still
    // shutting its live row (~300ms), so a target taken once lands it 37px short.
    const landed = (e: Event) => {
      if (!stickRef.current || restoreTo.current || staleTurns.current) return;
      landing = true;
      glideRef.current = true;
      const box = e.target as Element;
      const ms = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 0 : 420;
      const s0 = el.scrollTop;
      let t0 = 0;
      const step = (now: number) => {
        // Called off: a wheel or a touch took over (giveUp), or another session is opening.
        if (!landing || staleTurns.current || restoreTo.current) { landing = false; glideRef.current = false; return; }
        t0 ||= now;
        const p = ms ? Math.min(1, (now - t0) / ms) : 1;
        const head = el.scrollTop + box.getBoundingClientRect().top - el.getBoundingClientRect().top - 86;
        const top = Math.max(s0, Math.min(head, el.scrollHeight - el.clientHeight));
        el.scrollTop = s0 + (top - s0) * (1 - (1 - p) ** 3);
        if (p < 1 && box.isConnected) { requestAnimationFrame(step); return; }
        landing = false;
        glideRef.current = false;
        stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 1;
        setAtBottom(stickRef.current);
      };
      requestAnimationFrame(() => requestAnimationFrame(step));
    };
    el.addEventListener("answer-landed", landed);
    if (stickRef.current) requestAnimationFrame(() => { el.scrollTop = el.scrollHeight; });
    return () => {
      el.removeEventListener("wheel", hand);
      el.removeEventListener("touchmove", hand);
      el.removeEventListener("pointerdown", press);
      window.removeEventListener("pointerup", lift);
      window.removeEventListener("keydown", keyHand);
      el.removeEventListener("wheel", release);
      el.removeEventListener("touchmove", release);
      el.removeEventListener("pointerdown", release);
      window.removeEventListener("keydown", keyRelease);
      el.removeEventListener("scroll", sync);
      el.removeEventListener("click", reading);
      el.removeEventListener("keydown", reading);
      el.removeEventListener("wheel", giveUp);
      el.removeEventListener("touchstart", giveUp);
      el.removeEventListener("answer-landed", landed);
      ro.disconnect();
    };
  }, [view, showDashboard, keepPlace, applyRestore, endRestore]);

  // The other half of keepPlace: once the opened session's turns are on screen,
  // put you back where you left it — paging older turns back in if the place you
  // left is behind the tail cut, and only falling back to the bottom once there
  // is nothing left to load.
  useEffect(() => {
    const a = restoreTo.current;
    if (!a || a === "bottom" || loadingSession || !turns.length) return;
    if (transcriptNav.current?.turnTop(a.turn) == null) {
      // Not in the tail: you'd paged older turns in before leaving. Page them
      // back — a prepend re-runs this effect, so this walks back one page per
      // pass until the row exists. Only with nothing left to load is the bottom
      // the honest answer to "that place is gone". A page on its way is neither: the turns can
      // change under it (their outlines land, a poll brings a row).
      if (olderRef.current.loading) return;
      if (olderRef.current.has
          && restorePages.current < 200) {   // pages ≫ max observed 34 turns
        restorePages.current++;
        if (!pageT.current) pageT.current = window.setTimeout(endRestore, 10000);
        void loadOlder(TAIL_TURNS, a.turn);
        return;
      }
      endRestore();
      jumpToBottom();
      return;
    }
    window.clearTimeout(pageT.current);      // found it — the walk is over
    pageT.current = 0;
    // Pinned for a beat, not aimed once: the turns keep measuring after they
    // land, and every measurement moves the pixel the anchor points at.
    if (!restoreT.current) restoreT.current = window.setTimeout(endRestore, 2000);
    applyRestore();
  }, [turns, loadingSession, jumpToBottom, applyRestore, endRestore, loadOlder]);

  // Tells the bridge this page alerts by itself, so the tray companion
  // (windows/, linux/) stays quiet rather than alerting twice. A ref: the poll
  // below is set up once, and the toggle can change under it.
  useEffect(() => { runningHints.alerts = settings.push && pushGranted() ? 1 : undefined; }, [settings.push]);
  // Your last click or keypress here rides the same poll: Telegram's "away" is
  // nobody touching any dashboard for a while (bridge/notices.py).
  useEffect(() => {
    runningHints.seen = Math.floor(Date.now() / 1000);
    const on = () => { runningHints.seen = Math.floor(Date.now() / 1000); };
    window.addEventListener("pointerdown", on, true);
    window.addEventListener("keydown", on, true);
    return () => { window.removeEventListener("pointerdown", on, true); window.removeEventListener("keydown", on, true); };
  }, []);
  // Polls while hidden too: the bell, the Dock badge and OS banners hang on it.
  const runningQ = useQuery(main.running());
  useEffect(() => {
    const r = runningQ.data;
    if (!r) return;
    {
      {
        // A working row says how long its turn has run: the bridge's job holds the
        // start, so it rides along as the state's `since` (waiting already has one).
        const started = new Map((r.jobs ?? []).map((j) => [j.session_id, j.started]));
        setStatusMap(new Map(Object.entries(r.status ?? {}).map(([id, st]) => {
          const t = st.state === "working" && st.since == null ? started.get(id) : null;
          return [id, t ? { ...st, since: t } : st] as [string, SessionStatus];
        })));
        setNeeds(r.needs);
        needsRef.current = r.needs ?? [];
        noteStyling(r.styling);
      }
    }
  }, [runningQ.data]);

  // working → not-working (and not awaiting, which the list already flags) on a
  // session you don't have open = it finished without you = DONE.
  // ponytail: only transitions this tab actually polls get flagged — a session
  // that finishes while the dashboard is closed won't. Needs a bridge-side
  // finished_at/seen_at pair to cover that. (Only for the ATTENTION lane: the
  // bell's DONE row is the bridge's own, bridge/notices.py, and covers it.)
  const prevStatus = useRef(statusMap);
  useEffect(() => {
    const prev = prevStatus.current;
    prevStatus.current = statusMap;
    const finished = [...prev]
      .filter(([id, st]) => st.state === "working" && id !== sessionId
        && !["working", "awaiting", "parked", "waiting"].includes(statusMap.get(id)?.state ?? ""))
      .map(([id]) => id);
    if (finished.length) setDoneIds((d) => new Set([...d, ...finished]));
  }, [statusMap, sessionId]);

  // What the bell needs from here: how to open a session (switching project if
  // it lives in another), which one is open (its news never pops), a session's
  // branch for a row's meta line, and this browser's banner and sound switches.
  useEffect(() => {
    setNoticeEnv({
      openSession: (id) => { const s = sessions.find((x) => x.id === id); if (s) void selectSession(s); else openSession(id); },
      openSessionId: sessionId,
      branchOf: (id) => sessions.find((x) => x.id === id)?.branch,
      push: settings.push, pushSound: settings.pushSound, pushVolume: settings.pushVolume,
    });
  });

  // The error toast is the dashboard's own failure channel — a request that
  // came back 500, a worktree that wouldn't create. It never had a sound.
  useEffect(() => {
    setNoticeSound((kind) => {
      if (kind !== "error" || !settings.pushSound) return;
      chime(settings.pushTone, settings.pushVolume);
    });
  }, [settings.pushSound, settings.pushVolume, settings.pushTone]);

  // Usage sharing starts here once this install said yes, and asks while it
  // never answered — after the boot screen has had its moment.
  useEffect(() => {
    const t = window.setTimeout(() => void offerUsageSharing(), 4000);
    return () => window.clearTimeout(t);
  }, []);

  // Closing the tab costs the server nothing — runs are local processes, not
  // browser ones, and a working session keeps working. Only a live card is
  // worth stopping for: it takes away the only place it can be answered. Ask
  // for any session on the machine, not just the open one. `kind` separates a
  // live card from a turn that merely ended on a question — only the first is
  // answerable here. The prompt itself lives in lib/leaveGuard.
  const pendingAsk = [...statusMap.values()].some((st) => st.state === "awaiting" && st.kind);
  useEffect(() => {
    setLeavePending(pendingAsk);
    if (!pendingAsk) return;
    const guard = (e: BeforeUnloadEvent) => {
      if (leavingOnPurpose()) return; // already asked, in our own dialog
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [pendingAsk]);

  useEffect(() => {
    try { localStorage.setItem(DONE_KEY, JSON.stringify([...doneIds])); } catch { /* ignore */ }
  }, [doneIds]);

  useEffect(() => {
    try { localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts)); } catch { /* ignore */ }
  }, [drafts]);

  const gitAllQ = useQuery(code.gitAll());
  useEffect(() => {
    if (gitAllQ.status === "error") { markBoot("git", "fail", "NO STATUS"); return; }
    const repos = gitAllQ.data?.repos;
    if (!repos) return;
    setGitBadges(new Map(Object.entries(repos)));
    const dirty = Object.values(repos).filter((r) => r.dirty > 0).length;
    markBoot("git", "ok", dirty ? `${bootCount(Object.keys(repos).length, "REPO")} · ${dirty} DIRTY`
      : bootCount(Object.keys(repos).length, "REPO"));
  }, [gitAllQ.data, gitAllQ.status, markBoot]);

  // Every login with its meter (bridge accounts.with_meters). The footer and the
  // MODEL menu read the one the open session spends, and the PROFILE menu reads
  // what each profile's login has left. Polled on the usage tick below, and
  // reloaded at once after SETTINGS ▸ ACCOUNTS changes one. `fresh`: the PROFILE
  // menu has the bridge re-read, through the CLI, any meter older than that (s).
  const accountsQ = useQuery(main.accounts());
  useEffect(() => {
    if (accountsQ.data) {
      setAccounts(accountsQ.data.accounts);
      markBoot("auth", "ok", bootCount(accountsQ.data.accounts.length, "ACCOUNT"));
    } else if (accountsQ.status === "error") markBoot("auth", "fail", "NO LOGIN");
  }, [accountsQ.data, accountsQ.status, markBoot]);
  // A `fresh` read (re-read through the CLI) is its own request, and its answer is the list's.
  const loadAccounts = useCallback(async (fresh?: number) => {
    if (fresh === undefined) { await reread(main.accounts().queryKey); return; }
    try { queryClient.setQueryData(main.accounts().queryKey, await queryClient.fetchQuery({ ...main.accounts({ fresh }), staleTime: 0, gcTime: 0 })); }
    catch { /* the list's next poll */ }
  }, []);

  // Profiles change only when someone edits them — here (SETTINGS) or on
  // another dashboard — or when a login is added, which gets one of its own
  // (bridge profiles.add_default). So they load on mount, after every edit or
  // account change and whenever the PROFILES panel opens, unpolled. A bridge
  // started before they existed answers its catch-all 404; any other failure is
  // tried again at 1, 2 and 4 s before it says so, here and in the panel. Unpolled
  // means one call lost in the page's opening burst (the bridge resets a
  // connection it has no room to queue) hid the composer's PROFILE pill until a reload.
  const loadProfiles = useCallback(() => {
    const load = (tries: number): Promise<void> => api.profiles()
      .then((r) => { setProfiles(r); setProfilesAvailable(true); setProfilesError(null); })
      .catch((e) => {
        const msg = (e as Error).message;
        if (msg === "not found") { setProfilesAvailable(false); return; }
        if (tries < 3) { setTimeout(() => void load(tries + 1), 1000 * 2 ** tries); return; }
        setProfilesError(msg);
        notify("error", `Couldn't load profiles — ${msg}`);
      });
    return load(0);
  }, []);
  useEffect(() => { void loadProfiles(); }, [loadProfiles]);
  const onAccountsChanged = useCallback(() => { void loadAccounts(); void loadProfiles(); },
    [loadAccounts, loadProfiles]);
  // The open session's PROFILE pick. The bridge binds it whatever the session
  // has run on before (another agent excepted: a 409, whose message says so)
  // and answers with its new brief — the pickers follow from that.
  async function pickProfile(pid: string) {
    const sid = sessionIdRef.current;
    if (!sid) return;
    // A chat on a paired node picks among that node's profiles; the node binds its own
    // session to it at the next turn (bridge/node_run.py set_node_profile), so no handoff here.
    const onNodeNow = sessions.find((s) => s.id === sid)?.node;
    // With multi-agent chats on, a change that moves history asks first. A change
    // that doesn't (a Claude account, or a chat with no turns yet) goes straight
    // through as it always did, so a refusal only speaks when it would apply.
    if (multiOn && !onNodeNow) {
      try {
        const preview = await multi.handoff(sid, pid);
        if (preview.needs_dialog) {
          if (preview.refusal) notify("error", preview.refusal);
          else setSwitching({ sid, pid, preview });
          return;
        }
      } catch (e) {
        // Switched off a moment ago, or the bridge is older: bind as before, whose
        // own answer is the one to show. Anything else is a real failure.
        if (!/^(not found|HTTP 404)$|experimental features are off/i.test((e as Error).message)) {
          notify("error", `Couldn't check that switch: ${(e as Error).message}`);
          return;
        }
      }
    }
    try {
      const { session } = await api.setSessionProfile(sid, pid);
      setSessions((prev) => prev.map((s) => (s.id === sid ? session : s)));
    } catch (e) {
      notify("error", (e as Error).message);
    }
  }
  // The provider picker (lib/providers): the bridge names the profile a provider binds
  // (made when there is none), then the PROFILE path binds it, switch dialog and all.
  async function pickProvider(agent: string) {
    const sid = sessionIdRef.current;
    if (!sid) return;
    try {
      const r = await api.providerProfile(agent, sid);
      if (!profiles?.profiles.some((p) => p.id === r.profile_id)) await loadProfiles();
      await pickProfile(r.profile_id);
    } catch (e) {
      notify("error", `Couldn't switch provider: ${(e as Error).message}`);
    }
  }
  // SEND WHOLE CHAT / LAST 5 TURNS: the dialog shows a failure itself, so this throws.
  async function confirmSwitch(scope: "whole" | "recent") {
    if (!switching) return;
    const { session } = await api.setSessionProfile(switching.sid, switching.pid, scope);
    setSessions((prev) => prev.map((s) => (s.id === switching.sid ? session : s)));
    setSwitching(null);
  }
  // The PROFILE menu's pin: the profile new sessions get, bridge-wide (what
  // SETTINGS ▸ AI & PROFILES' MAKE DEFAULT sets), then the list again so the
  // DEFAULT pill moves.
  async function setDefaultProfile(pid: string) {
    try {
      await api.profileWrite({ action: "default", id: pid });
      await loadProfiles();
    } catch (e) {
      notify("error", (e as Error).message);
    }
  }
  // SETTINGS ▸ PROJECTS: the profile a project's new sessions are bound to.
  // The sessions it already has keep theirs.
  async function setProjectProfile(rel: string, pid: string) {
    try {
      const { project_defaults } = await api.setProjectProfile(rel, pid);
      setProfiles((p) => p && { ...p, project_defaults });
    } catch (e) {
      notify("error", (e as Error).message);
    }
  }

  // ⌘K palette, ⌘P find a file, and Escape closes the topmost overlay.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSheetOpen(false);
        setPaletteOpen((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "p" && !analyzeProject) {
        // FILES' find field, from anywhere: the way to a file now that ⊞ PROJECT
        // is gone. Not over the editor window, whose own Ctrl+P is Go to File.
        e.preventDefault();
        if (settingsOpen) setSettingsOpen(false);   // the field would sit behind it
        patchSettings({ rightTab: "files", rightOpen: true });
        requestFileFind();
      } else if (((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "r") || e.key === "F5") {
        // Worth stealing the browser's reload only when there's something to
        // lose — then it's our dialog asking, in the theme, instead of Chrome's.
        if (!leavePending()) return;
        e.preventDefault();
        void confirmLeave().then((ok) => ok && location.reload());
      } else if (e.ctrlKey && e.shiftKey && !e.metaKey && !e.altKey && e.code === "Backquote") {
        // The project window's terminal drawer (Ctrl+` is a new terminal below, shortcutKeys).
        const rel = selected?.project ?? activeProject;
        if (!analyzeProject && rel) { e.preventDefault(); openAnalyze(rel, undefined, "terminal"); }
      } else if (e.key === "Escape") {
        if (ctxMenu) closeCtx();
        else if (inspectorOpen) setInspectorOpen(false);
        else if (toolsFor) setToolsFor(null);
        else if (sheetOpen) setSheetOpen(false);
        else if (paletteOpen) setPaletteOpen(false);
        else if (settingsOpen) setSettingsOpen(false);
        else if (analyzeProject) setAnalyzeProject(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctxMenu, toolsFor, inspectorOpen, paletteOpen, sheetOpen, settingsOpen, analyzeProject, selected?.project, activeProject]);

  // The keys of lib/shortcuts' table that act on this screen. Taken in the
  // capture phase, before the message box's editor sees them: there ⌘/ would
  // comment a line and ⌘↵ would send an empty box. None over the project window,
  // whose editor has keys of its own (⌘/ comments a line there), and none but ⌘/
  // and ⌘. while a dialog is up. Read through refs, so a press sees this render.
  const covered = () => settingsOpen || paletteOpen || sheetOpen || inspectorOpen || !!toolsFor || !!ctxMenu
    || !!document.querySelector("[role='dialog'], [aria-modal='true']");
  const shortcutKeys = useRef<(e: KeyboardEvent) => void>(() => {});
  shortcutKeys.current = (e) => {
    if (e.defaultPrevented || analyzeProject || !(e.metaKey || e.ctrlKey || e.altKey)) return;
    // In a terminal the shell's keys are its own: Ctrl+W deletes a word there (lib/shortcuts termLets).
    if (inTerminal(e.target) && !termLets(e, isMac())) return;
    const c = chord(e);
    const act = (fn: () => void) => { e.preventDefault(); fn(); };
    // Always taken: unhandled, a Mac turns ⌘. into Cancel, which leaves full screen.
    if (pressed(c, SHORTCUTS.stop.keys)) return act(() => void stop());
    if (pressed(c, SHORTCUTS.sheet.keys) && (sheetOpen || paletteOpen || !covered())) {
      return act(() => { setPaletteOpen(false); setSheetOpen((v) => !v); });
    }
    if (covered()) return;
    // A new terminal in this chat's checkout, as a split below the pane you're in (openTermBelow).
    // Taken here, in the capture phase, so a terminal you're typing in opens another too.
    if (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.code === "Backquote") return act(() => void openTermBelow());
    if (pressed(c, SHORTCUTS.needs.keys)) return act(jumpToNeeds);
    // The tab keys (lib/maintabs): the app windows get them; a browser tab keeps them.
    const go = (id: string | null) => { if (id) showTab(id); };
    if (pressed(c, SHORTCUTS.last.keys)) return act(() => go(lastTab(stripTabs, seenTabs(), openTabId)));
    if (pressed(c, SHORTCUTS.prevTab.keys)) return act(() => go(neighbour(stripTabs, openTabId, -1)));
    if (pressed(c, SHORTCUTS.nextTab.keys)) return act(() => go(neighbour(stripTabs, openTabId, 1)));
    // ⌥1–8: the strip's tabs in its order, ⌥9 the last one (as a browser's ⌘1–9). Not inside a
    // text field, where ⌥+digit types a character (¡™£, or a bracket on some keyboard layouts):
    // the empty message box excepted, as for ⌥↑.
    const nth = /^Alt\+([1-9])$/.exec(c)?.[1];
    if (nth && !typing(e.target)) {
      const t = nth === "9" ? stripTabs[stripTabs.length - 1] : stripTabs[Number(nth) - 1];
      if (t) return act(() => go(t.session));
    }
    if (pressed(c, SHORTCUTS.closeTab.keys)) return act(() => { if (openTabId) closeMainTab(openTabId); });
    if (pressed(c, SHORTCUTS.reopenTab.keys)) return act(reopenMainTab);
    if (pressed(c, SHORTCUTS.newSession.keys)) return act(newTabSession);
    if (pressed(c, SHORTCUTS.sidebar.keys)) return act(toggleLeft);
    if (pressed(c, SHORTCUTS.panel.keys)) return act(toggleRight);
    // ⌘1–9 and ⌘↵ go to the live Ask (ui/Keys useAskKeys); ⌘↵ only from the empty
    // box or outside a field, since with text in the box it sends that text.
    const ask = /^Ctrl\+([1-9])$/.exec(c)?.[1] ?? (pressed(c, SHORTCUTS.next.keys) && !typing(e.target) ? "enter" : null);
    if (ask && !window.dispatchEvent(new CustomEvent("hud:ask-key", { detail: ask, cancelable: true }))) e.preventDefault();
  };
  // A letter or digit typed with no field to take it starts a message. In the
  // bubble phase, so a menu or picker that takes letters on document goes first.
  const typeAnywhere = useRef<(e: KeyboardEvent) => void>(() => {});
  typeAnywhere.current = (e) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || !/^[\p{L}\p{N}]$/u.test(e.key)) return;
    if (view !== "chat" || analyzeProject || inField(e.target) || covered()
        || (e.target as Element | null)?.closest?.("[role='menu'], [role='listbox']")) return;
    if (!window.dispatchEvent(new CustomEvent("hud:type", { detail: e.key, cancelable: true }))) e.preventDefault();
  };
  useEffect(() => {
    const keys = (e: KeyboardEvent) => shortcutKeys.current(e);
    const letters = (e: KeyboardEvent) => typeAnywhere.current(e);
    window.addEventListener("keydown", keys, true);
    window.addEventListener("keydown", letters);
    return () => { window.removeEventListener("keydown", keys, true); window.removeEventListener("keydown", letters); };
  }, []);

  // ⌘J: the next session NEEDS YOU lists, opened the way the bell opens one.
  // shortcut: ⌘J passes Rivendell offers by (no session to open), give them a place to land if they pile up.
  function jumpToNeeds() {
    const id = nextNeed(needsRef.current.flatMap((n) => (n.session_id ? [n.session_id] : [])), sessionId);
    if (!id) { notify("info", "Nothing else is waiting on you"); return; }
    const s = sessions.find((x) => x.id === id);
    if (s) selectSession(s); else openSession(id);
  }

  // "Open SETTINGS on this tab", from anywhere (lib/opensettings.ts).
  useEffect(() => {
    const open = (e: Event) => {
      // One of the tabs AI MANAGEMENT replaced may still be named (lib/opensettings
      // callers, an older bridge's bot button); the modal maps it to its fold.
      showSettings((e as CustomEvent<SettingsTab>).detail);
    };
    window.addEventListener("hud:settings", open);
    return () => window.removeEventListener("hud:settings", open);
  }, []);

  const [rvLens, setRvLens] = useState<RvLens>("tasks");   // which side of the RIVENDELL tab shows
  // "Show this right-rail tab", from anywhere: the changelog's Open › on a feature
  // that lives there (bridge/whatsnew.py PLACES). Settings shuts so the rail shows.
  useEffect(() => {
    const show = (e: Event) => {
      const was = (e as CustomEvent<unknown>).detail;
      const said = was === "turns" || was === "flow" ? "session" : was === "team" ? "rivendell" : String(was);   // tabs another took in
      if (was === "team" || was === "rivendell") setRvLens(was === "team" ? "team" : "tasks");
      // PROJECT took in BRANCH, WORK, DOCS, DESIGN and VIEWS (lib/projectpane railTarget); "project:plan" names a page.
      const [id, named] = said.split(":");
      const { tab, page } = railTarget(id);
      if (!RIGHT_TABS.includes(tab as RightTab)) return;
      setSettingsOpen(false);
      patchSettings({ rightTab: tab as RightTab, rightOpen: true, ...(tab === "project" ? { projectPage: toPage(named ?? page ?? "") } : {}) });
    };
    window.addEventListener("hud:rail", show);
    return () => window.removeEventListener("hud:rail", show);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- patchSettings is a setter
  }, []);

  // "Open this session", from anywhere (lib/devicerun.ts openSession): Settings'
  // OPEN › on a teammate's run going here. Settings shuts so the chat shows; the
  // transcript moves and the bridge's active project stays (openSession, never
  // selectSession).
  useEffect(() => {
    const open = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      closeSettings(id);
      openSession(id);
      toChat();
    };
    // A Claude subagent's sidebar row: its session, then its run as a pane beside it
    // (openAgent, once that session's tab is the one on screen).
    const openSub = (e: Event) => {
      const { session, agent, label } = (e as CustomEvent<OpenSubagent>).detail;
      closeSettings(session);
      const same = sessionIdRef.current === session;
      openSession(session);
      toChat();
      window.setTimeout(() => openAgent(agent, session, label), same ? 0 : 80);
    };
    const openAt = (e: Event) => {
      const at = (e as CustomEvent<{ session: string; turn: string; seq: number | null }>).detail;
      closeSettings(at.session);
      openSession(at.session);
      toChat();
      hitAsk.current = { ...at, q: "" };      // after openSession, which drops an older ask
      setHitTick((n) => n + 1);
    };
    window.addEventListener("hud:open-passage", openAt);
    window.addEventListener("hud:open-session", open);
    window.addEventListener(OPEN_SUBAGENT, openSub);
    return () => {
      window.removeEventListener("hud:open-passage", openAt);
      window.removeEventListener("hud:open-session", open);
      window.removeEventListener(OPEN_SUBAGENT, openSub);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- openSession and toChat read refs and setters only
  }, []);

  // Right-click context menu — reads data-ctx-* off the target chain.
  useEffect(() => {
    const onCtx = (e: MouseEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest?.("[data-ctxmenu]")) { e.preventDefault(); return; }
      // Text fields keep the real browser menu (spellcheck, undo, paste), and
      // shift+right-click is the usual escape hatch to it everywhere else, and
      // so is a right click while a menu is open, which ContextMenu takes before
      // this listener sees it.
      if (el.closest?.("input, textarea") || e.shiftKey) return;
      e.preventDefault();
      const node = el.closest?.("[data-ctx-type]") as HTMLElement | null;
      if (ctxTimer.current) window.clearTimeout(ctxTimer.current);
      setCtxClosing(false);
      setNativeCtx(nativeCtxItems(e));
      setCtxMenu({
        x: e.clientX, y: e.clientY,
        type: node?.getAttribute("data-ctx-type") || "surface",
        id: node?.getAttribute("data-ctx-id") || "",
        label: node?.getAttribute("data-ctx-label") || "",
      });
    };
    window.addEventListener("contextmenu", onCtx);
    return () => window.removeEventListener("contextmenu", onCtx);
  }, []);

  // The goal sheet's buttons (GoalPill): Mark done, Keep going, Edit. A bridge
  // older than their route 404s; its ⟳ (go live) brings the route.
  async function goalAct(action: "done" | "keep" | "edit", objective?: string) {
    const sid = sessionId;
    if (!sid) return;
    try {
      const { goal } = await api.goalAction(sid, action, objective);
      setSessions((prev) => prev.map((s) => (s.id === sid ? { ...s, goal } : s)));
    } catch (e) {
      const m = (e as Error).message;
      notify("error", /^(HTTP 404|not found)$/i.test(m) ? "Restart the bridge (⟳) to use the goal's buttons." : m);
    }
  }

  // Sends are bound to the session the prompt was written in. The relevance
  // check blocks for ~10s, and you're free to open another session meanwhile —
  // so `sid` (not the open session) decides where the run, the queue fallback,
  // the held card and the optimistic turn all land.
  // Resolves true once the prompt ran or was queued, false if it didn't go
  // (held as different work, or the request failed). Review notes are dropped
  // only on true.
  async function send(
    text: string, images: string[],
    // newAgent: the agent of a session minted for this prompt (startIn), which
    // this render's `sessions` doesn't know yet; picks: that session's own,
    // where the composer's are still the session you left's, or a kind's preset (lib/kinds),
    // which also carries its trim (ponytail).
    opts?: { force?: boolean; noPath?: boolean; sessionId?: string; project?: string; newAgent?: string;
             picks?: { model: string; perm: string; effort: string }; ponytail?: string;
             // style: a lit kind's Output style, with pickOnce; the session's own is its STYLE pick.
             pickOnce?: boolean; typed?: string; flow?: SendFlow; style?: string },
  ): Promise<boolean> {
    const sid = opts?.sessionId ?? sessionId;
    if (!sid) return false;
    // A teammate's device run is read only: whoever calls, no prompt starts a
    // turn in it (the bridge refuses one, but still records it in their view).
    if (isReadOnly(sessions.find((x) => x.id === sid)?.origin)) return false;
    setCameBack((m) => { if (!(sid in m)) return m; const next = { ...m }; delete next[sid]; return next; });
    const pk = opts?.picks ?? { model, perm: permMode, effort };
    // `/goal <objective>` sets the session's objective instead of prompting; a
    // bare `/goal` clears it. The loop itself is the bridge's (bridge/goals.py) —
    // this only records what the session is for.
    // `/work` opens the WORK panel; a task starts from its row there (bridge/worklist.py).
    if (multiOn && /^\/work\s*$/.test(text.trim())) {
      patchSettings({ rightTab: "project", rightOpen: true, projectPage: "tasks" });
      return true;
    }
    const goalCmd = /^\/goal\b\s*([\s\S]*)$/.exec(text.trim());
    // An agent with no goals (caps.goals): the words go to it as written.
    if (goalCmd && briefOf(sid)?.caps?.goals !== false) {
      try {
        const { goal } = await api.setGoal(sid, goalCmd[1].trim());
        setSessions((prev) => prev.map((s) => (s.id === sid ? { ...s, goal } : s)));
        notify("info", goal ? `Goal set — ${goal.title || goal.objective}` : "Goal cleared.");
        return true;
      } catch (e) {
        notify("error", (e as Error).message);
        return false;
      }
    }
    // The prompt's own session decides the project too — `opts.project` covers a
    // session just created, which this render's `sessions` doesn't know about.
    const project = opts?.project
      ?? (briefOf(sid)?.project || undefined)
      ?? state?.project?.rel ?? undefined;
    const sessionName = () =>
      sessions.find((s) => s.id === sid)?.title || "another session";
    // The composer's picks are the open session's agent's (lib/agents sendPicks):
    // anywhere else they'd be refused or mean nothing, so the session runs on its own.
    const targetAgent = opts?.newAgent ?? briefOf(sid)?.agent;
    // A helper's mode was narrowed for it (bridge/channel.py _helper_mode), and this
    // browser doesn't know its picks: its next turn runs on its own, never on these.
    const knobs = sendPicks(targetAgent, agentPick?.agent, opts?.newAgent !== undefined) && !briefOf(sid)?.parent_session;
    // No model or mode: a queued prompt runs on the session's when it starts,
    // so a pick made while it waits still applies. Picks sent with the prompt
    // (a kind's preset) are the exception: they queue with it. Resolves whether
    // the prompt got into the queue; a miss says so here.
    const enqueue = async () => {
      const ok = await queue.enqueue({
        // An agent's effort id isn't Claude's: the session's own applies when it runs.
        text, prompt: text, images, project, effort: (!agentPick && knobs && pk.effort) || undefined,
        ...(opts?.pickOnce && !agentPick && knobs ? { model: pk.model, permission_mode: pk.perm || undefined, style: opts.style || undefined } : {}),
        ...(opts?.flow ? { flow: opts.flow.id, by: opts.flow.by, bold: opts.flow.bold || undefined } : {}),
      }, sid);
      if (!ok) notify("error", `Couldn't queue the prompt in “${sessionName()}”.`);
      return ok;
    };
    // Sending by hand is the un-pause: otherwise the prompt joins a held queue and
    // sits there looking sent. The prompt's own session, not the open one.
    queue.resumeIfPaused(sid);
    // A turn is already in flight for this session — queue the prompt to run
    // after it (and any earlier queued prompts) instead of blocking on STOP.
    if (running && !opts?.sessionId) return await enqueue();
    setCheckingFor(sid, text);
    try {
      const res = await api.run({
        prompt: text, images, project,
        session_id: sid, model: (knobs && pk.model) || undefined, effort: (knobs && pk.effort) || undefined,
        permission_mode: (knobs && pk.perm) || undefined, ponytail: (opts?.ponytail ?? ponytail) || undefined,
        force: opts?.force || undefined, no_path: opts?.noPath || undefined,
        pick_once: opts?.pickOnce || undefined,
        style: (opts?.pickOnce && !agentPick && knobs && opts.style) || undefined,
        ...(opts?.flow ? { flow: opts.flow.id, by: opts.flow.by, bold: opts.flow.bold || undefined } : {}),
      });
      // Held: this looks like different work from the session it would resume.
      // Nothing ran — park the prompt on the card and let the user route it.
      if ("suggest_new" in res) {
        setHeldMap((m) => ({
          ...m,
          [sid]: { sid, project, cwd: sessions.find((s) => s.id === sid)?.cwd,
                   text, images, reason: res.reason, title: res.suggested_title, noPath: opts?.noPath, typed: opts?.typed,
                   kind: opts?.pickOnce && opts.picks ? { picks: opts.picks, ponytail: opts.ponytail, style: opts.style, flow: opts.flow } : undefined },
        }));
        if (sessionIdRef.current !== sid)
          notify("info", `Held a prompt in “${sessionName()}” — it may be different work.`);
        return false;
      }
      setHeldMap((m) => omit(m, sid));
      // The run saved these picks to the session (/local/run); mirror that here,
      // or a session minted for this prompt reads as never-run until the next
      // poll and the picker flips to this browser's defaults meanwhile.
      if (knobs && !opts?.pickOnce) setSessions((prev) => prev.map((s) => (s.id === sid
        ? { ...s, model: pk.model, permission_mode: pk.perm || s.permission_mode, effort: pk.effort || null } : s)));
      liveTurns.current.add(res.job_id);
      markWorking(res.session_id || sid);
      // Only paint the turn if that session is still the one on screen; if you
      // moved on it belongs to the session you left, and its transcript poll
      // picks it up when you go back.
      if (sessionIdRef.current !== sid) {
        notify("info", `Started in “${sessionName()}” — the session you sent it from.`);
        return true;
      }
      // Your own prompt pulls you down to it — but only from nearby. More than a
      // screen up the transcript you're reading something; a jump to the bottom
      // would throw that place away, so stay put and let the prompt land unseen.
      const sc = scrollRef.current;
      if (sc && nearBottom(sc)) {
        dropFind();
        stickRef.current = true;
        setAtBottom(true);
        glideToBottom();
      }
      const held = staleTurns.current;
      staleTurns.current = false;
      setTurns((prev) => [
        ...(held ? [] : prev),
        { id: res.job_id, prompt: text, events: [], status: "running", pending: [], attachments: images,
          // So the prompt's clock is stamped the moment you send it, not a poll later.
          started: Date.now() / 1000 },
      ]);
      return true;
    } catch (e) {
      // Lost the race: the run slot filled between our check and the request.
      // Queue it rather than surfacing a "busy" error.
      if ((e as Error).message === "busy") return await enqueue();
      notify("error", (e as Error).message);
      return false;
    } finally {
      setCheckingFor(sid, null);
    }
  }

  function setCheckingFor(sid: string, prompt: string | null) {
    setCheckingMap((m) => (prompt === null ? omit(m, sid) : { ...m, [sid]: prompt }));
  }

  // A run we just started must not wait out the 4s /running poll to read as
  // WORKING: deselected in that window, the fresh row drops out of its project's
  // busy list (rowsFor) and the active counts. Same literal the bridge's
  // _build_status returns; the next poll owns it from here.
  function markWorking(sid: string) {
    setStatusMap((m) => {
      const n = new Map(m);
      n.set(sid, { state: "working", kind: null, source: "bridge", label: "working…" });
      return n;
    });
  }

  // "Start new session" on the held-prompt card: route it to a fresh session
  // pre-named with the suggested title, forced so the check isn't paid twice.
  async function heldStartNew(h: HeldPrompt) {
    const project = h.project ?? state?.project?.rel;
    if (!project) return;
    setHeldMap((m) => omit(m, h.sid));
    setHeldBusy(true);
    try {
      await startIn(project, h.text,
                    { images: h.images, title: h.title ?? undefined, force: true,
                      cwd: h.cwd ?? undefined, kind: h.kind });
    } finally {
      setHeldBusy(false);
    }
  }

  // Composer text, stored against the session it's being written for (via the
  // ref, so it lands on the session on screen right now and not on a stale one).
  function setDraft(text: string) {
    const sid = sessionIdRef.current;
    if (!sid) return;
    setDrafts((d) => (text ? { ...d, [sid]: text } : omit(d, sid)));
  }
  /** Words spoken for `sid` that were written out after its box moved on. While a card is docked
   *  there the box is the card's, so they wait with the draft that was set aside for it. */
  function lateWords(sid: string, text: string) {
    const aside = stashedDrafts.current[sid];
    if (aside || (sid === sessionIdRef.current && seenAsk.current[sid])) {
      stashedDrafts.current[sid] = { text: behind(aside?.text ?? "", text), files: aside?.files ?? [] };
      return;
    }
    setDrafts((d) => ({ ...d, [sid]: behind(d[sid] ?? "", text) }));
  }
  /** Session `sid`'s tray: the chat a file was pasted in, whichever is open when it's read. */
  function setTray(sid: string, next: (files: string[]) => string[]) {
    setTrays((t) => { const f = next(t[sid] ?? NO_FILES); return f.length ? { ...t, [sid]: f } : omit(t, sid); });
  }

  /** A path the model mentioned, opened in the editor — at the line it named,
   *  if it named one. Routed through the same call the file browser uses, so it
   *  lands on the session's own branch. `reveal`: shown in the OS file manager instead. */
  async function openFileRef(path: string, line?: number, at?: { x: number; y: number }, reveal = false, elsewhere?: string) {
    if (!sessionProject) { notify("info", "No project open for this session."); return; }
    if (elsewhere) {
      // A file in another project of the chat's machine (bridge/chat_files.py `elsewhere`): that
      // project's tab, on that machine when the chat is on another one. Its path is exact.
      const node = splitRemoteKey(sessionProject)?.node;
      openItem({ kind: "file", project: node ? remoteKey(node, elsewhere) : elsewhere, path }, { line });
      return;
    }
    // The path came out of prose, so check it against the tree we're about to
    // open it in — a file the model invented, or named from another directory,
    // would otherwise open an empty editor.
    let target = path, root = "";
    try {
      const { files, root: r } = await api.filesTree(sessionProject, sessionBranch);
      root = r ?? "";
      // A bare `App.tsx` matches one per package, so break the tie with what
      // this session has already said and done: tool summaries (a Bash command
      // with the path inside it) and the model's own prose, which names files in
      // full far more often than it abbreviates them.
      // ponytail: a Bash summary is the command's first 120 chars (runner.py),
      // so a path buried deeper in a heredoc is invisible here — the picker below
      // catches those. Raising that cap means widening the bot's status line too.
      const touched = turns.flatMap((t) => t.events.flatMap((e) =>
        e.type === "tool" ? [e.summary] : e.type === "text" ? [e.text] : [])).reverse();
      const hit = resolveFileRef(files, path, touched);
      if (!hit) {
        const many = fileRefCandidates(files, path);
        // Undecidable is a question, not an error: the candidates open as a menu
        // under the link. A toast listing them would name the right file and
        // still leave you to go find it in the tree yourself.
        if (many.length > 1 && at) { setFilePick({ ...at, name: path, line, paths: many, ...(reveal ? { root } : {}) }); return; }
        notify("info", many.length > 1
          ? `Several files named ${path} — ${many.join("  ·  ")}`
          : `No such file in this branch — ${path}`);
        return;
      }
      target = hit;
    } catch { /* tree unreachable: open anyway, the editor reports its own error */ }
    if (reveal) void revealFile(root && `${root}/${target}`);
    // A Main-area tab of its own, as FILES opens one, and FILES shows where it is
    // (`shownFile`). For a chat on another machine the project is that machine's key,
    // so the tab reads the file there (lib/machine).
    else {
      openItem({ kind: "file", project: sessionProject, branch: sessionBranch || undefined, path: target }, { line });
      // An open right sidebar turns to FILES to show it; a closed one stays closed (a narrow window).
      if (settings.rightOpen && settings.rightTab !== "files") patchSettings({ rightTab: "files" });
    }
  }
  // One identity for the transcript: Markdown is memoized, and a fresh function
  // each render would re-parse every file-linked reply on every poll.
  const openFileRefNow = useRef(openFileRef);
  openFileRefNow.current = openFileRef;
  const onOpenFile = useCallback((p: string, line?: number, at?: { x: number; y: number }, project?: string) =>
    void openFileRefNow.current(p, line, at, false, project), []);

  /** A line of the model's prose → a markdown blockquote in the prompt box, the
   *  way you'd quote a mail. Appended, not substituted: you quote a sentence
   *  because you're already halfway through writing about it. */
  function quote(text: string) {
    const q = text.trim().split("\n").map((l) => `> ${l}`).join("\n");
    setDraft(draft.trim() ? `${draft.replace(/\s+$/, "")}\n\n${q}\n\n` : `${q}\n\n`);
    toChat();
  }

  async function respond(requestId: string, opts: { behavior?: "allow" | "deny"; answers?: CardAnswer[]; message?: string; images?: string[] }): Promise<false | { noted?: boolean }> {
    if (!active) return false;
    const sid = sessionId;
    let res: { noted?: boolean };
    try { res = await api.respond(active.id, { request_id: requestId, ...opts }); } catch { return false; }
    // The tray's files went with the answer; one pasted while it was on its way stays.
    const sent = opts.images;
    if (sid && sent?.length) setTray(sid, (f) => f.filter((x) => !sent.includes(x)));
    // Don't wait out the 1.5s poll to retire the card — the bridge has already
    // written the resolved event by the time the POST returns.
    void refetchTurns.current();
    return res ?? {};
  }
  // Tapping a suggested reply to a question the model asked in prose sends it as
  // the next prompt — same path as typing it yourself. Except "No": there's
  // nothing to do, so it just drops the ASK state (and the dock) instead of
  // paying for a turn that answers nobody.
  function answerAsk(text: string) {
    if (text === "No" && sessionId) {
      setStatusMap((m) => { const n = new Map(m); n.delete(sessionId); return n; });
      void api.dismissAsk(sessionId);
      if (lastTurnId) setDroppedAsks((d) => new Set(d).add(lastTurnId));
    } else void send(text, []);
  }
  // The transcript's handlers, one identity for the window's life (lib/stablefn):
  // as plain functions they changed on every App render and re-rendered every
  // visible turn's RunStream with them. onOpenFile above is the same idea.
  const onRunCommandT = useStableFn(runCommand);
  const onQuoteT = useStableFn(quote);
  const onRespondT = useStableFn(respond);
  const onAnswerT = useStableFn(answerAsk);
  async function stop() {
    if (!active) return;
    try { await api.interrupt(active.id); } catch { /* poll reconciles */ }
  }

  // A queued task or a GitHub issue carries the project it belongs to. Feeding it
  // into whatever session happens to be open would run it against the wrong repo,
  // so a project that isn't the open session's gets a session of its own and the
  // prompt starts there. `fresh` takes a new one even in the open session's
  // project, at its main checkout: a failed self-update is fixed in the bridge's
  // own checkout, not in a worktree of it or a conversation already under way.
  // No project (suggestions, a bridge outside BASE_PATH) = inject into the
  // current composer, as before.
  function feed(texts: string[], project?: string, fresh?: boolean, onSession?: (id: string) => void) {
    const text = texts.join("\n");
    if (project && (fresh || project !== sessionProject)) {
      void startIn(project, text, { onSession });
      return;
    }
    setInject((p) => ({ text, nonce: p.nonce + 1 }));
    toChat();
  }

  // New session in `project`, then run `prompt` in it. The explicit sessionId is
  // what makes send() reusable here: it otherwise reads sessionId from state,
  // which React has not updated yet for the session we just created.
  // Opening a new session means a round trip (a POST, and for a worktree a git
  // add that takes seconds) — spent staring at the session you just left. So the
  // chat opens on the fresh screen of `project` first (its prompt line says what
  // a worktree is waiting on), and the real session takes it over as it is.
  function openBlank(project?: string) {
    skipRestore.current = true;
    go({ kind: "home" }, false);   // its own entry: back returns to the session left
    setSessionId(null);
    setTurns([]);
    setBoot(null);             // the session left's; its fresh screen would say it
    setBlankIn(project ?? null);
    toChat();
  }

  async function startIn(
    project: string, prompt: string,
    opts?: { images?: string[]; title?: string; force?: boolean; cwd?: string; kind?: HeldPrompt["kind"]; onSession?: (id: string) => void },
  ): Promise<boolean> {
    openBlank(project);
    try {
      const { session } = await api.createSession(project, opts?.cwd, opts?.title);
      setSessions((prev) => [session, ...prev]);
      openSession(session.id, true);
      opts?.onSession?.(session.id);
      toChat();
      // Its profile's picks, else this browser's: what its composer shows once
      // it opens, not the picks of the session it was started from.
      const picks = runPicks(session, { model: settings.model, perm: settings.perm, effort: settings.effort },
                             profiles?.profiles.find((p) => p.id === session.profile_id) ?? null);
      return await send(prompt, opts?.images ?? [],
                        { sessionId: session.id, project, force: opts?.force, newAgent: session.agent ?? "claude",
                          ...(opts?.kind ? { picks: opts.kind.picks, ponytail: opts.kind.ponytail, style: opts.kind.style, flow: opts.kind.flow, pickOnce: true } : { picks }) });
    } catch (e) {
      setLoadingSession(false);
      notify("error", (e as Error).message);
      return false;
    }
  }

  // Pull a queued prompt out of a busy session into a fresh one, where it starts
  // immediately instead of waiting behind the current turn. Same project and
  // worktree; the view stays put and the new session shows up in the list.
  async function ejectQueued(itemId: string) {
    if (!sessionProject || !sessionId) return;
    try {
      const said = await eject({
        rows: async (sid) => (await api.queue(sid)).items,
        create: async () => (await api.createSession(sessionProject, selected?.cwd ?? undefined)).session,
        move: queue.move, archiveUnused: api.archiveUnused,
      }, sessionId, itemId);
      if (said) notify("error", said);
    } catch (e) {
      notify("error", (e as Error).message);
    } finally {
      // Not loadSessions: it joins a read already on its way, which may still list a session just put away.
      void queryClient.invalidateQueries({ queryKey: main.sessions().queryKey });
    }
  }

  async function selectProject(rel: string) {
    selectProjectBg(rel);
    // The list on screen almost always has this project's sessions already; hit
    // the network only when it doesn't (a session created since the last poll).
    const cur = sessions.find((s) => s.project === rel)
      ?? (await loadSessions()).find((s) => s.project === rel);
    if (cur) openSession(cur.id);
  }

  /** A new session in `project`, in `branch`'s worktree when given; `draft`
   *  waits in its composer, unsent (the RIVENDELL tab's WORK ON IT). */
  /** A new session in `project` (the new session's id, or null when it couldn't be made).
   *  `cwd` names the checkout outright: BRANCHES' detached one has no branch to name it by. */
  async function newSession(project: string, draft?: string, branch?: string, title?: string, cwd?: string,
                            node?: { node: string; always: boolean }, butler?: boolean): Promise<string | null> {
    openBlank(project);
    try {
      // A node's own key (the sidebar on that node) for a project this machine has too: the
      // chat files under this machine's key for it, as one started from ALL does, so ALL
      // lists it in that project's one row; on this machine it starts in its checkout, on
      // a node in that node's (`node_project`).
      const row = node && rowOf(project);
      if (row && "" in row.on) project = row.on[""];
      if (node?.always) {
        // Its answer is the Nodes state: NEW SESSION's default device reads the new pick now,
        // not at the next poll.
        const info = await api.nodesAction({ action: "pref", project, node: node.node, node_project: row?.on[node.node] });
        if (info.self) queryClient.setQueryData(main.nodes().queryKey, info);
      }
      const { session } = await api.createSession(project, cwd, title, branch,
        node ? { node: node.node, node_project: row?.on[node.node] } : undefined, butler);
      setSessions((prev) => [session, ...prev]);
      if (draft) setDrafts((d) => ({ ...d, [session.id]: draft }));
      openSession(session.id, true);
      return session.id;
    } catch { setLoadingSession(false); return null; }
  }

  /** Make a chat the Butler, or have it step down (bridge/butler.py). The lists re-read on it (lib/queries
   *  CHANGES); the open chat's brief is patched now so its board comes or goes at once. A bridge from
   *  before the route 404s: say to restart it. */
  async function butlerSwitch(id: string, on: boolean) {
    try {
      await (on ? api.butlerElevate(id) : api.butlerStepDown(id));
      setSessions((prev) => prev.map((x) => (x.id === id ? { ...x, butler: on } : x)));
    } catch (e) {
      const m = (e as Error).message;
      notify("error", /^(HTTP 404|not found)$/i.test(m) ? "Restart the bridge (⟳) to use the Butler." : m);
    }
  }

  /** Take a Butler out of its project title's shortcuts, or put it back (bridge/butler.py set_dismissed).
   *  Its row and its pin stay. One Undo at a time; after it, your next message is the way back. */
  const dismissedPill = useRef(0);
  async function butlerDismiss(s: SessionBrief, on: boolean) {
    const mark = (v: boolean) => setSessions((prev) => prev.map((x) => (x.id === s.id ? { ...x, butler_dismissed: v } : x)));
    dropPill(dismissedPill.current);
    mark(on);
    try {
      await api.butlerDismiss(s.id, on);
    } catch (e) {
      mark(!on);
      const m = (e as Error).message;
      notify("error", /^(HTTP 404|not found|No such route\.)$/i.test(m) ? "Restart the bridge (⟳) to dismiss a Butler." : m);
      return;
    }
    if (on) dismissedPill.current = notify("info", `${butlerName(s)} shortcut dismissed`, undefined, {
      sub: "Hidden from the project title until you message it. The chat is unchanged.", ttl: 8000,
      actions: [{ label: "Undo", run: () => void butlerDismiss(s, false) }],
    });
  }

  /** A push button's HANDLE IN A NEW SESSION: a session on the branch that
   *  failed to push, with git's message as its unsent draft (lib/pushfailed). */
  function pushFailedSession(project: string | null | undefined, branch: string | null | undefined, output: string) {
    handOffSession(project, branch, pushFailedDraft(branch, output));
  }

  /** OPEN on something a teammate sent: a session opens read only (TeamPanel
   *  shows a picture and downloads a file itself); either way its sender hears. */
  function openReceived(r: Received) {
    if (r.kind === "session" && r.session) { openSession(r.session); toChat(); }
    if (!r.opened) void api.teamState(r.id, "opened").then(() => void loadTeam(), () => { /* best effort */ });
  }

  async function dismissShare(id: string, wasOpen = false) {
    try {
      await api.teamState(id, "dismissed");
      if (wasOpen) openBlank();      // the read-only session it was is gone
      await loadSessions();
      void loadTeam();
    } catch (e) {
      notify("error", (e as Error).message);
    }
  }

  /** CONTINUE HERE: a session of your own in your checkout of their repository,
   *  their code on a branch of its own when it came, their transcript and pictures
   *  in the composer, and the opening prompt left unsent. When the repository isn't
   *  cloned here, CLONE & INSTALL clones it first and installs it in the folder the
   *  session runs in. A session continues under their project or not at all: the
   *  project you have open is other work (Erfan's osanwe session once landed in
   *  rivendell that way). A picture or a file has no project, so it goes in the open one. */
  const continuing = useRef(new Set<string>());
  const [contStep, setContStep] = useState<{ id: string; text: string } | null>(null);   // on the button pressed
  // Where a session that came from no repository goes: the picker's question, answered by onDone.
  const [pick, setPick] = useState<{ title: string; text: string; done: (rel: string | null) => void } | null>(null);
  const pickProject = (title: string, text: string) =>
    new Promise<string | null>((done) => setPick({ title, text, done: (rel) => { setPick(null); done(rel); } }));
  async function continueShare(id: string, kind: ShareKind = "session", into?: "yours" | "new") {
    if (continuing.current.has(id)) return;      // a second click while the first sets up
    continuing.current.add(id);
    try {
      if (into === "yours") { await continueInYours(id); return; }
      let plan = await api.teamContinue(id);
      let cwd: string | null = null;             // where to install: the new checkout, or the worktree their code goes into
      const then = plan.code     // their changes go in first, so the tap is consent to their install scripts too
        ? `install it with ${plan.from}'s changes (that runs their install scripts), and continue their session there?`
        : `install it, and continue ${plan.from}'s session there?`;
      if (!plan.project && plan.repo && plan.clone && await askConfirm(
        `Clone ${plan.repo} into ${plan.clone}, ${then} It isn't cloned here.`, { ok: "Clone & install" })) {
        setContStep({ id, text: "CLONING…" });
        try {
          cwd = (await api.teamClone(id)).path;
          void refreshProjects();
          plan = await api.teamContinue(id);
        } catch (e) { notify("error", (e as Error).message); }
        setContStep(null);
      }
      if (!plan.project && kind === "session" && !plan.repo) {
        // No repository at all (a plain folder): it goes where you say, never silently into the open one.
        const where = team?.inbox.find((r) => r.id === id)?.meta.project;
        const who = (plan.from ?? "A teammate").split(" ")[0];
        const rel = await pickProject(`Where should ${who}'s session continue?`,
          `It ran in ${typeof where === "string" && where ? where : "a folder"} on ${who}'s machine, a folder with no git repository, `
          + "so there's no checkout of it here to find. Pick one of your projects to continue it in.");
        if (!rel) { notify("info", "Nothing was continued."); return; }
        plan = await api.teamContinue(id, { project: rel });
      }
      let project = plan.project;
      const branch = plan.branch ?? undefined;
      if (!project && kind === "session") {
        notify("info", plan.repo ? `${plan.repo} isn't cloned here, so nothing was continued.`
          : "Their project isn't on this machine, so nothing was continued.");
        return;
      }
      if (!project) {
        if (!activeProject) { notify("error", "Pick a project to continue it in first."); return; }
        project = activeProject;
      }
      let tree: string | undefined;              // the worktree their code went into
      if (branch) {
        const wt = await api.worktreeAdd(project, branch, plan.base ?? undefined);
        if (!wt.ok || !wt.path) {
          notify("error", `Couldn't make the ${branch} worktree: ${wt.output?.trim() || "git refused"}`);
          return;
        }
        await api.teamUnpack(id, wt.path).catch((e: Error) => notify("info", e.message));
        tree = wt.path;
        if (cwd) cwd = wt.path;
      }
      if (cwd) {
        setContStep({ id, text: "INSTALLING…" });
        await api.teamInstall(id, cwd).then(({ steps }) => {
          const bad = steps.filter((s) => !s.ok);
          const where = (s: InstallStep) => s.cmd + (s.dir === "." ? "" : ` in ${s.dir}/`);
          if (bad.length) notify("error", `${where(bad[0])} failed: ${bad[0].why}${bad.length > 1 ? ` (+${bad.length - 1} more)` : ""}`);
          else notify("info", steps.length ? `Installed: ${steps.map(where).join(", ")}` : "Cloned. No lockfile here, so nothing was installed.");
        }, (e: Error) => notify("error", e.message));
      }
      if (kind === "session" && into !== "new") {
        // CONTINUE HERE: their session as yours, its history here and the composer empty. The
        // bridge carries that history to Claude with your first prompt (bridge/team.py seed).
        const { session } = await api.teamAdopt(id, project, tree);
        await loadSessions();
        openSession(session.id);
        toChat();
        void loadTeam();
        return;
      }
      // NEW SESSION FROM IT (and a picture or a file): a new session, their work attached, the prompt drafted.
      const sid = await newSession(project, plan.draft, branch, plan.title ?? undefined);
      if (!sid) { notify("error", "Couldn't start the session; nothing was marked continued."); return; }
      setAttachFor({ sid, files: plan.attachments });
      void api.teamState(id, "continued", sid).then(() => void loadTeam(), () => { /* best effort */ });
    } catch (e) {
      const m = (e as Error).message;
      notify("error", m === "not found" ? "Restart the bridge to continue shares here." : m);
    } finally {
      continuing.current.delete(id);
      setContStep(null);
    }
  }

  /** CONTINUE IN YOURS: a newer state of a thread you have (an update to one you continued,
   *  or your own session sent back) goes into your session in it: only what's new attached
   *  (update.md and its pictures), their code on a branch of its own named in the draft, and
   *  the prompt left unsent, ahead of any draft you had there. */
  const [cameBack, setCameBack] = useState<Record<string, string>>({});    // session -> its BackPill, until you send
  async function continueInYours(id: string) {
    const plan = await api.teamContinue(id, { into: "yours" });
    const sid = plan.session;
    if (!sid) { notify("error", "There's no session of yours in this thread any more."); return; }
    if (plan.branch && plan.project) {
      const wt = await api.worktreeAdd(plan.project, plan.branch, plan.base ?? undefined);
      if (!wt.ok || !wt.path) {
        notify("error", `Couldn't make the ${plan.branch} worktree: ${wt.output?.trim() || "git refused"}`);
        return;
      }
      await api.teamUnpack(id, wt.path).catch((e: Error) => notify("info", e.message));
    }
    const row = team?.inbox.find((r) => r.id === id);
    const n = row?.new_turns ?? 0;
    setCameBack((m) => ({ ...m, [sid]: `${row?.relation === "back" ? "back from" : "update from"} ${(plan.from ?? "a teammate").split(" ")[0]}`
      + ` · ${n} turn${n === 1 ? "" : "s"}` }));
    setDrafts((d) => ({ ...d, [sid]: [plan.draft, d[sid]].filter(Boolean).join("\n\n") }));
    openSession(sid);
    toChat();
    setAttachFor({ sid, files: plan.attachments });
    void api.teamState(id, "continued", sid).then(() => void loadTeam(), () => { /* best effort */ });
  }

  /** The GIT tab's HANDLE IN A NEW SESSION: a session on that tree, the draft
   *  (git's refusal, or a diverged branch's merge) unsent. */
  function handOffSession(project: string | null | undefined, branch: string | null | undefined, draft: string) {
    if (!project) return;
    void newSession(project, draft, branch || undefined);
    toChat();
  }

  async function worktreeSession(rel: string, branch: string, create: boolean, parent?: string) {
    // From a node's list (lib/nodescope) a worktree is cut here, in this machine's copy;
    // NewSessionPop offers one only for a chat that starts on this machine.
    if (rel.startsWith("@")) {
      const here = rowOf(rel)?.on[""];
      if (here === undefined) { notify("error", "This project isn't on this machine: a worktree starts on the machine that has it."); return; }
      rel = here;
    }
    openBlank(rel);
    // `git worktree add` checks out the whole tree — seconds on a big repo, spent
    // on a blank chat that says nothing about what it's waiting for. Same boot
    // line a starting child gets; the transcript's first poll clears it.
    setBoot(create ? `cutting worktree ${branch}` : `checking out ${branch}`);
    try {
      const wt = await api.worktreeAdd(rel, branch, parent, create);
      if (!wt.ok) { setBoot(null); setLoadingSession(false); notify("error", wt.output || "worktree failed"); return; }
      setBoot(`moving into ${wt.rel}`);
      const { session } = await api.createSession(rel, wt.path);
      await loadSessions();
      openSession(session.id, true);
    } catch (e) { setBoot(null); setLoadingSession(false); notify("error", (e as Error).message); }
  }

  /** NEW PROJECT. Resolves to the notices that wait for a yes (nothing was
   *  done), or null once the project is open; rejects with the bridge's reason,
   *  which the form shows beside the field that caused it. */
  async function createProject(body: NewProjectBody): Promise<NewProjectNote[] | null> {
    const r = await api.createProject(body);
    if (r.confirm) return r.confirm;
    if (!r.project) return null;
    try {
      void refreshProjects();
      if (body.node) {
        // Another machine's project ("@<node>/<path>"): its list is the nodes poll, and
        // there's no folder here to make active (the chat runs there).
        void reread(main.nodeProjects().queryKey);
      } else {
        await selectProject(r.project.rel);
      }
      // Made while a workspace other than DEFAULT is open: it belongs there, so it stays in view.
      if (ws.cur !== DEFAULT_WS) await putInWorkspace(r.project.rel, ws.cur).catch((e) => notify("error", (e as Error).message));
      await loadSessions();
      if (r.session && r.job_id) markWorking(r.session.id);
      if (r.session) openSession(r.session.id);
      toChat();
      for (const n of r.notes ?? []) notify("info", n);
    } catch (e) { notify("error", (e as Error).message); }
    return null;
  }

  /** A sidebar group key into workspace `id`, in the set the sidebar shows (a node's own
   *  on that node's list, keyed by its own path there). DEFAULT is having no assignment. */
  async function putInWorkspace(key: string, id: string) {
    const set = ws.set;
    if (!set) return;
    const k = onNode ? keyThere(key, onNode) : key;
    const assign = { ...set.assign };
    if (id === DEFAULT_WS) delete assign[k]; else assign[k] = id;
    if (onNode) await saveNodeWorkspaces(onNode, set.workspaces, assign);
    else await saveWorkspaces(set.workspaces, assign);
  }

  function openFromHistory(s: EnrichedSession) {
    // Seed the list so the header/composer know this session before a poll
    // does; loadSessions keeps the open one even when the backend list omits it.
    setSessions((prev) => prev.some((x) => x.id === s.id) ? prev : [s, ...prev]);
    openSession(s.id);
    toChat();
    if (s.project !== activeProject && !isReadOnly(s.origin)) selectProjectBg(s.project);
  }

  function replayBoot() {
    setSettingsOpen(false);
    setShowDashboard(false); setBooting(true);
  }

  // Animated context-menu close (design closeCtxAnim — ctxOut plays, then unmount).
  function closeCtx() {
    if (ctxTimer.current) window.clearTimeout(ctxTimer.current);
    setCtxClosing(true);
    ctxTimer.current = window.setTimeout(() => { setCtxMenu(null); setCtxClosing(false); }, 165);
  }

  // Optimistic locally, then persisted through the bridge (project_config.json)
  // so the choice outlives this browser — the poll would undo a local-only flip.
  function setHidden(rels: string[], hide: boolean) {
    setHiddenProjects((p) => {
      const next = { ...p };
      for (const rel of rels) next[rel] = hide;
      return next;
    });
    void Promise.all(rels.map((rel) =>
      api.setProjectSettings({ project: rel }, { hidden: hide }).catch(() => null),
    )).then(() => refreshProjects());
  }

  // Display only: the rel path stays the key, so nothing moves and no session
  // is orphaned. Blank clears back to the directory name.
  function renameProject(rel: string, name: string) {
    void api.setProjectSettings({ project: rel }, { name })
      .catch(() => null)
      .then(() => refreshProjects());
  }

  // TODO(phase2-data): local-only import — no bridge endpoint to attach a repo yet.
  // --- derived ---
  // The chats the sidebar lists on its machine (lib/nodescope): every machine's on ALL, each
  // as it lists there; on a node, its chats under its own project keys.
  const viewSessions = useMemo(() => scopedSessions(sessions, scope, mergedKey), [sessions, scope, mergedKey]);
  // On a node: what that node hides, under this machine's keys for its projects.
  const scopeHidden = useMemo<Record<string, boolean>>(() => (onNode
    ? Object.fromEntries((nodeInfo?.hidden ?? []).map((rel) => [keyOfNode(onNode, rel), true]))
    : hiddenProjects), [onNode, nodeInfo?.hidden, hiddenProjects]);
  const projectGroups = useMemo<ProjectGroup[]>(() => {
    const byProj = new Map<string, SessionBrief[]>();
    // Every session a Rivendell job started lists under one group, wherever it
    // ran (lib/jobs), so a folder that only ever held jobs is no project. Every
    // session a teammate sent lists under Shared the same way, and every one
    // the Claude app started in no project under Claude app (lib/outside).
    for (const s of viewSessions) {
      if (isDeviceRun(s.origin)) continue;   // a teammate's run, in "/": no project of yours
      const key = jobGroup(s);
      const arr = byProj.get(key) ?? [];
      arr.push(s);
      byProj.set(key, arr);
    }
    if (onNode) {
      // On a node: every project it lists, as its own sidebar would.
      for (const rel of nodeInfo?.projects ?? []) {
        const key = keyOfNode(onNode, rel);
        if (!byProj.has(key)) byProj.set(key, []);
      }
    } else {
      // Opening a job, or a session from outside your projects, selects the folder
      // it ran in; that is no reason to list it.
      if (activeProject && !byProj.has(activeProject)
          && !(selected && (isJob(selected) || isClaudeApp(selected)) && selected.project === activeProject))
        byProj.set(activeProject, []);
      for (const rel of discovered) if (!byProj.has(rel)) byProj.set(rel, []);
      if (scope === ALL) for (const key of remoteOnly.keys()) if (!byProj.has(key)) byProj.set(key, []);
    }
    const groups: ProjectGroup[] = [];
    for (const [rel, ss] of byProj) {
      ss.sort((a, b) => b.updated - a.updated);
      const running = ss.some((s) => {
        const st = statusMap.get(s.id)?.state;
        return st === "working" || st === "awaiting" || st === "live";
      });
      groups.push({
        // The name you gave the project, else its basename — the PROJECTS panel
        // groups rows under a parent-path header, so the org context lives on
        // the group, not the row.
        // A node's project on ALL says whose it is; on that node's own list it needs no saying.
        rel, name: rel === JOBS_REL ? JOBS_NAME : rel === SHARED_REL ? SHARED_NAME : rel === APP_REL ? APP_NAME
          : onNode ? projectName(rel)
          : remoteOnly.get(rel) ?? (rel.startsWith("@") ? `${projectName(rel)} · ${nodeName(splitRemoteKey(rel)?.node) ?? "node"}` : projectName(rel)),
        badge: gitBadges.get(rel), sessions: ss.slice(0, 3), sessionCount: ss.length, running,
        missing: ss.length > 0 && ss.every((s) => s.missing),
      });
    }
    // Alphabetical by path — a fixed order. Activity sorting reshuffled rows
    // on every session update, and zero-session ties followed Map insertion
    // order, so selecting a project moved it (and others) under the cursor.
    groups.sort((a, b) => a.rel.localeCompare(b.rel));
    return groups;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- nodeName reads pairedNodes, listed
  }, [viewSessions, gitBadges, statusMap, activeProject, discovered, labelVersion, selected, remoteOnly, onNode, nodeInfo, scope, pairedNodes]);

  // The sidebar shows one workspace (lib/workspaces): a group key assigned
  // elsewhere is out of every tab, PLUGINS included, so it is filtered here
  // rather than by HIDE, which PLUGINS deliberately ignores.
  // On a node: its workspaces, keyed by its own paths (lib/nodescope keyThere).
  const localWs = useWorkspaces();
  const nodeWs = useNodeWorkspaces(onNode);
  const ws = onNode ? nodeWs : localWs;
  // The bridge says where each session lists (bridge/workspaces.resolve); a group goes
  // where its sessions do, one with none yet by the listing (lib/folderrules). A folder
  // ruled Hidden joins HIDE's map below: out of the sidebar, still in PLUGINS.
  // On a node the session's own `workspace` is no answer: this machine's bridge resolved it
  // against this machine's set (its ids, its rules), and the node's set names other ids, so a
  // project with chats matched none of the node's workspaces and listed nowhere. There the
  // node's own set decides, by the project's path there.
  const wsOf = useCallback((s: SessionBrief) => onNode
    ? workspaceOf(ws.set, keyThere(jobGroup(s), onNode))
    : sessionWorkspace(ws.set, s, jobGroup(s)), [ws, onNode]);
  const groupWs = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of viewSessions) { const k = jobGroup(s); if (!m.has(k)) m.set(k, wsOf(s)); }
    return m;
  }, [viewSessions, wsOf]);
  const keyWs = useCallback((key: string) => groupWs.get(key) ?? workspaceOf(ws.set, onNode ? keyThere(key, onNode) : key), [groupWs, ws, onNode]);
  const inWs = useCallback((key: string) => { const id = keyWs(key); return id === ws.cur || id === HIDDEN_WS; }, [keyWs, ws.cur]);
  const hiddenAll = useMemo<Record<string, boolean>>(() => {
    const out = { ...scopeHidden };
    for (const [k, id] of groupWs) if (id === HIDDEN_WS) out[k] = true;
    return out;
  }, [scopeHidden, groupWs]);
  // A project key's folder on disk. On a node's list an outside folder keeps its "~" key (keyOfNode): that node's home.
  const projectDirOf = useCallback((key: string) =>
    projectPath(onNode && key.startsWith("~") ? `@${onNode}/${key}` : key, projectsQ.data, nodeProjectsQ.data?.nodes),
  [onNode, projectsQ.data, nodeProjectsQ.data]);
  // A project head's hover: its folder, and on ALL which machine it's on, by name. Never the
  // "@<node id>" key: a node too old to say where its projects folder is shows its own path.
  const projectHoverOf = useCallback((key: string) => {
    const r = splitRemoteKey(onNode && key.startsWith("~") ? `@${onNode}/${key}` : key);
    const dir = projectDirOf(key) ?? (r ? r.rel.replace(/^\/~/, "~") : key);
    return r && !onNode ? `${dir}\non ${nodeName(r.node) ?? "another machine"}` : dir;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- nodeName reads pairedNodes
  }, [projectDirOf, onNode, pairedNodes]);
  // A spin-off's way back: the chat whose card started it (bridge/spinoffs.py), as the sessions list has it now.
  const spunFrom = useMemo(() => {
    const from = selected?.spun_from;
    if (!selected || !from?.session) return null;
    const chat = sessions.find((x) => x.id === from.session);
    const src = sourceOf(selected, sessions)!;
    const sib = siblings(selected, sessions);
    return { id: from.session, title: src.title, closed: src.closed, project: chat?.project ?? "", keys: from.keys ?? [],
             sibs: sib.list.map((x) => x.id), at: sib.i };
  }, [selected, sessions]);
  const sidebarSessions = useMemo(() => viewSessions.filter((s) => !s.parent_session && !s.ticket_of && [ws.cur, HIDDEN_WS].includes(wsOf(s))), [viewSessions, wsOf, ws.cur]);
  const sidebarOldTasks = useMemo(() => scopedSessions(oldTasks, scope, mergedKey).filter((s) => !s.ticket_of && [ws.cur, HIDDEN_WS].includes(wsOf(s))),
    [oldTasks, scope, mergedKey, wsOf, ws.cur]);
  // Ticket and merge sessions fold under their super session's row instead of listing on their own.
  const ticketKids = useMemo(() => {
    const m = new Map<string, SessionBrief[]>();
    for (const s of sessions) if (s.ticket_of) m.set(s.ticket_of, [...(m.get(s.ticket_of) ?? []), s]);
    return m;
  }, [sessions]);
  // A Butler's task chats: they lift its row (working, needs you) though they list on their own.
  const liftKids = useMemo(() => {
    const m = new Map(ticketKids);
    for (const s of sessions) {
      const b = s.butler_of?.butler;
      if (b && !s.ticket_of) m.set(b, [...(m.get(b) ?? []), s]);
    }
    return m;
  }, [sessions, ticketKids]);

  // HIDE keeps a project out of the sidebar. SessionsPanel drops its sessions
  // itself, as PLUGINS still lists the runs of a hidden folder or group.
  const mysticalProjects = useMemo(() => projectGroups.filter((g) => g.rel.startsWith("/"))
    .map((g) => ({ rel: g.rel, name: g.name })).sort((a, b) => a.name.localeCompare(b.name)), [projectGroups]);
  const visibleGroups = projectGroups.filter((g) => !hiddenAll[g.rel] && inWs(g.rel));

  // Prompt state the session list flags, so work you left mid-flight is visible
  // from anywhere: a check still running, a card waiting on you, unsent text.
  const promptFlags = useMemo(() => {
    const m = new Map<string, PromptFlag>();
    for (const sid of Object.keys(drafts)) if (drafts[sid].trim()) m.set(sid, "draft");
    for (const sid of Object.keys(trays)) m.set(sid, "draft");
    for (const sid of Object.keys(heldMap)) m.set(sid, "held");
    for (const sid of Object.keys(checkingMap)) m.set(sid, "checking");
    return m;
  }, [drafts, trays, heldMap, checkingMap]);

  // What's going on in the workspaces you aren't looking at: per workspace, its
  // chats the sidebar would flag (ASK, waiting on you; DONE, finished and
  // unopened) and the ones running (WORK), so the switch can say a hidden one
  // wants you or is busy. Read-only runs and what you hid never count, as in the
  // sidebar's own lanes; nor does a finish the filter keeps out of them, unless
  // a star or a prompt of yours keeps it in.
  const wsNews = useMemo(() => {
    const m = new Map<string, WsNews>();
    for (const s of viewSessions) {
      if (isReadOnly(s.origin) || hiddenAll[s.project] || hiddenAll[jobGroup(s)]) continue;
      const id = wsOf(s);
      if (id === ws.cur || id === HIDDEN_WS) continue;
      const lane = resolve(statusMap.get(s.id), doneIds.has(s.id), promptFlags.get(s.id)).lane;
      const listed = shows(showKinds, s) || stars.has(s.id) || promptFlags.has(s.id);
      const k = lane === "ask" ? "ask" : lane === "work" ? "work" : lane === "done" && listed ? "done" : null;
      if (!k) continue;
      const n = m.get(id) ?? { ask: 0, done: 0, work: 0 };
      n[k] += 1;
      m.set(id, n);
    }
    return m;
  }, [viewSessions, ws, wsOf, hiddenAll, statusMap, doneIds, promptFlags, showKinds, stars]);

  // The open session's working tree — its worktree branch when it has one.
  // A helper whose chat isn't in the list has no project of its own to report.
  // A chat on another machine (one that machine listed here, or one of ours that runs there):
  // the right sidebar shows that machine's copy of its project, by its key there (lib/machine
  // sends every read and write for it through the node proxy).
  const remoteAt = selected?.node && selected.node_project ? remoteKey(selected.node, selected.node_project) : null;
  const sessionProject = remoteAt ?? ((selected?.parent_session && !selected.project ? null : selected?.project) ?? activeProject);
  // The file on screen in the Main area, when it is this chat's project's: FILES marks it.
  const shownItem = paneId ? itemOf(paneId) : null;
  const shownFile = shownItem?.kind === "file" && shownItem.project === sessionProject ? shownItem.path : null;
  // The chats on other machines, by their id there: DOCS, DESIGN, VIEWS, WORK, COUNCIL and the
  // SESSION meter of one read that machine's (lib/machine).
  useEffect(() => {
    for (const s of [...sessions, ...oldTasks]) setChatRoute(s.id, s.node && s.node_session ? s.node : null, s.node_session);
  }, [sessions, oldTasks]);
  // What SKILL ROUTER reads besides the composer's text (Composer routeCtx), rebuilt when the
  // turns change rather than per keystroke. None while a session loads: its turns are still the last one's.
  // The cwd is the session's checkout, whose tickets a worktree session works on; a turn you
  // stopped reads "done" but its flow step never finished, so it is "stopped" here.
  const routeCwd = remoteAt ? undefined : selected?.work_cwd || selected?.cwd || undefined;
  const routeCtx = useMemo(() => {
    const last = turns.at(-1);
    return sessionProject && !loadingSession ? {
      project: sessionProject, cwd: routeCwd, prompts: turns.slice(-6).map((t) => t.prompt),
      lastStatus: last?.events.some((e) => e.type === "stopped") ? "stopped" : last?.status, first: turns.length === 0,
    } : undefined;
  }, [sessionProject, routeCwd, loadingSession, turns]);
  // This machine's git reads a chat on a node at the wrong checkout: its main checkout there.
  const sessionBranch = remoteAt ? undefined : selected?.branch;
  // Inspection only replaces the Git pane. FILES, terminals and the running chat stay put.
  const [viewGit, setViewGit] = useState<InspectTarget | null>(null);
  const inspection = viewGit?.session === sessionId ? viewGit : null;
  useEffect(() => { setViewGit(null); }, [sessionId]);
  const inspectGit = (target: InspectTarget) => {
    setViewGit(target);
    patchSettings({ rightTab: "git", rightOpen: true });
  };
  // What the session wrote, for FILES' ✦ marks, relative to the tree FILES shows:
  // the worktree its shell moved into, else its run dir.
  const filesEdits = useMemo(() => sessionEdits(turns, selected?.work_cwd || selected?.cwd),
    [turns, selected?.work_cwd, selected?.cwd]);
  // A chat switch draws the chat first. Reads that only feed the rail's counts and the
  // background fetch wait until its transcript has landed and the page is idle (at most
  // 1.5 s more): on a repo on a paired machine the branch read alone was 74 KB, read twice
  // because the fetch it set off re-read it, all inside the switch.
  const [settledFor, setSettledFor] = useState<string | null>(null);
  useEffect(() => {
    if (!sessionId || loadingSession) return;
    const id = sessionId;
    if (typeof window.requestIdleCallback !== "function") {   // Safari's web views
      const t = window.setTimeout(() => setSettledFor(id), 300);
      return () => window.clearTimeout(t);
    }
    const h = window.requestIdleCallback(() => setSettledFor(id), { timeout: 1500 });
    return () => window.cancelIdleCallback(h);
  }, [sessionId, loadingSession]);
  const settled = !sessionId || settledFor === sessionId;
  // BRANCHES (lib/branchrows): one read of the open repo's branches feeds the tab,
  // the rail tile's LAND n and auto clean-up (the tab header's broom). Read at once
  // with the tab open, else once the chat has settled (above).
  const branchesOpen = settings.rightOpen && settings.rightTab === "project" && settings.projectPage === "branches";
  const branchData = useBranches(sessionProject, branchesOpen, settled || branchesOpen);
  const branchView = useMemo<BranchView | null>(() => {
    if (!branchData.data) return null;
    const who = branchActivity(sessions, statusMap, sessionProject);
    const rows = shownRows(branchData.data.branches, branchData.data.base, sessionBranch ?? null, who.activity, branchData.prs, who.titles);
    return { base: branchData.data.base, rows, tree: branchTree(rows), picks: branchData.data.picks ?? {}, live: who.live, byBranch: who.byBranch };
  }, [branchData.data, branchData.prs, sessions, statusMap, sessionProject, sessionBranch]);
  const landCount = branchView?.rows.filter(landable).length ?? 0;
  // a branch someone used in the last half hour isn't cleaned up under them
  const recentBranches = useMemo(() => {
    const since = Date.now() / 1000 - 1800;
    return new Set(sessions.filter((s) => s.project === sessionProject && s.branch && s.updated > since).map((s) => s.branch!));
  }, [sessions, sessionProject]);
  // Never on another machine's repo: its own dashboard cleans up its branches.
  useAutoClean(settings.autoClean && !remoteAt, sessionProject, branchView?.rows ?? null, recentBranches, branchData.load);
  // The MAP chip and the window's MAP tab show only where the repo's own switch
  // (SETTINGS ▸ Projects ▸ Project map) is on; re-read when SETTINGS closes.
  const [mapOn, setMapOn] = useState(false);
  // Not for a project on another machine: MAP's page is a frame of this machine's.
  useEffect(() => {
    if (!ai.graph || !sessionProject || isRemoteProject(sessionProject) || settingsOpen) {
      if (!ai.graph || !sessionProject || isRemoteProject(sessionProject)) setMapOn(false);
      return;
    }
    let live = true;
    void queryClient.fetchQuery(code.graphState({ project: sessionProject })).then((g) => { if (live) setMapOn(g.repo_on !== false); })
      .catch(() => { if (live) setMapOn(false); });
    return () => { live = false; };
  }, [ai.graph, sessionProject, settingsOpen]);

  // The app running for this project, out of the dev servers the 3s state poll
  // already carries. ponytail: matched on the project, not the session's
  // worktree — one running app per project is the case that exists.
  const sessionRun = useMemo(
    () => (state?.servers ?? []).find(
      (s) => s.dir === sessionProject || s.project === sessionProject) ?? null,
    [state, sessionProject]);

  // The composer's addFiles, for the fresh screen's drop target (Terminal).
  const composerFiles = useRef<((files: FileList | File[], session?: string) => void) | null>(null);
  // CONTINUE HERE's attachments (the transcript as Markdown, the pictures): handed to
  // the composer once the session they were made for is open, and to no other.
  const [attachFor, setAttachFor] = useState<{ sid: string; files: { name: string; url: string }[] } | null>(null);
  useEffect(() => {
    if (!attachFor || attachFor.sid !== sessionId) return;
    const want = attachFor;
    let tries = 0;
    const id = setInterval(() => {
      if (!composerFiles.current && ++tries < 60) return;
      clearInterval(id);
      setAttachFor((a) => (a === want ? null : a));
      const sink = composerFiles.current;
      if (!sink || !want.files.length) return;
      void Promise.all(want.files.map(async (a) => {
        const r = await fetch(a.url);
        if (!r.ok) throw new Error(a.name);
        const b = await r.blob();
        return new File([b], a.name, { type: b.type || "application/octet-stream" });
      })).then((files) => sink(files, want.sid), () => notify("error", "Some of what they sent couldn't be attached."));
    }, 50);
    return () => clearInterval(id);
  }, [attachFor, sessionId]);

  // The open tree's git status, on the same 10s cadence as the project badges.
  // Read by the tree's own key, so a switch never shows the last session's
  // branch, and a tree opened before answers from its last status while this
  // read is on the way: the GIT tab keeps its shape instead of blanking and
  // filling back in.
  // The code tabs wait until the session list names the open session's branch: the project
  // fallback before it would ask every GIT and FILES read once more, on a key nobody keeps.
  const treeKnown = !sessionId || !!selected || !sessionsQ.isPending;
  const gitQ = useQuery({ ...code.git({ project: sessionProject ?? "", branch: sessionBranch || undefined }),
    enabled: !!sessionProject && treeKnown });
  // Not a repo / fetch failed — resolve to "no git" so the GIT tab's READING… clears instead of holding forever.
  const sessionGit = gitQ.data ?? (gitQ.isError ? NO_GIT : null);
  useEffect(() => { if (gitNonce) void reread([code.git.route]); }, [gitNonce]);

  // What the prompt box's kinds say on their rail (lib/kinds kindFacts), besides the git
  // status above: the session's newest check.
  const lastCheck = useMemo(() => lastCheckOf(turns), [turns]);

  // The open session's review run (bridge/council.py), for the GIT tile's tone (lib/council
  // railTile; COUNCIL's own tile left the rail for GIT ▸ Review, 2026-12-11) and GIT's push
  // warning: a light read (no git), every 3 s while it reviews or fixes, else every 15 s.
  // Held by session, so a switch never shows the last one's. While GIT is open this reads
  // Review's key (CouncilPanel councilRead): one poller, not two. A read that changes nothing
  // App shows (lib/council tileKey) keeps the brief held, so it doesn't re-render App. A bridge
  // from before the council: the tile stays calm.
  const councilHeld = useRef<{ sid: string; c: CouncilBrief } | null>(null);
  const heldCouncil = councilHeld.current?.sid === sessionId ? councilHeld.current.c : null;
  const councilLive = heldCouncil?.status === "reviewing" || heldCouncil?.status === "fixing";
  const councilOpen = settings.rightOpen && settings.rightTab === "git";
  const council = useQuery({ ...councilRead(sessionId ?? "", councilOpen && !councilLive), select: (c: CouncilBrief) => {
    const p = councilHeld.current;
    if (!p || p.sid !== sessionId || tileKey(p.c) !== tileKey(c)) councilHeld.current = { sid: sessionId ?? "", c };
    return councilHeld.current!.c;
  } }).data ?? heldCouncil;
  const councilTile = railTile(council);

  // Auto-fetch (/design-first auto-fetch): behind is only as true as the last
  // fetch, so every status read checks whether the open tree's repo is due
  // (lib/gitsync needsFetch) and fetches it while the window is visible. The GIT
  // tab's readout and its rail icon show it; `at` lets any later fetch that
  // lands, ⟳'s included, retire a failure. Keyed by project, not tree: a fetch
  // moves refs every worktree of the repo shares, and the branch half of the
  // tree's key can still be resolving when the first status lands.
  const [autoFetch, setAutoFetch] = useState<{ project: string; at: number; busy: boolean; error?: string } | null>(null);
  const fetchTried = useRef(new Map<string, number>());
  useEffect(() => {
    if (!sessionProject || document.hidden || !settled) return;
    const at = Date.now() / 1000;
    if (!needsFetch(sessionGit, at, fetchTried.current.get(sessionProject))) return;
    fetchTried.current.set(sessionProject, at);
    const project = sessionProject;
    setAutoFetch({ project, at, busy: true });
    void api.gitFetch(project, sessionBranch || undefined)
      .then((r) => (r.ok ? "" : r.output || "Fetch failed."), (e: Error) => e.message || "Fetch failed.")
      .then((error) => {
        setAutoFetch((cur) => (cur?.project !== project || cur.at !== at ? cur : error ? { project, at, busy: false, error } : null));
        setGitNonce((n) => n + 1);
      });
  }, [sessionGit, settled]);
  const treeFetch = autoFetch?.project === sessionProject ? autoFetch : null;

  // Unread lessons, for the LEARN tab's badge — the whole reason to open a tab
  // you are not already looking at. Every repo's, because the panel reads that
  // way too. One listdir per repo, so a slow tick is plenty.
  const lessons = useQuery({ ...rail.lessons({ project: "*" }), enabled: ai.learn }).data?.lessons ?? [];
  const unreadLessons = lessons.filter((l) => !lessonsRead.has(`${l.project ?? ""}::${l.file}`)).length;
  // The RIVENDELL tab exists only with a Rivendell connection to ask. Polled,
  // not only re-read when SETTINGS closes (where one is added or removed): a
  // link breaks with no dashboard event to say so, and the castle's dot and the
  // bell follow each connection's break (bridge/rivendell.py, alert_at — set
  // once per break, cleared when the link proves itself). Not polled at all
  // while Rivendell isn't installed: its route answers 404.
  const rivendell = useQuery({ ...setq.rivendell(), refetchInterval: 10000, enabled: !settingsOpen && !!plugins.rivendell }).data?.instances;
  // What the tab, the castle's dot and the bell read, so REMOVE clears all three
  // at once instead of leaving the last poll's connections on screen.
  const links = useMemo((): RivendellInstance[] => (plugins.rivendell ? rivendell ?? [] : []), [plugins.rivendell, rivendell]);
  const rivendellOn = links.length > 0;
  const rivendellDown = links.some((i) => i.enable && !!i.status?.alert_at);
  // TEAM (bridge/team.py, components/hud/TeamPanel): the roster, what teammates
  // sent here and what you sent. Polled while Rivendell is linked, since the rail
  // badge, the session menu's Send to teammate and the lightbox read it too.
  // after: who it went to, for whoever asked (a doc comment records it).
  const [sendWhat, setSendWhat] = useState<{ what: SendWhat; to?: string; after?: (t: Teammate) => void } | null>(null);
  // A share coming in has a bar (TeamPanel): each second until it's in, the 30 s look otherwise.
  const teamQ = useQuery({ ...rail.team(), enabled: rivendellOn,
    refetchInterval: (q) => (q.state.data?.receiving?.length ? 1000 : 30000) });
  const team: TeamOverview | null = rivendellOn ? teamQ.data ?? null : null;
  const teamFail = rivendellOn ? teamQ.error?.message ?? null : null;
  const loadTeam = useCallback(() => reread(rail.team().queryKey), []);
  const coming = team?.receiving?.length ?? 0;
  const teammates = team && !team.error ? team.roster : [];
  const teamNew = (team?.inbox.filter((r) => !seen(r)).length ?? 0) + coming;     // what SENT TO YOU shows, and what is coming
  // The lightbox's SEND, and a bell row for a picture or a file, reach here.
  const picTitle = useRef<string | null>(null);     // a picture sent from the lightbox is named after the open session
  picTitle.current = selected && !isReadOnly(selected.origin) && selected.title ? `${selected.title} · screenshot` : null;
  useEffect(() => {
    setLightboxSend(teammates.length ? (p) => setSendWhat({ what: { kind: "picture", ...p, title: picTitle.current ?? undefined } }) : null);
    const show = () => { setRvLens("team"); patchSettings({ rightTab: "rivendell", rightOpen: true }); };
    window.addEventListener("hud:team", show);
    return () => { window.removeEventListener("hud:team", show); setLightboxSend(null); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- patchSettings is a setter
  }, [teammates.length]);
  // A share opened any way (the bell, the sidebar, OPEN) is opened: tell its sender once.
  useEffect(() => {
    const share = selected?.team?.share;
    if (share && team?.inbox.some((r) => r.id === share && !r.opened))
      void api.teamState(share, "opened").then(() => void loadTeam(), () => { /* best effort */ });
  }, [selected?.team?.share, team, loadTeam]);
  // A break and its end are the bridge's news now (bridge/notices.py, rv_link);
  // the bell only borrows the connections for its RIVENDELL link bar.
  useEffect(() => { setLinks(links); }, [links]);
  // Uncommitted files in the open session's WORKING TREE — what the GIT tab
  // lists and what its rail badge counts. sessionGit is per-worktree, so two
  // branches of the same repo get their own number; gitBadges is only keyed by
  // project, so it's the fallback for the tick before sessionGit lands.
  const treeFiles = useMemo(() => (sessionGit ? fileCount(sessionGit.files ?? []) : null), [sessionGit]);
  const dirtyFiles = treeFiles ?? gitBadges.get(sessionProject ?? "")?.dirty ?? 0;
  // On a clean tree the badge says what the header's git dot used to: ↑n to
  // push, ↓n to pull, ↑↓ diverged.
  const gitSync = syncBadge(syncOf(sessionGit));

  // The open session waiting on another one (bridge/waits.py): its pill in the composer.
  const openWait = sessionId && statusMap.get(sessionId)?.state === "waiting" ? statusMap.get(sessionId) : undefined;
  const waitView = openWait?.on ? resolve(statusMap.get(openWait.on), false) : null;
  // The open session parked on a usage limit: the transcript's live card (LimitCard).
  const openStatus = sessionId ? statusMap.get(sessionId) : undefined;
  const limitLive = useMemo(() => (sessionId && openStatus?.state === "parked" && openStatus.kind === "limit"
    ? { session: sessionId, status: openStatus } : null), [sessionId, openStatus]);
  // The open session answered with tasks still running in its process. A steer
  // lands there as a follow-up turn and they keep running (runner.steer takes a
  // turn waiting on background commands); STOP ends them.
  const openBg = openStatus?.state === "background" ? openStatus.bg?.length ?? 0 : 0;
  const waitAction = async (action: "resume" | "cancel") => {
    if (!sessionId) return;
    try {
      await api.waitAction(sessionId, action);
      setStatusMap((m) => { const n = new Map(m); n.delete(sessionId); return n; });
    } catch (e) {
      notify("error", `Couldn't ${action} the wait: ${(e as Error).message}`);
    }
  };

  // The login the open session spends: its turn in flight's, else the one its
  // next turn takes. The MODEL menu shows that login, so
  // a profile pick or a fallback handover moves them at once: every login's
  // meter is already in `accounts`. The default login still reads /local/usage,
  // which carries its per-model caps on an older bridge too.
  const spendSlot = spendingSlot(selected);
  const spender = accounts.find((a) => a.slot === spendSlot) ?? null;
  // USAGE's tile is that login's window as a ring: the PROFILE chip's window
  // (chipWindow), printed as a number only once it runs low.
  // Every provider account's meter (bridge/provider_usage). A chat on another agent
  // (Codex, Kimi) spends its own account, so the ring and the composer read that one.
  const providerMeters = useQuery(main.providerUsage()).data?.providers;
  const onAgentChat = !!selected?.agent && selected.agent !== "claude";
  const agentMeter = onAgentChat ? meterFor(providerMeters, selected!.agent, selected!.account ?? "") : null;
  const usageWin = onAgentChat ? chipWindow(meterWindows(agentMeter)) : chipWindow(loginWindows(spender));

  // PROJECT's tile (lib/projectpane projectTile): the tasks that wait on you (bridge/worklist.py
  // groups them; one whose chat asks you something counts too). Branches ready to land show on
  // the overview's Branches row, not here.
  const workQ = useQuery({ ...main.worklist({ session: sessionId ?? "", project: "" }), refetchInterval: 4000, enabled: multiOn && !!sessionId });
  const workItems = (workQ.data as { items?: { group: string; sessions?: string[] }[] } | undefined)?.items;
  const askingNow = useNeeds();
  const workNeeds = multiOn && sessionId && !workQ.isError
    ? (workItems ?? []).filter((i) => i.group === "needs" || askingNow.some((a) => i.sessions?.includes(a.subject))).length : 0;
  const projectTileNow = projectTile(workNeeds);

  // The chat's code-like words, for the composer to complete. Only on a new turn or a finished one:
  // a streamed chunk doesn't change what's worth offering.
  const turnsDone = turns.filter((t) => t.status !== "running").length;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const chatWords = useMemo(() => codeWords(turns), [sessionId, turns.length, turnsDone]);

  const waitsOnYou = turns.some((t) => t.pending.length > 0);
  // HOME's sky follows the hour; the cap holds its top while HOME is open.
  const [almanacAsk, setAlmanacAsk] = useState(0); // HOME's big clock bumps it: the cap's Almanac opens
  const homeSky = skyFor(parseInt(tele.clock.slice(0, 2), 10) || 0);
  const rightTabs: PanelTab[] = [
    {
      id: "home", short: "HOME", label: "Home", icon: <House {...RAIL} />, ownScroll: true, group: "home",
      hint: "the time, the sky and what shipped today",
      render: () => <HomePanel clock={tele.clock} weather={weather} sky={homeSky} onClock={() => setAlmanacAsk((n) => n + 1)} onOpen={(id) => { openSession(id); toChat(); }} />,
    },
    // TURNS and FLOW in one: the session's turns, path, window, time and tokens.
    {
      id: "session", short: "SESSION", label: "Session", icon: <Activity {...RAIL} />, ownScroll: true, group: "session",
      ask: waitsOnYou, hint: waitsOnYou ? "one waits on you" : undefined,
      render: () => (
        <SessionPanel key={sessionId ?? ""} sessionId={sessionId} turns={turns} scrollRef={scrollRef} nav={transcriptNav} following={atBottom}
          max={selected?.ctx_window ?? 1_000_000} butler={selected?.butler ? selected.id : selected?.butler_of?.butler} butlerTask={selected?.butler_of?.seq}
          onJump={(id, key) => { toChat(); void jumpTo(id, key); }} onLatest={() => { toChat(); jumpToBottom(); }}
          onCopy={(text) => {
            try { void navigator.clipboard?.writeText(text); notify("info", "Prompt copied."); }
            catch { notify("error", "Clipboard refused the copy."); }
          }}
          onReuse={(text) => {
            // After whatever you were writing, never over it; Send is still yours to press.
            setDraft(draft.trim() ? `${draft.replace(/\s+$/, "")}\n\n${text}` : text);
            toChat();
            window.dispatchEvent(new Event("ask:focus"));
          }}
          onWhole={wholePrompts}
          // Behind a running turn it queues (send), so it never cuts one short.
          onCompact={() => void send("/compact", [], { force: true, noPath: true })} />
      ),
    },
    {
      id: "files", short: "FILES", label: "Files", icon: <FolderTree {...RAIL} />, ownScroll: true, scope: "worktree", group: "session",
      hint: filesEdits.edited.size ? `${filesEdits.edited.size} edited this session` : undefined,
      render: () => (
        <FilesPanel
          project={treeKnown ? sessionProject : null} branch={sessionBranch}
          shown={shownFile}
          onOpenFile={openFileFromPanel} onOpenSplit={openFileSplit}
          onSendFile={teammates.length && sessionProject
            ? (file) => setSendWhat({ what: { kind: "file", project: sessionProject, branch: sessionBranch || undefined, file } })
            : undefined}
          edited={filesEdits.edited} editing={filesEdits.now}
          turns={turns} cwd={selected?.work_cwd || selected?.cwd}
          onOpenMystical={experimental.enabled ? () => openMysticalPanel({ project: sessionProject, session: sessionProject ? null : selected?.id }) : undefined}
          onAddToPrompt={(path) => {
            // After whatever you were writing, as TURNS' reuse does, but inline.
            setDraft(draft.trim() ? `${draft.replace(/\s+$/, "")} \`${path}\` ` : `\`${path}\` `);
            toChat();
            window.dispatchEvent(new Event("ask:focus"));
          }}
        />
      ),
    },
    // TERMINALS: every terminal here and on the paired machines; one opens as a tab (lib/itemtabs).
    {
      id: "terminals", short: "TERMINALS", label: "Terminals", icon: <SquareTerminal {...RAIL} />, ownScroll: true, group: "session",
      hint: termIds.length ? `${termIds.length} in tabs` : undefined,
      render: () => (
        <TerminalsPanel project={treeKnown ? sessionProject : null} branch={sessionBranch} merged={mergedProjects}
          nodes={pairedNodes} selfName={nodesInfo?.self.name}
          onOpen={(node, id, label) => openItem({ kind: "term", node, id }, undefined, label)}
          onKilled={(node, id) => endTermTab(itemId({ kind: "term", node, id }))}
          shown={paneId && itemOf(paneId)?.kind === "term" ? paneId : null} tabbed={termTabbed} />
      ),
    },
    {
      // GIT wears the review's tone (lib/council railTile, COUNCIL's tile until 2026-12-11): ok when
      // it passed, ask when it stopped on you, the accent while a run goes; its badge when git has none.
      id: "git", short: "GIT", label: "Git", group: "session",
      hint: inspection ? "Inspecting · read-only" : [dirtyFiles ? `${dirtyFiles} ${treeFiles === null ? "changed path" : "file"}${dirtyFiles === 1 ? "" : "s"}${treeFiles === null ? "" : " changed"}` : "", gitSync ?? "", treeFetch?.busy ? "checking origin" : "",
        council && council.status !== "idle" ? `review ${councilHero(council).pill.toLowerCase()}` : ""]
        .filter(Boolean).join(" · ") || undefined,
      icon: <GitBranch {...RAIL} />, ownScroll: true, scope: "worktree",
      badge: inspection ? "VIEW" : (dirtyFiles ? dirtyFiles > 9 ? railCount(dirtyFiles) : `${dirtyFiles} EDITS` : gitSync) || councilTile.badge,
      tone: councilTile.tone, busy: !!treeFetch?.busy || councilTile.busy,
      render: () => inspection ? (
        <GitInspector key={JSON.stringify(inspection)} target={inspection} onInspect={inspectGit}
          butler={!!selected?.butler} onReattach={() => setViewGit(null)} />
      ) : (
        <GitPanel onInspect={sessionId ? () => inspectGit({ session: sessionId, picker: true }) : undefined}
          project={sessionProject} branch={sessionBranch} git={sessionGit} autoFetch={treeFetch}
          onGitChanged={() => setGitNonce((n) => n + 1)}
          onOpenFile={openFileFromPanel}
          onHandOff={handOffSession}
          onSend={(text) => void send(text, [], { force: true })}
          // A "commit message ready" click lands back here: this session, this tab.
          onReveal={() => { if (selected) selectSession(selected); patchSettings({ rightTab: "git", rightOpen: true }); }}
          // Review (was the COUNCIL tab): under TO PUSH; Full report ↗ is CouncilPanel in a tab (councilTab below).
          reviewWarn={blockLine(council)}
          review={sessionId ? (
            <ReviewSection key={sessionId} sid={sessionId} busy={running || openWorking} initial={council}
              onSend={(text) => void send(text, [], { force: true })}
              onFull={() => openItem({ kind: "council", session: sessionId }, undefined, "Review")} />
          ) : null}
        />
      ),
    },
    // PROJECT (components/project): the open chat's plan and the project's tasks, branches, docs,
    // design and views, each a page under the overview. It took in BRANCH, WORK, DOCS, DESIGN and VIEWS.
    {
      id: "project", short: "PROJECT", label: "Project", icon: <LayoutGrid {...RAIL} />, ownScroll: true, scope: "project", group: "session",
      ...projectTileNow,
      render: () => (
        <ProjectPanel chat={sessionId} chatTitle={selected?.title} project={sessionProject} branch={sessionBranch} multi={multiOn}
          page={toPage(settings.projectPage)} onPage={(pg) => patchSettings({ projectPage: pg })}
          branchHelp={settings.branchHelp} onBranchHelp={(on) => patchSettings({ branchHelp: on })} landCount={landCount}
          branches={
            // Every branch under the branch it goes into, and its next step (lib/branchrows); ⋯ and right-click hold the rest.
            <BranchesPanel project={sessionProject} view={branchView} err={branchData.err} onReload={() => void branchData.load()}
              autoClean={settings.autoClean} onAutoClean={(on) => patchSettings({ autoClean: on })}
              onOpen={(s) => { selectSession(s); toChat(); }}
              // a checkout gets a session in it; a branch without one gets a worktree first
              onNew={(r) => { if (!sessionProject) return;
                if (!r.worktree) void worktreeSession(sessionProject, r.name, false);
                else void newSession(sessionProject, undefined, r.name || undefined, undefined, r.name ? undefined : r.worktree); }}
              onNewBranch={(name, from) => { if (sessionProject) void worktreeSession(sessionProject, name, true, from); }}
              // ✦ steps: a fresh session in that checkout, the step's prompt first (as RESOLVE IN A NEW SESSION does)
              onAsk={(prompt, cwd) => { if (sessionProject) void startIn(sessionProject, prompt, { cwd, force: true }); }} />
          }
          onAsk={(text) => { void send(text, [], { force: true }); }}
          onOpenChat={(id) => { openSession(id); toChat(); }}
          onOpenDoc={(sid, d) => openItem({ kind: "doc", session: sid, key: d.key, name: d.name })}
          onOpenFile={(path, line) => openFileFromPanel(path, false, line)}
          onView={(path, line) => openFileFromPanel(path, false, line)}
          // A comment goes to a teammate with the document it's on (team.py kind "file").
          onSendDoc={teammates.length && sessionProject
            ? (file, note, done) => setSendWhat({ what: { kind: "file", project: sessionProject, branch: sessionBranch || undefined, file, note }, after: done })
            : undefined} />
      ),
    },
    // Your timers, listeners and commands that run agents (components/AutomationsPanel).
    ...(multiOn ? [{
      id: "automations", short: "AUTO", label: "Automations", icon: <Timer {...RAIL} />, group: "project",
      render: () => <AutomationsPanel project={sessionProject} onOpen={(id) => { openSession(id); toChat(); }} />,
    }] : []),
    // Hidden while LESSONS is off — nothing is being written.
    ...(ai.learn ? [{
      id: "learn", short: "LEARN", label: "Learn", icon: <GraduationCap {...RAIL} />, ownScroll: true, group: "project",
      badge: unreadLessons ? railCount(unreadLessons) : null, hint: unreadLessons ? `${unreadLessons} unread` : undefined,
      render: () => (
        <LearnPanel project={sessionProject} read={lessonsRead}
          onRead={(k) => setLessonsRead((r) => new Set(r).add(k))} />
      ),
    }] : []),
    ...(rivendellOn ? [{
      id: "rivendell", short: "RIVENDELL", label: "Rivendell: tasks + team", group: "project",
      hint: rivendellDown ? "link broken" : teamNew ? `${teamNew} new from the team` : undefined,
      icon: <RivendellIcon {...RAIL} />, ownScroll: true, scope: "project" as const, alert: rivendellDown,
      badge: teamNew ? teamNew > 9 ? railCount(teamNew) : `${teamNew} NEW` : null,
      render: () => (
        <RivendellTab lens={rvLens} onLens={setRvLens} teamNew={teamNew}
          tasks={<RivendellTasks project={sessionProject} sessions={sessions} onOpenSession={(id) => { openSession(id); toChat(); }}
            onWorkOn={(text, dir) => { const p = dir || sessionProject; if (p) { void newSession(p, text); toChat(); } }} />}
          team={<TeamPanel data={team} fail={teamFail} project={sessionProject}
            sessionTitle={selected && !isReadOnly(selected.origin) ? selected.title || "this session" : null}
            onRefresh={() => void loadTeam()}
            onSendTo={(t) => { if (selected) setSendWhat({ what: { kind: "session", session: selected.id, title: selected.title || "session" }, to: t.id }); }}
            onOpen={openReceived} onContinue={(r) => void continueShare(r.id, r.kind)} step={contStep}
            onNewSession={(r) => void continueShare(r.id, r.kind, "new")}
            onContinueYours={(r) => void continueShare(r.id, r.kind, "yours")}
            onDismiss={(r) => void dismissShare(r.id, !!r.session && r.session === sessionId)} />} />
      ),
    }] : []),
    {
      id: "usage", short: "USAGE", label: "Usage", group: "you", ownScroll: true,
      icon: usageWin ? <RailRing left={usageWin.left} /> : <Gauge {...RAIL} />,
      badge: usageWin && usageWin.left < 25 ? `${usageWin.left}%` : null, low: true,
      hint: usageWin ? `${agentMeter ? `${agentMeter.label}: ` : ""}${usageWin.left}% of the ${usageWin.tag === "WK" ? "week" : usageWin.tag === "5H" ? "5-hour window" : usageWin.name} left · refills in ${fmtReset(usageWin.resets_at)}` : undefined,
      render: () => (
        <UsagePanel onOpenProject={(rel) => openAnalyze(rel)} />
      ),
    },
  ];
  // The rail as you arranged it (lib/rail). The open tab stays on it while open
  // even if you hid it, so a deep link to it (⌘P, the clock menu's Usage, a
  // changelog Open ›) never lands on some other tab.
  const railTabs = arrange(rightTabs, settings.rightOrder, settings.rightHidden.filter((id) => id !== settings.rightTab));
  const railKeys = railTabs.map((t) => t.id).join();

  const spentUsage = spendSlot === DEFAULT_SLOT ? usage : spender ? loginUsage(spender) : null;
  // Model picker options — the live list served from /local/state (Models API).
  // The machine the open chat runs on, the machines that have its project, and that machine's
  // own models: its logins decide what there is.
  const sessionNode = selected?.node ?? "";
  const nodeStateQ = useQuery({ ...main.nodeState({ id: sessionNode }), enabled: !!sessionNode });
  // Its turns run on that machine's logins, so its PROFILE menu lists that machine's profiles
  // and logins (expired ones included), not this one's. A node that won't say (an older
  // bridge, "run" access for accounts) leaves the menu without meters, never with ours.
  const nodeProfilesQ = useQuery({ ...main.nodeProfiles({ id: sessionNode }), enabled: !!sessionNode });
  const nodeAccountsQ = useQuery({ ...main.nodeAccounts({ id: sessionNode }), enabled: !!sessionNode, retry: false });
  const loadNodeAccounts = useCallback(async (fresh?: number) => {
    if (!sessionNode) return;
    const key = main.nodeAccounts({ id: sessionNode }).queryKey;
    if (fresh === undefined) { await reread(key); return; }
    try { queryClient.setQueryData(key, await queryClient.fetchQuery({ ...main.nodeAccounts({ id: sessionNode, fresh }), staleTime: 0, gcTime: 0 })); }
    catch { /* the next poll */ }
  }, [sessionNode]);
  // The machine it's on now is always a choice (lib/nodes deviceChoices): a node that went
  // offline, or was unpaired, must not take the way back here with it.
  const nodeChoices = useMemo(() => {
    if (!selected || (!pairedNodes.length && !sessionNode)) return undefined;
    const row = mergedProjects.find((p) => p.key === selected.project);
    return deviceChoices(selected.project, row, pairedNodes, sessionNode, nodesInfo?.self.name ?? "this machine");
  }, [selected, sessionNode, mergedProjects, pairedNodes, nodesInfo?.self.name]);
  // NEW SESSION's DEVICE row: the machines that have a project, and where its new chats start.
  const devicesFor = (rel: string) => {
    const row = rowOf(rel);
    return row ? deviceChoices(rel, row, pairedNodes, "", nodesInfo?.self.name ?? "this machine") : [];
  };
  // On a node's list (lib/nodescope), a new chat starts on that node when it has the project.
  const deviceFor = (rel: string) => {
    const row = rowOf(rel);
    if (onNode && row && onNode in row.on) return onNode;
    if (onNode && !row && splitRemoteKey(rel)?.node === onNode) return onNode;
    return defaultNode(row, nodesInfo?.prefs, pairedNodes.map((r) => r.id));
  };
  const pickNode = async (id: string) => {
    if (!selected) return;
    const row = mergedProjects.find((p) => p.key === selected.project);
    try {
      await api.setSessionNode(selected.id, id, row?.on[id]);
      await loadSessions();
    } catch (e) {
      notify("error", (e as Error).message);
    }
  };
  const modelOpts = useMemo(
    () => modelOptions(sessionNode ? nodeStateQ.data?.models ?? state?.models : state?.models),
    [state?.models, sessionNode, nodeStateQ.data?.models],
  );
  // The composer lists one model per family unless settings says otherwise;
  // SettingsModal keeps the full list so it can offer the SHOW ALL switch.
  const composerModels = useMemo(
    () => (settings.allModels ? modelOpts : latestPerFamily(modelOpts, model)),
    [modelOpts, settings.allModels, model],
  );
  // Who runs the open chat, and whether that can change now (lib/providers). No row for a
  // chat on another machine (its profiles are that machine's) or on a bridge too old to bind.
  const providerPick = selected && profilesAvailable && !sessionNode ? {
    rows: providerRows(profiles?.providers, acp?.presets),
    current: selected.agent || "claude",
    lock: providerLock({ running, turns: turns.length, multiOn, helper: !!selected.parent_session }),
    onPick: (id: string) => void pickProvider(id),
  } : undefined;
  // The new-session screen's setup rows (components/FreshLaunch): the machine, the checkout,
  // and the project's open tasks to start from. Only an empty chat is ever on that screen, so
  // moving it to another worktree has nothing to rewrite.
  const freshLaunch: Launch | undefined = selected ? {
    machines: nodeChoices ? { choices: nodeChoices, current: sessionNode, onPick: (id) => void pickNode(id) } : undefined,
    runsWith: providerPick && {
      providers: providerPick.rows, provider: providerPick.current, lock: providerPick.lock, onProvider: providerPick.onPick,
      models: agentPick ? agentPick.model ?? [] : composerModels.map((m) => ({ id: m.id, label: m.label })),
      model: agentPick ? selected?.model ?? "" : model, onModel: (m) => setModel(m as ModelId),
    },
    checkout: sessionNode || isRemoteProject(selected.project) ? undefined : {
      onPick: async (branch) => {
        await api.relocateSession(selected.id, selected.project, branch);
        await loadSessions();
      },
      onNew: async (branch) => {
        const wt = await api.worktreeAdd(selected.project, branch, undefined, true);
        if (!wt.ok) throw new Error(wt.output?.trim() || "git refused the worktree");
        await api.relocateSession(selected.id, selected.project, wt.branch || branch);
        await loadSessions();
      },
    },
    butler: multiOn && !selected.parent_session && !selected.ticket_of && !selected.butler_of && !isJob(selected)
      && !isReadOnly(selected.origin) ? { on: !!selected.butler, onPick: (on) => butlerSwitch(selected.id, on) } : undefined,
    tasks: multiOn ? {
      items: ((workQ.data as { items?: LaunchTask[] } | undefined)?.items ?? []),
      onDraft: (text) => feed([text]),
      onOpenList: () => patchSettings({ rightTab: "project", rightOpen: true, projectPage: "tasks" }),
    } : undefined,
  } : undefined;
  // What a Tab shows of its session without opening it (TabStrip): its state by
  // the sidebar row's rule, and its model and mode as the composer would pick
  // them (runPicks: its own, else its Profile's, else this device's).
  const tabView = (s: SessionBrief) => rowView(s, statusMap, doneIds, promptFlags, liftKids.get(s.id)).v;
  const tabPicks = (s: SessionBrief) => {
    if (s.agent && s.agent !== "claude") return { model: s.model || agentLabel(s.agent), perm: s.permission_mode || "" };
    const r = runPicks(s, { model: settings.model, perm: settings.perm, effort: settings.effort },
                       profiles?.profiles.find((p) => p.id === s.profile_id) ?? null);
    const m = modelOptions(state?.models).find((o) => o.id === r.model);
    return { model: m ? m.label.replace(/^Claude /, "") : r.model, perm: r.perm };
  };
  // A pick the server's list doesn't offer (aliases while the Models API cache
  // is cold, full ids once it warms) moves to its family's model — on screen
  // only: neither the session nor settings is rewritten. Nothing snaps before
  // /local/state lands; modelOpts' pre-load FALLBACK is not a list to snap to.
  useEffect(() => {
    const to = agentPick ? null : snapModel(model, state?.models);   // an agent's ids aren't Claude's
    if (to) setModelState(to);
  }, [state?.models, model, !!agentPick]);
  // The open session's profile, which the pickers read through (runPicks).
  const boundProfile = profiles?.profiles.find((p) => p.id === selected?.profile_id) ?? null;
  // The chat behind the open session, for its main-agent card and a helper's path back.
  const chatBrief = chatId ? sessions.find((s) => s.id === chatId) : undefined;
  const chatStatus = chatId ? statusMap.get(chatId) : undefined;
  const gridMain: MainCard | null = multiOn && chatId ? {
    id: chatId, title: chatBrief?.title || "chat",
    provider: !chatBrief?.agent || chatBrief.agent === "claude" ? "Claude" : agentLabel(chatBrief.agent),
    account: chatBrief?.account || undefined,
    state: chatStatus?.state === "working" || chatStatus?.state === "awaiting" ? "running" : "idle",
    needs: chatStatus?.state === "awaiting",
    since: chatStatus?.since,
    // Only the chat's own transcript is on hand to read this from.
    activity: chatId === sessionId ? latestActivity(turns[turns.length - 1]?.events ?? []) : "",
  } : null;
  const steerable = !agentPick || !!selected?.caps?.steer;
  const composerMulti: ComposerMulti | null = !multiOn ? null : {
    caps: selected?.caps,
    // A job or a teammate's read-only session never starts a helper.
    helpers: selected && !isJob(selected) && !isReadOnly(selected.origin) ? selected.helpers ?? experimental.defaults : undefined,
    onHelpers: async (patch) => {
      if (!sessionId) return;
      try {
        const { config } = await multi.chatConfig(sessionId, patch);
        setSessions((prev) => prev.map((s) => (s.id === (selected?.parent_session ?? sessionId) ? { ...s, helpers: config } : s)));
      } catch (e) {
        notify("error", (e as Error).message);
        throw e;
      }
    },
    profileNames: profiles?.profiles.map((p) => p.name) ?? [],
    cwd: selected?.cwd,
  };
  // The open session's picks load when it opens and follow the 5s session poll
  // when another device changes them — or its profile is edited. Keyed on the
  // values, so a poll that left before a pick made here can't put the old one back.
  useEffect(() => {
    if (!selected) return;
    const r = runPicks(selected, agentPick || selected.parent_session ? NO_PICKS
                       : { model: settings.model, perm: settings.perm, effort: settings.effort }, selected.parent_session ? null : boundProfile);
    setModelState(r.model);
    setPermState(r.perm);
    setEffortState(r.effort as EffortLevel | "");
    setStyleState(selected.style ?? "");
  }, [sessionId, selected?.agent, selected?.model, selected?.permission_mode, selected?.effort, selected?.style, selected?.profile_id,
      selected?.overrides?.join(), boundProfile?.model, boundProfile?.mode, boundProfile?.effort]);

  // Switched an extra off while looking at the view it owns: the tab is gone, so
  // sitting there would strand you on a screen with no way back to it. (The
  // LEARN rail tab needs no guard — RightPanel falls back to its first tab.)
  useEffect(() => {
    if (view === "next" && !ai.nextup) toChat();
  }, [view, ai]);

  const commands: Command[] = [
    { id: "new-chat", label: "New chat", group: "Session", icon: "+", keys: SHORTCUTS.newSession.keys, run: () => activeProject && void newSession(activeProject) },
    ...(isReadOnly(selected?.origin) ? [] : [
      { id: "compact", label: "Compact context (/compact)", group: "Session", icon: "▢", run: () => void send("/compact", []) }]),
    { id: "copy-chat", label: "Copy chat as markdown", group: "Session", icon: "⧉", run: () => {
      const md = chatToMarkdown(turns, sessions.find((s) => s.id === sessionId)?.title ?? undefined);
      if (!md.trim()) { notify("info", "Nothing to copy yet."); return; }
      try { void navigator.clipboard?.writeText(md); notify("info", "Chat copied as markdown."); }
      catch { notify("error", "Clipboard refused the copy."); }
    } },
    { id: "view-chat", label: "Go to Chat", group: "View", icon: "▣", run: () => setView("chat") },
    { id: "view-history", label: "Go to History", group: "View", icon: "◷", run: () => setView("history") },
    // Gated exactly like the tabs: an extra that's off has no way in at all.
    ...(ai.nextup
      ? [{ id: "view-next", label: "Go to Next up", group: "View", icon: "◈", run: () => setView("next") }]
      : []),
    { id: "analyze", label: "Analyze active project", group: "Project", icon: "⊞", run: () => activeProject && openAnalyze(activeProject) },
    { id: "right-panel", label: settings.rightOpen ? "Collapse right panel" : "Expand right panel", group: "View", icon: "▥", keys: SHORTCUTS.panel.keys, run: toggleRight },
    { id: "left-panel", label: settings.leftOpen ? "Fold the sidebar to its rail" : "Unfold the sidebar", group: "View", icon: "▤", keys: SHORTCUTS.sidebar.keys, run: toggleLeft },
    { id: "settings", label: "Dashboard settings…", group: "Display", icon: "⚙", run: () => setSettingsOpen(true) },
    { id: "shortcuts", label: "Keyboard shortcuts", group: "Help", icon: "⌨", keys: SHORTCUTS.sheet.keys, run: () => setSheetOpen(true) },
    { id: "replay-boot", label: "Replay boot intro", group: "Display", icon: "↻", run: replayBoot },
    { id: "inspector", label: "HTTP inspector…", group: "Session", icon: "◫", run: () => setInspectorOpen(true) },
    ...modelOpts.map((m) => ({
      id: `model-${m.id}`, label: `Use ${m.label}`, group: "Model",
      icon: "⌥", run: () => setModel(m.id),
    })),
  ];

  // Context-menu items per target type.
  // Worktrees of the session the context menu is open on — the relocate targets.
  const ctxCut = ctxMenu?.type === "turn" && !!turns.find((t) => t.id === ctxMenu.id)?.prompt_cut;
  useEffect(() => { if (ctxCut) wholePrompts().catch(() => {}); }, [ctxCut, wholePrompts]);
  // Must be declared above ctxItems: that useMemo's callback runs during this
  // render pass and reads relocTargets, so a later `const` would be in its TDZ.
  const [relocTargets, setRelocTargets] = useState<{ branch: string }[]>([]);
  useEffect(() => {
    const proj = ctxMenu?.type === "session"
      ? chatOf(ctxMenu.id)?.project : null;
    if (!proj) { setRelocTargets([]); return; }
    let live = true;
    void api.worktrees(proj)
      .then((r) => { if (live) setRelocTargets(r.worktrees.map((w) => ({ branch: w.branch }))); })
      .catch(() => { if (live) setRelocTargets([]); });
    return () => { live = false; };
  }, [ctxMenu, sessions]);

  const ctxItems: CtxItem[] = useMemo(() => {
    if (!ctxMenu) return [];
    // Copy / open link / image act on what was under the cursor, so they lead.
    // An edit box has its own Copy, so the selection rows would only repeat it.
    const items: CtxItem[] = nativeCtx.top.length && ctxMenu.type !== "editor" ? [...nativeCtx.top, { divider: true }] : [];
    const copy = (t: string) => { try { void navigator.clipboard?.writeText(t); } catch { /* ignore */ } };
    if (ctxMenu.type === "railtab") {
      // The rail customised from here (/design-first rail-ctx-customize, A · IN THE
      // MENU, 2026-11-16): this tile, a show/hide checklist of every tab, the look.
      // Switches and the checklist keep the menu open so one visit trims the rail.
      const id = ctxMenu.id;
      const hidden = settings.rightHidden;
      const ids = rightTabs.map((t) => t.id);
      const shown = railTabs.map((t) => t.id);
      const at = shown.indexOf(id);
      // The open tab stays on the rail while it's open (railTabs), so hiding it
      // moves you to the first other tab rather than doing nothing you can see.
      const flip = (tab: string) => {
        const next = toggleHidden(ids, hidden, tab);
        const away = next.includes(tab) && tab === settings.rightTab ? shown.find((t) => !next.includes(t)) : undefined;
        patchSettings({ rightHidden: next, ...(away && { rightTab: away as RightTab }) });
      };
      const move = (to: number) => patchSettings({ rightOrder: moveTo(shown, at, to) });
      // The rail's own background opens this menu too, with no tile under it: no THIS TILE rows.
      if (id) {
        items.push({ section: "THIS TILE" });
        if (!hidden.includes(id) && toggleHidden(ids, hidden, id).includes(id))
          items.push({ icon: "⊘", label: `Hide ${ctxMenu.label.split(":")[0]}`, onClick: () => flip(id) });
        // Both moves stay and dim at the ends: a row that vanished would put the other under the pointer.
        items.push({ icon: "↑", label: "Move up", keep: true, disabled: at <= 0, onClick: () => move(at - 1) },
          { icon: "↓", label: "Move down", keep: true, disabled: at < 0 || at >= shown.length - 1, onClick: () => move(at + 1) });
        items.push({ icon: "★", label: "Open here on start", keep: true, on: settings.rightStart === id,
          onClick: () => patchSettings({ rightStart: settings.rightStart === id ? "" : id }) });
        items.push({ divider: true });
      }
      items.push({ section: "ON THE RAIL", hint: "click to show/hide" }, {
        checks: rightTabs.map((t) => {
          const on = !hidden.includes(t.id);
          return { label: t.label.split(":")[0], on, locked: on && !toggleHidden(ids, hidden, t.id).includes(t.id), onClick: () => flip(t.id) };
        }) });
      const sw = (icon: string, label: string, key: "railNames" | "railReadouts" | "railRules", hint?: string): CtxItem =>
        ({ icon, label, hint, keep: true, on: settings[key], onClick: () => patchSettings({ [key]: !settings[key] }) });
      items.push({ divider: true }, { section: "LOOK" },
        sw("Aa", "Names under icons", "railNames"), sw("!", "Readouts", "railReadouts", "ASK ↑2"), sw("—", "Group rules", "railRules"));
      const custom = !!(settings.rightOrder.length || hidden.length || settings.rightStart
        || !settings.railNames || !settings.railReadouts || !settings.railRules);
      items.push({ divider: true }, { icon: "↺", label: "Reset the rail", hint: "order, shown tabs, look", disabled: !custom,
          onClick: () => patchSettings({ rightOrder: [], rightHidden: [], rightStart: "", railNames: true, railReadouts: true, railRules: true }) });
      items.push({ divider: true });   // the Dashboard ▸ tail that follows isn't part of LOOK
    }
    if (ctxMenu.type === "tab") {
      // The Tab strip's own menu (ticket 05): the bulk closes leave pinned tabs
      // open, and dim rather than vanish when they'd close nothing.
      const id = ctxMenu.id;
      const tab = stripTabs.find((t) => t.session === id);
      if (tab) {
        const at = stripTabs.indexOf(tab);
        const loose = (ts: Tab[]) => ts.some((t) => !t.pinned);
        items.push(tab.pinned
          ? { icon: "⚲", label: "Unpin tab", hint: "first of the unpinned", onClick: () => changeTabs((t) => unpinTab(t, id)) }
          : { icon: "⚲", label: "Pin tab", hint: "leads the strip, stays on close all", onClick: () => changeTabs((t) => pinTab(t, id)) });
        items.push({ divider: true },
          { icon: "×", label: "Close", hint: id === tabFor ? SHORTCUTS.closeTab.keys : undefined, onClick: () => closeMainTab(id) },
          { icon: "⊟", label: "Close others", disabled: !loose(stripTabs.filter((t) => t.session !== id)),
            onClick: () => closeMainTabs((t) => closeOthers(t, id)) },
          { icon: "⇥", label: "Close to the right", disabled: !loose(stripTabs.slice(at + 1)),
            onClick: () => closeMainTabs((t) => closeRight(t, id)) },
          { icon: "⊠", label: "Close all tabs", hint: loose(stripTabs) && stripTabs.some((t) => t.pinned) ? "pinned stay" : undefined,
            disabled: !loose(stripTabs), onClick: () => closeMainTabs(closeAll) },
          { divider: true });
      }
    }
    if (ctxMenu.type === "session") {
      const s = chatOf(ctxMenu.id);
      const starred = stars.has(ctxMenu.id);
      // One exit, not a taxonomy — done/backlog sounded useful and weren't, so
      // a single Abandon replaces the lifecycle submenu. Its flip side shows
      // only for a hidden row (seeded back into `sessions` by openFromHistory).
      const lc = s?.lifecycle ?? null;
      // A teammate's device run or a session a teammate sent is read only:
      // nothing resumes it, and the bridge refuses to retitle it.
      const readOnly = isReadOnly(s?.origin);
      // Kimi, Codex…: Claude's tool switches, limit ladder, compaction and
      // fork-based duplicate don't reach them (the bridge refuses them too).
      const onAgent = !!s?.agent && s.agent !== "claude";
      if (!readOnly) items.push({ icon: "▸", label: "Attach & resume", onClick: () => s && openSession(s.id) });
      if (!readOnly && s?.missing) items.push({ icon: "⇉", label: "Move to project…",
        hint: "its folder is gone", onClick: () => void moveToProject([s]) });
      items.push(lc === null
        ? { icon: "⊘", label: "Abandon session", danger: true,
            hint: "gave up — hides it, HISTORY tags it abandoned",
            onClick: () => void setLifecycle(ctxMenu.id, "abandoned") }
        : { icon: "↺", label: "Reopen session",
            hint: "unhide — back in the sidebar, untagged",
            onClick: () => void setLifecycle(ctxMenu.id, null) });
      items.push({ icon: starred ? "★" : "☆", label: starred ? "Unstar session" : "Star session",
        hint: "TOP", onClick: () => toggleStar(ctxMenu.id) });
      if (!readOnly) items.push({ icon: "✎", label: "Rename session…",
        hint: "your own name for it",
        onClick: () => void renameSession(ctxMenu.id, s?.title ?? "") });
      // A Butler (bridge/butler.py): any top-level chat of yours can become one, and step down. Not a
      // helper, a Part or a Butler's own task: those answer to another chat already.
      if (multiOn && s && !readOnly && !onAgent && !s.parent_session && !s.ticket_of && !s.butler_of && !isJob(s))
        items.push(s.butler
          ? { icon: "🛎", label: "Stop being the Butler", hint: "its tasks keep running", onClick: () => void butlerSwitch(s.id, false) }
          : { icon: "🛎", label: "Make this chat the Butler", hint: "it runs your work as tasks, in sessions of their own",
              onClick: () => void butlerSwitch(s.id, true) });
      // TEAM (bridge/team.py): who's on first, an away teammate's waits for them.
      if (!readOnly && s && teammates.length) {
        const on = teammates.filter((t) => t.online).length;
        items.push({ icon: "➤", label: "Send to teammate", hint: on ? `${on} on now` : "nobody on now",
          children: [...teammates].sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name))
            .map((t) => ({ icon: t.online ? "●" : "○", label: t.name, hint: t.online ? "on now" : "away · it waits for them",
              onClick: () => setSendWhat({ what: { kind: "session", session: s.id, title: s.title || "session" }, to: t.id }) })) });
      }
      if (!onAgent) {
        items.push({ divider: true });
        const nOff = s?.disabled_tools?.length ?? 0;
        items.push({ icon: "⚒", label: "Tools & MCP…",
          hint: nOff ? `${nOff} switched off` : "all on",
          onClick: () => setToolsFor(ctxMenu.id) });
        // Usage-limit fallback policy for this session; the 5s session poll picks
        // up the new value, so the ● marker is fresh next open.
        const pol = s?.fallback_policy ?? "ask";
        const setPol = (v: string) => { void api.setPolicy(ctxMenu.id, v).then(() => void loadSessions()); };
        items.push({ icon: "◈", label: `On limit: ${pol === "auto" ? "auto-switch" : pol}`, children: [
          { icon: pol === "ask" ? "●" : "○", label: "Ask",
            hint: "offer the other-account choices", onClick: () => setPol("ask") },
          { icon: pol === "auto" ? "●" : "○", label: "Auto-switch",
            hint: "move to the first login in the order with room", onClick: () => setPol("auto") },
          { icon: pol === "wait" ? "●" : "○", label: "Wait",
            hint: "only wait for the reset", onClick: () => setPol("wait") },
        ] });
        // How full this session's window is, and when claude compacts it. The
        // reading is written at the end of each turn, so it's the fill the next
        // turn resumes into.
        const ctxPct = s?.ctx_tokens && s?.ctx_window
          ? Math.round((s.ctx_tokens / s.ctx_window) * 100) : null;
        const at = s?.autocompact ?? "auto";
        const setAt = (v: string) => {
          void api.setAutocompact(ctxMenu.id, v).then(() => void loadSessions());
        };
        items.push({ icon: "◫", label: `Context: ${ctxPct === null ? "not measured yet" : `${ctxPct}% full`}`, children: [
          { icon: "◫", label: s?.ctx_tokens ? `${s.ctx_tokens.toLocaleString()} tokens` : "no reading yet",
            hint: s?.ctx_tokens ? "on the last request" : "runs a turn to measure",
            onClick: () => { /* a reading, not an action */ } },
          { divider: true },
          { icon: at === "auto" ? "●" : "○", label: "Compact: auto",
            hint: "claude decides when", onClick: () => setAt("auto") },
          { icon: at === "100000" ? "●" : "○", label: "Compact at 100k",
            hint: "earlier, shorter context", onClick: () => setAt("100000") },
          { icon: at === "150000" ? "●" : "○", label: "Compact at 150k",
            hint: "later, more room before it summarises", onClick: () => setAt("150000") },
        ] });
      }
      items.push({ divider: true });
      // The once-a-month rows. Flat inside one section — a submenu can't open
      // its own submenu, so share and relocate live here as plain rows.
      // A device run keeps only the name to copy: the rest would carry the
      // teammate's run on, share it, or move it.
      items.push({ icon: "⋯", label: "More", children: [
        { icon: "⧉", label: "Copy session name", onClick: () => s && copy(s.title || "session") },
        ...(readOnly ? [] : [
          // AUTO TITLES off: the bridge refuses a regenerate, so don't offer one.
          ...(ai.title ? [{ icon: "↻", label: "Regenerate title",
            hint: "let the model name it from the whole session",
            onClick: () => void regenerateTitle(ctxMenu.id) }] : []),
          // A copy forks Claude's transcript; an agent's would start with no history.
          ...(onAgent ? [] : [{ icon: "⧉", label: "Duplicate session",
            hint: "copy the transcript into a new one",
            onClick: () => void duplicateSession(ctxMenu.id) }]),
          { divider: true },
          { icon: "⇗", label: "Share read-only link", hint: "expires in 7 days",
            onClick: () => void shareSession(ctxMenu.id) },
          { icon: "⊘", label: "Revoke share links",
            hint: "every link to this session stops working",
            onClick: () => void revokeShares(ctxMenu.id) },
          { divider: true },
          { icon: "⑂", label: "Move to a new worktree",
            hint: "branch named after the session; uncommitted work stays behind",
            onClick: () => void moveToNewWorktree(ctxMenu.id) },
          ...relocTargets.map((wt) => ({
            icon: "⇉", label: `Relocate to ${wt.branch}`,
            hint: "rewrites paths so the model never sees the move",
            onClick: () => void relocateSession(ctxMenu.id, s?.project ?? "", wt.branch),
          })),
        ]),
      ] });
      items.push({ divider: true });
    } else if (ctxMenu.type === "project") {
      const gone = sessions.filter((x) => x.project === ctxMenu.id && x.missing && !isReadOnly(x.origin));
      if (gone.length) items.push({ icon: "⇉", label: `Move its ${gone.length === 1 ? "session" : `${gone.length} sessions`} to a project…`,
        hint: "its folder is gone", onClick: () => void moveToProject(gone) });
      items.push({ icon: "⊞", label: "Analyze project", onClick: () => openAnalyze(ctxMenu.id) });
      // The chat header's project name opens this menu; its DESIGN SYSTEM link
      // folded in here, and lands on the repo's row in SETTINGS ▸ Projects.
      if (plugins.design)
        items.push({ icon: "◇", label: "Design system", hint: "link · pull · sync",
          onClick: () => openSettings("projects", ctxMenu.id) });
      // Where it lives: copied, opened in this machine's file manager (a node's folder isn't
      // on this desktop), and moved between the sidebar's workspaces.
      const dir = projectDirOf(ctxMenu.id);
      const remote = !!onNode || ctxMenu.id.startsWith("@");
      if (dir) items.push({ icon: "⧉", label: "Copy path", hint: dir, onClick: () => { copy(dir); notify("info", `Copied ${dir}`); } });
      if (!remote) items.push({ icon: "↗", label: "Open on computer", hint: "in the file manager",
        onClick: () => void api.openProject(ctxMenu.id).catch((e) => notify("error", (e as Error).message)) });
      if (ws.set && ws.set.workspaces.length > 1) {
        const at = workspaceOf(ws.set, onNode ? keyThere(ctxMenu.id, onNode) : ctxMenu.id);
        const key = ctxMenu.id, label = ctxMenu.label || ctxMenu.id;
        items.push({ icon: "⇄", label: "Move to workspace", children: ws.set.workspaces.map((w) => ({
          icon: w.id === at ? "●" : "○", label: w.name, disabled: w.id === at, hint: w.id === at ? "it's here" : undefined,
          onClick: () => void putInWorkspace(key, w.id).then(
            () => notify("info", `Moved “${label}” to ${w.name}.`),
            (e) => notify("error", (e as Error).message)),
        })) });
      }
      items.push({ icon: "◉", label: "Select as active", onClick: () => void selectProject(ctxMenu.id) });
      items.push({ icon: "+", label: "New session here", onClick: () => void newSession(ctxMenu.id) });
      // A Butler (bridge/butler.py): a chat that runs the work you give it in sessions of their own.
      if (multiOn) items.push({ icon: "🛎", label: "New Butler here", hint: "a chat that runs your work as tasks",
        onClick: () => void newSession(ctxMenu.id, undefined, undefined, undefined, undefined, undefined, true) });
      // SETTINGS ▸ Projects' sidebar switch, flipped from here; the pill says where it flips back.
      if (!hiddenProjects[ctxMenu.id])
        items.push({ icon: "⊖", label: "Hide project", hint: "from the sidebar", onClick: () => {
          setHidden([ctxMenu.id], true);
          notify("info", `Hid “${ctxMenu.label || ctxMenu.id}” from the sidebar.`, undefined, {
            sub: "Turn it back on in Settings › Projects.",
            actions: [{ label: "Open Settings", primary: true, run: () => openSettings("projects", ctxMenu.id) }],
          });
        } });
      items.push({ divider: true });
    } else if (ctxMenu.type === "turn") {
      // The turn the cursor was inside — its prompt, and whatever the agent
      // said back. Tool calls and thinking are left out of "reply": what you
      // want on the clipboard is the answer, not the working.
      const t = turns.find((x) => x.id === ctxMenu.id);
      const reply = (t?.events ?? [])
        .map((e) => (e.type === "text" ? e.text : ""))
        .filter(Boolean).join("\n\n").trim();
      // A check-in's prompt came cut: these take it whole. Read as the menu opens (below), so the
      // click usually finds it here; a copy after a wait is refused by some browsers.
      const withPrompt = (go: (prompt: string) => void) => () => {
        if (!t?.prompt_cut) return go(t?.prompt ?? "");
        wholePrompts().then((all) => { if (all[t.id]) go(all[t.id]); }).catch(() => {});
      };
      if (t?.prompt)
        items.push({ icon: "⧉", label: "Copy prompt", onClick: withPrompt(copy) });
      if (reply)
        items.push({ icon: "⧉", label: "Copy reply", onClick: () => copy(reply) });
      if (t?.prompt || reply)
        items.push({ icon: "⧉", label: "Copy turn as Markdown",
          onClick: withPrompt((p) => copy(`**${p || "(no prompt)"}**\n\n${reply || "_(no reply)_"}`)) });
      // A teammate's device run has no prompt box and takes no turn of yours.
      const readOnly = isReadOnly(selected?.origin);
      if (reply && !readOnly)
        items.push({ icon: "❞", label: "Quote reply in composer",
          hint: "drops it into the prompt box", onClick: () => quote(reply) });
      if (t?.prompt && !readOnly)
        items.push({ icon: "↻", label: "Send this prompt again",
          hint: "runs it as a new turn in this session",
          onClick: withPrompt((p) => void send(p, [])) });
      items.push({ divider: true });
    } else if (ctxMenu.type === "terminal") {
      items.push({ icon: "⊙", label: "Copy session title", onClick: () => copy(selected?.title || "session") });
      items.push({ icon: "↥", label: "Scroll to top", onClick: () => { if (scrollRef.current) scrollRef.current.scrollTop = 0; } });
      items.push({ divider: true });
    } else if (ctxMenu.type === "branch") {
      // a BRANCHES row: the panel builds its items, the same list its ⋯ opens
      items.push(...(branchMenu.items?.(ctxMenu.id) ?? []));
    } else if (ctxMenu.type === "file") {
      // a file named in a reply (Markdown's FileRefSpan), looked up in the session's tree when picked
      const row = revealItems(() => void openFileRef(ctxMenu.id, undefined, { x: ctxMenu.x, y: ctxMenu.y }, true));
      if (row.length) items.push(...row, { divider: true });
    } else if (ctxMenu.type === "editor" && editorFor(ctxMenu.id)) {
      // The prompt box and the EDITOR body are CodeMirror, a contenteditable the
      // browser-menu exemption misses (lib/editorctx). The registry hands back
      // the EditorView itself; the commands want it, the helpers its shape.
      const ed = editorFor(ctxMenu.id)!;
      const v = ed.view as unknown as EditorView;
      const act = ed.actions ?? {};
      const composer = ctxMenu.id === "composer";
      const sel = selectedText(ed.view);
      items.push(
        { icon: "✂", label: "Cut", hint: "⌘X", onClick: () => void cutSelection(ed.view) },
        { icon: "⧉", label: "Copy", hint: "⌘C", onClick: () => void copySelection(ed.view) },
        { icon: "⎘", label: "Paste", hint: "⌘V", onClick: () => void pasteInto(ed.view, composer ? (f) => composerFiles.current?.(f) : undefined)
            .then((r) => {
              // ⌘V still works where the menu's read is refused, once the caret is back in the box.
              if (r === "refused") { v.focus(); notify("info", "Paste is blocked from the menu here — press ⌘V in the box."); }
              else if (r === "empty") notify("info", "Nothing to paste.");
            }) },
        { icon: "☰", label: "Select all", hint: "⌘A", onClick: () => { selectAll(v); v.focus(); } },
        { icon: "↶", label: "Undo", hint: "⌘Z", onClick: () => { undo(v); v.focus(); } },
        { icon: "↷", label: "Redo", hint: "⇧⌘Z", onClick: () => { redo(v); v.focus(); } },
        { divider: true },
      );
      if (composer) {
        if (act.attach) items.push({ icon: "⊕", label: "Attach file…", onClick: act.attach });
        if (act.mention) items.push({ icon: "@", label: "Insert file mention", onClick: act.mention });
        if (act.clear) items.push({ icon: "⌫", label: "Clear draft", danger: true, onClick: act.clear });
      } else {
        if (act.format) items.push({ icon: "⌥", label: "Format document", hint: "⇧⌥F", onClick: act.format });
        if (act.symbol) items.push({ icon: "◎", label: "Go to symbol…", hint: "⇧⌃O", onClick: act.symbol });
        if (act.find) items.push({ icon: "⌕", label: "Find in files", hint: "⇧⌃F", onClick: act.find });
        if (act.def) items.push({ icon: "↗", label: "Go to definition", hint: "⌘-click · F12", onClick: act.def });
        if (act.peek) items.push({ icon: "◫", label: "Peek definition", hint: "⌥F12", onClick: act.peek });
        if (act.refs) items.push({ icon: "≡", label: "Find all references", hint: "⇧F12", onClick: act.refs });
        items.push(...revealItems(ed.file?.()));
        if (sel) {
          const from = v.state.selection.main.from;
          items.push({ icon: "❞", label: "Send selection to chat", hint: "quotes path:line into the prompt",
            onClick: () => {
              quote("```" + `${ed.path?.() ?? "selection"}:${v.state.doc.lineAt(from).number}\n${sel}\n` + "```");
              // The prompt sits under the project modal; close it unless that would drop unsaved edits.
              if (ed.leaveOk?.() ?? true) setAnalyzeProject(null);
            } });
        }
      }
      items.push({ divider: true });
    }
    // Dashboard-wide rows. When you right-clicked *something* — a card, a turn,
    // a file — these five are never the reason, so they collapse to one row and
    // stop pushing that thing's own options off the bottom. On bare surface,
    // where there is nothing else, they are the menu.
    const globals: CtxItem[] = [
      { icon: "⊕", label: "Command palette", hint: "⌘K", onClick: () => setPaletteOpen(true) },
      { icon: "⚙", label: "Dashboard settings", onClick: () => setSettingsOpen(true) },
      { icon: "↻", label: "Replay boot", onClick: () => replayBoot() },
      { icon: "⏻", label: "Restart bridge",
        hint: "picks up code on disk; running turns resume",
        onClick: () => void restartBridge() },
    ];
    if (ctxMenu.type === "surface") items.push(...globals);
    else items.push({ icon: "⌗", label: "Dashboard", children: globals });
    // The browser-level block (back/reload/print) is never the reason you opened
    // the menu — it goes behind one row.
    if (nativeCtx.page.length)
      items.push({ divider: true }, { icon: "⌾", label: "Browser", children: nativeCtx.page });
    return items;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctxMenu, nativeCtx, sessions, oldTasks, turns, stars, analyzeProject, activeProject, selected, relocTargets, ai, plugins, hiddenProjects,
      settings.rightHidden, settings.rightOrder, settings.rightStart, settings.railNames, settings.railReadouts, settings.railRules,
      settings.rightTab, railKeys, stripTabs, tabFor, multiOn]);

  /** Your own name for a session. */
  async function renameSession(id: string, current: string) {
    const next = (await askPrompt("Name this session", current, "Rename"))?.trim();
    if (!next || next === current) return;
    try {
      await api.retitle(id, next);
      await loadSessions();
    } catch (e) {
      notify("error", (e as Error).message);
    }
  }

  /** Hand the name back to the model, which reads the whole session this time
   *  rather than just the first turn. Lands on the next poll. */
  async function regenerateTitle(id: string) {
    try {
      await api.retitle(id);
      notify("info", "Renaming — the new title lands in a moment.");   // on the list's next poll
    } catch (e) {
      notify("error", (e as Error).message);
    }
  }

  /** A read-only link to this session, on the clipboard. The bridge binds
   *  loopback, so the link opens on this machine — reaching it from a phone
   *  means putting the port behind the tunnel yourself, deliberately. */
  async function shareSession(id: string) {
    try {
      const r = await api.share(id, { days: 7 });
      const url = `${location.origin}${r.url}`;
      try { void navigator.clipboard?.writeText(url); } catch { /* shown below anyway */ }
      notify("info", `Link copied — read-only, expires in 7 days. ${url}`);
    } catch (e) {
      notify("error", (e as Error).message);
    }
  }

  async function revokeShares(id: string) {
    try {
      const r = await api.share(id, { revoke: true });
      notify("info", r.revoked ? `Revoked ${r.revoked} link${r.revoked === 1 ? "" : "s"}.`
                               : "No live links to revoke.");
    } catch (e) {
      notify("error", (e as Error).message);
    }
  }

  async function duplicateSession(id: string) {
    try {
      const { session } = await api.duplicateSession(id);
      await loadSessions();
      setSessionId(session.id);          // land in the copy, not the original
      notify("info", `Duplicated — “${session.title ?? "session"}”`);
    } catch (e) {
      notify("error", (e as Error).message);
    }
  }

  // "This is bigger than I thought." Cut a worktree for the session you are in and
  // keep going in it, instead of abandoning the chat and starting a new one next
  // door. The branch is the session's own title — nothing to type on a phone — and
  // the branch list decides the suffix so a second press can't fail on the name.
  async function moveToNewWorktree(id: string) {
    const s = chatOf(id);
    if (!s) return;
    try {
      const { branches } = await api.branches(s.project);
      const branch = branchForSession(s.title || "", branches);
      // Cut from the session's own branch, not the main checkout's HEAD: a session
      // already in a worktree is asking to branch from where it is standing.
      const wt = await api.worktreeAdd(s.project, branch, s.branch || undefined, true);
      if (!wt.ok) { notify("error", wt.output || "worktree failed"); return; }
      await api.relocateSession(id, s.project, branch);
      await loadSessions();
      notify("info", `Now in ${branch}`);
    } catch (e) {
      notify("error", (e as Error).message);
    }
  }

  /** MOVE TO PROJECT: sessions whose project folder is gone (moved, renamed, deleted), into the
   *  project you pick, their folder and the paths in their transcripts with them. Until then a
   *  run in one is refused rather than borrowing the open project's folder. */
  async function moveToProject(list: SessionBrief[]) {
    if (!list.length) return;
    const from = list[0].project;
    const rel = await pickProject(list.length === 1 ? `Where should “${list[0].title || "this session"}” go?`
      : `Where should these ${list.length} sessions go?`,
      `Their folder ${from} isn't there any more: it moved, was renamed, or was deleted. `
      + "Pick the project they belong to now; they continue there.");
    if (!rel) return;
    let moved = 0;
    for (const s of list) {
      try { await api.moveSession(s.id, rel); moved++; }
      catch (e) { notify("error", `${s.title || "A session"}: ${(e as Error).message}`); }
    }
    await loadSessions();
    if (moved) notify("info", `Moved ${moved === 1 ? "it" : `${moved} sessions`} to ${projectName(rel)}.`);
  }

  async function relocateSession(id: string, project: string, branch: string) {
    try {
      const r = await api.relocateSession(id, project, branch);
      await loadSessions();
      notify("info", `Moved to ${branch} — ${r.rewritten} rows rewritten.`);
    } catch (e) {
      notify("error", (e as Error).message);
    }
  }

  /** Tools/MCP servers this session may not touch. Optimistic — the switch flips
   *  now and the 5s session poll confirms. Takes effect on the next turn. */
  function setSessionToolsFor(id: string, rules: string[]) {
    setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, disabled_tools: rules } : s)));
    void api.setSessionTools(id, rules).then(() => void loadSessions()).catch(() => void loadSessions());
  }

  /** A session just left the active list (archived, done, abandoned, backlog):
   *  its tab goes through the close path, now, in this window (the bridge drops
   *  it too, for the others). On screen, the neighbour comes forward. */
  function letGo(id: string) {
    closeMainTab(id);
    if (sessionIdRef.current === id && tabFor !== id) setSessionId(null);
  }

  // MERGED ▸ ARCHIVE SESSION (PrChip). Its tab goes like any other's: PrChip's
  // "Remove its worktree too" (ticket 03) is the rest of the cleanup.
  async function archiveOpen(id: string) {
    try {
      await api.archiveSession(id);
      letGo(id);
      await loadSessions();
      notify("info", "Archived. HISTORY keeps it.");
    } catch (e) { notify("error", (e as Error).message); }
  }

  async function setLifecycle(id: string, state: Lifecycle | null) {
    try {
      await api.setLifecycle(id, state);
      // Only let go of the session if it just left the active list. Un-archiving
      // (null) adds no tab: it gets one when you open it.
      if (state !== null) letGo(id);
      await loadSessions();
    } catch { /* ignore */ }
  }

  if (AUTH_REQUIRED && !TOKEN) {
    return (
      <div className="p-8 text-center text-sm text-muted-foreground">
        Missing token. Open the dashboard via the URL the bridge printed (it includes
        <span className="font-mono"> ?token=…</span>).
      </div>
    );
  }

  const td = themeDef(settings.theme);
  const homeOpen = settings.rightTab === "home" && rightShown;
  // The open chat's work is on another machine: the right column reads that machine's files,
  // git and docs (lib/machine), so it says whose, above the clock, and wears a frame (data-away).
  const awayMachine = remoteAt && selected?.node ? machineName(selected.node) : null;
  // One cluster, two homes: the right column's cap while the panel is open,
  // the chat header's end while it's folded to the rail (see Strip.tsx).
  const strip = (
    <Strip clock={tele.clock} weather={weather} accounts={accounts} clocks={settings.clocks} hideClock={homeOpen} openAlmanac={almanacAsk}
      machine={awayMachine} />
  );

  return (
    // An image address in any Markdown under here resolves against the open chat.
    <ChatImagesScope session={sessionId} project={sessionProject}>
    <div className="flex h-full flex-col" style={{ background: "var(--panel3)", position: "relative" }}>
      {settings.scanlines && <div className="crt" />}
      {settings.sweep && <div className="sweep" />}
      <div style={{ position: "fixed", inset: 0, pointerEvents: "none", zIndex: -1, background: td.bg, transition: "background .5s ease" }} />

      {showDashboard && (
        // ONE themed container: colour from the palette's vars, structure and
        // personality from data-fam, ground/voice from canvas/font. Every
        // surface — panels and all modals below — inherits all three.
        <div
          data-theme={settings.theme}
          data-fam={family(settings.theme)}
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            minHeight: 0,
            background: themeCanvas(settings.theme),
            fontFamily: fontStack(settings.font, settings.theme) || undefined,
            ...themeVars(settings.theme),
            // The theme's corner, for the transcript's DOSSIER cards to read.
            "--prad": themePrad(settings.theme) || "0px",
            // The theme's reading face, for DOSSIER's prose: the scroller pins
            // JetBrains Mono inline (hud/Terminal), so nothing inside it could
            // otherwise reach the voice this container was given.
            ...(fontStack(settings.font, settings.theme) ? { "--ui-font": fontStack(settings.font, settings.theme) } : {}),
          } as CSSProperties}
        >
            {/* Three flush columns, each divided from the next by one hairline —
                the shell is a single surface, not three cards floating on a
                fourth. Widths are the mock's: the sidebars give ground back to
                the transcript on a narrow window instead of holding a fixed
                px and squeezing it. No strip above them: the side columns cap
                themselves (Brand, RightCap), so the transcript runs to the top.
                No footer row below either: every column runs to the bottom
                edge, and ⌘K sits at the foot of the rail. */}
            <div
              className="hudgrid grid min-h-0 flex-1"
              data-rbare={rightShown ? undefined : ""}
              data-rnone={rightShown && !inDesign ? undefined : ""}
              style={{ gridTemplateColumns: inDesign ? `0 ${designChat}px 7px minmax(0,1fr)` : shellCols(settings.rightOpen, settings.leftOpen), gridTemplateRows: "minmax(0,1fr)", minWidth: 0,
                       ...(settings.rightW ? { "--rbody": rbody(settings.rightW) } : {}),
                       ...(settings.leftW ? { "--lbody": lbody(settings.leftW) } : {}) } as CSSProperties}
            >
              {/* LEFT — no scroller here: SessionsPanel owns the only scroll. */}
              <div className="shellcol flex min-h-0 min-w-0 flex-col" hidden={inDesign} style={{ display: inDesign ? "none" : undefined, borderRight: "1px solid var(--border)", position: "relative" }}>
                {/* Its right seam: drag to size it, under its floor it folds to the project rail; double-click resets. */}
                <div className="lpane-grip" role="separator" aria-orientation="vertical" aria-label="Sessions width"
                  title="drag to resize · double-click to reset"
                  onDoubleClick={() => patchSettings({ leftW: 0, leftOpen: true })}
                  onPointerDown={(e) => sideDrag(e, "left", {
                    width: e.currentTarget.parentElement?.getBoundingClientRect().width ?? 0, other: settings.rightOpen,
                    onDone: (r) => patchSettings(r.fold ? { leftOpen: false } : { leftOpen: true, leftW: r.w }),
                  })} />
                {/* The machine row (lib/nodescope): above the cap, with a node paired. */}
                {settings.leftOpen && pairedNodes.length > 0 && (
                  <NodeScopeRow scope={scope} selfName={nodesInfo?.self.name ?? ""} onPick={setNodeScope}
                    // The machines poll (10 s, each answer at most 20 s old) is fresher than the projects one (60 s).
                    nodes={pairedNodes.map((r) => ({ id: r.id, name: r.name, why: r.refused_why === "network" ? r.refused : undefined,
                      state: r.refused ? "removed" : (r.online ?? nodeProjectsQ.data?.nodes?.[r.id]?.online) === undefined ? "unknown"
                        : (r.online ?? nodeProjectsQ.data?.nodes?.[r.id]?.online) ? "online" : "offline" }))} />
                )}
                <Brand folded={!settings.leftOpen} onFold={toggleLeft}
                  workspace={onNode
                    // A node's own workspaces, switched here and managed there.
                    ? <WorkspaceButton news={wsNews} snap={nodeWs} machine={nodeName(onNode)}
                        onSwitch={(id) => switchNodeWorkspace(onNode, id)} />
                    : <WorkspaceButton news={wsNews} onManage={() => showSettings("workspaces")} />} />
                <SessionsPanel
                  folded={!settings.leftOpen} onUnfold={() => patchSettings({ leftOpen: true })} workspace={onNode ? `${onNode}:${ws.cur}` : ws.cur}
                  sessions={sidebarSessions} oldTasks={sidebarOldTasks} ticketKids={ticketKids} liftKids={liftKids} groups={visibleGroups} hidden={hiddenAll} status={statusMap} done={doneIds}
                  show={showKinds} onShow={setShowKinds}
                  flags={promptFlags} stars={stars}
                  selectedSessionId={sessionId} booting={!booted}
                  // On a node, this machine's active project as that node's key for it, when it has one.
                  activeProject={onNode ? (() => { const r = activeProject ? rowOf(activeProject) : undefined; return r && onNode in r.on ? keyOfNode(onNode, r.on[onNode]) : null; })() : activeProject}
                  onToggleStar={toggleStar}
                  onSelectSession={(s) => void selectSession(s)}
                  onSelectHit={openHit}
                  onAnalyze={(rel) => openAnalyze(rel)}
                  onNewSession={(rel, node) => void newSession(rel, undefined, undefined, undefined, undefined, node)}
                  onNewButler={multiOn ? (rel) => void newSession(rel, undefined, undefined, undefined, undefined, undefined, true) : undefined}
                  onDismissButler={(s) => void butlerDismiss(s, true)}
                  devices={pairedNodes.length ? devicesFor : undefined} deviceFor={pairedNodes.length ? deviceFor : undefined}
                  onWorktreeSession={(rel, branch, create, parent) => void worktreeSession(rel, branch, create, parent)}
                  // On another machine's list it is made on that machine, its chat running there.
                  onCreateProject={onNode ? (b) => createProject({ ...b, node: onNode }) : createProject}
                  pathOf={projectHoverOf}
                />
              </div>

              {/* CENTER: the Main area, its Tab strip over the open tab's box, in
                  the look Settings ▸ Appearance picked (index.css .mainarea[data-look]). */}
              {/* data-pane hides the chat under an item; in a split the chat stands in its own pane
                  (--sx…--sh, from the layout) or, when it isn't one of the panes, is hidden too. */}
              <div className="mainarea" data-look={settings.strip}
                // A Butler chat wears its own colour (theme --butler, lib/butlertone; butler.css).
                data-butler={multiOn && selected?.butler && !openHelper ? "" : undefined}
                data-pane={(tree ? !chatPlace : !!paneId) ? "" : undefined} data-split={tree ? "" : undefined}
                style={chatPlace ? { "--sx": `${chatPlace.left}px`, "--sy": chatPlace.top, "--sw": `${chatPlace.width}px`, "--sh": `${chatPlace.height}px` } as CSSProperties : undefined}
                // In a split, a press in the chat's own pane makes it the one you're working in (a file or
                // board focused until now steps back); the tab strip above it isn't the pane.
                onPointerDownCapture={tree && paneId && chatPlace ? (e) => { if (!(e.target as Element).closest(".mtabs")) setPane(null); } : undefined}>
              <TabStrip tabs={stripTabs} open={openTabId} briefOf={briefOf} viewOf={tabView} picksOf={tabPicks} keep={!drivenPage} itemView={itemView}
                onShow={showTab} onClose={(id) => closeMainTab(id)} onNew={newTabSession} split={splitDrop}
                onMove={(id, before) => changeTabs((t) => moveBefore(t, id, before))} />
              <Terminal
                view={view} onView={setView} selected={selected} sessionId={sessionId} activeProject={blankIn ?? activeProject}
                machineProject={remoteAt}
                // "Your N turns" only on your own session sent back: anywhere else the hop's `from` is the sender's word.
                teamMe={team?.inbox.find((r) => r.id === selected?.team?.share)?.relation === "back"
                  ? team?.outbox.find((o) => !o.queued)?.from.id ?? null : null}
                branch={sessionBranch} model={model} turnCount={turns.length} turns={turns}
                activeId={active?.id ?? null} onRespond={onRespondT}
                scrollRef={scrollRef} contentRef={contentRef}
                atBottom={atBottom} onJumpBottom={jumpToBottom}
                onJumpTo={(turn, seq, q) => { if (sessionId) void jumpTo(turn, undefined, setFind({ session: sessionId, turn, seq, q })); }}
                gridMain={gridMain}
                statusAll={statusMap} superTitle={selected?.ticket_of ? sessions.find((x) => x.id === selected.ticket_of)?.title ?? undefined : undefined}
                spunFrom={spunFrom}
                onOpenFromHistory={(s) => void openFromHistory(s)}
                onStartNext={(it) => void startIn(it.project, it.prompt,
                  { title: it.title, cwd: it.cwd, force: true })}
                // The fresh screen's LOCAL rows open their session; a starter goes in
                // front of the draft and focuses the box — it never sends.
                freshLocal={{ sessions, status: statusMap, done: doneIds, onOpen: openSession,
                              onStart: (clause, open) => feed([startWith(clause, open, draft)]),
                              launch: freshLaunch }}
                liveTurns={liveTurns.current}
                trailingWorking={openWorking && !running} loading={loadingSession || !booted} hud={settings}
                boot={boot}
                hasOlder={older.has} olderLoading={older.loading} onLoadOlder={() => void loadOlder()}
                renderFrom={older.from}
                navRef={transcriptNav} restoringRef={restoreTo} correctingRef={correctingRef}
                onRunCommand={onRunCommandT}
                onQuote={onQuoteT}
                // A reply to a question asked in prose (answerAsk); none once it's dismissed.
                onAnswer={lastTurnId && droppedAsks.has(lastTurnId) ? undefined : onAnswerT}
                askDocked={!!dock && !(selected && (isDeviceRun(selected.origin) || isTeam(selected.origin)))}
                onOpenFile={onOpenFile}
                run={sessionRun}
                onOpenRun={sessionProject ? () => openAnalyze(sessionProject, undefined, "terminal") : undefined}
                onDropFiles={(f) => composerFiles.current?.(f)}
                // PR chip: SEND FAILURE / SEND n COMMENTS go to this session, queued
                // behind a running turn. force skips the relevance hold: the PR
                // is this session's own work.
                onSendText={(text) => void send(text, [], { force: true })}
                onSteerText={(text) => { void queue.steer(text, []).then((ok) => { if (!ok) void send(text, [], { force: true }); }, () => void send(text, [], { force: true })); }}
                onStopTurn={() => void stop()}
                paused={queue.paused} onTogglePause={queue.togglePause}
                onArchive={() => { if (sessionId) void archiveOpen(sessionId); }}
                // RESOLVE IN A NEW SESSION: a fresh session in this session's own
                // checkout (its worktree, else the project), the prompt as its first turn.
                onStartHere={(text) => { if (sessionProject) void startIn(sessionProject, text, { cwd: selected?.cwd ?? undefined, force: true }); }}
                // Folded to the rail, the right column can't carry the cluster —
                // the chat header takes it.
                chrome={rightShown ? undefined : strip}
                limit={limitLive} logins={accounts} status={openStatus} savers={savers}
                composer={selected && isDeviceRun(selected.origin) ? (
                  // A teammate's device run: read only, so the plate stands where
                  // the composer would. `ended` is its one turn's last event (the
                  // turn takes the session's id), so another session's turns,
                  // still on screen mid-switch, never count.
                  <DeviceRunPlate key={selected.id} s={selected} working={openWorking}
                    ended={turns.find((t) => t.id === selected.id)?.events.at(-1)?.at} />
                ) : selected && isTeam(selected.origin) ? (
                  // A session a teammate sent: read only, so the bar stands where the composer would.
                  <TeamBar key={selected.id} s={selected} src={team?.roster.find((p) => p.id === selected.team?.from.id)?.avatarUrl}
                    row={team?.inbox.find((r) => r.id === selected.team?.share) ?? null}
                    onContinueYours={() => { if (selected.team) void continueShare(selected.team.share, "session", "yours"); }}
                    onContinue={() => { if (selected.team) void continueShare(selected.team.share); }}
                    onNewSession={() => { if (selected.team) void continueShare(selected.team.share, "session", "new"); }}
                    step={contStep && contStep.id === selected.team?.share ? contStep.text : null}
                    onDismiss={() => { if (selected.team) void dismissShare(selected.team.share, true); }} />
                ) : (
                  <>
                    {ai.relevance && checking !== undefined && <CheckingBanner prompt={checking} />}
                    {held && (
                      <SuggestNewSessionCard
                        currentTitle={selected?.title ?? ""}
                        reason={held.reason}
                        suggestedTitle={held.title}
                        busy={heldBusy}
                        onStartNew={() => void heldStartNew(held)}
                        onContinue={() => {
                          setHeldMap((m) => omit(m, held.sid));
                          void send(held.text, held.images, { force: true, noPath: held.noPath, sessionId: held.sid,
                            ...(held.kind ? { ...held.kind, pickOnce: true } : {}) });
                        }}
                        onDismiss={() => { feed([held.typed ?? held.text]); setHeldMap((m) => omit(m, held.sid)); }}
                      />
                    )}
                    {jobBar && !dockLive && selected?.job ? (
                      <JobBar
                        job={selected.job} turn={turns[0]}
                        onAsk={() => setAskedJobs((s) => new Set(s).add(selected.id))}
                        onStop={() => void stop()}
                        onAgain={() => api.rivendellAgain(selected.id).then(() => null, (e: Error) =>
                          /^(HTTP 404|not found)$/i.test(e.message) ? "restart the bridge to run jobs again from here" : e.message)}
                      />
                    ) : (
                    <>
                    {/* A Butler chat's board: its tasks, their steps and the cards they wait on (components/ButlerBoard). */}
                    {multiOn && sessionId && selected?.butler && <ButlerBoard onInspect={inspectGit} key={`butler:${sessionId}`} session={sessionId} />}
                    {sessionId && <TicketMapCard key={sessionId} sessionId={selected?.ticket_of ?? sessionId} except={selected?.ticket_of ? sessionId : undefined} status={statusMap} onOpenSession={(id) => openSession(id)} />}
                    {/* A chat whose work is on another machine: that work, brought here to try (bridge/node_sync.py). */}
                    {selected?.node && selected.node_project && (
                      <SyncCard key={selected.id} node={selected.node} nodeName={machineName(selected.node)}
                        project={selected.node_project} session={selected.node_session}
                        onOpen={(project, branch) => void api.createSession(project, undefined, undefined, branch)
                          .then((r) => openSession(r.session.id), (e: Error) => notify("error", e.message))} />
                    )}
                    <Composer
                      carded={dockLive} onLateWords={lateWords}
                      words={chatWords}
                      pills={
                        // Inside the composer's box, not on the bare panel above
                        // it: a lone pill on its own strip read as a layout slip.
                        <div className="pillstrip">
                          {sessionId && selected?.parent_session && (
                            <TalkingPill sessionId={sessionId} name={selected.title || "helper"}
                              provider={selected.agent === "claude" ? "Claude" : selected.agent ? agentLabel(selected.agent) : undefined}
                              chatTitle={gridMain?.title || "its chat"} onBack={() => openSession(selected.parent_session!)} />
                          )}
                          {sessionId && cameBack[sessionId] && <BackPill text={cameBack[sessionId]} />}
                          <AgentsPill sessionId={sessionId} running={running} hud={settings} bg={openStatus} />
                          <GoalPill
                            goal={sessions.find((s) => s.id === sessionId)?.goal}
                            turns={turns} running={running}
                            held={queue.paused || queue.queued.length > 0 || !!openWait?.on}
                            onAct={(a, objective) => void goalAct(a, objective)}
                            onClear={() => void send("/goal", [])}
                          />
                          {sessionId && <ComputerPill sessionId={sessionId} turns={turns} />}
                          {openWait?.on && (
                            <WaitPill
                              title={sessions.find((s) => s.id === openWait.on)?.title || openWait.label?.replace(/^waiting on /, "") || "another session"}
                              word={LANE_WORD[waitView!.lane]} c={waitView!.c}
                              onResume={() => void waitAction("resume")} onCancel={() => void waitAction("cancel")}
                            />
                          )}
                        </div>
                      }
                      disabled={!sessionId || (pendingCount > 0 && !askMode?.send)} running={running}
                      dock={dock ? (
                        <AskDock d={dock} session={sessionId} draft={draft} setDraft={setDraft} files={tray} onRespond={respond} onAnswer={answerAsk}
                          onSteer={(t, f) => void queue.steer(t, f).then((ok) => { if (!ok) void send(t, f); })}
                          bind={setAskMode} stashed={!!sessionId && sessionId in stashedDrafts.current} />
                      ) : undefined}
                      ask={dock ? askMode : null} model={model} models={composerModels} usage={spentUsage} meter={agentMeter} effort={effort}
                      node={sessionNode} nodes={nodeChoices} onNode={(id) => void pickNode(id)}
                      // Only a chat you drive takes a style (bridge/outputstyles.py): a Part's or a helper's never would.
                      style={style} onStyle={selected?.takes_style ? setStyle : undefined}
                      accounts={sessionNode ? nodeAccountsQ.data?.accounts : accounts} agentPick={agentPick}
                      profile={sessionNode ? selected?.node_profile || nodeProfilesQ.data?.default || "" : selected?.profile_id ?? ""}
                      // A helper stays on the provider it was started on.
                      profiles={selected?.parent_session ? undefined : sessionNode ? nodeProfilesQ.data?.profiles : profilesAvailable ? profiles?.profiles : undefined}
                      onProfile={(id) => void pickProfile(id)}
                      provider={providerPick}
                      multi={composerMulti}
                      // The DEFAULT pin is this machine's; a node's default is set on that node.
                      defaultProfile={sessionNode ? undefined : profiles?.default} onDefaultProfile={(id) => void setDefaultProfile(id)}
                      overrides={selected?.overrides}
                      injectedText={inject.text} injectNonce={inject.nonce} sessionId={sessionId}
                      draft={draft} onDraft={setDraft} images={tray} onImages={setTray}
                      contextTokens={contextTokens} contextWindow={selected?.ctx_window}
                      onModel={setModel} onEffort={setEffort}
                      perm={permMode} onPerm={setPermMode} ponytail={ponytail} onPonytail={setPonytail}
                      showPonytail={ai.ponytail}
                      // A kind's preset rides with its prompt, and never becomes this browser's picks.
                      onSend={(t, i, noPath, run, typed, flow) => void send(t, i, { ...(noPath ? { noPath: true } : {}), ...(run ? { typed, flow } : {}),
                        ...(run ? { picks: { model: snapModel(run.model, state?.models) ?? run.model, perm: run.perm, effort: run.effort }, ponytail: run.ponytail, style: run.style, pickOnce: true } : {}) })}
                      onStop={() => void stop()}
                      git={sessionGit?.is_repo ? sessionGit : null} lastCheck={lastCheck}
                      // An agent turn can't be steered unless the bridge says this one can
                      // (caps.steer, Settings ▸ Experimental): SEND queues instead.
                      onSteer={!steerable ? undefined : (t, i) => void queue.steer(t, i).then((ok) => { if (!ok) void send(t, i); })}
                      onCompact={(instr) => void send(instr ? `/compact ${instr}` : "/compact", [])}
                      autocompact={selected?.autocompact}
                      onAutocompact={!sessionId ? undefined : (v) => void api.setAutocompact(sessionId, v).then(() => void loadSessions(), (e) => notify("error", `Auto-compact not saved: ${(e as Error).message}`))}
                      queued={queue.queued}
                      paused={queue.paused} onTogglePause={queue.togglePause}
                      onCancelQueued={(id) => queue.remove(id)} queueEdit={queue.editing} queueReady={queue.ready}
                      onEjectQueued={(id) => void ejectQueued(id)}
                      onSteerQueued={!steerable ? undefined : (id) => void queue.steerQueued(id).catch((e) => notify("error", (e as Error).message))}
                      project={sessionProject}
                      onOpenMap={ai.graph && mapOn && sessionProject ? () => openAnalyze(sessionProject, undefined, "map") : undefined}
                      fileSink={composerFiles}
                      bg={openBg} onAccounts={sessionNode ? loadNodeAccounts : loadAccounts}
                      routing={ai.router} flowQueued={flowQueued(queue.items)} smartZone={boxChip?.opts.smartzone.on ?? ai.smartzone} routeCtx={routeCtx} helper={!!selected?.parent_session}
                      flowChip={boxChip} runningFlow={runningFlow(boxFlow)} designPack={boxPack} onFlow={(a) => void flowAct(a).catch((e) => notify("error", (e as Error).message))}
                      onRouteFresh={sessionProject ? (t) => void newSession(sessionProject, t, selected?.branch, undefined, routeCwd) : undefined}
                      placeholder={selected && isJob(selected) && oneShot(selected.job)
                        ? "ask about this — the answer stays here; Rivendell already has its copy"
                        : openWait?.on ? `message ${agentPick ? agentPick.label.toLowerCase() : "claude"} — sending ends the wait…`
                        : selected?.parent_session ? `message ${selected.title || "this helper"}…` : undefined}
                    />
                    </>
                    )}
                  </>
                )}
              />
              {paneMounted.length > 0 && (
                <Suspense fallback={null}>
                  <ItemPanes ids={paneMounted} active={paneId} jumps={paneJumps} hud={settings}
                    place={tree ? paneBox : undefined} onFocusPane={showLeaf}
                    editedIn={(p) => (p === sessionProject ? filesEdits.edited : undefined)}
                    onOpenFile={(project, branch, path, line) => openItem({ kind: "file", project, branch, path }, { line })}
                    onClose={(id) => (itemOf(id)?.kind === "term" ? endTermTab(id) : closeLeaf(id))}
                    // GIT ▸ Review's Full report: the run in full. Its pushes and sends are that chat's own,
                    // never the open one's: its project and branch, its composer or its queue.
                    councilTab={(sid) => {
                      const row = sessions.find((x) => x.id === sid);
                      const here = sid === sessionId;
                      return (
                        <CouncilPanel sid={sid} project={row?.project ?? null} branch={here ? sessionBranch : row?.branch}
                          busy={here ? running || openWorking : statusMap.get(sid)?.state === "working"}
                          onOpenChat={() => { if (here) { toChat(); jumpToBottom(); } else { openSession(sid); toChat(); } }}
                          onSend={(text) => {
                            if (here) return void send(text, [], { force: true });
                            void api.queueOp("steer", { session_id: sid, text }).catch(() =>
                              api.queueEnqueue({ session_id: sid, text, prompt: text, surface: "dashboard" }).catch((e: Error) => notify("error", `Couldn't send it: ${e.message}`)));
                          }}
                          onPushed={() => setGitNonce((n) => n + 1)} />
                      );
                    }}
                    designSend={(sid, text) => {
                      if (sid === sessionId) return designFeedback(text);
                      // Another chat's board: into its running turn, else its queue.
                      void api.queueOp("steer", { session_id: sid, text }).catch(() =>
                        api.queueEnqueue({ session_id: sid, text, prompt: text, surface: "dashboard" }).catch((e: Error) => notify("error", `Couldn't send it: ${e.message}`)));
                    }}
                    onAsk={(text, close) => {
                      setDraft(draft.trim() ? `${draft.replace(/\s+$/, "")}\n\n${text}` : text);
                      if (!close) return;
                      setPane(null);
                      toChat();
                      window.dispatchEvent(new Event("ask:focus"));
                    }}
                    sendDocFor={(sid) => {
                      const project = briefOf(sid)?.project ?? sessionProject;
                      return teammates.length && project
                        ? (file, note, done) => setSendWhat({ what: { kind: "file", project, branch: undefined, file, note }, after: done })
                        : undefined;
                    }} />
                </Suspense>
              )}
              {/* The other chats of a split: each its own transcript and the same Composer, for its own session (ChatPane). */}
              {tree && splitIds.filter((id) => !isItem(id) && id !== sessionId).map((id) => {
                const at = paneBox(id);
                const b = briefOf(id) ?? undefined;
                return at ? (
                  <div key={id} className="mtab-pane" data-kind="chat" data-split="" style={at}
                    onPointerDownCapture={(e) => pressInChatPane(id, e, true)} onClickCapture={(e) => pressInChatPane(id, e, false)}>
                    <ChatPane id={id} fresh={!heldBefore.current?.has(id)} project={b?.project} hud={settings} brief={b} composer={(c) => paneComposer(c, b)} />
                  </div>
                ) : null;
              })}
              {/* The stage under the strip: a split's title bars and bars, and where a drop would land. */}
              <div className="mstage" ref={stageAt}>
                {tree && lay ? (
                  <SplitFrame panes={lay.panes} bars={lay.bars} focus={focusLeaf} labelOf={paneLabel} preview={tabDrop}
                    stripBottom={0}
                    onFocus={(id) => { if (id !== focusLeaf) showLeaf(id); }}
                    onClose={closeLeaf}
                    onFold={(id) => openTabId && changeTabs((t) => setTree(t, openTabId, (n) => toggleFold(n, id)))}
                    onMove={(id, target, side) => openTabId && changeTabs((t) => setTree(t, openTabId, (n) => moveLeaf(n, id, target, side)))}
                    onTab={(id, target, index) => { if (!openTabId) return; changeTabs((t) => setTree(t, openTabId, (n) => moveTab(n, id, target, index))); showLeaf(id); }}
                    onDetach={(id) => { if (!openTabId) return; changeTabs((t) => detachPane(t, openTabId, id, null)); showLeaf(id); }}
                    onResize={(b, d, done) => {
                      if (!hostTab || !b.len) return;
                      const next = resizeSplit(treeOf(hostTab), b.path, b.i, d / b.len);
                      if (!done) return setLiveTree(next);
                      setLiveTree(null);
                      if (openTabId) changeTabs((t) => setTree(t, openTabId, () => next));
                    }}
                    onEven={(b) => openTabId && changeTabs((t) => setTree(t, openTabId, (n) => evenPair(n, b.path, b.i)))} />
                ) : tabDrop ? <div className="sp-stage"><div className="sp-drop" style={{ left: tabDrop.x, top: tabDrop.y, width: tabDrop.w, height: tabDrop.h }} /></div> : null}
              </div>
              </div>

              {/* RIGHT — activity bar of icons; clicking the active one collapses
                  the body and unmounts the panel (which stops its polling). The
                  cap rides on top: the cluster over the panel, the gear over
                  the rail. */}
              {inDesign && designBoard ? (
                <>
                  <div className="dg-resize" role="separator" aria-orientation="vertical" aria-label="Resize the chat" onPointerDown={resizeDesign} />
                  <DesignPane key={designBoard} board={designBoard} onClose={closeBoard}
                    chrome={isLinuxApp() ? <LinuxClose /> : undefined}
                    // Into the running turn when there is one, the way the composer's SEND does.
                    // A question waiting on you is answered by your feedback: the card goes, and the agent
                    // reads the feedback as its answer. A steer would sit behind the card until you answered it.
                    onSend={designFeedback} />
                </>
              ) : (
              <div className="rcol" data-away={awayMachine ? "" : undefined} style={{ display: "grid", gridTemplateRows: "auto minmax(0,1fr)", minHeight: 0, minWidth: 0,
                // Moving, the column is a window onto the open layout pinned to
                // the rail: cap and panel keep their open width, the edge sweeps,
                // nothing inside slides or reflows. Only then — the strip's
                // popovers hang past this column at rest, so it can't clip always.
                ...(rightMoving && { gridTemplateColumns: `calc(${rightBodyW} + var(--rail-w))`, justifyContent: "end", overflow: "hidden" }) }}>
                <RightCap onOpenSettings={() => setSettingsOpen(true)} railTop={isLinuxApp() ? <LinuxClose /> : undefined} sky={homeOpen ? <HomeSky sky={homeSky} /> : undefined}>
                  {rightShown && strip}
                </RightCap>
                <RightPanel
                  tabs={railTabs} activeId={settings.rightTab}
                  onReorder={(ids) => patchSettings({ rightOrder: ids })}
                  onResize={(w, fold) => patchSettings(fold ? { rightOpen: false } : { rightW: w })} leftOpen={settings.leftOpen}
                  names={settings.railNames} readouts={settings.railReadouts} rules={settings.railRules}
                  open={settings.rightOpen} shown={rightShown} onTab={pickRightTab}
                  project={sessionProject} branch={sessionBranch}
                  railHead={isLinuxApp() ? <LinuxRailHead onOpenSettings={() => setSettingsOpen(true)} /> : undefined}
                  railFoot={<ChangelogButton onFeed={feed} />}
                />
              </div>
              )}

            </div>

            {analyzeProject && (
              <Suspense fallback={null}>
              <AnalyzeModal
                // The file is part of the key so a second deep-link (same
                // project, different file) remounts on that file.
                key={`${analyzeProject}:${analyzeFile?.path ?? ""}:${analyzeFile?.line ?? ""}:${analyzeTab ?? ""}:${analyzeCommand ?? ""}`}
                project={analyzeProject} badge={gitBadges.get(analyzeProject)}
                machine={nodeName(splitRemoteKey(analyzeProject)?.node)}
                initialFile={analyzeFile?.path} initialBranch={analyzeFile?.branch}
                initialLine={analyzeFile?.line}
                initialTab={analyzeTab} initialCommand={analyzeCommand}
                sessions={sessions.filter((s) => s.project === analyzeProject)} status={statusMap}
                edited={analyzeProject === sessionProject ? filesEdits.edited : undefined}
                onClose={() => setAnalyzeProject(null)}
                onFile={(path) => {
                  const p = extrasNow(router).popup;
                  if (p?.kind !== "analyze" && p?.kind !== "edit") return;   // closing
                  setExtras(router, { popup: path ? { kind: "edit", project: analyzeProject, path }
                    : { kind: "analyze", project: analyzeProject } }, true);
                }}
                // ✦ Ask Claude / REVIEW: into the prompt, after whatever you were
                // writing; the window goes unless it holds unsaved edits.
                onAsk={(text, close) => {
                  setDraft(draft.trim() ? `${draft.replace(/\s+$/, "")}\n\n${text}` : text);
                  if (!close) return;
                  setAnalyzeProject(null);
                  toChat();
                  window.dispatchEvent(new Event("ask:focus"));
                }}
                onOpenGit={() => { setAnalyzeProject(null); patchSettings({ rightTab: "git", rightOpen: true }); }}
              />
              </Suspense>
            )}
            <CommandPalette open={paletteOpen} commands={commands} onClose={() => setPaletteOpen(false)} />
            <ShortcutSheet open={sheetOpen} sendKey={settings.sendKey} onClose={() => setSheetOpen(false)} />
            {toolsFor && (
              <ToolsModal
                title={chatOf(toolsFor)?.title || "session"}
                sessionId={toolsFor}
                disabled={chatOf(toolsFor)?.disabled_tools ?? []}
                onChange={(rules) => setSessionToolsFor(toolsFor, rules)}
                onClose={() => setToolsFor(null)}
              />
            )}
            {inspectorOpen && <InspectorModal onClose={() => setInspectorOpen(false)} />}
            <MoveDock />
            <PillHost />
            {experimental.enabled && <MysticalHost projects={mysticalProjects} />}
            {settingsOpen && (
              <Suspense fallback={null}>
              <SettingsModal cwd={selected?.cwd} sessionId={selected?.id ?? null}
                chatInfo={(id) => sessions.find((s) => s.id === id)}
                host={host.host} port={location.port || "8790"} startTab={settingsTab}
                settings={settingsView} onTheme={setTheme} onToggle={toggleCrt} onPatch={patchFromSettings}
                models={modelOpts}
                onFeed={feed}
                sessionTools={selected?.disabled_tools ?? []}
                profiles={profiles} profilesAvailable={profilesAvailable} profilesError={profilesError}
                onProfilesChanged={() => void loadProfiles()}
                onAccountsChanged={onAccountsChanged}
                onOpenInspector={() => { setSettingsOpen(false); setInspectorOpen(true); }}
                project={sessionProject}
                projects={{
                  groups: projectGroups,
                  hidden: hiddenProjects,
                  remotes: projectRemotes,
                  onSetHidden: setHidden,
                  onRename: renameProject,
                  profiles: profilesAvailable ? profiles ?? undefined : undefined,
                  onSetProfile: setProjectProfile,
                  onDesign: plugins.design
                    ? (texts, rel) => { setSettingsOpen(false); feed(texts, rel); }
                    : undefined,
                }}
                weather={weather} onSetUnit={setUnit} onSetPlace={setPlace}
                onTab={showSettings}
                onClose={() => setSettingsOpen(false)} />
              </Suspense>
            )}
            {ctxMenu && <ContextMenu ctx={ctxMenu} items={ctxItems} closing={ctxClosing} onClose={closeCtx}
              width={ctxMenu.type === "railtab" ? 288 : undefined} />}
            {filePick && (
              <ContextMenu
                ctx={{ x: filePick.x, y: filePick.y, type: "file", id: "", label: filePick.name }}
                items={distinctDirs(filePick.paths).map((dir, i) => ({
                  icon: "▤", label: dir,
                  onClick: () => {
                    if (filePick.root !== undefined) void revealFile(filePick.root && `${filePick.root}/${filePick.paths[i]}`);
                    else if (sessionProject)
                      openAnalyze(sessionProject, { path: filePick.paths[i], branch: sessionBranch, line: filePick.line });
                  },
                }))}
                onClose={() => setFilePick(null)}
              />
            )}
            {/* every plain title="" in here, drawn in the HUD's own type */}
            <NativeTips />
            <AskDialog />
            {/* Sort your folders: shows itself while a top folder has no workspace yet */}
            <SortFolders />
            {switching && (
              <SwitchDialog preview={switching.preview} running={running && sessionId === switching.sid}
                onSend={confirmSwitch} onCancel={() => setSwitching(null)} />
            )}
            {sendWhat && (
              <TeamSendSheet what={sendWhat.what} to={sendWhat.to} teammates={teammates} outbox={team?.outbox ?? []}
                onClose={() => setSendWhat(null)}
                onSent={(share, t) => {
                  sendWhat.after?.(t);
                  setSendWhat(null);
                  notify("info", share.queued ? `It goes to ${t.name} when this turn ends.`
                    : t.online ? `Sent to ${t.name}.` : `Sent. It waits in Rivendell until ${t.name} is back.`);
                  void loadTeam();
                }} />
            )}
            {pick && (
              <ProjectPick title={pick.title} text={pick.text} open={activeProject}
                projects={discovered.filter((rel) => !hiddenProjects[rel])} onDone={pick.done} />
            )}
            <RestartIntro theme={settings.theme} scanlines={settings.scanlines} intro={settings.intro} />
        </div>
      )}

      {booting && (
        <BootIntro theme={settings.theme} scanlines={settings.scanlines} intro={settings.intro} steps={bootSteps} onReveal={() => setShowDashboard(true)} onDone={() => { setShowDashboard(true); setBooting(false); }} />
      )}
    </div>
    </ChatImagesScope>
  );
}
