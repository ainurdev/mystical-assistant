import type { ReactNode } from "react";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AgentTree } from "./AgentTree";
import { main } from "../../lib/queries";
import { itemDrag } from "../../lib/itemdrag";
import { useMultiOn, useTreeWant } from "../../lib/multistore";
import { ProjectTile } from "../ui/ProjectTile";
import { useVirtualizer } from "@tanstack/react-virtual";
import { BellRing, ConciergeBell, Folder, FolderTree, GitFork, Hand, History, Hourglass, Image as ImageIcon, ListFilter, PanelLeftOpen, Plus, Puzzle, Radar, Search, Server } from "lucide-react";
import { machineName } from "../../lib/agents";
import { ProjectButlers } from "./ProjectButlers";
import { projectButlers } from "../../lib/projectbutlers";
import { PinnedButlers } from "./PinnedButlers";
import { ButlerTasks } from "./ButlerTasks";
import { asOrder, orderKey, pageOf, projectTree, sortTasks, TASK_PAGE, taskMatches } from "../../lib/butlertasks";
import type { LucideIcon } from "lucide-react";
import type { NewProjectBody, NewProjectNote, SessionBrief, SessionStatus } from "../../api";
import { NewProjectForm } from "./NewProjectForm";
import { ago, hhmm, projectName, projectTint } from "../../lib/surfaces";
import type { ProjectTint } from "../../lib/surfaces";
import { dayLabel, isJob, JOB_LABEL, jobGroup, jobLabel, JOBS_REL, jobTarget } from "../../lib/jobs";
import { JOB_ICON, JobsTile } from "./JobTag";
import { useIntegrations } from "../../lib/integrations";
import { useStickyObj, useStickyStr } from "../../lib/prefs";
import { isDeviceRun, rowAge } from "../../lib/devicerun";
import { isTeam, readOnly, shareFacts, SHARED_REL } from "../../lib/team";
import { APP_NAME, APP_REL, isClaudeApp } from "../../lib/outside";
import { chatOpenedAt, markChatOpened, shotUnseen, useSeenShots } from "../../lib/seenshots";
import { isOnlyMine, KINDS, kindsOf, offSay, onlyMine, sameShow, SHOW_ALL, shows } from "../../lib/sessionfilter";
import type { Kind, Show } from "../../lib/sessionfilter";
import { TeamTile } from "../TeamBar";
import { Avatar } from "./TeamPanel";
import { DeviceTile } from "../DeviceRunPlate";
import type { ProjectGroup } from "./ProjectsPanel";
import { families, sourceOf, spinCounts, type Source } from "../../lib/spinfamily";
import { tray } from "../../lib/spinsource";
import { RivendellQueue } from "./RivendellQueue";
import { NewSessionPop } from "./NewSessionPop";
import { clearFind } from "../../lib/reveal";
import { SearchSuggest, useSuggestions, type Suggestion } from "./SearchSuggest";
import { chatMatches, projectHay, stepPick } from "../../lib/sidesearch";
import { keyAttrs, SHORTCUTS } from "../../lib/shortcuts";
import { BUSY_NOW, resolve, rowView, SV, type LaneKey, type PromptFlag, type StateView, type TicketCount } from "../../lib/lanes";

// The lane rule (a session's state, as its row and its Tab show it) is lib/lanes.ts.
export type { PromptFlag } from "../../lib/lanes";
export { LANE_WORD, resolve } from "../../lib/lanes";

// Flags render as quiet glyphs at the row's right edge, beside its state — a
// chip would out-shout the state dot that the whole panel now leans on, and a
// line of their own would make the row grow when you start typing.
const FLAG_VIEW: Record<PromptFlag, { c: string; l: string; t: string }> = {
  draft: { c: "var(--warn)", l: "✎", t: "unsent prompt waiting in this session" },
  checking: { c: "var(--purple)", l: "⋯", t: "checking this prompt fits this session" },
  held: { c: "var(--warn)", l: "held", t: "a prompt here needs your decision" },
};

interface Props {
  sessions: SessionBrief[]; // full list — RECENT and expanded projects need more than the capped group slices
  /** Task chats older than `sessions` goes back, whose Butler is in it: PROJECTS nests them, nothing else lists them. */
  oldTasks?: SessionBrief[];
  groups: ProjectGroup[];
  hidden: Record<string, boolean>; // HIDE's picks, folders and groups: their sessions list in PLUGINS only
  show: Show;                      // the funnel's filter (lib/sessionfilter)
  onShow: (next: Show) => void;
  status: Map<string, SessionStatus>;
  done: Set<string>; // finished a turn, not opened since
  flags: Map<string, PromptFlag>; // prompts of yours that haven't run yet
  stars: Set<string>; // sessions you starred (★) — ranked first here and in the context menu
  selectedSessionId: string | null;
  /** First session list hasn't landed yet — the empty list means nothing yet. */
  booting?: boolean;
  activeProject: string | null;
  onToggleStar: (id: string) => void;
  onSelectSession: (s: SessionBrief) => void;
  /** Open a chat at the words a search found in it. */
  onSelectHit: (s: SessionBrief, hit: { turn: string; seq: number | null; q: string }) => void;
  onAnalyze: (rel: string) => void;
  /** What a project head's hover says first: its folder on disk, and the machine when it isn't this one. */
  pathOf?: (rel: string) => string | null;
  onNewSession: (rel: string, node?: { node: string; always: boolean }) => void;
  /** NEW BUTLER in a project (bridge/butler.py); absent while experimental features are off. */
  onNewButler?: (rel: string) => void;
  /** Take a Butler out of its project title's shortcuts (ProjectButlers). */
  onDismissButler?: (s: SessionBrief) => void;
  /** NEW SESSION's DEVICE row (NewSessionPop). */
  devices?: (rel: string) => { id: string; label: string; offline?: boolean }[];
  deviceFor?: (rel: string) => string;
  /** Start a typed session: the form's fields, already composed into a prompt. */
  onWorktreeSession: (rel: string, branch: string, create: boolean, parent?: string) => void;
  /** Scaffold a repo and open its first session on the given prompt. Absent while the
   *  sidebar is on another machine (lib/nodescope): the repo would be this machine's. */
  onCreateProject?: (body: NewProjectBody) => Promise<NewProjectNote[] | null>;
  /** Folded to the rail: one tile per project you are working in. */
  folded?: boolean;
  onUnfold?: () => void;
  /** The workspace on screen (lib/workspaces): each keeps its own expanded projects. */
  workspace?: string;
  /** Ticket and merge sessions by their super session: off the list, folded under that row. */
  ticketKids?: Map<string, SessionBrief[]>;
  /** ticketKids plus a Butler's task chats: what lifts a row's lane (lib/lanes.ts rowView). */
  liftKids?: Map<string, SessionBrief[]>;
}

type Mode = "attention" | "projects" | "plugins" | "recent";
/** Which pieces of a row's provenance it prints. Independent, because the four
 *  presets this replaced could not express the obvious wants — a sidebar that
 *  names the project but not the branch was simply not on the menu. `agents`
 *  is no fact on the row: it is the list under it (AgentTree). */
type Detail = { proj: boolean; branch: boolean; wt: boolean; agents: boolean; tickets: boolean };
// "recent" is most recent: the chat you prompt goes to the top of its project
// and the project to the top of the list. It was newest-started for a while,
// which held rows still but sank the chat you worked in under idle ones; the
// stillness comes from the pointer now (`held`). A saved "used" (recently used,
// from that while) is no order any more and loads as this one.
// No project expanded. Shared, never mutated: every update copies.
const NONE: Set<string> = new Set();
const NO_PICS: Record<string, [string, number][]> = {};
type OrderMode = "recent" | "alpha" | "biggest" | "custom";

const ORDER_LABEL: Record<OrderMode, string> = {
  recent: "most recent", alpha: "a → z", biggest: "biggest", custom: "custom",
};
const ORDERS: OrderMode[] = ["recent", "alpha", "biggest", "custom"];

const FIELDS: { k: keyof Detail; label: string; tip: string }[] = [
  { k: "proj", label: "project name", tip: "Name the project on every row" },
  { k: "branch", label: "branch", tip: "Print the branch on every row" },
  { k: "wt", label: "worktree", tip: "Mark rows working in a worktree rather than the main checkout" },
  { k: "agents", label: "agents", tip: "List a session's agents under its row" },
  { k: "tickets", label: "parts", tip: "List a session's parts under its row" },
];
/** PROJECTS rows sit under a header that already names the project, so that tick
 *  is not offered there — the other two tabs mix projects and need it. Agents is
 *  offered only where a list can show: with multi-agent chats on, and never in
 *  PLUGINS (its ⎇ is hidden, but a menu left open survives the tab switch). */
const fieldsFor = (mode: Mode, multi: boolean) => FIELDS.filter((f) =>
  !(f.k === "proj" && mode === "projects") && !(f.k === "agents" && (!multi || mode === "plugins")) && !(f.k === "tickets" && mode === "plugins"));
/** Detail is per tab, because each tab shows a different slice: ATTENTION mixes
 *  every project into four lanes and can't be read without the project name,
 *  while PROJECTS rows would rather spend the width on the branch. RECENT is its
 *  own stream again. Agents start on wherever a menu can tick them off: off, a
 *  chat's helpers showed nowhere at all (2026-11-21). PLUGINS never lists them. */
const DETAIL_DEFAULT: Record<Mode, Detail> = {
  attention: { proj: true, branch: true, wt: true, agents: true, tickets: false },
  projects: { proj: false, branch: true, wt: true, agents: true, tickets: false },
  plugins: { proj: true, branch: true, wt: true, agents: false, tickets: false },
  recent: { proj: true, branch: true, wt: true, agents: true, tickets: false },
};
const DETAIL_KEY = "hud-sessions-fields-2";
/** The first load under DETAIL_KEY: the ticks saved under the old key, except an
 *  agents tick that is off. The old key saved every default at once, so an off
 *  there is the old default, never a choice anyone can be shown to have made. */
function seedDetail(): Record<Mode, Detail> {
  let old: Partial<Record<Mode, Partial<Detail>>> = {};
  try { old = JSON.parse(localStorage.getItem("hud-sessions-fields") || "{}") ?? {}; } catch { /* ignore */ }
  const out = {} as Record<Mode, Detail>;
  for (const m of Object.keys(DETAIL_DEFAULT) as Mode[])
    out[m] = { ...DETAIL_DEFAULT[m], ...old[m], agents: !!old[m]?.agents || DETAIL_DEFAULT[m].agents };
  return out;
}

/** Rivendell jobs wear the PLUGINS lane's purple, apart from your own projects'. */
const JOB_TINT: ProjectTint = {
  color: "var(--purple)",
  border: "color-mix(in srgb, var(--purple) 45%, transparent)",
  dim: "color-mix(in srgb, var(--purple) 55%, var(--txd))",
  faint: "color-mix(in srgb, var(--purple) 30%, var(--txd))",
};

/** The Claude app group (lib/outside) is no project of yours: grey, not a project's hue. */
const OUTSIDE_TINT: ProjectTint = {
  color: "var(--txl)",
  border: "color-mix(in srgb, var(--txl) 45%, transparent)",
  dim: "var(--txl)",
  faint: "color-mix(in srgb, var(--txl) 60%, var(--txd))",
};

/** The Claude app group's tile: a folder, in grey, where a project shows its mark. */
function OutsideTile() {
  return <b className="ptile" data-kind="icon" aria-hidden style={{ ["--pc" as string]: "var(--txl)" }}><Folder size={11} strokeWidth={2.2} /></b>;
}

/** The PLUGINS tab's rows, one entry per worker the bridge can run, so a second
 *  plugin lands as a new lane here, not a redesign. The tab itself exists while
 *  Rivendell is installed. A lane holds what PROJECTS files under that plugin's
 *  group (lib/jobs isJob), not only sessions with its origin: meeting notes run
 *  by hand carry none, so they never showed here. DEVICE RUNS are teammates'
 *  runs on this device (lib/devicerun), in the device-run blue, apart from your
 *  accent and Rivendell's purple. */
const PLUGINS: { label: string; sub?: string; tint: string; match: (s: SessionBrief) => boolean }[] = [
  { label: "DEVICE RUNS", sub: "teammates on this device", tint: "var(--info)", match: (s) => isDeviceRun(s.origin) },
  { label: "FROM TEAMMATES", sub: "sessions sent to you", tint: "var(--purple)", match: (s) => isTeam(s.origin) },
  { label: "RIVENDELL", tint: "var(--purple)", match: isJob },
];
/** Newest-started first, for the logs (PLUGINS, the opened jobs group): they
 *  read in the order things began. `created` is optional on older payloads, so
 *  fall back to `updated`. */
const byCreated = (a: SessionBrief, b: SessionBrief) =>
  (b.created ?? b.updated) - (a.created ?? a.updated);
/** When you last asked it — its newest prompt, what "most recent" ranks by. Not
 *  `updated`: that moves again when a turn ends, so a long turn finishing late
 *  would lift its session over the ones you prompted since. A bridge older than
 *  the field sends none. */
const askedAt = (s: SessionBrief) => s.asked ?? s.updated;
/** What a session ranks by: at work now, then when you last asked it. */
type Rank = { busy: boolean; asked: number; changed: number };
/** A Butler's list of tasks as you left it (ButlerTasks). `at` is the sidebar search `page` was
 *  picked under, and `shut` the one you folded the matches of: another search starts afresh. */
type TasksUi = { open?: boolean; q?: string; page?: number; at?: string; shut?: string };
const NO_TASKS: SessionBrief[] = [];

// Which mode you were on, how PROJECTS is ordered, and your hand-dragged order.
// ponytail: localStorage = per-browser, like every other HUD pref (see lib/surfaces.ts).
const PREFS_KEY = "hud-sessions-prefs";
// The Sources whose tray shows its idle spin-offs (SpinTray).
// shortcut: a closed Source's id stays in the stored set; prune if the set ever grows big.
const TRAYS_KEY = "hud-spin-trays";
type Prefs = { mode: Mode; order: OrderMode; custom: string[]; shut: string[] };

function loadPrefs(): Prefs {
  try {
    const r = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}") as Partial<Prefs> & { tab?: string };
    // Pre-v3 prefs stored {tab: "recent"|"grouped"} — carry the choice over once.
    const mode: Mode =
      r.mode === "attention" || r.mode === "projects" || r.mode === "plugins" || r.mode === "recent" ? r.mode
        : r.tab === "grouped" ? "projects" : r.tab === "recent" ? "recent" : "attention";
    return {
      mode,
      order: r.order && ORDERS.includes(r.order) ? r.order : "recent",
      custom: Array.isArray(r.custom) ? r.custom : [],
      shut: Array.isArray(r.shut) ? r.shut : [],
    };
  } catch { return { mode: "attention", order: "recent", custom: [], shut: [] }; }
}

