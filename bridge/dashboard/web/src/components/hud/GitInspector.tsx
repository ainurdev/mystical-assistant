/** The read-only side of the Git rail. Nothing here changes the chat's cwd,
 *  active branch, or default target for Git actions. */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, GitBranch, GitCommitHorizontal, Link2, Link2Off, RefreshCw, Users, X } from "lucide-react";
import type { CompareFile, GitFile, LedgerCommit } from "../../api";
import { inspectionParams, parts, sharedBy, type Inspection, type InspectParams, type InspectTarget, type Part } from "../../lib/gitinspect";
import { code, main } from "../../lib/queries";
import { DiffText } from "./CommitTab";
import { TabKick } from "./TabKick";
import "./gitinspector.css";

type Pick = (next: InspectTarget) => void;
type FilePick = (path: string, sha?: string) => void;

function Picker({ data, target, butler, onInspect }: {
  data?: Inspection; target: InspectTarget; butler: boolean; onInspect: Pick;
}) {
  const { session, task } = target;
  const [filter, setFilter] = useState("");
  const matches = (s: string) => s.toLowerCase().includes(filter.trim().toLowerCase());
  const board = useQuery({ ...main.butler({ session }), enabled: butler });
  const git = useQuery({ ...code.taskGit({ session }), enabled: butler });
  const seen = new Set<string>();
  const checkouts = butler && !git.isError ? board.data?.tasks.flatMap((t) => {
    const g = git.data?.tasks[t.id];
    if (!g || "error" in g) return [];
    const key = g.node + "|" + g.tree;
    if (seen.has(key) || !matches(`#${t.seq} ${g.branch} ${g.tree} ${t.title} ${g.node ?? ""}`)) return [];
    seen.add(key);
    return [<button type="button" className="gi-row" key={t.id} onClick={() => onInspect({
      session, task: t.id, tree: g.tree, expected: g.branch, seq: t.seq, title: t.title, shared: g.shared,
    })}>
      <span>{g.branch}<small>{g.shared ? sharedBy(g.shared) : `#${t.seq}`} · {g.node || git.data?.node || t.project_name}</small></span>
      <em>{parts(g)[0].short}</em>
    </button>];
  }) : [];
  const trees = data?.trees.filter((w) => matches(w.branch + " " + w.path)) ?? [];
  const refs = data?.refs.filter((r) => matches(r)) ?? [];
  return <>
    <input className="gi-search" type="search" aria-label="Filter checkouts" placeholder="Find task, worktree or branch"
      value={filter} onChange={(e) => setFilter(e.target.value)} />
    {!!checkouts?.length && <><h4 className="caps">Butler tasks</h4>{checkouts}</>}
    {!!trees.length && <h4 className="caps">Worktrees · {data?.node || "This device"}</h4>}
    {trees.map((w) => <button type="button" key={w.path} className="gi-row"
      onClick={() => onInspect({ session, task, tree: w.path, expected: w.branch || "(detached)" })}>
      <GitBranch size={13} /><span>{w.branch || `Detached · ${w.head}`}<small>{w.path}</small></span>
      {w.path === data?.home && <em>{task ? "Task" : "Session"}</em>}
    </button>)}
    {!!refs.length && <h4 className="caps">Branches · compare only</h4>}
    {refs.map((ref) => <button type="button" key={ref} className="gi-row" onClick={() => onInspect({ session, task, ref })}>
      <GitBranch size={13} /><span>{ref.replace(/^refs\/(heads|remotes)\//, "")}</span>
      {ref.startsWith("refs/remotes/") && <em>Remote</em>}
    </button>)}
    {data && !trees.length && !refs.length && !checkouts?.length && <p>No matching checkout.</p>}
  </>;
}

function Files({ files, open, sha }: { files: (GitFile | CompareFile)[]; open: FilePick; sha?: string }) {
  return <>{files.map((f) => {
    const path = "path" in f ? f.path : f.name;
    return <button type="button" className="gi-row gi-file" key={path} onClick={() => open(path, sha)}>
      <em>{"status" in f ? f.status : f.mark}</em><span title={path}>{path}</span>
      <b>+{f.add}</b><i>−{f.del}</i><ChevronRight size={12} />
    </button>;
  })}</>;
}

function Commit({ params, c, open }: { params: InspectParams; c: LedgerCommit; open: FilePick }) {
  const [expanded, setExpanded] = useState(false);
  const q = useQuery({ ...code.inspectCommit({ ...params, sha: c.sha }), enabled: expanded });
  return <>
    <button type="button" className="gi-row" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      <GitCommitHorizontal size={15} /><span>{c.subject}<small>{c.sha} · {new Date(c.ts * 1000).toLocaleString()}</small></span>
      {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
    </button>
    {expanded && <div className="gi-commit">
      {q.isPending ? <p>Reading commit…</p> : q.isError ? <p>{q.error.message}</p> : q.data.files.length
        ? <Files files={q.data.files} open={open} sha={c.sha} /> : <p>No file changes.</p>}
    </div>}
  </>;
}

function Changes({ data: g, params, part, open }: {
  data: Inspection; params: InspectParams; part?: Part; open: FilePick;
}) {
  const commits = (rows: LedgerCommit[], count: number | null) => <>
    {rows.map((c) => <Commit key={c.sha} c={c} params={params} open={open} />)}
    {!!count && count > rows.length && <p>Showing the latest {rows.length} of {count} commits.</p>}
  </>;
  if (g.ref !== undefined) return <>
    <p>{g.base ? `No worktree. Changes since this branch split from ${g.base}.` : "No comparison base. Showing recent history."}</p>
    {g.base && <><h4 className="caps">Files · {g.comparison.length}</h4><Files files={g.comparison} open={open} /></>}
    <h4 className="caps">Commits {g.count != null && `· ${g.count}`}</h4>
    {commits(g.recent, g.count)}
  </>;
  const items = parts(g);
  return <>
    {g.behind > 0 && items[0].part !== "recent" && <p>{g.behind} behind {g.upstream}</p>}
    {g.upstream && <p>Upstream · {g.upstream} · Last known state</p>}
    {items.map((i) => <details key={i.part} open={i.part === part || !items.some((x) => x.part === part)}>
      <summary><ChevronRight size={13} />{i.label}</summary>
      {i.part === "files" ? <Files files={g.files} open={open} />
        : i.part === "recent" ? <><h4 className="caps">Recent commits</h4>
          {g.recent.length ? commits(g.recent, null) : <p>No commits yet.</p>}</>
        : i.part === "local" ? commits(g.commits, g.local)
        : <>{g.base && <p>Awaiting merge into {g.base}</p>}{commits(g.published, g.shipped)}</>}
    </details>)}
  </>;
}

function Diff({ params, branch, path, sha, close }: {
  params: InspectParams; branch: string; path: string; sha?: string; close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const q = useQuery({ ...code.inspectDiff({ ...params, sha, path }), staleTime: 0 });
  useEffect(() => {
    const dlg = ref.current!;
    dlg.showModal();
    return () => dlg.close();
  }, []);
  return <dialog className="gi-diff" ref={ref} aria-label={`Changes to ${path}`} onCancel={close}>
    <header>
      <span><b>{path}</b><small>{branch} · {sha || (params.ref ? "Branch comparison" : "Uncommitted")} · Read-only</small></span>
      <button type="button" className="gp-ib" onClick={close} aria-label="Close diff"><X size={16} /></button>
    </header>
    <div className="mscroll">
      {q.isPending ? <p>Reading diff…</p> : q.isError ? <p>{q.error.message}</p> : <DiffText path={path} diff={q.data.diff} />}
    </div>
  </dialog>;
}

export function GitInspector({ target, butler, onInspect, onReattach }: {
  target: InspectTarget; butler: boolean; onInspect: Pick; onReattach: () => void;
}) {
  const [picker, setPicker] = useState(!!target.picker);
  useEffect(() => { setPicker(!!target.picker); }, [target]);
  const [diff, setDiff] = useState<{ path: string; sha?: string } | null>(null);
  const params = inspectionParams(target);
  const q = useQuery({ ...code.inspect(params), staleTime: 0, refetchInterval: 15000 });
  const g = q.isError ? undefined : q.data;
  const label = target.seq ? `Inspecting #${target.seq}` : target.ref ? "Inspecting branch" : "Inspecting worktree";
  return <div className="panel gp gi">
    <TabKick name="GIT" chip={<span className="gi-read">Read-only</span>} tools={
      <button type="button" className="gp-ib" title="Refresh Git view" aria-label="Refresh Git view" disabled={q.isFetching} onClick={() => void q.refetch()}>
        <RefreshCw size={13} />
      </button>
    } />
    <div className="gi-scope">
      <div><Link2Off size={14} /><strong>{label}</strong>
        <button type="button" title="Follow the session checkout again" onClick={onReattach}><Link2 size={13} />Reattach</button>
      </div>
      {target.title && <span>{target.title}</span>}
      <button type="button" className="gi-select" aria-expanded={picker} onClick={() => setPicker(!picker)}>
        <GitBranch size={14} /><span>{g?.branch || target.expected || "Choose checkout"}</span><ChevronDown size={13} />
      </button>
      {g && <small>{g.node || "This device"} · {g.ref !== undefined ? "Branch only" : g.tree}</small>}
    </div>
    <div className="mscroll gi-body">
      {q.isPending && <p>Reading checkout…</p>}
      {q.isError && <p role="alert">{q.error.message}</p>}
      {picker ? <Picker data={g} target={target} butler={butler} onInspect={onInspect} /> : g && !q.isError && <>
        {target.shared && <p className="gi-shared"><Users size={15} />Shared by {sharedBy(target.shared)}. Changes cover this whole checkout.</p>}
        <Changes data={g} params={params} part={target.part} open={(path, sha) => setDiff({ path, sha })} />
      </>}
    </div>
    {diff && g && <Diff params={params} branch={g.branch} {...diff} close={() => setDiff(null)} />}
  </div>;
}
