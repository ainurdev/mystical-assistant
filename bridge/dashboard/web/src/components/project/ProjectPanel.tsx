/* PROJECT, the right rail's tile for the open chat's project (docs/superpowers/specs/right-rail-rework.md,
 * mockups sidebar-panes 5a/5b, approved 2026-12-11). It took in five tiles: WORK, BRANCH, DOCS,
 * DESIGN and VIEWS. The overview says what this chat is doing (its plan, what it made), what the
 * project's tasks want from you, and how much is on each page; every page opens under a
 * "← Project" bar with its own actions on the right.
 *
 * Why pages and not one long pane: each of the five was a whole tab with its own scroller, and a
 * long plan, a busy branch tree or a big diagram pushed the rest out of reach. A page keeps one
 * scroller (WebKitGTK holds a wheel gesture on a nested scroller, WorkPanel says why), and the page
 * you were on is in settings (HudSettings.projectPage), so a reload comes back to it.
 *
 * The pages reuse what the tiles had: WorkPanel's rows, plan steps and screens (useWork), DocsPanel's
 * comments, dialogs and DocTab, DesignSystem's dialogs, and App's BranchesPanel as it was. A view
 * never draws full size here: it opens in a main-area tab (ItemPanes ViewPane), which is what keeps
 * a big diagram from filling the pane with nothing to scroll.
 *
 * The Mini App keeps its own Work, Docs, Design and Views. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Bookmark, BookOpen, ChevronRight, CircleHelp, GitFork, Palette, Plus, X } from "lucide-react";
import { useWork, type Item } from "../WorkPanel";
import { useNeeds } from "../hud/Notifications";
import { Dialog } from "../DesignSystem";
import type { DocSend } from "../DocsPanel";
import type { Doc } from "../../lib/docshelf";
import { docsOf } from "../../lib/docshelf";
import { docsRead } from "../../lib/readapi";
import { PAGE_NAME, planSummary, settled, taskCounts, type ProjectPage } from "../../lib/projectpane";
import { useBoards, useDrawn, useSaved } from "./data";
import { PlanPage } from "./PlanPage";
import { TasksPage } from "./TasksPage";
import { DocsPage } from "./DocsPage";
import { DesignPage } from "./DesignPage";
import { ViewsPage } from "./ViewsPage";

export type ProjectPanelProps = {
  chat: string | null;
  chatTitle?: string | null;
  project: string | null;
  /** The chat's branch: Docs' Text search greps its checkout. */
  branch?: string | null;
  /** The experimental features are on: tasks, the plan, docs, design and views (bridge/multi_api). */
  multi: boolean;
  page: ProjectPage;
  onPage: (p: ProjectPage) => void;
  /** BRANCHES' "How branches land", open or not (kept in settings). */
  branchHelp: boolean;
  onBranchHelp: (on: boolean) => void;
  landCount: number;
  /** Today's BranchesPanel, as App builds it (its data is App's: useBranches). */
  branches: ReactNode;
  onAsk: (text: string) => void;
  onOpenChat: (id: string) => void;
  onOpenDoc: (session: string, d: Doc) => void;
  /** A file of the project in the editor, at a line (Docs' Text search). */
  onOpenFile: (path: string, line?: number) => void;
  /** A design-system file, as the transcript opens one. */
  onView?: (path: string, line?: number, at?: { x: number; y: number }) => void;
  onSendDoc?: DocSend;
};

/** "In this chat" is where the overview's boards / views chips land. */
export type Anchor = "" | "chat";

