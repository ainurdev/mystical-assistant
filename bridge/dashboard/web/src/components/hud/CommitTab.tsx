/* A commit in its own Main-area tab (lib/itemtabs CommitItem), opened from GIT's
 * commit rows and graph by the ↗ on a hovered row. The rail shows a commit in a
 * line and a file at a time; here it has the room to be read: the whole message,
 * who wrote it and who committed it (apart when a rebase or a cherry-pick made
 * them differ), its parents (each opens as a tab of its own) and refs, then every
 * file it changed, each one folding open to its diff with old and new line
 * numbers (lib/commitdiff).
 *
 * A file's diff is read when it first opens (code.show, cached: a sha never
 * changes), so a commit of 300 files costs one read up front. A commit of a few
 * files opens them all; more than FOLD_AT start folded, and Expand all is there.
 * Which files are open is this tab's own state, kept while the tab is switched
 * away from (ItemPanes keeps it mounted). Styles: .ct-* in index.css. */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Copy, FileText, GitBranch, GitCommitHorizontal, Tag, Cloud } from "lucide-react";
import type { CompareFile } from "../../api";
import { code } from "../../lib/queries";
import { diffRows } from "../../lib/commitdiff";
import { FileIcon } from "../../lib/fileicon";
import { ago } from "../../lib/surfaces";
import { openItemTab } from "../../lib/itemtabs";
import { MovedPaths } from "./MovedPaths";
import { Skeleton } from "../ui";

const FOLD_AT = 8;
const MARK: Record<string, { word: string; color: string }> = {
  A: { word: "added", color: "var(--ok)" }, D: { word: "deleted", color: "var(--err)" },
  R: { word: "renamed", color: "var(--info)" }, C: { word: "copied", color: "var(--info)" },
  M: { word: "modified", color: "var(--warn)" },
};