const LANES: { k: LaneKey; label: string; tint: string }[] = [
  { k: "ask", label: "NEEDS YOU", tint: "var(--warn)" },
  { k: "work", label: "WORKING", tint: "var(--ok)" },
  // MONITORING (status `background`): answered, its background tasks still live (B · LOOKOUT).
  { k: "watch", label: "WATCHING", tint: "var(--info)" },
  { k: "wait", label: "WAITING", tint: "var(--purple)" },
  { k: "parked", label: "PARKED", tint: "var(--info)" },
  { k: "done", label: "DONE — NOT OPENED", tint: "var(--acc)" },
  { k: "idle", label: "IDLE", tint: "var(--txd)" },
];

/** What a WAITING row knows about the session it waits on: whether you are the
 *  one holding it up (its title is in the row's tooltip, from the state label). */
type WaitLine = { needs: boolean };

/** How long a state has held, in the width a sidebar has: seconds under a
 *  minute, then minutes, then hours and minutes. */
const lasted = (s: number) =>
  s < 60 ? `${Math.max(1, s | 0)}s` : s < 3600 ? `${(s / 60) | 0}m` : `${(s / 3600) | 0}h ${String(((s % 3600) / 60) | 0).padStart(2, "0")}m`;

/** The two states that are yours to act on, as chips at a row's right edge. */
const edgeChip = (c: string, l: string) => (
  <span style={{ display: "inline-flex", alignItems: "center", height: 18, padding: "0 7px", borderRadius: "var(--f-rad-s, 0px)",
                 fontSize: "var(--t10)", fontWeight: 700, color: c, background: `color-mix(in srgb, ${c} 16%, transparent)` }}>{l}</span>
);

/** A project's state where its rows can't be seen (a shut head, a rail tile): the
 *  rows' own dots, green pulsing while a turn runs, amber when one waits on you. No
 *  counts — open the project and its rows say how many. */
const stateWords = (n: Partial<Record<LaneKey, number>>) => [n.work && "working", n.ask && "needs you"].filter(Boolean).join(", ");
const stateDots = (n: Partial<Record<LaneKey, number>>) => (n.work || n.ask) ? (
  <span className="pstate" role="img" aria-label={stateWords(n)}>
    {!!n.work && <span className="sessdot" data-work="true" />}
    {!!n.ask && <span />}
  </span>
) : null;

/** What the ATTENTION tab counts: one number per state, most urgent first, each in
 *  its lane's colour, so two running turns never wear a question's amber. Waiting
 *  and parked turns come back on their own, so they stay out. */
const ATTN: { k: LaneKey; c: string; say: (n: number) => string }[] = [
  { k: "ask", c: "var(--warn)", say: (n) => `${n} ${n === 1 ? "needs" : "need"} your answer` },
  { k: "done", c: "var(--acc)", say: (n) => `${n} finished` },
  { k: "work", c: "var(--ok)", say: (n) => `${n} running` },
];

/** A Butler chat's 🛎, with the cards its tasks wait on when its board is already read (the open
 *  Butler's, ButlerBoard): never a read of its own, so a long list costs nothing. */