export function ProjectPanel(p: ProjectPanelProps) {
  const [anchor, setAnchor] = useState<Anchor>("");
  const [adding, setAdding] = useState(0);
  // Without the experimental features, only Branches is there to open.
  const page: ProjectPage = p.multi || p.page === "branches" || p.page === "" ? p.page : "";
  const go = (pg: ProjectPage, a: Anchor = "") => { setAnchor(a); p.onPage(pg); };
  const back = () => go("");
  const bar = (actions?: ReactNode) => <BackBar title={PAGE_NAME[page]} onBack={back} actions={actions} />;
  const common = { chat: p.chat, project: p.project, bar };

  let body: ReactNode;
  if (page === "plan") body = <PlanPage {...common} />;
  else if (page === "tasks") body = <TasksPage key={p.chat ?? ""} {...common} adding={adding} onAsk={p.onAsk} onOpenChat={p.onOpenChat} />;
  else if (page === "branches") body = <BranchesPage bar={bar} open={p.branchHelp} onOpen={p.onBranchHelp}>{p.branches}</BranchesPage>;
  else if (page === "docs") body = <DocsPage {...common} branch={p.branch ?? ""} onAsk={p.onAsk} onOpenDoc={p.onOpenDoc} onOpenFile={p.onOpenFile} onSend={p.onSendDoc} />;
  else if (page === "design") body = <DesignPage {...common} anchor={anchor} onAsk={p.onAsk} onOpenChat={p.onOpenChat} onView={p.onView} />;
  else if (page === "views") body = <ViewsPage {...common} anchor={anchor} onOpenChat={p.onOpenChat} />;
  else body = (
    <>
      <div className="pj-top">
        <span className="tk-name">Project</span>
        {p.multi && p.chat ? <button type="button" className="pj-act" onClick={() => { setAdding((n) => n + 1); go("tasks"); }}><Plus size={13} aria-hidden />Task</button> : null}
      </div>
      <div className="pj-body mscroll">
        <Overview {...p} go={go} />
      </div>
    </>
  );
  return <div className="pj" data-page={page || "overview"}>{body}</div>;
}

export function BackBar({ title, onBack, actions }: { title: string; onBack: () => void; actions?: ReactNode }) {
  return (
    <div className="pj-bar">
      <button type="button" className="pj-back" onClick={onBack}><ArrowLeft size={13} aria-hidden />Project</button>
      <span className="pj-bar-t">{title}</span>
      {actions ? <span className="pj-bar-do">{actions}</span> : null}
    </div>
  );
}

// ------- the overview ----------------------------------------------------------------------

type Go = (pg: ProjectPage, a?: Anchor) => void;