const full = (ts?: number) => (ts ? new Date(ts * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "");
const copy = (text: string) => { try { void navigator.clipboard?.writeText(text); } catch { /* no clipboard here */ } };

function FileDiff({ project, branch, sha, path, old }: { project: string; branch?: string; sha: string; path: string; old?: string }) {
  const q = useQuery({ ...code.show({ project, branch, sha, path }), staleTime: Infinity });
  if (q.isPending) return <div className="ct-diff"><Skeleton className="h-4 w-2/3" /></div>;
  if (q.isError) return <div className="ct-diff ct-note">Couldn't read this diff: {q.error.message}</div>;
  const diff = q.data?.diff ?? "";
  if (!old) return <DiffText path={path} diff={diff} />;
  const edited = diffRows(diff).length > 0;
  return <><MovedPaths from={old} to={path}>{!edited && "No edits"}</MovedPaths>{edited && <DiffText path={path} diff={diff} />}</>;
}

export function DiffText({ path, diff }: { path: string; diff: string }) {
  const rows = useMemo(() => diffRows(diff), [diff]);
  if (!rows.length) return <div className="ct-diff ct-note">No text change (a mode change or an empty file).</div>;
  return (
    <div className="ct-diff" role="table" aria-label={`Changes to ${path}`}>
      {rows.map((r, i) => r.t === "hunk" ? <div key={i} className="ct-l" data-t="hunk"><span className="ct-n" /><span className="ct-n" /><code>{r.text}</code></div>
        : r.t === "note" ? <div key={i} className="ct-l" data-t="note"><span className="ct-n" /><span className="ct-n" /><code>{r.text}</code></div>
        : (
          <div key={i} className="ct-l" data-t={r.t}>
            <span className="ct-n">{r.old ?? ""}</span><span className="ct-n">{r.new ?? ""}</span>
            <code><i aria-hidden>{r.t === "add" ? "+" : r.t === "del" ? "−" : " "}</i>{r.text || " "}</code>
          </div>
        ))}
    </div>
  );
}

function chipKind(r: string) {
  if (r.startsWith("tag: ")) return { label: r.slice(5), Icon: Tag, kind: "tag" };
  if (r.startsWith("HEAD -> ")) return { label: r.slice(8), Icon: GitBranch, kind: "head" };
  if (/^(origin|upstream)\//.test(r)) return { label: r, Icon: Cloud, kind: "remote" };
  return { label: r, Icon: GitBranch, kind: "local" };
}

export function CommitTab({ project, branch, sha }: { project: string; branch?: string; sha: string }) {
  const q = useQuery({ ...code.commit({ project, branch, sha, info: 1 }), staleTime: Infinity });
  const c = q.data;
  const files: CompareFile[] = c?.files ?? [];
  // undefined: the default (all open for a small commit); otherwise what you opened.
  const [open, setOpen] = useState<Set<string> | undefined>(undefined);
  const [filter, setFilter] = useState("");
  const isOpen = (name: string) => (open ? open.has(name) : files.length <= FOLD_AT);
  const toggle = (name: string) => setOpen((o) => {
    const s = new Set(o ?? (files.length <= FOLD_AT ? files.map((f) => f.name) : []));
    if (s.has(name)) s.delete(name); else s.add(name);
    return s;
  });
  const shown = filter ? files.filter((f) => f.name.toLowerCase().includes(filter.toLowerCase())) : files;
  const allOpen = shown.length > 0 && shown.every((f) => isOpen(f.name));

  if (q.isPending) return <div className="ct"><div className="ct-head"><Skeleton className="h-6 w-1/2" /><Skeleton className="h-4 w-1/3" /></div></div>;
  if (q.isError || !c?.ok) return (
    <div className="ct"><div className="ct-head"><h2 className="ct-subj">Commit {sha.slice(0, 8)}</h2>
      <p className="ct-note">{q.isError ? `Couldn't read it: ${q.error.message}. A bridge older than this tab answers without it; ⟳ makes it live.` : "This commit isn't in this project any more."}</p></div></div>
  );
  const proj = project.replace(/\/+$/, "").split("/").pop() || project;
  const twoPeople = c.committer && (c.committer !== c.author || Math.abs((c.cts ?? 0) - (c.ts ?? 0)) > 60);
  return (
    <div className="ct">
      <header className="ct-head">
        <div className="ct-kick"><GitCommitHorizontal size={14} aria-hidden /><span>{proj}{branch ? ` · ${branch}` : ""}</span></div>
        <h2 className="ct-subj">{c.subject}</h2>
        {c.body ? <pre className="ct-body">{c.body}</pre> : null}
        <dl className="ct-meta">
          <div><dt>Commit</dt><dd><code title={c.sha}>{c.sha?.slice(0, 12)}</code>
            <button type="button" className="ct-ib" title="Copy the full sha" aria-label="Copy the full sha" onClick={() => copy(c.sha ?? "")}><Copy size={12} /></button></dd></div>
          <div><dt>Author</dt><dd><b>{c.author}</b>{c.email ? <span className="ct-dim"> &lt;{c.email}&gt;</span> : null}
            <span className="ct-dim" title={full(c.ts)}> · {full(c.ts)} ({ago(c.ts ?? 0)})</span></dd></div>
          {twoPeople ? <div><dt>Committed</dt><dd><b>{c.committer}</b><span className="ct-dim"> · {full(c.cts)}</span></dd></div> : null}
          <div><dt>{(c.parents?.length ?? 0) > 1 ? "Parents" : "Parent"}</dt><dd>
            {c.parents?.length ? c.parents.map((p) => (
              <button key={p} type="button" className="ct-sha" title={`Open ${p.slice(0, 12)} in a tab`}
                onClick={() => openItemTab({ kind: "commit", project, branch, sha: p })}>{p.slice(0, 8)}</button>
            )) : <span className="ct-dim">none, the first commit</span>}
          </dd></div>
          {c.refs?.length ? <div><dt>Refs</dt><dd className="ct-refs">{c.refs.map((r) => {
            const k = chipKind(r);
            return <span key={r} className={`gg-chip ${k.kind}`} title={r}><k.Icon size={9} strokeWidth={2} /><span>{k.label}</span></span>;
          })}</dd></div> : null}
        </dl>
      </header>
      <div className="ct-bar">
        <b>{files.length} {files.length === 1 ? "file" : "files"}</b>
        <span className="ct-fig"><i>+{c.add ?? 0}</i><i>−{c.del ?? 0}</i></span>
        <span className="ct-grow" />
        {files.length > 6 ? <input className="ct-filter" type="search" placeholder="Filter files" aria-label="Filter files" value={filter} onChange={(e) => setFilter(e.target.value)} /> : null}
        <button type="button" className="ct-btn" disabled={!shown.length}
          onClick={() => setOpen(allOpen ? new Set([...(open ?? [])].filter((n) => !shown.some((f) => f.name === n))) : new Set([...(open ?? (files.length <= FOLD_AT ? files.map((f) => f.name) : [])), ...shown.map((f) => f.name)]))}>
          {allOpen ? "Collapse all" : "Expand all"}
        </button>
      </div>
      <div className="ct-files">
        {!files.length ? <p className="ct-note">This commit changes no files.</p> : null}
        {shown.map((f) => {
          const cut = f.name.lastIndexOf("/");
          const name = cut < 0 ? f.name : f.name.slice(cut + 1);
          const on = isOpen(f.name);
          const m = MARK[f.mark] ?? MARK.M;
          return (
            <section key={f.name} className="ct-file" data-open={on || undefined}>
              <div className="ct-fh">
                <button type="button" className="ct-fbtn" aria-expanded={on} onClick={() => toggle(f.name)} title={f.name}>
                  {on ? <ChevronDown size={13} aria-hidden /> : <ChevronRight size={13} aria-hidden />}
                  <FileIcon name={name} size={14} />
                  <span className="ct-fname">{name}</span>
                  <span className="ct-fdir" dir="rtl">{cut < 0 ? "" : f.name.slice(0, cut)}</span>
                </button>
                <span className="ct-fig"><i>+{f.add}</i><i>−{f.del}</i></span>
                <span className="ct-mark" style={{ color: m.color }} title={m.word}>{f.mark}</span>
                {f.mark !== "D" ? (
                  <button type="button" className="ct-ib" title="Open this file as it is now" aria-label={`Open ${name}`}
                    onClick={() => openItemTab({ kind: "file", project, branch, path: f.name })}><FileText size={13} /></button>
                ) : null}
              </div>
              {on ? <FileDiff project={project} branch={branch} sha={c.sha ?? sha} path={f.name} old={f.old_path} /> : null}
            </section>
          );
        })}
      </div>
    </div>
  );
}
