import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownToLine } from "lucide-react";
import { req } from "../api";

/* A chat whose work is on another machine: its uncommitted changes there, brought to this
   machine to try (bridge/node_sync.py, docs/superpowers/specs/node-sync.md). Above the
   composer, like the parts card. Shown only while the work there has changes, or a sync of it
   is here.

   The buttons are the ones that apply to what this machine has (`plan.actions`): the project
   here gets a worktree or your checkout matched; a project only there is cloned from its
   remote, or copied with its history, or file by file when it isn't a git repo. Anything that
   changes your checkout asks first, in the card, and says what it sets aside. */

type Plan = {
  there: { git: boolean; name: string; head?: string; branch?: string; remote?: string; files: number; plus?: number; minus?: number };
  here?: { path: string; project: string; has_head: boolean };
  actions: Action[];
  job?: { running?: boolean; step?: string; error?: string; done?: boolean; action?: string } | null;
  synced?: { action: string; path: string; branch?: string; project?: string; at: number; stale: boolean; can_undo: boolean; can_remove: boolean };
};
type Action = "worktree" | "match" | "clone" | "copy" | "files";

const LABEL: Record<Action, string> = {
  worktree: "Sync to worktree", match: "Match my checkout", clone: "Clone and match", copy: "Copy here", files: "Copy files here",
};
const ASKS: Partial<Record<Action, true>> = { match: true, clone: true, copy: true, files: true };

const qs = (project: string, session?: string | null) =>
  `project=${encodeURIComponent(project)}${session ? `&session=${encodeURIComponent(session)}` : ""}`;

export function SyncCard({ node, nodeName, project, session, onOpen }: {
  node: string; nodeName: string; project: string; session?: string | null;
  /** Start a chat in the synced copy: a project here, on a branch for a worktree. */
  onOpen: (project: string, branch?: string) => void;
}) {
  const qc = useQueryClient();
  const key = ["node-sync", node, project, session ?? ""];
  const q = useQuery({
    queryKey: key,
    queryFn: () => req<Plan>(`/local/nodes/${encodeURIComponent(node)}/sync/plan?${qs(project, session)}`),
    refetchInterval: (s) => (s.state.data?.job?.running ? 1500 : 20_000),
    retry: false,
  });
  const [asking, setAsking] = useState<Action | null>(null);
  const [said, setSaid] = useState("");
  const p = q.data;
  if (!p) return null;
  const t = p.there;
  const job = p.job;
  const synced = p.synced;
  if (!t.files && !synced && !job?.running && !job?.error) return null;

  const post = async (what: string, body: Record<string, unknown>) => {
    setSaid("");
    try {
      await req(`/local/nodes/${encodeURIComponent(node)}/sync/${what}`, { method: "POST", body: { project, session, ...body } });
    } catch (e) {
      setSaid(e instanceof Error ? e.message : "That didn't work.");
    }
    setAsking(null);
    void qc.invalidateQueries({ queryKey: key });
  };
  const run = (a: Action) => (ASKS[a] && asking !== a ? setAsking(a) : void post("start", { action: a }));

  const facts = t.git
    ? `${t.files} file${t.files === 1 ? "" : "s"} · +${t.plus ?? 0} −${t.minus ?? 0}${t.branch ? ` · ${t.branch}` : ""}`
    : `${t.files} files, not a git repo`;
  const where = (a: Action) => a === "match"
    ? `Sets your uncommitted changes in ${p.here?.project ?? "your checkout"} aside (a stash, UNDO brings them back), then checks out ${nodeName}'s commit${t.branch ? ` on ${t.branch}` : ""} with its changes.`
    : a === "clone" ? `Clones ${t.remote} with this machine's git login into your projects, then lays ${nodeName}'s changes on it.`
    : a === "copy" ? `Copies the repo, history included, from ${nodeName} into your projects, with its changes.`
    : `Copies the files that differ from ${nodeName} (no node_modules, build output). Files you added here stay.`;

  return (
    <div className="tm-card" role="region" aria-label={`Changes on ${nodeName}`}>
      <div className="tm-row">
        <ArrowDownToLine size={15} aria-hidden className="tm-ic" />
        <span className="caps tm-k">{synced ? (synced.stale ? "Changed since sync" : "Synced") : `Changes on ${nodeName}`}</span>
        <span className="tm-div" />
        <span className="tm-c">{job?.running ? job.step : facts}</span>
        <span style={{ flex: 1 }} />
        {job?.running ? null : (
          <>
            {synced ? (
              <>
                <button className="tm-btn acc" onClick={() => onOpen(synced.project ?? "", synced.action === "worktree" ? synced.branch : undefined)}
                  title={synced.path}>Open</button>
                {synced.stale && <button className="tm-btn acc" onClick={() => void post("start", { action: synced.action })}>Re-sync</button>}
                {synced.can_undo && <button className="tm-btn ghost" onClick={() => void post("undo", {})}
                  title="Your checkout back as it was; the synced state is kept in a stash">Undo</button>}
                {synced.can_remove && <button className="tm-btn ghost" onClick={() => void post("remove", {})}
                  title="Delete the sync worktree and its branch">Remove</button>}
              </>
            ) : null}
            {p.actions.filter((a) => !synced || a !== synced.action).map((a) => (
              <button key={a} className={`tm-btn ${synced ? "ghost" : "acc"}`} onClick={() => run(a)}
                title={where(a)}>{LABEL[a]}</button>
            ))}
          </>
        )}
      </div>
      {asking && (
        <div className="tm-row" role="alertdialog" aria-label={LABEL[asking]}>
          <span className="tm-c" style={{ whiteSpace: "normal" }}>{where(asking)}</span>
          <span style={{ flex: 1 }} />
          <button className="tm-btn acc" onClick={() => void post("start", { action: asking })}>{LABEL[asking]}</button>
          <button className="tm-btn ghost" onClick={() => setAsking(null)}>Cancel</button>
        </div>
      )}
      {(said || job?.error) && (
        <div className="tm-row" role="status"><span className="tm-c" style={{ whiteSpace: "normal", color: "var(--err)" }}>{said || job?.error}</span></div>
      )}
    </div>
  );
}