function Overview(p: ProjectPanelProps & { go: Go }) {
  const { chat, multi, go } = p;
  const work = useWork(multi ? chat : null, p.project);
  const asking = useNeeds();
  const docs = useQuery({ ...docsRead<{ found: never[]; generated: { folder: string; pages: never[] } | null }>(chat ?? ""), enabled: multi && !!chat });
  const boards = useBoards(multi ? chat : null);
  const saved = useSaved(multi ? chat : null);
  const drawn = useDrawn(multi ? chat : null);
  const docCount = useMemo(() => (docs.data ? docsOf(docs.data.found, docs.data.generated?.pages ?? null).length : null), [docs.data]);
  const mineBoards = (boards.data ?? []).filter((b) => chat && b.session === chat).length;
  const mineViews = drawn.data?.views.length ?? 0;
  const unsent = (boards.data ?? []).reduce((n, b) => n + (b.open ?? 0), 0);

  const items = work.data?.items ?? [];
  const askOf = (i: Item) => asking.find((a) => i.sessions?.includes(a.subject));
  const groupOf = (i: Item) => (askOf(i) ? "needs" : i.group);
  const c = taskCounts(items, groupOf, chat);
  const live = items.filter((i) => groupOf(i) === "needs").concat(items.filter((i) => groupOf(i) === "building"));
  const steps = work.data?.plan?.steps ?? [];

  if (!p.project) return <p className="dg-empty pj-pad">Open a chat in a project to see its plan, tasks, branches and docs.</p>;
  return (
    <>
      {work.error && multi ? <p className="ds-err pj-pad" role="alert">{work.error}</p> : null}
      {multi && chat ? (
        <section className="pj-card pj-chat" aria-label="This chat">
          <header className="pj-card-h"><span className="pj-k">This chat</span>
            {steps.length ? <button type="button" className="pj-all" onClick={() => go("plan")}>All {steps.length}<ChevronRight size={12} aria-hidden /></button> : null}
          </header>
          {steps.length ? <ChatPlan title={p.chatTitle || "This chat's plan"} steps={steps} onOpen={() => go("plan")} />
            : <p className="pj-quiet">No plan in this chat yet. An agent writes one as it works.</p>}
          {mineBoards || mineViews ? (
            <div className="pj-made">
              {mineBoards ? <button type="button" className="pj-chip" onClick={() => go("design", "chat")}><Palette size={11} aria-hidden />{mineBoards} {mineBoards === 1 ? "board" : "boards"}</button> : null}
              {mineViews ? <button type="button" className="pj-chip" onClick={() => go("views", "chat")}><Bookmark size={11} aria-hidden />{mineViews} {mineViews === 1 ? "view" : "views"}</button> : null}
              <small>made in this chat</small>
            </div>
          ) : null}
        </section>
      ) : null}
      {multi ? (
        <section className="pj-card ds wl" aria-label="Project tasks">
          <header className="pj-card-h"><span className="pj-k">Project tasks</span>
            <button type="button" className="pj-all" onClick={() => go("tasks")}>{items.length ? `All ${items.length}` : "Open"}<ChevronRight size={12} aria-hidden /></button>
          </header>
          {live.length ? (
            <ul className="wl-rows pj-live">
              {live.slice(0, 5).map((i) => {
                const ask = askOf(i);
                const g = groupOf(i);
                return (
                  <li key={i.id} className="wl-r" data-s={i.state}>
                    <div className="wl-l1">
                      <i className="wl-dot" data-d={g === "needs" ? "ask" : i.state === "review" ? "rev" : "run"} aria-hidden />
                      <button type="button" className="wl-t" title={i.title} onClick={() => (i.session_id ? p.onOpenChat(i.session_id) : go("tasks"))}>{i.title}</button>
                      {ask ? <button type="button" className="dg-btn wl-ans" onClick={() => p.onOpenChat(ask.subject)}>Answer</button> : null}
                    </div>
                    <div className={ask ? "wl-l2 wl-asks" : "wl-l2"}><span className="wl-w">{ask ? ask.body : i.now ?? i.note ?? ""}</span></div>
                  </li>
                );
              })}
              {live.length > 5 ? <li className="pj-more"><button type="button" onClick={() => go("tasks")}>{live.length - 5} more need you or are building</button></li> : null}
            </ul>
          ) : <p className="pj-quiet">{items.length ? "Nothing needs you and nothing is building." : "No tasks yet. + Task adds one."}</p>}
          {items.length ? (
            <p className="pj-counts">
              <span data-t="ask"><b>{c.needs}</b> need you</span><span data-t="run"><b>{c.building}</b> building</span>
              <span><b>{c.next}</b> next</span><span data-t="ok"><b>{c.done}</b> done</span>
            </p>
          ) : null}
        </section>
      ) : null}
      <section className="pj-list" aria-label="In this project">
        <h4 className="pj-k pj-pad">In this project</h4>
        <PageRow icon={<GitFork size={14} aria-hidden />} name="Branches" value={p.landCount ? `${p.landCount} ready to land` : ""} tone={p.landCount ? "ok" : undefined} onClick={() => go("branches")} />
        {multi ? <>
          <PageRow icon={<BookOpen size={14} aria-hidden />} name="Docs" value={docCount === null ? "" : String(docCount)} onClick={() => go("docs")} />
          <PageRow icon={<Palette size={14} aria-hidden />} name="Design" value={boards.data ? `${boards.data.length}${unsent ? ` · ${unsent} unsent` : ""}` : ""} onClick={() => go("design")} />
          <PageRow icon={<Bookmark size={14} aria-hidden />} name="Views" value={saved.data ? String(saved.data.views.length) : ""} onClick={() => go("views")} />
        </> : <p className="pj-quiet pj-pad">Tasks, docs, design and views come with the experimental features (Settings).</p>}
      </section>
    </>
  );
}

function PageRow({ icon, name, value, tone, onClick }: { icon: ReactNode; name: string; value: string; tone?: "ok"; onClick: () => void }) {
  return (
    <button type="button" className="pj-row" onClick={onClick}>
      {icon}<span className="pj-row-n">{name}</span><span className="pj-row-v" data-t={tone}>{value}</span><ChevronRight size={13} aria-hidden />
    </button>
  );
}