function ButlerMark({ id }: { id: string }) {
  const board = useQuery({ ...main.butler({ session: id }), enabled: false, refetchInterval: false }).data;
  const needs = board?.needs ?? 0;
  return (
    <span className="sess-butler" title={needs ? `Butler · ${needs} waiting on you` : "Butler: it runs your work as tasks"}
          style={{ flex: "none", display: "inline-flex", alignItems: "center", gap: 3, color: needs ? "var(--ask, var(--warn))" : "var(--butler, var(--acc))",
                   fontSize: "var(--t9)", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
      <ConciergeBell size={11} strokeWidth={2.2} aria-label="Butler" />{needs ? needs : null}
    </span>
  );
}

function SessionRow({
  s, i, on, v, st, flag, wait, shots, branch, starred, showDot, showProj, detail, pulse, onStar, onAttach, tk, spunFrom, spins, lean, taskNo,
}: {
  s: SessionBrief;
  taskNo?: number;    // nested under its Butler: its task ID, which that list searches and orders by
  lean?: boolean;     // in a Source's spin-off tray: one line, its branch and worktree in the hover title (lib/spinsource)
  spunFrom?: string;  // a spin-off's source chat title (lib/spinfamily): lane rows name it, as no family head does there
  spins?: number;     // a source chat's open spin-offs, across projects
  tk?: { asks: number; done: number; total: number }; // a super session's tickets
  st?: SessionStatus;
  wait?: WaitLine;
  shots: number;     // its pictures you haven't opened (lib/seenshots)
  i?: number;        // place in a non-virtualised list — its entrance stagger
  on: boolean;
  v: StateView;
  flag?: PromptFlag;
  branch: string;
  starred: boolean;
  showDot: boolean;  // PROJECTS rows carry the state dot; lane rows wear it as their left edge
  showProj: boolean; // lane rows name their project; PROJECTS rows sit under a header that already does
  detail: Detail;    // how much provenance the meta line prints
  pulse: boolean;    // a turn is in flight — the one state that earns motion
  onStar: () => void;
  onAttach: () => void;
}) {
  const [hov, setHov] = useState(false);
  const job = isJob(s);
  // A teammate's device run: no project of yours, so it wears the device-run blue.
  const dev = isDeviceRun(s.origin) ? s.device : null;
  // A session a teammate sent: theirs, so it wears Shared's purple and says whose it is.
  const team = isTeam(s.origin) ? s.team : null;
  const theirProj = team ? shareFacts("session", team.meta).project : undefined;
  // A Claude app scratch session: it has no project to name (lib/outside).
  const outside = !job && !team && !dev && isClaudeApp(s);
  const tint = job || team ? JOB_TINT : outside ? OUTSIDE_TINT : { ...projectTint(s.project), ...(dev && { color: "var(--info)", dim: "var(--info)" }) };
  const now = Date.now() / 1000;
  const age = dev ? rowAge(s, pulse, now) : null;
  const fv = flag ? FLAG_VIEW[flag] : null;
  // A sidebar has no room for a full ref, so a row prints the branch's last
  // segment; the full ref lives in the row tooltip. ROW DETAILS ticks decide
  // which facts are worth the width at all.
  // `s.worktree` is empty for the main checkout (git.worktree_name), so "in a
  // worktree at all" and "not the main worktree" are the same question.
  const inWorktree = !!(s.worktree || s.work_cwd);
  const wtTitle = s.work_cwd ? `working in ${s.work_cwd}` : s.worktree ? `worktree ${s.worktree}` : "";
  // A Rivendell job says what kind it is and what it was about, not where it ran.
  const target = job ? jobTarget(s.job) : "";
  const JobIcon = job && s.job?.kind ? JOB_ICON[s.job.kind as keyof typeof JOB_ICON] : null;
  // The tab sets a row's height, not the row: while ROW DETAILS prints anything,
  // every row takes a second line, so neighbours never differ (rows on master
  // printing nothing beside rows on a branch read as two sizes of row). It holds
  // facts that hold still: the project where a tab mixes them, the branch, a
  // worktree; a job's kind, a share's sender. State never takes a line — it is
  // the right edge — so a row keeps its height whatever its session does.
  const tiles = showProj && detail.proj;
  const projShown = !job && !team && !outside && tiles;
  const branchShown = !job && !team && detail.branch && !!branch;
  const wtShown = !job && !team && detail.wt && inWorktree;
  // Where the chat's work is, when that isn't this machine (a node it runs on, or the node a
  // mirrored chat lives on): named first on its line, before the project and the branch.
  const away = !dev && s.node ? machineName(s.node) : null;
  const one = lean || (!dev && !away && !tiles && !detail.branch && !detail.wt);
  // The state where the age used to be: how long a turn has run or waited
  // (the CLI's retry in its place while it retries, ↪ before it while Claude
  // Code carries on a turn a restart cut), the two states that are yours to act
  // on, the age at rest (since you asked).
  const since = st?.since;
  const endC = v.end === "failed" ? "var(--err)" : v.end === "interrupted" ? "var(--txl)" : null;
  const edge = v.lane === "work" ? (st?.retry
      ? <span style={{ color: "var(--warn)" }}>↻ retry {st.retry.attempt}{st.retry.max ? `/${st.retry.max}` : ""}</span>
      : <span style={{ color: "var(--ok)" }}>{st?.resumed ? "↪ " : ""}{since ? lasted(now - since) : "now"}</span>)
    : v.lane === "watch" ? <span style={{ color: "var(--info)" }}>{since ? lasted(now - since) : "now"}</span>
    : v.lane === "ask" ? edgeChip("var(--warn)", v.chip ?? "Answer")
    : v.lane === "done" ? edgeChip("var(--acc)", "New")
    : v.lane === "wait" ? (
      <span style={{ display: "inline-flex", alignItems: "center", gap: 3, color: wait?.needs ? "var(--warn)" : "var(--purple)" }}>
        <Hourglass size={10} strokeWidth={2.2} aria-hidden />{st?.kind === "time" && st.at ? hhmm(st.at) : since ? lasted(now - since) : ago(s.updated)}
      </span>
    )
    // the server's label says when it comes back ("usage limit — resuming ~14:00")
    : v.lane === "parked" ? <span style={{ color: "var(--info)" }}>↻ {st?.label?.match(/\d{1,2}:\d{2}/)?.[0] ?? ago(s.updated)}</span>
    : <span>{ago(askedAt(s))}</span>;
  // Unseen pictures: on line 2 under the time, where Telegram puts an unread
  // count, the same spot on every row; a one-line row carries it beside the
  // time. Its negative margin keeps it from growing line 2, so a tag coming or
  // going moves no row. Grey, not the accent: news, not a state that wants you.
  const shotTag = shots > 0 && (
    <span
      role="img" aria-label={`${shots} new picture${shots === 1 ? "" : "s"}`}
      title={`${shots} new picture${shots === 1 ? "" : "s"} you haven't opened`}
      style={{ display: "inline-flex", alignItems: "center", gap: 3, height: 15, padding: "0 5px 0 4px", borderRadius: 4,
               background: "color-mix(in srgb, var(--txl) 16%, transparent)", color: "var(--txm)", fontSize: "var(--t85)",
               fontWeight: 700, lineHeight: 1, fontVariantNumeric: "tabular-nums" }}
    >
      <ImageIcon size={10} strokeWidth={2.4} aria-hidden style={{ flex: "none" }} />{shots > 99 ? "99+" : shots}
    </span>
  );
  // Background tasks an answered turn left running, in the same cell: the row
  // rests in DONE or IDLE, and this says what still runs in its process.
  const bgN = st?.state === "background" ? st.bg?.length ?? 0 : 0;
  const bgTag = bgN > 0 && (
    <span className="sess-bg" title={`monitoring ${bgN} background task${bgN === 1 ? "" : "s"}`}>
      <Radar size={10} strokeWidth={2.2} aria-hidden />{bgN} watching
    </span>
  );
  const tags = (shotTag || bgTag) && (
    <span style={{ ...(!one ? { gridRow: 2, gridColumn: -2, justifySelf: "end", margin: "-4px 0" } : { flex: "none" }),
                   display: "inline-flex", alignItems: "center", gap: 6 }}>{bgTag}{shotTag}</span>
  );
  return (
    <div
      onClick={onAttach}
      // Drag it onto the Main area to put it in a split there (lib/itemdrag); a press that doesn't move is the click.
      onPointerDown={(e) => itemDrag(e, { kind: "chat", id: s.id, parent: s.parent_session }, s.title || undefined)}
      className="sessrow" data-on={showDot && on} data-one={one} data-butler={s.butler || undefined}
      onMouseEnter={() => setHov(true)} onMouseLeave={() => setHov(false)}
      data-ctx-type="session" data-ctx-id={s.id} data-ctx-label={s.title || "session"}
      title={job ? `${s.title || "untitled session"} · ${jobLabel(s.job).toLowerCase()}${target ? ` ${target}` : ""} · from Rivendell · ${v.t}`
        : team ? `${s.title || "untitled session"} · from ${team.from.name}${theirProj ? ` · ${theirProj}` : ""} · read only`
        : [s.title || "untitled session", outside ? APP_NAME : projectName(s.project), branch, lean && wtTitle, v.t].filter(Boolean).join(" · ")}
      style={{
        // Two grid rows: the dot, title and state centre on line 1, line 2 and
        // the picture tag on line 2, so the tag sits under the time on any row.
        display: "grid", gridTemplateColumns: showDot ? "8px 1fr auto" : "1fr auto", columnGap: 10, rowGap: 5,
        alignItems: "center", padding: one ? "6px 8px" : "8px 8px 9px", position: "relative",
        // Lane rows wear their state on the left edge; PROJECTS rows carry a
        // dot instead and the .sessrow bar (--openbar) marks the open one.
        // A turn that failed or was stopped wears it on that edge, in red or grey, until the next turn.
        borderLeft: showDot ? undefined : `2px solid ${endC ?? (on ? tint.dim : `color-mix(in srgb, ${v.c} 32%, transparent)`)}`,
        boxShadow: showDot && endC ? `inset 2px 0 0 ${endC}` : undefined,
        background: on ? `color-mix(in srgb, ${tint.color} 7%, transparent)` : hov ? "color-mix(in srgb, var(--acc) 4%, transparent)" : "transparent",
        cursor: "pointer", transition: "background .13s ease",
        // Rows cascade in when the list they sit in is rebuilt — a tab switch, a
        // project opening. Virtualised rows pass no `i`: they mount on scroll,
        // and a cascade every time you scroll is noise, not motion.
        animation: i === undefined ? undefined : "mfadeup .4s ease backwards",
        animationDelay: i === undefined ? undefined : `${Math.min(i, 10) * 35}ms`,
        ["--openbar" as string]: tint.dim,
      }}
    >
      {showDot && (
        <span
          className="sessdot" data-work={pulse} data-watch={v.lane === "watch" || undefined} title={v.t}
          style={{ width: 8, height: 8, borderRadius: "50%", boxSizing: "border-box",
                   background: v.fill ? v.c : "transparent", border: v.fill ? 0 : `1.5px solid ${v.c}`,
                   boxShadow: v.fill ? `0 0 7px color-mix(in srgb, ${v.c} 40%, transparent)` : "none" }}
        />
      )}
      {/* contents: the title and line 2 are the row grid's own cells */}
      <div style={{ display: "contents" }}>
        <span style={{ minWidth: 0, display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                         fontSize: showDot ? "var(--t12)" : "var(--t125)", lineHeight: 1.3,
                         fontWeight: on ? 600 : 500, color: on ? "var(--txb)" : "var(--txh)" }}>
            {s.title || "untitled session"}
          </span>
          {s.butler && <ButlerMark id={s.id} />}
          {v.end && <span className="sess-end" data-end={v.end}>{v.end === "failed" ? "Failed" : "Stopped"}</span>}
        </span>
        {dev ? (
          // Who asked, in the run's blue, then the repo and its PR: short of
          // room the repo's name gives way first, and the PR never does.
          <div style={{ gridRow: 2, gridColumn: showDot ? 2 : 1, display: "flex", alignItems: "center", gap: 7, minWidth: 0, fontSize: "var(--t95)", lineHeight: 1 }}>
            <span className="sessproj" style={{ flex: "0 0 auto", maxWidth: "60%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--info)" }}>
              <DeviceTile />{dev.by}
            </span>
            <span style={{ flex: "0 1 auto", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontFamily: "var(--mono)", color: "var(--txl)" }}>
              {dev.repo.split("/").pop()}
            </span>
            {dev.pr != null && <span style={{ flex: "none", marginLeft: -2, fontFamily: "var(--mono)", color: "var(--txl)" }}>#{dev.pr}</span>}
          </div>
        ) : !one && (
          // A row with no branch known prints nothing here and still keeps the line's height.
          <div style={{ gridRow: 2, gridColumn: showDot ? 2 : 1, display: "flex", alignItems: "center", gap: 7, minWidth: 0, minHeight: "1em", fontSize: "var(--t95)", lineHeight: 1 }}>
            {taskNo != null && <span title={`Task #${taskNo}`} style={{ flex: "none", fontFamily: "var(--mono)", color: "var(--txl)" }}>#{taskNo}</span>}
            {away && (
              <span className="sessmach" title={`On ${away}, a paired machine`}>
                <Server size={10} strokeWidth={2.2} aria-hidden />{away}
              </span>
            )}
            {(job || team || outside) && (
              // a tile where the tab names projects, so this line stands as tall as theirs
              <span className="sessproj" style={{ flex: "0 1 auto", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: tint.dim }}>
                {job ? <>{tiles && <JobsTile />}{jobLabel(s.job).toLowerCase()}{target ? ` ${target}` : ""}</>
                  : team ? <>{tiles && <TeamTile />}from {team.from.name}{theirProj ? ` · ${theirProj}` : ""}</>
                  : <>{tiles && <OutsideTile />}{APP_NAME}</>}
              </span>
            )}
            {!showDot && spunFrom && (
              // A lane mixes every project, so no family head gathers a spin-off there: ⑂ and its source say so (lib/spinfamily).
              <span title={`Spun off from ${spunFrom}`} aria-label={`spun off from ${spunFrom}`}
                    style={{ flex: "0 0 auto", maxWidth: "45%", minWidth: 0, display: "inline-flex", alignItems: "center", gap: 4, color: "var(--txl)" }}>
                <GitFork size={11} strokeWidth={2.2} aria-hidden style={{ flex: "none" }} />
                <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{spunFrom}</span>
              </span>
            )}
            {!!spins && (
              // A source chat: how many open spin-offs it started, wherever they run.
              <span title={`${spins} open spin-off${spins === 1 ? "" : "s"} from this chat, across every project`}
                    style={{ flex: "none", display: "inline-flex", alignItems: "center", gap: 3, color: "var(--txl)", fontFamily: "var(--mono)" }}>
                <GitFork size={11} strokeWidth={2.2} aria-hidden />{spins}
              </span>
            )}
            {projShown && (
              // never narrower than its tile: a row that names its source runs short of room
              <span className="sessproj" style={{ flex: "0 1 auto", minWidth: 24, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: tint.color }}>
                <ProjectTile project={s.project} />{projectName(s.project)}
              </span>
            )}
            {branchShown && (
              <span style={{ flex: "0 1 auto", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                             color: inWorktree ? tint.dim : tint.faint }}>
                ⎇ {branch.split("/").pop()}
              </span>
            )}
            {wtShown && (
              <span title={wtTitle} style={{ flex: "0 1 auto", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis",
                                             whiteSpace: "nowrap", color: tint.dim }}>
                ⧉{s.worktree ? ` ${s.worktree}` : ""}
              </span>
            )}
          </div>
        )}
      </div>
      {/* Before the state column, which theme rules know as `div:last-child`. */}
      {!one && tags}
      {/* The star leads: a row's first span is its title to the theme rules
          (`.sessrow > div > span:first-child`), and nothing here is one. */}
      <div style={{ display: "flex", alignItems: "center", gap: 7, height: 18, fontSize: "var(--t10)", fontWeight: 600, lineHeight: 1,
                    color: "var(--txl)", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
        <button
          onClick={(e) => { e.stopPropagation(); onStar(); }}
          title={starred ? "unstar — stops holding the top of the list" : "star to hold the top of the list"}
          className="rowact" data-keep={starred}
          style={{ appearance: "none", cursor: "pointer", flex: "none", width: 11, border: 0, background: "transparent",
                   padding: 0, fontFamily: "inherit", fontSize: "var(--t10)", lineHeight: 1, textAlign: "center",
                   color: starred ? "var(--warn)" : "var(--txl)" }}
        >{starred ? "★" : "☆"}</button>
        {fv && (flag !== "held" || v.lane !== "ask") && <span title={fv.t} style={{ color: fv.c }}>{fv.l}</span>}
        {s.goal && (
          // Active goals pulse; a blocked one is the row that wants you.
          <span
            className={s.goal.state === "active" ? "mpulse" : undefined}
            title={`goal (${s.goal.state}): ${s.goal.objective}`}
            style={{ fontSize: "var(--t9)",
                     color: s.goal.state === "blocked" ? "var(--warn)"
                          : s.goal.state === "active" ? "var(--acc)" : "var(--txf)" }}
          >◎</span>
        )}
        {JobIcon && <span title={jobLabel(s.job).toLowerCase()} style={{ display: "inline-flex", color: "var(--purple)" }}><JobIcon size={12} strokeWidth={2.1} aria-hidden /></span>}
        {team && <Avatar id={team.from.id || team.from.name} name={team.from.name} size={16} />}
        {one && tags}
        {age ? (
          <span style={{ color: age.tone === "run" ? "var(--info)" : pulse ? "var(--ok)" : "var(--txl)" }}>
            {age.tone === "ok" || age.tone === "bad"
              // ✓ / ✕ in their own colour, the age after it quiet like every row's
              ? <><span style={{ color: age.tone === "ok" ? "var(--ok)" : "var(--err)" }}>{age.text.slice(0, 1)}</span>{age.text.slice(1)}</>
              : age.text}
          </span>
        ) : <>{tk && <TicketPips tk={tk} />}{edge}</>}
      </div>
    </div>
  );
}

/** A super session's tickets at its row's edge: how many ask you, how many are done. */
function TicketPips({ tk }: { tk: { asks: number; done: number; total: number } }) {
  return (
    <span className="tk-pips" title={`${tk.done} of ${tk.total} parts done${tk.asks ? `, ${tk.asks} asking you` : ""}`}>
      {tk.asks > 0 && <span className="w"><Hand size={9} strokeWidth={2.4} aria-hidden />{tk.asks}</span>}
      <span>{tk.done}/{tk.total}</span>
    </span>
  );
}

/** A super session's ticket sessions under its row (ROW DETAILS ▸ tickets), one line each. */
function TicketKids({ kids, views, selectedId, onOpen }: {
  kids: SessionBrief[]; views: (s: SessionBrief) => StateView; selectedId: string | null; onOpen: (s: SessionBrief) => void;
}) {
  const rows = [...kids].sort((a, b) => (a.title ?? "").localeCompare(b.title ?? ""));
  return (
    <div className="tk-kids" onClick={(e) => e.stopPropagation()}>
      {rows.map((k) => {
        const v = views(k);
        const m = /^#(\d+)\s+(.*)$/.exec(k.title ?? "");
        return (
          <button key={k.id} type="button" className="tk-kid" data-on={k.id === selectedId || undefined} onClick={() => onOpen(k)} title={`${k.title ?? ""}: ${v.t}`}>
            <i style={{ background: v.fill ? v.c : "transparent", boxShadow: v.fill ? undefined : `inset 0 0 0 1.5px ${v.c}` }} />
            <span className="no">{m ? `#${m[1]}` : k.origin === "ticket-merge" ? "⇢" : "·"}</span>
            <span className="t" style={{ color: v.lane === "ask" ? "var(--warn)" : undefined }}>{m ? m[2] : k.title || "merge"}</span>
            <span className="tm">{v.lane === "work" ? "" : ago(k.updated)}</span>
          </button>
        );
      })}
    </div>
  );
}

/** The open Rivendell jobs group's kind filter: ALL plus one chip per kind it
 *  holds, most first, each with its count. */
function KindFilter({ rows, kind, onKind }: { rows: SessionBrief[]; kind: string; onKind: (k: string) => void }) {
  const counts = new Map<string, number>();
  for (const s of rows) counts.set(s.job?.kind ?? "", (counts.get(s.job?.kind ?? "") ?? 0) + 1);
  const kinds = [...counts].filter(([k]) => k).sort((a, b) => b[1] - a[1]);
  if (kinds.length < 2) return null;              // one kind: nothing to filter
  const chip = (k: string, label: string, n: number, Icon?: LucideIcon) => {
    const on = kind === k;
    return (
      <button key={k || "all"} onClick={() => onKind(on && k ? "" : k)} aria-pressed={on}
        style={{ display: "inline-flex", alignItems: "center", gap: 5, height: 22, padding: "0 7px", borderRadius: 6, cursor: "pointer",
                 border: `1px solid ${on ? "color-mix(in srgb, var(--purple) 55%, transparent)" : "color-mix(in srgb, var(--acc) 12%, transparent)"}`,
                 background: on ? "color-mix(in srgb, var(--purple) 12%, transparent)" : "transparent",
                 color: on ? "var(--purple)" : "var(--txm)", fontFamily: "inherit", fontSize: "var(--t85)", letterSpacing: ".06em" }}>
        {Icon && <Icon size={10} strokeWidth={2.2} aria-hidden />}{label}
        <span style={{ color: on ? "color-mix(in srgb, var(--purple) 70%, var(--txl))" : "var(--txl)" }}>{n}</span>
      </button>
    );
  };
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 5, margin: "2px 4px 6px 6px" }}>
      {chip("", "ALL", rows.length)}
      {kinds.map(([k, n]) => chip(k, jobLabel({ kind: k as keyof typeof JOB_LABEL }), n, JOB_ICON[k as keyof typeof JOB_ICON]))}
    </div>
  );
}

/** A day's label between job rows: the open jobs group's and PLUGINS'. */
function DayCut({ label }: { label: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, height: 22, margin: "6px 0 0", padding: "0 8px",
                  fontSize: "var(--t85)", letterSpacing: ".14em", color: "var(--txl)" }}>
      {label}<span style={{ flex: 1, height: 1, background: "color-mix(in srgb, var(--acc) 7%, transparent)" }} />
    </div>
  );
}

/** The funnel's menu: a one-click preset, then a tick per kind with its count.
 *  An empty kind only shows while it's off, so it can always come back on. */
function ShowMenu({ show, onShow, counts, pluginsTab }: {
  show: Show; onShow: (next: Show) => void; counts: Record<Kind, number>; pluginsTab: boolean;
}) {
  const [hov, setHov] = useState("");
  const kinds = KINDS.filter(({ k }) => counts[k] > 0 || !show[k]);
  const away = [!show.jobs && "jobs", !show.team && "shares"].filter(Boolean).join(" and ");
  const preset = (id: string, label: string, on: boolean, to: Show, tip: string) => (
    <button
      key={id} onClick={() => onShow(to)} title={tip} aria-pressed={on}
      onMouseEnter={() => setHov(id)} onMouseLeave={() => setHov("")}
      style={{ flex: "1 1 0", minWidth: 0, height: 24, appearance: "none", cursor: "pointer", border: 0, borderRadius: 3, padding: "0 6px",
               background: on ? "color-mix(in srgb, var(--acc) 13%, transparent)" : hov === id ? "color-mix(in srgb, var(--acc) 6%, transparent)" : "transparent",
               color: on ? "var(--txb)" : hov === id ? "var(--txm)" : "var(--txd)", fontFamily: "inherit",
               fontSize: "var(--t9)", letterSpacing: ".1em", textTransform: "uppercase", transition: "background .13s ease, color .13s ease" }}
    >{label}</button>
  );
  return (
    <div role="menu" aria-label="Show in sidebar"
         style={{ position: "absolute", top: "calc(100% - 2px)", right: 0, zIndex: 97, width: 226,
                  border: "1px solid color-mix(in srgb, var(--acc) 28%, transparent)", background: "var(--panel)",
                  boxShadow: "0 8px 22px var(--shadow-pop)", padding: 3, animation: "mslide .16s ease backwards" }}>
      <div style={{ padding: "5px 8px 4px", fontSize: "var(--t8)", letterSpacing: ".18em", color: "var(--txl)" }}>SHOW IN SIDEBAR</div>
      <div style={{ display: "flex", gap: 2, margin: "2px 5px 5px", padding: 2, borderRadius: 4, background: "color-mix(in srgb, var(--acc) 4%, transparent)" }}>
        {preset("all", "Everything", sameShow(show, SHOW_ALL), SHOW_ALL, "Every session, jobs and shares included")}
        {preset("mine", "Only mine", isOnlyMine(show), onlyMine(show), "Sessions you started and wrote in — no jobs, shares or empty rows")}
      </div>
      {kinds.map(({ k, label, tip }) => {
        const on = show[k];
        return (
          <button
            key={k} onClick={() => onShow({ ...show, [k]: !on })} title={tip}
            role="menuitemcheckbox" aria-checked={on}
            onMouseEnter={() => setHov(k)} onMouseLeave={() => setHov("")}
            style={{ width: "100%", appearance: "none", cursor: "pointer", textAlign: "left", border: 0,
                     display: "flex", alignItems: "center", gap: 8,
                     background: hov === k ? "color-mix(in srgb, var(--acc) 7%, transparent)" : "transparent",
                     color: on ? "var(--txb)" : "var(--txd)", fontFamily: "inherit",
                     fontSize: "var(--t9)", letterSpacing: ".1em", textTransform: "uppercase", padding: "6px 8px" }}
          >
            <span style={{ flex: "none", width: 12, height: 12, display: "flex", alignItems: "center", justifyContent: "center",
                           border: `1px solid ${on ? "var(--acc)" : "color-mix(in srgb, var(--acc) 30%, transparent)"}`,
                           background: on ? "var(--acc)" : "transparent", color: "var(--acc-on)",
                           fontSize: "var(--t9)", fontWeight: 700 }}>{on ? "✓" : ""}</span>
            <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label}</span>
            <span style={{ flex: "none", color: "var(--txl)", letterSpacing: 0, fontVariantNumeric: "tabular-nums" }}>{counts[k]}</span>
          </button>
        );
      })}
      {!kinds.length && (
        <div style={{ padding: "5px 8px 4px", fontSize: "var(--t85)", color: "var(--txf)", letterSpacing: ".04em" }}>every session here is yours</div>
      )}
      {pluginsTab && away && (
        <div style={{ padding: "6px 8px 4px", fontSize: "var(--t85)", color: "var(--txf)", letterSpacing: ".04em" }}>hidden {away} stay in PLUGINS</div>
      )}
    </div>
  );
}

