/* FILES' other tabs, beside the tree: the file window's side views (EditorTab's
 * activity bar) made to stand in the rail, so they are there without opening
 * the window. SEARCH greps the worktree as the window's does, over the scope its
 * chips pick (hidden files, gitignored ones, dependency folders: bridge/git.py grep); OUTLINE reads a
 * file's definitions off its own parser (lib/symbols), the window's OutlineView
 * drawing them. Changes and Map are the window's own components, used as they
 * are (FilesPanel mounts them).
 *
 * The outline is of the file you last opened from FILES (or the one the
 * session is writing, before you have): the rail has no editor of its own, so
 * it parses a copy of the file in a throwaway EditorState, once per read. */
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { EditorState } from "@codemirror/state";
import type { GrepHit } from "../../api";
import { code, queryClient } from "../../lib/queries";
import { langFor } from "../../lib/langfor";
import { symbolsIn, type Symbol } from "../../lib/symbols";
import { FileIcon } from "../../lib/fileicon";
import { OutlineView } from "./EditorSide";

const MONO = "'JetBrains Mono',monospace";

/** What SEARCH takes in besides the worktree's own files, kept for next time. Off by default: gitignored, dependencies. */
type Scope = { hidden: boolean; ignored: boolean; deps: boolean };
const SCOPE_KEY = "hud-files-search-scope";
const SCOPE_CHIPS: { key: keyof Scope; label: string; hint: string }[] = [
  { key: "hidden", label: "Hidden", hint: "dot-files and dot-folders (.github, .env.example)" },
  { key: "ignored", label: "Gitignored", hint: "files .gitignore leaves out (build output, local config)" },
  { key: "deps", label: "Dependencies", hint: "node_modules, vendor, .venv and the like" },
];
function readScope(): Scope {
  try { return { hidden: true, ignored: false, deps: false, ...JSON.parse(localStorage.getItem(SCOPE_KEY) || "{}") }; }
  catch { return { hidden: true, ignored: false, deps: false }; }
}
const flag = (b: boolean) => (b ? "1" : "0") as "1" | "0";

export function FileSearch({ project, branch, onOpen }: {
  project: string; branch?: string; onOpen: (path: string, line: number) => void;
}) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<GrepHit[]>([]);
  const [busy, setBusy] = useState(false);
  const [scope, setScopeState] = useState<Scope>(readScope);
  const toggle = (k: keyof Scope) => setScopeState((s) => {
    const next = { ...s, [k]: !s[k] };
    try { localStorage.setItem(SCOPE_KEY, JSON.stringify(next)); } catch { /* private mode */ }
    return next;
  });
  // `git grep` on the bridge, debounced so typing isn't a search per keystroke.
  useEffect(() => {
    const t = q.trim();
    if (t.length < 2) { setHits([]); setBusy(false); return; }
    let live = true;
    setBusy(true);
    const id = setTimeout(() => {
      void queryClient.fetchQuery({ ...code.grep({ project, branch: branch || undefined, q: t, hidden: flag(scope.hidden), ignored: flag(scope.ignored), deps: flag(scope.deps) }), staleTime: 0 })
        .then((r) => { if (live) setHits(r.hits); })
        .catch(() => { if (live) setHits([]); })
        .finally(() => { if (live) setBusy(false); });
    }, 220);
    return () => { live = false; clearTimeout(id); };
  }, [q, project, branch, scope]);
  const groups = useMemo(() => {
    const m = new Map<string, GrepHit[]>();
    for (const h of hits) { const l = m.get(h.path); if (l) l.push(h); else m.set(h.path, [h]); }
    return [...m];
  }, [hits]);
  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
      <div className="sess-search fv-find">
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" style={{ flex: "none" }} aria-hidden="true">
          <circle cx="5" cy="5" r="3.6" stroke="var(--txl)" strokeWidth="1.3" />
          <line x1="7.8" y1="7.8" x2="11" y2="11" stroke="var(--txl)" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
        <input autoFocus value={q} placeholder="Search in files" aria-label="search in files" spellCheck={false}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); if (q) setQ(""); else e.currentTarget.blur(); } }} />
        <span className="fv-count">{busy ? "…" : hits.length ? `${hits.length} in ${groups.length}` : ""}</span>
      </div>
      <div className="fv-scope" role="group" aria-label="Search also in">
        <span className="fv-scope-l">Include</span>
        {SCOPE_CHIPS.map((c) => (
          <button key={c.key} type="button" className="fv-scope-c" aria-pressed={scope[c.key]} title={`${scope[c.key] ? "Searching" : "Not searching"} ${c.hint}`}
            onClick={() => toggle(c.key)}>{c.label}</button>
        ))}
      </div>
      <div className="mscroll" style={{ flex: 1, minHeight: 0, padding: "4px 4px 9px" }}>
        {groups.length === 0 && (
          <div className="fv-empty">{q.trim().length < 2 ? "Type at least 2 characters to search every file in this worktree." : busy ? "Searching…" : "No results."}</div>
        )}
        <div className="vskip-row">
          {groups.map(([path, list]) => (
            <div key={path}>
              <div title={path} className="fv-hitfile">
                <FileIcon name={path} size={14} />
                <span className="n">{path.split("/").pop()}</span>
                <span className="d">{path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : ""}</span>
                <span className="c">{list.length}</span>
              </div>
              {list.map((h) => (
                <button key={`${h.line}:${h.text}`} className="trow fv-hit" onClick={() => onOpen(h.path, h.line)} title={`${h.path}:${h.line}`}>
                  <span className="l">{h.line}</span>
                  <span className="t">{h.text.trim()}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function FileOutline({ project, branch, file, onJump }: {
  project: string; branch?: string; file: string | null; onJump: (line: number) => void;
}) {
  const q = useQuery({ ...code.file({ project, branch: branch || undefined, path: file ?? "" }), enabled: !!file });
  const text = q.data?.ok && !q.data.binary ? q.data.content ?? null : null;
  const [symbols, setSymbols] = useState<Symbol[]>([]);
  useEffect(() => {
    setSymbols([]);
    if (!file || text == null) return;
    let live = true;
    void langFor(file)?.load().then((sup) => {
      if (!live) return;
      setSymbols(symbolsIn(EditorState.create({ doc: text, extensions: [sup] }), 1500));
    }, () => { /* the language chunk didn't load: no outline */ });
    return () => { live = false; };
  }, [file, text]);
  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0, fontFamily: MONO }}>
      <OutlineView file={file} symbols={symbols} onJump={onJump} />
      {file && q.isPending && <div className="fv-empty">Reading {file.split("/").pop()}…</div>}
      {file && !q.isPending && text != null && !langFor(file) && <div className="fv-empty">No outline for this kind of file.</div>}
    </div>
  );
}