/** The chat's plan, folded: its title, done / total, a bar, the step that's on and the next one. */
function ChatPlan({ title, steps, onOpen }: { title: string; steps: Parameters<typeof planSummary>[0]; onOpen: () => void }) {
  const s = planSummary(steps);
  const segs = steps.length <= 24 ? steps.map((x) => (settled(x.status) ? "ok" : x.status === "in_progress" ? "run" : "")) : null;
  return (
    <button type="button" className="pj-plan" onClick={onOpen}>
      <span className="pj-plan-t"><b>{title}</b><span>{s.done} / {s.total}</span></span>
      {segs ? <span className="pj-segs" aria-hidden>{segs.map((t, i) => <i key={i} data-t={t || undefined} />)}</span>
        : <span className="pj-bar1" aria-hidden><i style={{ width: `${(100 * s.done) / Math.max(1, s.total)}%` }} /></span>}
      {s.cur ? <span className="pj-step" data-t="run"><i aria-hidden />{s.cur.title}</span> : null}
      {s.next ? <span className="pj-step"><i aria-hidden /><em>next:</em> {s.next.title}</span> : null}
      <span className="pj-counts"><span data-t="run"><b>{s.now}</b> now</span><span><b>{s.todo}</b> to do</span><span data-t="ok"><b>{s.done}</b> done</span></span>
    </button>
  );
}

// ------- Branches: today's BranchesPanel, and "How branches land" ---------------------------

const LAND_STEPS: ReactNode[] = [
  <>Each branch hangs under the branch it <b>goes into</b>.</>,
  <>A row shows its <b>one next step</b>: commit, push, PR, resolve, or <b>Land</b>.</>,
  <><b>Land</b> merges it in, runs the checks, then removes its worktree and branch, in a fresh chat.</>,
  <><b>Land N</b> on a parent lands every ready child. The rail's count is those.</>,
  <>The broom removes branches that landed and that nothing uses.</>,
];

function BranchesPage({ bar, open, onOpen, children }: { bar: (a?: ReactNode) => ReactNode; open: boolean; onOpen: (on: boolean) => void; children: ReactNode }) {
  const [guide, setGuide] = useState(false);
  return (
    <>
      {bar(<button type="button" className="pj-ic" aria-pressed={open} aria-label="How branches land" title="How branches land" onClick={() => onOpen(!open)}><CircleHelp size={15} aria-hidden /></button>)}
      {open ? (
        <div className="pj-help" role="note">
          <header><b>How branches land</b><button type="button" className="pj-ic" aria-label="Close" onClick={() => onOpen(false)}><X size={13} aria-hidden /></button></header>
          <ol>{LAND_STEPS.map((s, i) => <li key={i}>{s}</li>)}</ol>
          <button type="button" className="pj-link" onClick={() => setGuide(true)}>Read the full guide ↗</button>
        </div>
      ) : null}
      <div className="pj-branches">{children}</div>
      {guide ? <Dialog title="How branches land" onClose={() => setGuide(false)}><BranchGuide /></Dialog> : null}
    </>
  );
}

function BranchGuide() {
  return (
    <div className="pj-guide">
      <p>BRANCHES shows the open chat's repository as a tree. Every branch sits under the branch it will be merged into (its target), so a feature branch hangs under <code>master</code>, and a fix made off that feature hangs under the feature.</p>
      <h5>One next step per row</h5>
      <p>A row says the one thing that moves the branch on: <b>Commit</b> when it has uncommitted files, <b>Push</b> when it's ahead of origin, <b>PR</b> when there's no pull request yet, <b>Resolve</b> when it conflicts with its target, and <b>Land</b> when it's ready. Under the name, a row says who is working on it, else where it stands.</p>
      <h5>Land</h5>
      <p>Land starts a fresh chat in the target's checkout. It merges the branch in, runs the project's checks, and only when they pass removes the branch's worktree and the branch. A parent with ready children offers <b>Land N</b>, which does the same for each, one after another. The PROJECT tile's count includes these ready branches.</p>
      <h5>Everything else</h5>
      <p>⋯ (or a right-click) on a row has the rest: merge only, merge into another branch, change its target, and the git commands. Drag a row onto another to merge it there; it asks first. + Branch makes a branch in a worktree of its own, with a chat in it.</p>
      <h5>The broom</h5>
      <p>Branches that landed fold into one line under their target. With the broom on, the ones nothing holds any more (no chat used them in the last half hour, no uncommitted files) are removed by themselves.</p>
    </div>
  );
}

/** Scroll "In this chat" into view when a page opens on it (the overview's chips). */
export function useAnchor(anchor: Anchor, ready: boolean) {
  const ref = useRef<HTMLElement | null>(null);
  const done = useRef(false);
  useEffect(() => {
    if (anchor !== "chat" || !ready || done.current) return;
    done.current = true;
    ref.current?.scrollIntoView({ block: "start" });
  }, [anchor, ready]);
  return ref;
}