/** A Source's spin-offs in this project (lib/spinfamily, lib/spinsource; MYS-13, B · TRAY): a soft
 *  inset tray of one-line rows whose dots sit under the Source's own, then one `n idle ↓` line for
 *  the rest. Grey, not provenance cyan: a mark, not a state. Right under the Source's row it needs
 *  no head; in a list without that row (another project, a closed chat) a ⑂ head names it and links
 *  back. Each row stays its own session, and only this project's: the idle line also gathers the
 *  open ones the list's cap left out, so it counts them all. */
function SpinTray({ src, head, n, idle, open, onIdle, onOpen, children }: {
  src: Source; head: boolean; n: number; idle: number; open: boolean; onIdle: () => void; onOpen: () => void; children: ReactNode;
}) {
  return (
    <div className="spinfam">
      {head && (
        <button type="button" className="spinfam-h" disabled={src.closed} onClick={onOpen}
                title={`${n} in this project spun off from ${src.title}${src.closed ? ", which is closed" : ": open it"}`}>
          <GitFork size={11} strokeWidth={2.2} aria-hidden />
          <span className="spinfam-t">{src.title}{src.closed ? " · closed" : ""}</span>
          <span className="spinfam-n" aria-label={`${n} spin-off${n === 1 ? "" : "s"} in this project`}>{n}</span>
        </button>
      )}
      <div className="spinfam-tray">
        {children}
        {idle > 0 && (
          <button type="button" className="spinfam-idle" aria-expanded={open} onClick={onIdle}
                  title={open ? "Fold the idle spin-offs back" : `${idle} more spin-off${idle === 1 ? "" : "s"} from ${src.title}, idle`}>
            {open ? "show less ↑" : `${idle} idle ↓`}
          </button>
        )}
      </div>
    </div>
  );
}

/** One virtualised entry in a lane list: a lane header, a session row, the
 *  idle lane's fold toggle, or a PLUGINS day label. */
type LaneItem =
  | { k: "head"; label: string; sub?: string; tint: string; count?: number; pulse: boolean; first: boolean; fold: string }
  | { k: "row"; s: SessionBrief }
  | { k: "fold"; label: string }
  | { k: "day"; label: string };

export function SessionsPanel(props: Props) {
  // AgentTree's poll: the chats the last render drew a list under (none while the
  // agents tick is off). A ref filled while rendering,
  // then settled after the commit, because the rows are built past every hook.
  const drawn = useRef<string[]>([]);
  drawn.current = [];
  const [treeChats, setTreeChats] = useState<string[]>([]);
  useEffect(() => {
    const ids = drawn.current;
    setTreeChats((cur) => (cur.join() === ids.join() ? cur : [...ids]));
  });
  useTreeWant("sidebar", treeChats);
  const {
    sessions, groups, hidden, show, onShow, status, done, flags, stars, selectedSessionId, activeProject, booting,
    onToggleStar, onSelectSession, onNewSession, onNewButler, onWorktreeSession, onCreateProject, folded: asRail, onUnfold, devices, deviceFor,
    workspace = "", pathOf, oldTasks = NO_TASKS,
  } = props;

  // NEW SESSION's popover: "" = the + beside the search, a rel = that project head's + New.
  const [nsAt, setNsAt] = useState<string | null>(null);
  // New-project form — the PROJECTS mode's counterpart to NEW SESSION.
  const [npOpen, setNpOpen] = useState(false);

  // Browser state — mode + project order remembered across reloads.
  const plugins = useIntegrations();
  const [picked, setPicked] = useState<Mode>(() => loadPrefs().mode);
  // A saved PLUGINS pick renders as ATTENTION while Rivendell isn't installed,
  // and stays saved: installing it again puts you back on the tab you chose.
  const mode: Mode = picked === "plugins" && !plugins.rivendell ? "attention" : picked;
  const [order, setOrder] = useState<OrderMode>(() => loadPrefs().order);
  const [customOrder, setCustomOrder] = useState<string[]>(() => loadPrefs().custom);
  const [orderMenu, setOrderMenu] = useState(false);
  // Native HTML5 drag state for CUSTOM order.
  const [dragRel, setDragRel] = useState<string | null>(null);
  const [overRel, setOverRel] = useState<string | null>(null);
  // How much provenance each row prints. Remembered, because it tracks the
  // machine you work on — one repo on one branch wants less than fifteen.
  // ponytail: new key per shape change, no migration — useStickyObj merges one
  // level deep, so a stored preset string would survive as a Detail that has no
  // fields and silently print nothing. Ticks are cheaper to re-pick. A new tick
  // is no shape change: a saved Detail without it takes its default below.
  const [detailSeed] = useState(seedDetail);
  const [detailPrefs, setDetailPrefs] = useStickyObj<Record<Mode, Detail>>(DETAIL_KEY, detailSeed);
  const detail = { ...DETAIL_DEFAULT[mode], ...detailPrefs[mode] };
  const toggleField = (k: keyof Detail) =>
    setDetailPrefs((p) => ({ ...p, [mode]: { ...detail, [k]: !detail[k] } }));
  const multiOn = useMultiOn();
  const shownFields = fieldsFor(mode, multiOn).filter((f) => detail[f.k]).map((f) => f.label).join(" + ");
  const [detailMenu, setDetailMenu] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  // ATTENTION's idle lane is the long tail — folded to four rows until asked.
  const [folded, setFolded] = useState(true);
  // Projects you collapsed with the header — remembered, because the projects
  // you keep out of the way are the same ones every day.
  const [shut, setShut] = useState<Set<string>>(() => new Set(loadPrefs().shut));
  // Projects expanded past their default rows. ponytail: not persisted — an
  // expand is "show me this now", not a preference. One set per workspace: an
  // expand drills into a project, and a workspace without it listed nothing;
  // now each workspace comes back the way you left it.
  const [openBy, setOpenBy] = useState<Record<string, Set<string>>>({});
  const open = openBy[workspace] ?? NONE;
  const setOpen = useCallback((f: Set<string> | ((c: Set<string>) => Set<string>)) =>
    setOpenBy((m) => ({ ...m, [workspace]: typeof f === "function" ? f(m[workspace] ?? NONE) : f })), [workspace]);
  // Which kind the open Rivendell jobs group shows ("" = every kind).
  const [jobKind, setJobKind] = useState("");
  // A mode switch replaces every row, so the list cascades in once. Rows mount
  // on scroll too, and those must not — hence a flag, not an always-on entrance.
  const [fresh, setFresh] = useState(true);
  const [sessionQ, setSessionQ] = useState("");
  // The suggestions under the search box (SearchSuggest): shown while it has focus and text,
  // shut by Esc or a pick until you type again.
  const [sugOpen, setSugOpen] = useState(false);
  const [sugAt, setSugAt] = useState(-1);
  // One hover key for every small control — the rows manage their own.
  const [hov, setHov] = useState("");
  // Folded: the project whose rows hang beside its tile, and where its tile sits.
  const [fly, setFly] = useState<{ rel: string; top: number } | null>(null);
  const flyT = useRef<number | undefined>(undefined);
  const railRef = useRef<HTMLDivElement>(null);
  // Under the pointer nothing re-sorts: every session keeps the rank it had when
  // the pointer came in, so a turn starting elsewhere never moves the row you
  // are about to click. The list catches up when the pointer leaves.
  // ponytail: a pointer parked on the sidebar holds the order until it moves
  // off; if that bites, let go after some idle seconds too.
  const [held, setHeld] = useState<Map<string, Rank> | null>(null);

  useEffect(() => {
    setFresh(true);
    const t = setTimeout(() => setFresh(false), 900);
    return () => clearTimeout(t);
  }, [mode]);

  useEffect(() => {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify({ mode: picked, order, custom: customOrder, shut: [...shut] })); }
    catch { /* ignore */ }
  }, [picked, order, customOrder, shut]);
  const [trays, setTrays] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem(TRAYS_KEY) || "[]") as string[]); } catch { return new Set(); }
  });
  useEffect(() => { try { localStorage.setItem(TRAYS_KEY, JSON.stringify([...trays])); } catch { /* ignore */ } }, [trays]);
  // The Butlers' lists of tasks: how each was left (this window's), and one order for them all.
  const [tasksUi, setTasksUi] = useState<Record<string, TasksUi>>({});
  const setTasks = (id: string, p: TasksUi) => setTasksUi((m) => ({ ...m, [id]: { ...m[id], ...p } }));
  const [taskOrderKey, setTaskOrderKey] = useStickyStr("hud-butler-tasks-order");
  const taskOrder = asOrder(taskOrderKey);
  const flipTray = (id: string) => setTrays((c) => { const n = new Set(c); if (!n.delete(id)) n.add(id); return n; });

  // "/" jumps to the search box — the hint badge in it promises this. Folded,
  // there is no box until the panel unfolds, so it unfolds first.
  const searchRef = useRef<HTMLInputElement>(null);
  const unfoldRef = useRef(onUnfold);
  unfoldRef.current = onUnfold;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (t?.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t?.tagName ?? "")) return;
      e.preventDefault();
      if (!searchRef.current) unfoldRef.current?.();
      requestAnimationFrame(() => searchRef.current?.focus());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // A search left in the box would filter the rail with nothing on screen to
  // say so; a flyout outlives nothing that folds or unfolds, and neither does a
  // hold (the root it was on is gone, and never says the pointer left).
  useEffect(() => { setFly(null); setHeld(null); if (asRail) setSessionQ(""); }, [asRail]);
  useEffect(() => {
    if (!fly) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setFly(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fly]);
  // Each session's pictures from the last day, counted against what you have
  // had on screen: the WORK plate's own rule, so the tag and the plate agree.
  // A bridge older than GET /local/shots answers 404, and no tag shows.
  const pics = useQuery(main.shots()).data ?? NO_PICS;
  // Opening a chat clears its tag, and so does leaving it: what landed while you
  // were in it was yours to see. Layout, so the chat you leave never paints a
  // tag for a frame before its stamp lands.
  useLayoutEffect(() => {
    if (!selectedSessionId) return;
    markChatOpened(selectedSessionId);
    return () => markChatOpened(selectedSessionId);
  }, [selectedSessionId]);
  useSeenShots(); // a picture marked seen, or a chat opened, re-counts its tag
  const unseen = new Map(Object.entries(pics).map(([id, ps]) => [id, id === selectedSessionId ? 0
    : ps.filter(([p, at]) => at > chatOpenedAt(id) && shotUnseen(p, at)).length]));

  const branchOf = new Map(groups.map((g) => [g.rel, g.badge?.branch]));
  // One resolution of "which branch is this session on", so the row label and
  // the search box can never disagree about it.
  // Unknown is no branch: a folder outside git printed a made-up "main".
  const branchFor = (s: SessionBrief) => s.branch || branchOf.get(s.project) || "";

  const sq = sessionQ.trim().toLowerCase();
  // A project's name, key and folder (lib/sidesearch): typing any of them finds the project
  // and lists its chats.
  const hayOf = new Map(groups.map((g) => [g.rel, projectHay(g.name, g.rel, pathOf?.(g.rel))]));
  const projHay = (s: SessionBrief) => hayOf.get(jobGroup(s)) ?? hayOf.get(s.project) ?? projectHay("", s.project);
  const groupHit = (g: ProjectGroup) => !!sq && (hayOf.get(g.rel) ?? "").includes(sq);
  const nameOfRel = useCallback((rel: string) => groups.find((g) => g.rel === rel)?.name ?? projectName(rel), [groups]);
  const sug = useSuggestions(sessionQ, sugOpen, groups, sessions, pathOf, nameOfRel);
  const pickSug = (x: Suggestion) => {
    setSugOpen(false);
    setSugAt(-1);
    if (x.k === "project") typeQ(x.g.name);
    else if (x.k === "said" && x.hit) props.onSelectHit(x.s, x.hit);
    else onSelectSession(x.s);
  };
  // What the search lit in the chat is stale once the needle is another one.
  const typeQ = (q: string) => { if (q.trim() !== sessionQ.trim()) clearFind(); setSessionQ(q); };
  // A turn the bridge holds is a touch happening now: its row goes over the ones
  // at rest, so a session at work never sits under one that finished, and it
  // rejoins them when the turn ends. Not native "working": it lasts
  // 3 s after each write, so a terminal row lifted on it would bounce mid-turn.
  const ownBusy = (s: SessionBrief) => { const st = status.get(s.id); return st?.source === "bridge" && BUSY_NOW.includes(st.state); };
  // A super session is at work while one of its parts is: their sessions are off the list.
  const busy = (s: SessionBrief) => ownBusy(s) || !!(props.liftKids ?? props.ticketKids)?.get(s.id)?.some(ownBusy);
  const rankOf = (s: SessionBrief): Rank => held?.get(s.id) ?? { busy: busy(s), asked: askedAt(s), changed: s.updated };
  // The ranks on screen now, kept while the pointer is over the sidebar. A
  // session started since has none, so it ranks live: new ones still show.
  const hold = () => setHeld(new Map([...sessions, ...oldTasks].map((s) => [s.id, rankOf(s)])));
  // Starred first, then most recent: at work, then your last prompt. Every list
  // below slices this one, so a star holds the top of its lane, its bucket, and
  // its project's rows alike — and the search applied here reaches every mode
  // from one place.
  const all = [...sessions].sort((a, b) => {
    const x = rankOf(a), y = rankOf(b);
    return Number(stars.has(b.id)) - Number(stars.has(a.id)) || Number(y.busy) - Number(x.busy) || y.asked - x.asked;
  });
  const sorted = all.filter((s) => chatMatches(sq, s.title, branchFor(s), projHay(s)));
  // PROJECTS nests a Butler's task chats under its row (lib/butlertasks), the older ones the list
  // itself dropped included; every other tab lists them as before.
  const nests = mode === "projects" || !!asRail;

  // One state resolution per session per render — lanes, dots and counts all
  // read this map so they can never disagree.
  const views = new Map<string, StateView>();
  const tkOf = new Map<string, TicketCount>();
  for (const s of nests ? [...oldTasks, ...all] : sorted) {   // a chat in both: the list's own wins
    const r = rowView(s, status, done, flags, (props.liftKids ?? props.ticketKids)?.get(s.id));
    views.set(s.id, r.v);
    if (r.tk) tkOf.set(s.id, r.tk);
  }
  const byProject = multiOn && (mode === "projects" || asRail)
    ? projectButlers(sessions, (s) => rankOf(s).asked) : null;
  const shortcuts = (rel: string) => {
    const rows = byProject?.get(rel);
    return rows && <ProjectButlers rows={rows} selectedId={selectedSessionId}
      viewOf={(s) => views.get(s.id) ?? rowView(s, status, done, flags, (props.liftKids ?? props.ticketKids)?.get(s.id)).v}
      onOpen={(s) => { setFly(null); setNsAt(null); onSelectSession(s); }}
      onDismiss={props.onDismissButler} />;
  };
  const laneOf = (s: SessionBrief) => views.get(s.id)?.lane ?? "idle";
  const spins = spinCounts(sessions);
  // The open chat (a new one is empty until prompted), a star, a draft and a
  // question waiting on you list whatever the filter says.
  const passes = (s: SessionBrief) =>
    shows(show, s) || s.id === selectedSessionId || stars.has(s.id) || flags.has(s.id) || laneOf(s) === "ask";
  // What HIDE and the filter leave in the sidebar: a session whose folder and
  // group (Rivendell jobs, Shared) are both shown, and that the filter lists.
  const listed = (s: SessionBrief) => !hidden[s.project] && !hidden[jobGroup(s)] && passes(s);
  // A teammate's device run or share is never yours to attend to, and what you
  // hid is out of your way: both live in PLUGINS only, out of every other tab
  // and the ATTENTION count.
  const mine = sorted.filter((s) => !readOnly(s.origin) && listed(s));

  // A Butler carries its tasks only where its own row can show: listed, in a group on screen.
  const rels = new Set(groups.map((g) => g.rel));
  const taskable = (s: SessionBrief) => !readOnly(s.origin) && jobGroup(s) === s.project && listed(s);
  const found = new Set(sorted.map((s) => s.id));
  // A sidebar search lists the tasks it finds under their Butler. A project's name counts for a task
  // only where it isn't the Butler's own: there it already finds the Butler, whose whole list then
  // stands folded under it.
  const { rows: treeRows, kids: taskKids, hits } = projectTree(nests ? all : NO_TASKS, nests ? oldTasks : NO_TASKS, {
    owns: (s) => taskable(s) && rels.has(s.project), nests: taskable, found: (s) => found.has(s.id) && !readOnly(s.origin) && listed(s),
    hit: sq ? (s, b) => chatMatches(sq, s.title, branchFor(s), s.project === b.project ? "" : projHay(s)) || sq === `#${s.butler_of?.seq}` : null,
  });
  /** A row and every task under it: what its project's dots and counts are about. */
  const withTasks = (s: SessionBrief): SessionBrief[] => [s, ...(taskKids.get(s.id) ?? NO_TASKS).flatMap(withTasks)];

  // ATTENTION: the four lanes. Idle is the long tail, so it folds to four rows
  // and nothing else is capped. Searching drops the fold — a search is already
  // the filter.
  type Lane = { label: string; sub?: string; tint: string; count?: number; pulse: boolean; rows: SessionBrief[]; fold: string };
  let lanes: Lane[] = [];
  if (mode === "attention") {
    lanes = LANES.flatMap((d) => {
      const all = mine.filter((s) => laneOf(s) === d.k);
      if (!all.length) return [];
      const folds = d.k === "idle" && !sq && all.length > 4;
      return [{
        // IDLE is every session at rest, so its header carries no number.
        label: d.label, tint: d.tint, count: d.k === "idle" ? undefined : all.length, pulse: d.k === "work",
        rows: folds && folded ? all.slice(0, 4) : all,
        fold: folds ? (folded ? `${all.length - 4} more idle ↓` : "show less ↑") : "",
      }];
    });
  } else if (mode === "plugins") {
    // PLUGINS: one lane per worker. An empty lane stays — "RIVENDELL 0" is the
    // "configured, nothing yet" answer this tab exists to give.
    lanes = PLUGINS.map(({ label, sub, tint, match }) => {
      const rows = sorted.filter(match).sort(byCreated);
      return {
        label, sub, tint, count: rows.length,
        pulse: rows.some((s) => laneOf(s) === "work"), rows, fold: "",
      };
    });
  } else if (mode === "recent") {
    // RECENT is one flat stream, cut into time buckets — no project grouping.
    const now = Date.now() / 1000;
    const at = (s: SessionBrief) => { const r = rankOf(s); return r.busy ? now : r.asked; };
    const cuts: [number, string][] = [[86400, "TODAY"], [7 * 86400, "THIS WEEK"], [Infinity, "EARLIER"]];
    lanes = cuts.flatMap(([max, label], i) => {
      const min = i === 0 ? -1 : cuts[i - 1][0];
      const age = (s: SessionBrief) => now - at(s);
      const rows = mine.filter((s) => age(s) > min && age(s) <= max)
        .sort((a, b) => Number(stars.has(b.id)) - Number(stars.has(a.id)) || at(b) - at(a));
      return rows.length ? [{ label, tint: "var(--txd)", count: rows.length, pulse: false, rows, fold: "" }] : [];
    });
  }

  // The lane modes flatten to one virtualised list — ATTENTION and RECENT both
  // carry the full session list, which is the one list long enough to be worth
  // the code. PROJECTS shows two rows per project and renders plain.
  const laneItems: LaneItem[] = [];
  if (mode !== "projects") {
    lanes.forEach((l, i) => {
      // Open, IDLE runs to hundreds of rows — the way back sits on its head too,
      // not only under all of them.
      laneItems.push({ k: "head", label: l.label, sub: l.sub, tint: l.tint, count: l.count, pulse: l.pulse, first: i === 0, fold: folded ? "" : l.fold });
      let day = "";
      for (const s of l.rows) {
        // PLUGINS reads as a log, like the opened jobs group: each day gets a label.
        const d = mode === "plugins" ? dayLabel(s.created ?? s.updated) : "";
        if (d && d !== day) laneItems.push({ k: "day", label: d });
        day = d;
        laneItems.push({ k: "row", s });
      }
      if (l.fold) laneItems.push({ k: "fold", label: l.fold });
    });
  }

  // Shared lists what teammates sent, which `mine` keeps out of every other group.
  const rowsOf = (g: ProjectGroup) => (g.rel === SHARED_REL ? sorted.filter(listed) : nests ? treeRows : mine).filter((s) => jobGroup(s) === g.rel);
  // The jobs and Shared groups aren't folders: with nothing left to list, they go.
  const gs = groups.filter((g) => (g.rel !== JOBS_REL && g.rel !== SHARED_REL && g.rel !== APP_REL) || rowsOf(g).length > 0);

  // PROJECTS: the tree. By default a project ranks the way its rows do: one with
  // a turn the bridge holds over the ones at rest, then by your last prompt in it.
  // Only rows the filter lists count.
  const ranked = sessions.filter(passes);
  const lastAsked = new Map<string, number>();
  for (const s of ranked) {
    const g = jobGroup(s), t = rankOf(s).asked;
    if (t > (lastAsked.get(g) ?? 0)) lastAsked.set(g, t);
  }
  const atWork = new Set(ranked.filter((s) => rankOf(s).busy).map(jobGroup));
  const byRecent = [...gs].sort((a, b) =>
    Number(atWork.has(b.rel)) - Number(atWork.has(a.rel)) || (lastAsked.get(b.rel) ?? 0) - (lastAsked.get(a.rel) ?? 0));
  // CUSTOM: dragged positions first (sort is stable, so anything you never
  // dragged keeps its most-recent order behind them).
  const rank = (rel: string) => { const i = customOrder.indexOf(rel); return i < 0 ? Infinity : i; };
  // Claude app is no project of yours: it closes the list, unless you dragged it somewhere.
  const last = (g: ProjectGroup) => Number(g.rel === APP_REL && !(order === "custom" && customOrder.includes(g.rel)));
  const ps = (
    order === "alpha" ? [...gs].sort((a, b) => a.name.localeCompare(b.name))
      : order === "biggest" ? [...gs].sort((a, b) => b.sessionCount - a.sessionCount)
        : order === "custom" ? [...byRecent].sort((a, b) => rank(a.rel) - rank(b.rel))
          : [...byRecent]).sort((a, b) => last(a) - last(b));
  // A capped project lists every session that is doing something (WORK/WAIT/
  // ASK/DONE), holding a prompt of yours, starred, open right now, or holding
  // pictures you haven't opened (a folded row's tag is no tag) — hiding the
  // chat you are looking at reads as "it's gone". Only a project with none of
  // those falls back to its newest rows.
  // Expanding is a drill-down, not a longer list: while one project is open the
  // others step aside, and "← All projects" is the way back.
  // Drilled only into a project this list has: one moved to another workspace
  // while open would otherwise leave the list empty.
  // The filter can take a group out from under a drill the same way.
  const drilled = !sq && gs.some((g) => open.has(g.rel));
  // Newest rows *plus* anything live — a union, not a replacement: selecting
  // an idle row made it "live" and shoved its sibling out of the list.
  const lively = (s: SessionBrief) => s.id === selectedSessionId || stars.has(s.id) || laneOf(s) !== "idle" || flags.has(s.id) || !!unseen.get(s.id);
  const capped = (f: SessionBrief[]) => {
    const keep = new Set(f.slice(0, 2).map((s) => s.id));
    // A Butler stays for a task of its that would have: the task has no row of its own here.
    return f.filter((s) => keep.has(s.id) || withTasks(s).some(lively));
  };
  // How many of a list's sessions sit in each lane, every session, not the
  // rows showing: a shut head's dots and amber wash, the rail's dots and New
  // dot, and the ATTENTION tab's numbers read it. No head prints the counts —
  // the rows under it already say so.
  const tallyOf = (f: SessionBrief[]) => {
    const n: Partial<Record<LaneKey, number>> = {};
    for (const s of f) { const k = laneOf(s); n[k] = (n[k] ?? 0) + 1; }
    return n;
  };
  const tree = mode !== "projects" ? [] : ps.flatMap((g) => {
    if (drilled && !open.has(g.rel)) return [];
    const f = rowsOf(g);
    // A head whose name or folder matches stays, chats or none: it is what was searched for.
    if (sq && f.length === 0 && !groupHit(g)) return [];
    // Nothing to show is nothing to expand — an empty project is collapsed,
    // whatever the header was last clicked to.
    const isShut = !f.length || (shut.has(g.rel) && !sq);
    const vis = isShut ? [] : sq || open.has(g.rel)
      // Opened, the jobs group reads as a log: newest job first, one kind at a time.
      ? (g.rel === JOBS_REL ? f.filter((s) => !jobKind || (s.job?.kind ?? "") === jobKind).sort(byCreated) : f)
      : capped(f);
    // What the filter hides is no "more" to open, so not sessionCount; nor is an open
    // spin-off a tray's idle line already counts (lib/spinsource tray).
    const listedIds = new Set(vis.map((s) => s.id));
    const trayed = new Set(vis.flatMap((s) => (s.spun_from?.session ? [s.spun_from.session] : [])));
    const pulled = f.filter((s) => !listedIds.has(s.id) && s.lifecycle == null && trayed.has(s.spun_from?.session ?? "")).length;
    const rest = Math.max(0, f.length - vis.length - pulled);
    return [{ g, f, isShut, vis, rest, listedIds, n: tallyOf(f.flatMap(withTasks)) }];
  });

  // A WAITING row's hourglass turns amber when the session it waits on waits on you.
  const waitOf = (s: SessionBrief): WaitLine | undefined => {
    const st = status.get(s.id);
    const on = st?.state === "waiting" ? st.on : undefined;
    // Waiting on its own helpers (no `on`): the bridge says whether one of them waits on you.
    if (!on) return st?.state === "waiting" && st.needs ? { needs: true } : undefined;
    const t = views.get(on) ?? resolve(status.get(on), done.has(on), flags.get(on));
    return { needs: t.lane === "ask" };
  };

  /** A Butler's tasks under its row, as the chat rows they are: one page of them once opened. */
  const tasksFor = (b: SessionBrief): ReactNode => {
    const kids = taskKids.get(b.id);
    if (!kids) return null;
    const ui = tasksUi[b.id] ?? {};
    const hit = hits?.get(b.id);
    const open = hit ? ui.shut !== sq : !!ui.open;
    const q = ui.q ?? "";
    const n = tallyOf(kids);
    const row = (s: SessionBrief) => rowFor(s, true, s.project !== b.project, undefined, false, s.butler_of?.seq);
    const nameOf = (s: SessionBrief) => nameOfRel(s.project);
    const list = () => sortTasks((hit ?? kids).filter((s) => taskMatches(q, s, [branchFor(s), nameOf(s), s.node ? machineName(s.node) : ""].join("\n"))),
      taskOrder, nameOf, (s) => rankOf(s).changed);
    const page = open ? pageOf(list(), ui.at === sq ? ui.page ?? 0 : 0) : null;
    // Folded, the chat on screen keeps its row: hiding the chat you are looking at reads as "it's gone".
    const here = open ? undefined : kids.find((s) => s.id === selectedSessionId);
    return (
      <ButlerTasks
        total={kids.length} found={hit?.length} working={(n.work ?? 0) + (n.watch ?? 0)} waiting={n.wait ?? 0} asks={n.ask ?? 0} fresh={n.done ?? 0}
        q={q} onQ={(v) => setTasks(b.id, { q: v, page: 0 })}
        order={taskOrder} onOrder={(o) => { setTaskOrderKey(orderKey(o)); setTasks(b.id, { page: 0 }); }}
        page={page} onPage={(p) => setTasks(b.id, { page: p, at: sq })}
        onToggle={() => {
          if (hit) { setTasks(b.id, { shut: open ? sq : undefined }); return; }
          // Opened on the page the chat on screen is on.
          const at = open ? -1 : list().findIndex((s) => s.id === selectedSessionId);
          setTasks(b.id, { open: !open, page: at < 0 ? 0 : Math.floor(at / TASK_PAGE), at: sq });
        }}
      >{page ? page.rows.map(row) : here && row(here)}</ButlerTasks>
    );
  };

  const rowFor = (s: SessionBrief, showDot: boolean, showProj: boolean, i?: number, lean?: boolean, taskNo?: number): ReactNode => {
    // AGENTS unticked: no list under a row and no poll for one, a helper that
    // waits on you included (hidden means hidden). A tray row draws none either (SpinTray).
    const agents = detail.agents && !lean;
    if (agents) drawn.current.push(s.id);
    return (
    <Fragment key={s.id}>
    <SessionRow
      s={s} i={i} showDot={showDot} showProj={showProj} taskNo={taskNo}
      // A task in another project than its Butler's names it: the head above it is the Butler's.
      detail={taskNo != null && showProj ? { ...detail, proj: true } : detail}
      on={s.id === selectedSessionId}
      v={views.get(s.id) ?? SV.idle} st={status.get(s.id)} flag={flags.get(s.id)} wait={waitOf(s)} shots={unseen.get(s.id) ?? 0}
      pulse={(status.get(s.id)?.state ?? "idle") === "working"}
      branch={branchFor(s)}
      starred={stars.has(s.id)} onStar={() => onToggleStar(s.id)}
      onAttach={() => onSelectSession(s)} tk={tkOf.get(s.id)}
      spunFrom={s.spun_from?.session ? sourceOf(s, sessions)?.title : undefined} spins={spins.get(s.id)} lean={lean}
    />
    {agents && <AgentTree chatId={s.id} selectedId={selectedSessionId} />}
    {detail.tickets && props.ticketKids?.get(s.id) && (
      <TicketKids kids={props.ticketKids.get(s.id)!} selectedId={selectedSessionId} onOpen={onSelectSession}
                  views={(k) => resolve(status.get(k.id), done.has(k.id), flags.get(k.id))} />
    )}
    {tasksFor(s)}
    </Fragment>
    );
  };

  // Virtualize the lane list against the shared .mscroll scroller.
  const scrollRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  const rowV = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: laneItems.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => {
      const it = laneItems[i];
      return it.k === "head" ? (it.first ? 24 : 40) : it.k === "fold" ? 30 : it.k === "day" ? 28 : 50;
    },
    overscan: 8,
    scrollMargin,
  });
  // The new-project form and the plugin queue sit above the list inside the
  // scroller, so the list's start offset shifts as they come and go — re-measure
  // and feed it back.
  useLayoutEffect(() => {
    const sc = scrollRef.current, li = listRef.current;
    if (!sc || !li) return;
    const m = li.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop;
    setScrollMargin((prev) => (Math.abs(prev - m) > 0.5 ? m : prev));
  });

  /** The + beside the search, or a project head's + New: each toggles its own popover. */
  const toggleNs = (at: string) => setNsAt((v) => (v === at ? null : at));
  /** The jobs head's All: drill into the group's whole log, or step back out of it. */
  const toggleLog = (rel: string) => {
    setShut((c) => { const n = new Set(c); n.delete(rel); return n; });
    setOpen((c) => { const n = new Set(c); if (!n.delete(rel)) n.add(rel); return n; });
  };
  const nsPop = (scoped?: string) => (
    <NewSessionPop
      groups={groups} sessions={sessions} status={status} here={activeProject}
      mine={sessions.find((s) => s.id === selectedSessionId)} scoped={scoped}
      onNew={onNewSession} onWorktree={onWorktreeSession} devices={devices} deviceFor={deviceFor} onButler={onNewButler}
      onNewProject={onCreateProject ? () => { setNsAt(null); setNpOpen(true); } : undefined} onClose={() => setNsAt(null)}
    />
  );

  /** Drop `dragRel` into `target`'s slot, materialising the visible order as the
   *  custom one on first drag. */
  function dropOn(target: string) {
    if (dragRel && dragRel !== target) {
      const next = tree.map(({ g }) => g.rel).filter((r) => r !== dragRel);
      const at = next.indexOf(target);
      next.splice(at < 0 ? next.length : at, 0, dragRel);
      setCustomOrder(next);
    }
    setDragRel(null); setOverRel(null);
  }

  // NEW SESSION's popover opens it.
  const npForm = onCreateProject && <NewProjectForm onCreate={onCreateProject} onClose={() => setNpOpen(false)} />;

  // The PLUGINS tab exists while Rivendell is installed, and `mode` can't be
  // "plugins" otherwise, so the pill never stands on a tab that isn't rendered.
  const pluginRows = sorted.filter((s) => PLUGINS.some((p) => p.match(s)));
  // ATTENTION's numbers (ATTN), and the words that say them: colour is never the only signal.
  const attn = tallyOf(mine);
  const attnOn = ATTN.filter((x) => attn[x.k]);
  const attnSay = attnOn.map((x) => x.say(attn[x.k]!)).join(", ");
  // Tabs are icons only — the label survives as the tooltip and the
  // accessible name, so the bar stays narrow and never wraps.
  const modeTabs: { id: Mode; label: string; Icon: LucideIcon; count: number; tip: string }[] = [
    { id: "attention", label: ["Attention", attnSay].filter(Boolean).join(", "), Icon: BellRing,
      count: attnOn.reduce((t, x) => t + attn[x.k]!, 0),
      tip: attnSay ? `Attention — ${attnSay}` : "Attention — grouped by what each session wants from you" },
    { id: "projects", label: "Projects", Icon: FolderTree, count: groups.length, tip: "Projects — grouped by project" },
    ...(plugins.rivendell ? [{ id: "plugins" as Mode, label: "Plugins", Icon: Puzzle, count: pluginRows.length, tip: "Plugins — sessions started by configured plugin workers" }] : []),
    { id: "recent", label: "Recent", Icon: History, count: mine.length, tip: "Recent — one flat stream, newest first" },
  ];
  // The PLUGINS icon's blue dot: a teammate's run is going on this device (a
  // search doesn't hide it).
  const deviceLive = sessions.some((s) => isDeviceRun(s.origin) && status.get(s.id)?.state === "working");

  // The funnel's counts. HIDE's picks and device runs (PLUGINS only) aren't its business.
  const inScope = sessions.filter((s) => !isDeviceRun(s.origin) && !hidden[s.project] && !hidden[jobGroup(s)]);
  const kindN: Record<Kind, number> = { jobs: 0, team: 0, cli: 0, empty: 0 };
  for (const s of inScope) for (const k of kindsOf(s)) kindN[k] += 1;
  const cutN = inScope.filter((s) => !passes(s)).length;
  const off = offSay(show);
  // The filter emptied this tab: say so and offer the way back, not a blank panel.
  const showEmpty = !sq && cutN > 0 && groups.length > 0
    && (mode === "projects" ? tree.length === 0 : mode !== "plugins" && mine.length === 0);

  const laneHead = (it: Extract<LaneItem, { k: "head" }>) => (
    <div className="lanehead" style={{ display: "flex", alignItems: "center", gap: 9, height: 24, padding: "0 6px", marginTop: it.first ? 0 : 16 }}>
      <span className="sessdot" data-work={it.pulse}
            style={{ flex: "none", width: 6, height: 6, borderRadius: "50%", background: it.tint }} />
      <span style={{ flex: "none", fontSize: "var(--t9)", letterSpacing: ".22em", color: it.tint }}>{it.label}</span>
      {it.sub && <span style={{ flex: "0 1 auto", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: "var(--t9)", letterSpacing: ".04em", color: "var(--txl)" }}>· {it.sub}</span>}
      <span style={{ flex: 1, minWidth: 8, height: 1, background: "color-mix(in srgb, var(--acc) 7%, transparent)" }} />
      {it.count !== undefined && <span style={{ flex: "none", fontSize: "var(--t9)", color: "var(--txl)" }}>{it.count}</span>}
      {it.fold && (
        <button
          onClick={() => setFolded(true)}
          onMouseEnter={() => setHov("headfold")} onMouseLeave={() => setHov("")}
          // Full head height plus side padding, pulled back so nothing moves.
          style={{ flex: "none", alignSelf: "stretch", border: 0, background: "transparent", padding: "0 6px", margin: "0 -6px",
                   cursor: "pointer", fontFamily: "inherit", fontSize: "var(--t9)", letterSpacing: ".1em",
                   color: hov === "headfold" ? "var(--acc)" : "var(--txl)" }}
        >{it.fold}</button>
      )}
    </div>
  );


  // FOLDED: the column is a rail of the projects you are working in — any with
  // a session busy or touched this week, and the open one's — each wearing a
  // shut head's dots in its corner (a turn running, a question) and a dot for a
  // finish you haven't opened. A tile opens its rows beside it; anything more
  // unfolds the panel.
  if (asRail) {
    const cur = sessions.find((x) => x.id === selectedSessionId);
    const openRel = cur ? jobGroup(cur) : activeProject;
    const week = Date.now() / 1000 - 7 * 86400;
    const peek = (rel: string, el: HTMLElement, wait = 120) => {
      window.clearTimeout(flyT.current);
      const top = el.getBoundingClientRect().top;
      flyT.current = window.setTimeout(() => setFly({ rel, top }), wait);
    };
    const unpeek = () => {
      window.clearTimeout(flyT.current);
      flyT.current = window.setTimeout(() => {
        // Typing in a Butler's task search, or its order menu open: the pointer may be anywhere.
        const at = document.activeElement;
        if (at?.matches(".srail-fly :is(input, select)")) return;
        setFly(null);
      }, 220);
    };
    const tile = (g: ProjectGroup) =>
      g.rel === JOBS_REL ? <JobsTile /> : g.rel === SHARED_REL ? <TeamTile /> : g.rel === APP_REL ? <OutsideTile /> : <ProjectTile project={g.rel} />;
    const flyG = fly && ps.find((g) => g.rel === fly.rel);
    const flyRows = flyG ? rowsOf(flyG) : [];
    const flyVis = capped(flyRows);
    const flyRest = Math.max(0, flyRows.length - flyVis.length);
    return (
      <div ref={railRef} className="srail" onPointerEnter={hold} onPointerLeave={() => setHeld(null)}>
        <button className="srail-btn" aria-label="Search sessions" title="Search sessions" {...keyAttrs(SHORTCUTS.search.keys)}
                onClick={() => { onUnfold?.(); requestAnimationFrame(() => searchRef.current?.focus()); }}>
          <Search size={18} strokeWidth={2} aria-hidden />
        </button>
        <button className="srail-btn" data-acc aria-label="New session" title="New session" {...keyAttrs(SHORTCUTS.newSession.keys)}
                onClick={() => { onUnfold?.(); setNsAt(""); }}>
          <Plus size={18} strokeWidth={2} aria-hidden />
        </button>
        <span className="srail-sep" />
        <div className="srail-tiles">
          {ps.filter((g) => g.rel === openRel || byProject?.has(g.rel) || rowsOf(g).flatMap(withTasks).some((x) => x.updated > week || laneOf(x) !== "idle")).map((g) => {
            const n = tallyOf(rowsOf(g).flatMap(withTasks));
            return (
              <button
                key={g.rel} className="srail-tile" aria-label={[g.name, stateWords(n)].filter(Boolean).join(", ")}
                data-on={g.rel === openRel} data-hot={fly?.rel === g.rel}
                onMouseEnter={(e) => peek(g.rel, e.currentTarget)} onMouseLeave={unpeek}
                onClick={(e) => (fly?.rel === g.rel ? setFly(null) : peek(g.rel, e.currentTarget, 0))}
              >
                {tile(g)}
                {stateDots(n)}
                {!!n.done && <span className="srail-new" />}
              </button>
            );
          })}
        </div>
        <span className="srail-sep" />
        <button className="srail-btn" aria-label="Unfold the sidebar" title="Unfold the sidebar" {...keyAttrs(SHORTCUTS.sidebar.keys)} onClick={onUnfold}>
          <PanelLeftOpen size={18} strokeWidth={2} aria-hidden />
        </button>
        {flyG && fly && (
          // A popover like the order menu (--shadow-pop), so each family dresses it as one.
          <div
            className="srail-fly" onMouseEnter={() => window.clearTimeout(flyT.current)} onMouseLeave={unpeek}
            onBlur={(e) => { if (!e.currentTarget.matches(":hover")) unpeek(); }}
            onClick={() => setFly(null)}
            style={{ left: (railRef.current?.getBoundingClientRect().right ?? 72) + 8,
                     top: Math.max(8, Math.min(fly.top - 8, window.innerHeight - 200)),
                     border: "1px solid color-mix(in srgb, var(--acc) 28%, transparent)", background: "var(--panel)",
                     boxShadow: "0 8px 22px var(--shadow-pop)" }}
          >
            <div className="projgrp">
              <div className="projhead" style={{ display: "flex", alignItems: "center", gap: 9, height: 26, padding: "0 6px", cursor: "default" }}>
                <span className="pdot" style={{ flex: "none", width: 6, height: 6, background: projectTint(flyG.rel).color }} />
                {tile(flyG)}
                <span style={{ flex: "0 1 auto", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                               fontSize: "var(--t115)", letterSpacing: ".06em", color: "var(--txm)" }}>{flyG.name}</span>
                {shortcuts(flyG.rel)}
              </div>
              <div className="projrail" style={{ margin: "1px 0 0 3px", borderLeft: `1px solid color-mix(in srgb, ${projectTint(flyG.rel).color} 20%, transparent)` }}>
                {flyVis.map((x) => rowFor(x, true, false))}
                {flyRest > 0 && (
                  <button
                    onClick={(e) => {
                      // the rest is a drill-down in PROJECTS: unfold onto it
                      e.stopPropagation(); setFly(null); onUnfold?.(); setPicked("projects");
                      setShut((c) => { const n = new Set(c); n.delete(flyG.rel); return n; });
                      setOpen(new Set([flyG.rel]));
                    }}
                    onMouseEnter={() => setHov("flymore")} onMouseLeave={() => setHov("")}
                    style={{ display: "block", width: "100%", textAlign: "left", padding: "7px 8px", border: 0, background: "transparent",
                             fontFamily: "inherit", fontSize: "var(--t95)", letterSpacing: ".1em", cursor: "pointer",
                             color: hov === "flymore" ? "var(--acc)" : "var(--txl)" }}
                  >{flyRest} more →</button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="panel" onPointerEnter={hold} onPointerLeave={() => setHeld(null)} style={{ border: "1px solid color-mix(in srgb, var(--acc) 16%, transparent)", background: "color-mix(in srgb, var(--panel) 86%, transparent)", animation: "enterLeft .55s cubic-bezier(.2,.8,.2,1) backwards .12s", flex: 1, display: "flex", flexDirection: "column", minHeight: 0 }}>
      <div style={{ flex: "none", display: "flex", flexDirection: "column", padding: "14px 16px 0" }}>
        <div style={{ position: "relative", display: "flex", alignItems: "stretch", gap: 2, padding: 2, borderRadius: 4, background: "color-mix(in srgb, var(--acc) 4%, transparent)" }}>
          {/* One pill travels to the tab you picked. Three backgrounds fading in
              and out reads as a blink; a thing that moves reads as a switch.
              Its own width + the 2px gap is one step, so the maths survives a
              fourth tab. */}
          <span
            aria-hidden
            style={{ position: "absolute", top: 2, bottom: 2, left: 2, width: `calc((100% - ${2 * 2 + (modeTabs.length - 1) * 2}px) / ${modeTabs.length})`,
                     borderRadius: 3, background: "color-mix(in srgb, var(--acc) 10%, transparent)", pointerEvents: "none",
                     transform: `translateX(calc(${modeTabs.findIndex((m) => m.id === mode)} * (100% + 2px)))`,
                     transition: "transform .22s cubic-bezier(.2,.8,.2,1)" }}
          />
          {modeTabs.map((m) => {
            const on = mode === m.id;
            return (
              <button
                key={m.id} onClick={() => setPicked(m.id)} title={m.tip} aria-label={m.label} aria-pressed={on}
                style={{ position: "relative", flex: "1 1 0", minWidth: 0, display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
                         height: 27, border: 0, borderRadius: 3, padding: 0, margin: 0, background: "transparent",
                         cursor: "pointer", fontFamily: "inherit", color: on ? "var(--txb)" : "var(--txf)", transition: "color .15s ease" }}
              >
                <m.Icon size={14} strokeWidth={1.8} aria-hidden style={{ flex: "none" }} />
                {m.id === "plugins" && deviceLive && (
                  <span aria-hidden
                    style={{ position: "absolute", top: 4, left: "calc(50% + 4px)", width: 6, height: 6, borderRadius: "50%", background: "var(--info)",
                             boxShadow: "0 0 0 2px var(--panel2), 0 0 8px var(--info)" }} />
                )}
                {/* Only ATTENTION's count shows, and only while something
                    runs or waits on you. */}
                {m.id === "attention" && m.count > 0 && (
                  <span style={{ flex: "none", display: "inline-flex", gap: 5, fontSize: "var(--t9)", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                    {attnOn.map((x) => <span key={x.k} style={{ color: x.c }}>{attn[x.k]}</span>)}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {/* New stands beside the search, in the same well: one line, where the
            full-width NEW SESSION / ADD PROJECT rows used to take one each.
            It wears .sess-search too, so every family draws it as that well. */}
        <div style={{ position: "relative", display: "flex", alignItems: "flex-start", gap: 6 }}>
          <div className="sess-search" style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 10, height: 38, marginTop: 11, position: "relative",
                        borderBottom: "1px solid color-mix(in srgb, var(--acc) 9%, transparent)" }}>
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" style={{ flex: "none" }} aria-hidden="true">
              <circle cx="5" cy="5" r="3.6" stroke="var(--txl)" strokeWidth="1.3" />
              <line x1="7.8" y1="7.8" x2="11" y2="11" stroke="var(--txl)" strokeWidth="1.3" strokeLinecap="round" />
            </svg>
            <input
              ref={searchRef}
              value={sessionQ} onChange={(e) => { typeQ(e.target.value); setSugOpen(true); setSugAt(-1); }}
              // A pick shuts the rows and leaves the focus here, so a click has to bring them back too.
              onFocus={() => setSugOpen(true)} onClick={() => setSugOpen(true)} onBlur={() => { setSugOpen(false); setSugAt(-1); }}
              onKeyDown={(e) => {
                const shown = sugOpen && !!sessionQ.trim();
                if (e.key === "Escape") {
                  // First Esc shuts the suggestions, the next clears the box.
                  if (shown && sug.items.length) { setSugOpen(false); setSugAt(-1); return; }
                  typeQ(""); e.currentTarget.blur(); return;
                }
                if (!sugOpen && sessionQ.trim() && (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter")) {
                  e.preventDefault(); setSugOpen(true); return;   // shut by a pick or Esc: the rows again, then the arrows walk them
                }
                if (!shown || !sug.items.length) return;
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  setSugAt((a) => stepPick(a, sug.items.length, e.key === "ArrowDown" ? 1 : -1));
                } else if (e.key === "Enter" && sugAt >= 0 && sug.items[sugAt]) {
                  e.preventDefault();
                  pickSug(sug.items[sugAt]);
                } else if (e.key === "Tab" && !e.shiftKey) {
                  // Complete to the highlighted row (the first, with none): a project's name, a chat's title.
                  const x = sug.items[Math.max(0, sugAt)];
                  if (x && x.k !== "said") { e.preventDefault(); typeQ(x.label); setSugAt(-1); }
                }
              }}
              role="combobox" aria-expanded={sugOpen && !!sessionQ.trim()} aria-autocomplete="list"
              aria-activedescendant={sugAt >= 0 ? `sug-${sugAt}` : undefined}
              placeholder="Search chats, projects, transcripts"
              style={{ flex: 1, minWidth: 0, height: "100%", border: 0, outline: "none", background: "transparent", fontFamily: "'JetBrains Mono',monospace", fontSize: "var(--t115)", color: "var(--txb)" }}
            />
            <span title="Press / to jump here" style={{ flex: "none", fontSize: "var(--t9)", color: "var(--txl)" }}>/</span>
            {sugOpen && !!sessionQ.trim() && <SearchSuggest sug={sug} at={sugAt} onHover={setSugAt} onPick={pickSug} />}
            {/* Job rows print no project, branch or worktree and never list agents, so PLUGINS has no row details to pick,
                and it lists every job and share whatever the filter says. */}
            {mode !== "plugins" && <span style={{ flex: "none", width: 1, height: 14, background: "color-mix(in srgb, var(--acc) 10%, transparent)" }} />}
            {mode !== "plugins" && (
              <button
                onClick={() => { setOrderMenu(false); setDetailMenu(false); setShowMenu((o) => !o); }}
                title={!off ? "Filter — showing every session" : cutN ? `Filter — ${cutN} hidden: ${off}` : `Filter — hiding ${off}`}
                aria-label={off ? `Filter sessions, hiding ${off}` : "Filter sessions"}
                aria-haspopup="menu" aria-expanded={showMenu}
                onMouseEnter={() => setHov("show")} onMouseLeave={() => setHov("")}
                // The dot says "filtered": ⎇ is lit by default, so colour alone can't.
                style={{ position: "relative", flex: "none", display: "grid", placeItems: "center", border: 0, background: "transparent",
                         padding: "0 2px", margin: 0, cursor: "pointer",
                         color: showMenu || hov === "show" || off ? "var(--acc)" : "var(--txl)" }}
              >
                <ListFilter size={13} strokeWidth={2} aria-hidden />
                {off && (
                  <span aria-hidden style={{ position: "absolute", top: -3, right: -2, width: 5, height: 5, borderRadius: "50%",
                                             background: "var(--acc)", boxShadow: "0 0 0 1.5px var(--panel2), 0 0 6px var(--acc)" }} />
                )}
              </button>
            )}
            {showMenu && (
              <>
                <div onClick={() => setShowMenu(false)} style={{ position: "fixed", inset: 0, zIndex: 96 }} />
                <ShowMenu show={show} onShow={onShow} counts={kindN} pluginsTab={!!plugins.rivendell} />
              </>
            )}
            {mode === "projects" && (
              <button
                onClick={() => { setDetailMenu(false); setShowMenu(false); setOrderMenu((o) => !o); }}
                title={`Project order — ${ORDER_LABEL[order]}`}
                aria-expanded={orderMenu}
                onMouseEnter={() => setHov("order")} onMouseLeave={() => setHov("")}
                style={{ flex: "none", border: 0, background: "transparent", padding: "0 2px", margin: 0, cursor: "pointer", fontFamily: "inherit",
                         fontSize: "var(--t12)", lineHeight: 1,
                         color: orderMenu || hov === "order" ? "var(--acc)" : "var(--txl)" }}
              >⇅</button>
            )}
            {orderMenu && (
              <>
                <div onClick={() => setOrderMenu(false)} style={{ position: "fixed", inset: 0, zIndex: 96 }} />
                <div style={{ position: "absolute", top: "calc(100% - 2px)", right: 0, zIndex: 97, minWidth: 140,
                              border: "1px solid color-mix(in srgb, var(--acc) 28%, transparent)", background: "var(--panel)",
                              boxShadow: "0 8px 22px var(--shadow-pop)", padding: 3, animation: "mslide .16s ease backwards" }}>
                  <div style={{ padding: "5px 8px 4px", fontSize: "var(--t8)", letterSpacing: ".18em", color: "var(--txl)" }}>PROJECT ORDER</div>
                  {ORDERS.map((m) => (
                    <button
                      key={m} onClick={() => { setOrder(m); setOrderMenu(false); }}
                      onMouseEnter={() => setHov(`ord:${m}`)} onMouseLeave={() => setHov("")}
                      style={{ width: "100%", appearance: "none", cursor: "pointer", textAlign: "left", border: 0,
                               background: order === m ? "color-mix(in srgb, var(--acc) 14%, transparent)"
                                 : hov === `ord:${m}` ? "color-mix(in srgb, var(--acc) 7%, transparent)" : "transparent",
                               color: order === m ? "var(--txb)" : "var(--txd)", fontFamily: "inherit",
                               fontSize: "var(--t9)", letterSpacing: ".1em", textTransform: "uppercase", padding: "6px 8px" }}
                    >{order === m ? "▸ " : "   "}{ORDER_LABEL[m]}</button>
                  ))}
                  {order === "custom" && (
                    <div style={{ padding: "5px 8px 4px", fontSize: "var(--t85)", color: "var(--txf)", letterSpacing: ".04em" }}>
                      drag a project header to reorder
                    </div>
                  )}
                </div>
              </>
            )}
            {mode !== "plugins" && <button
              onClick={() => { setOrderMenu(false); setShowMenu(false); setDetailMenu((o) => !o); }}
              title={`Row details in ${mode.toUpperCase()} — ${shownFields || "nothing"}`}
              aria-expanded={detailMenu}
              onMouseEnter={() => setHov("detail")} onMouseLeave={() => setHov("")}
              style={{ flex: "none", border: 0, background: "transparent", padding: "0 2px", margin: 0, cursor: "pointer", fontFamily: "inherit",
                       fontSize: "var(--t12)", lineHeight: 1,
                       color: detailMenu || hov === "detail" ? "var(--acc)" : shownFields ? "var(--acc)" : "var(--txl)" }}
            >⎇</button>}
            {detailMenu && (
              <>
                <div onClick={() => setDetailMenu(false)} style={{ position: "fixed", inset: 0, zIndex: 96 }} />
                <div style={{ position: "absolute", top: "calc(100% - 2px)", right: 0, zIndex: 97, minWidth: 168,
                              border: "1px solid color-mix(in srgb, var(--acc) 28%, transparent)", background: "var(--panel)",
                              boxShadow: "0 8px 22px var(--shadow-pop)", padding: 3, animation: "mslide .16s ease backwards" }}>
                  <div style={{ padding: "5px 8px 4px", fontSize: "var(--t8)", letterSpacing: ".18em", color: "var(--txl)" }}>ROW DETAILS · {mode.toUpperCase()}</div>
                  {fieldsFor(mode, multiOn).map((f) => {
                    const on = detail[f.k];
                    return (
                      // Ticks, not a preset list — the menu stays open so you can
                      // set them all against the rows changing behind it.
                      <button
                        key={f.k} onClick={() => toggleField(f.k)} title={f.tip}
                        role="menuitemcheckbox" aria-checked={on}
                        onMouseEnter={() => setHov(`det:${f.k}`)} onMouseLeave={() => setHov("")}
                        style={{ width: "100%", appearance: "none", cursor: "pointer", textAlign: "left", border: 0,
                                 display: "flex", alignItems: "center", gap: 8,
                                 background: hov === `det:${f.k}` ? "color-mix(in srgb, var(--acc) 7%, transparent)" : "transparent",
                                 color: on ? "var(--txb)" : "var(--txd)", fontFamily: "inherit",
                                 fontSize: "var(--t9)", letterSpacing: ".1em", textTransform: "uppercase", padding: "6px 8px" }}
                      >
                        <span style={{ flex: "none", width: 12, height: 12, display: "flex", alignItems: "center", justifyContent: "center",
                                       border: `1px solid ${on ? "var(--acc)" : "color-mix(in srgb, var(--acc) 30%, transparent)"}`,
                                       background: on ? "var(--acc)" : "transparent", color: "var(--acc-on)",
                                       fontSize: "var(--t9)", fontWeight: 700 }}>{on ? "✓" : ""}</span>
                        {f.label}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
          {/* PLUGINS lists what plugin workers started — there's no session of yours to start there. */}
          {mode !== "plugins" && (
            <button
              className="sess-search sess-plus" onClick={() => toggleNs("")} aria-label="New session" aria-haspopup="dialog" aria-expanded={nsAt === ""}
              data-ns-anchor title="New session — in a project's checkout or a worktree" {...keyAttrs(SHORTCUTS.newSession.keys)}
              style={{ flex: "none", height: 38, aspectRatio: "1", marginTop: 11, padding: 0, display: "grid", placeItems: "center",
                       border: 0, borderBottom: "1px solid color-mix(in srgb, var(--acc) 9%, transparent)", cursor: "pointer", color: "var(--acc)" }}
            >{/* open, the + turns into the × that shuts it */}
              <Plus size={16} strokeWidth={2.2} aria-hidden style={{ transform: nsAt === "" ? "rotate(45deg)" : "none", transition: "transform .18s ease" }} />
            </button>
          )}
          {nsAt === "" && mode !== "plugins" && nsPop()}
        </div>
      </div>

      <div ref={scrollRef} className="mscroll bound" style={{ flex: 1, minHeight: 0, padding: "16px 10px 26px" }}>
        {/* Pinned Butlers: above every project, in each list but PLUGINS. */}
        {mode !== "plugins" && <PinnedButlers selectedId={selectedSessionId}
          onOpen={(id) => { const s = props.sessions.find((x) => x.id === id); if (s) onSelectSession(s); }} />}
        {npOpen && mode !== "plugins" && npForm}
        {/* Pending plugin requests sit above the sessions they become on accept. */}
        {plugins.rivendell && <RivendellQueue active={mode === "plugins"} />}

        {mode !== "projects" ? (
          <div ref={listRef} style={{ position: "relative", height: rowV.getTotalSize() }}>
            {rowV.getVirtualItems().map((vi) => {
              const it = laneItems[vi.index];
              return (
                <div
                  key={vi.key}
                  data-index={vi.index}
                  ref={rowV.measureElement}
                  style={{ position: "absolute", top: 0, left: 0, width: "100%", transform: `translateY(${vi.start - scrollMargin}px)` }}
                >
                  {it.k === "head" ? laneHead(it)
                    : it.k === "row" ? rowFor(it.s, false, true, fresh ? vi.index : undefined)
                    : it.k === "day" ? <DayCut label={it.label} />
                    : (
                      <button
                        onClick={() => setFolded((v) => !v)}
                        onMouseEnter={() => setHov("fold")} onMouseLeave={() => setHov("")}
                        style={{ display: "block", width: "100%", textAlign: "left", padding: "7px 8px 7px 14px", border: 0,
                                 background: "transparent", fontFamily: "inherit", fontSize: "var(--t95)", letterSpacing: ".1em",
                                 color: hov === "fold" ? "var(--acc)" : "var(--txl)", cursor: "pointer" }}
                      >{it.label}</button>
                    )}
                </div>
              );
            })}
          </div>
        ) : (
          <>
            {tree.map(({ g, f, isShut, vis, rest, listedIds, n }) => {
              const jobs = g.rel === JOBS_REL;
              const shared = g.rel === SHARED_REL;    // no folder of yours: no project menu, no New
              const outside = g.rel === APP_REL;  // nor here: each session has its own
              const tint = jobs || shared ? JOB_TINT : outside ? OUTSIDE_TINT : projectTint(g.rel);
              // The head's one action: + New opens this project's popover; Rivendell
              // started the jobs, so that head's All opens the whole log instead.
              // Open, either is the × that shuts it (like the + beside the search).
              const actOn = jobs ? open.has(g.rel) : nsAt === g.rel;
              const actTitle = jobs ? (actOn ? "Back to all projects" : `All ${f.length} jobs`)
                : actOn ? "Close" : `New session in ${g.rel}`;
              return (
                <div
                  key={g.rel}
                  className="projgrp"
                  data-ctx-type={jobs || shared || outside ? undefined : "project"} data-ctx-id={g.rel} data-ctx-label={g.name}
                  onDragOver={dragRel ? (e) => { e.preventDefault(); setOverRel(g.rel); } : undefined}
                  onDrop={dragRel ? (e) => { e.preventDefault(); dropOn(g.rel); } : undefined}
                  style={{ marginBottom: isShut ? 4 : 13, opacity: dragRel === g.rel ? 0.4 : 1,
                           borderTop: `2px solid ${dragRel && overRel === g.rel && dragRel !== g.rel ? "var(--acc)" : "transparent"}` }}
                >
                  <div
                    className="projhead"
                    draggable={order === "custom" && !sq}
                    onDragStart={order === "custom" && !sq
                      ? (e) => { e.dataTransfer.effectAllowed = "move"; setDragRel(g.rel); } : undefined}
                    onDragEnd={order === "custom" ? () => { setDragRel(null); setOverRel(null); } : undefined}
                    onClick={() => {
                      // Collapsing the one project you drilled into would leave
                      // an empty panel — leave the drill first.
                      setOpen((c) => { const n = new Set(c); n.delete(g.rel); return n; });
                      setShut((c) => {
                        const n = new Set(c);
                        if (!n.delete(g.rel)) n.add(g.rel);
                        return n;
                      });
                    }}
                    // The folder on disk leads, on a line of its own (where you are, as pwd says it).
                    title={`${pathOf?.(g.rel) ?? g.rel}\n${order === "custom" && !sq
                      ? `Drag to reorder, click to ${isShut ? "expand" : "collapse"}`
                      : `${sq ? `${f.filter((s) => found.has(s.id)).length + f.reduce((t, s) => t + (hits?.get(s.id)?.length ?? 0), 0)} match` : `${f.flatMap(withTasks).length} sessions`} — click to ${isShut ? "expand" : "collapse"}`}`}
                    style={{ position: "relative", display: "flex", alignItems: "center", gap: 9, height: 26, padding: "0 6px", userSelect: "none",
                             cursor: order === "custom" && !sq ? "grab" : "pointer",
                             // shut on a question: the head is the only thing left to say so
                             background: isShut && n.ask ? "color-mix(in srgb, var(--warn) 9%, transparent)" : undefined }}
                  >
                    <span className="pdot" style={{ flex: "none", width: 6, height: 6, background: tint.color }} />
                    {jobs ? <JobsTile /> : shared ? <TeamTile /> : outside ? <OutsideTile /> : <ProjectTile project={g.rel} />}
                    {/* A label, not a destination — a tier under the session titles so they read first. */}
                    <span style={{ flex: "0 1 auto", minWidth: 0, maxWidth: 210, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                                   fontSize: "var(--t115)", letterSpacing: ".06em", color: isShut ? "var(--txd)" : "var(--txm)" }}>{g.name}</span>
                    {g.missing && (
                      <span className="gone-chip" title={`${g.rel} isn't there any more (moved, renamed or deleted). Right-click to move its sessions to one of your projects.`}
                        style={{ flex: "none", padding: "1px 5px", borderRadius: 4, fontFamily: "var(--mono)", fontSize: "var(--t8)",
                                 letterSpacing: 0.6, color: "var(--warn)", border: "1px solid color-mix(in srgb, var(--warn) 40%, transparent)" }}>
                        FOLDER GONE
                      </span>
                    )}
                    <span style={{ flex: 1, minWidth: 6 }} />
                    {shortcuts(g.rel)}
                    {/* shut, its rows can't say what they're doing; New's open form owns the spot */}
                    {isShut && !actOn && stateDots(n)}
                    {/* A teammate started Shared's, and each outside session has its own folder: nothing to open or start there. */}
                    {!shared && !outside && <button
                      onClick={(e) => { e.stopPropagation(); if (jobs) toggleLog(g.rel); else toggleNs(g.rel); }}
                      title={actTitle} aria-label={actTitle} aria-expanded={actOn}
                      aria-haspopup={jobs ? undefined : "dialog"} data-ns-anchor={jobs ? undefined : true}
                      draggable={false} onDragStart={(e) => e.preventDefault()}
                      onMouseEnter={() => setHov(`add:${g.rel}`)} onMouseLeave={() => setHov("")}
                      className="rowact" data-keep={actOn}
                      // Sits inside a header that collapses on click, so a near
                      // miss shuts the project instead. Full row height plus
                      // side padding, pulled back so nothing moves.
                      style={{ flex: "none", alignSelf: "stretch", display: "flex", alignItems: "center", gap: 6, border: 0, background: "transparent",
                               padding: "0 8px", margin: "0 -8px", cursor: "pointer", fontFamily: "inherit", fontSize: "var(--t9)",
                               letterSpacing: ".14em", textTransform: "uppercase",
                               color: hov === `add:${g.rel}` || actOn ? "var(--acc)" : "var(--txl)" }}
                    >{/* open, the glyph turns into the × that shuts it */}
                      <svg width="9" height="9" viewBox="0 0 12 12" aria-hidden="true"
                           style={{ flex: "none", transform: actOn ? "rotate(45deg)" : "none", transition: "transform .18s ease" }}>
                        {jobs && !actOn
                          ? <path d="M1 2.5h10M1 6h10M1 9.5h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                          : <path d="M6 1v10M1 6h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />}
                      </svg>
                      {!actOn && <span className="new-label">{jobs ? "All" : "New"}</span>}
                    </button>}
                  </div>
                  {nsAt === g.rel && <div style={{ position: "relative", zIndex: 60 }}>{nsPop(g.rel)}</div>}
                  {/* Expanded, a project can be hundreds of rows long — the way
                      out has to sit at the top, not under all of them. */}
                  {open.has(g.rel) && (
                    <div style={{ display: "flex", alignItems: "center", gap: 10, height: 24, padding: "0 6px", margin: "2px 0 4px" }}>
                      <button
                        onClick={() => setOpen((c) => { const n = new Set(c); n.delete(g.rel); return n; })}
                        onMouseEnter={() => setHov(`back:${g.rel}`)} onMouseLeave={() => setHov("")}
                        style={{ flex: "none", display: "flex", alignItems: "center", gap: 6, border: 0, background: "transparent",
                                 padding: 0, margin: 0, cursor: "pointer", fontFamily: "inherit", fontSize: "var(--t9)",
                                 letterSpacing: ".2em", textTransform: "uppercase",
                                 color: hov === `back:${g.rel}` ? "var(--acc)" : "var(--txl)" }}
                      >← All projects</button>
                      <span style={{ flex: 1, minWidth: 8, height: 1, background: "color-mix(in srgb, var(--acc) 7%, transparent)" }} />
                      <span style={{ flex: "none", fontSize: "var(--t9)", color: "var(--txl)" }}>{f.length}</span>
                    </div>
                  )}
                  {jobs && open.has(g.rel) && !sq && <KindFilter rows={f} kind={jobKind} onKind={setJobKind} />}
                  <div className="projrail" style={{ margin: "1px 0 0 3px", borderLeft: `1px solid color-mix(in srgb, ${tint.color} ${isShut ? 7 : 20}%, transparent)` }}>
                    {/* A search drops the per-project cap, so this can be every
                        session in the store — skip off-screen rows. */}
                    {vis.length > 0 && <div className="vskip-card">{jobs && open.has(g.rel) && !sq
                      ? vis.flatMap((s, i) => {
                          const d = dayLabel(s.created ?? s.updated);
                          const cut = i === 0 || d !== dayLabel(vis[i - 1].created ?? vis[i - 1].updated);
                          return cut ? [<DayCut key={`day:${d}`} label={d} />, rowFor(s, true, false, i)] : [rowFor(s, true, false, i)];
                        })
                      : families(vis, sessions).map((it, i) => {
                        if (it.k === "row") return rowFor(it.s, true, false, i);
                        // Working, asking, done or open: a row. Idle: the tray's foot line, till you open it.
                        const t = tray(it.rows, f, it.src.id, (s) => laneOf(s) === "idle" && s.id !== selectedSessionId
                          && !taskKids.get(s.id)?.flatMap(withTasks).some(lively));
                        const opened = trays.has(it.src.id);
                        return (
                          <SpinTray key={`fam:${it.src.id}`} src={it.src} head={!listedIds.has(it.src.id)} n={t.shown.length + t.idle.length}
                            idle={t.idle.length} open={opened} onIdle={() => flipTray(it.src.id)}
                            onOpen={() => { const c = sessions.find((x) => x.id === it.src.id); if (c) onSelectSession(c); }}>
                            {[...t.shown, ...(opened ? t.idle : [])].map((s) => rowFor(s, true, false, i, true))}
                          </SpinTray>
                        );
                      })}</div>}
                    {!isShut && !sq && (rest > 0 || (open.has(g.rel) && f.length > 2)) && (
                      <button
                        onClick={() => setOpen((c) => {
                          const n = new Set(c);
                          if (!n.delete(g.rel)) n.add(g.rel);
                          return n;
                        })}
                        onMouseEnter={() => setHov(`more:${g.rel}`)} onMouseLeave={() => setHov("")}
                        style={{ display: "block", width: "100%", textAlign: "left", padding: "7px 8px", border: 0, background: "transparent",
                                 fontFamily: "inherit", fontSize: "var(--t95)", letterSpacing: ".1em",
                                 color: hov === `more:${g.rel}` ? "var(--acc)" : "var(--txl)", cursor: "pointer" }}
                      >{open.has(g.rel) ? "show less ↑" : `${rest} more ↓`}</button>
                    )}
                  </div>
                </div>
              );
            })}
          </>
        )}

        {showEmpty && (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 14, padding: "72px 16px" }}>
            <div style={{ fontSize: "var(--t11)", color: "var(--txf)", textAlign: "center" }}>
              The filter hides {cutN === 1 ? "the one session" : `all ${cutN} sessions`} here
            </div>
            <button
              onClick={() => onShow(SHOW_ALL)}
              style={{ border: 0, background: "transparent", padding: 0, cursor: "pointer", fontFamily: "inherit",
                       fontSize: "var(--t95)", letterSpacing: ".16em", textTransform: "uppercase", color: "var(--acc)" }}
            >Show everything</button>
          </div>
        )}
        {groups.length === 0 && (
          <div style={{ fontSize: "var(--t11)", color: "var(--txl)", padding: "10px 4px" }}>
            {booting ? "LOADING SESSIONS…" : "No projects with sessions yet."}
          </div>
        )}
        {groups.length > 0 && sq && sorted.length === 0 && !hits?.size && (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 14, padding: "72px 16px" }}>
            {/* This list's own filter (chatMatches), and no more: the words may still be in a transcript, listed under the box. */}
            <div style={{ fontSize: "var(--t11)", color: "var(--txf)", textAlign: "center", overflowWrap: "anywhere" }}>No chat title, branch or project matches “{sessionQ.trim()}”</div>
            <button
              onClick={() => typeQ("")}
              style={{ border: 0, background: "transparent", padding: 0, cursor: "pointer", fontFamily: "inherit",
                       fontSize: "var(--t95)", letterSpacing: ".16em", textTransform: "uppercase", color: "var(--acc)" }}
            >Clear search</button>
          </div>
        )}
      </div>
    </div>
  );
}
