import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { code, reread } from "../../lib/queries";
import { AtSign, ChevronRight, Copy, Diff, Files, Folder, FolderOpen, FoldVertical, GitCompare, ListTree, RotateCw, Search, Sparkle, Waypoints } from "lucide-react";
import { api, type GitFile } from "../../api";
import { foldersAbove, mayExist } from "../../lib/lazytree";
import { useLazyTree, useWholeTree } from "./useLazyTree";
import { ContextMenu, type CtxItem } from "./ContextMenu";
import { itemDrag } from "../../lib/itemdrag";
import { askConfirm } from "../ui/Ask";
import { FileIcon } from "../../lib/fileicon";
import { ignoredMatcher } from "../../lib/gitignored";
import { Skeleton } from "../ui";
import { TabKick } from "./TabKick";
import { WritingCard } from "./WritingCard";
import { useLoadingPhase } from "../../lib/loadingPhase";
import { findFiles } from "../../lib/filefind";
import { revealItems } from "../../lib/revealfile";
import { PanelTabs, type PanelTab } from "./PanelTabs";
import { FileOutline, FileSearch } from "./FilesViews";
import { ChangesView } from "./EditorSide";
import { deleteAsk, discardAsk, opPaths, statusRows } from "../../lib/changedfiles";
import { MapTab } from "./MapTab";

/* FILES — a VS Code-ish explorer for the ACTIVE SESSION's working tree
   (project + its branch's worktree). Git-changed files carry their status
   letter and colour, and every folder above one gets a dot, so a change is
   findable without expanding the whole tree. Clicking a file hands it to the
   editor modal. Tree building is shared with the EDITOR tab. The changed-file
   list, the commit box and the graph are the GIT tab's (GitPanel).

   It is the way to a file now that the session header's ⊞ PROJECT is gone, so
   it has a find field (⌘P from anywhere, App): typing swaps the tree for the
   paths that hold the text (lib/filefind), ↑/↓ and ↵ open one, esc clears.

   What the session wrote wears a ✦ (lib/sessionedits), and a closed folder
   counts both kinds of mark inside it: ✦ edited this session, ● uncommitted.
   The file a running turn wrote last pulses. No section of its own — the
   marks live in the tree (.mystical/design-drafts/files-tab, option C).

   No expand-all, here or in the EDITOR explorer: the tree lists git-ignored
   files too, and every folder of this repo open is ~90k rows. Collapse-all
   stays, dimmed while no folder is open.

   The tree is read a level at a time (lib/lazytree, bridge git.list_dir): the
   root's, then the levels of the folders you left open, kept per project and
   branch, the outermost first. A chat switch reads a few KB instead of the
   whole path list (1.9 MB on a big repo on a paired machine). The whole list
   is read only for the find field, once you type in it.

   Under its head, the file window's side views as tabs (PanelTabs), always
   there without opening the window: EXPLORER (the tree, above), SEARCH in
   files, CHANGES (the window's own list), OUTLINE of the file you last opened
   from here, and the project MAP. The tab you were on is kept in this browser;
   ⌘P comes back to EXPLORER, where the find field is. */

type FilesView = "explorer" | "search" | "changes" | "outline" | "map";
const VIEW_KEY = "hud-files-view";
const VIEWS: FilesView[] = ["explorer", "search", "changes", "outline", "map"];
const readView = (): FilesView => {
  try { const v = localStorage.getItem(VIEW_KEY) as FilesView | null; return v && VIEWS.includes(v) ? v : "explorer"; } catch { return "explorer"; }
};
const LAST_KEY = "hud-files-last";

// ⌘P asks for the find field from anywhere, sometimes before this panel has
// mounted (the rail was on another tab): the request waits here until it has.
let findWanted = false;
const NO_FILES: GitFile[] = [];

export function requestFileFind(): void {
  findWanted = true;
  window.dispatchEvent(new Event("files:find"));
}

interface Props {
  project: string | null;
  branch?: string;
  // `changed` lets the caller land a dirty file on the GIT tab (diff) instead
  // of the editor, so its changed lines are visible.
  onOpenFile: (path: string, changed: boolean, line?: number) => void;
  // Opens it as a pane of the tab on screen: beside the pane you're in, or under it.
  onOpenSplit?: (path: string, side: "right" | "bottom") => void;
  // TEAM: send this file to a teammate (absent while there's no one to send to).
  onSendFile?: (path: string) => void;
  // The session's writes, relative to this tree (lib/sessionedits), and the one
  // its running turn wrote last.
  edited?: Set<string>;
  editing?: string | null;
  // Puts the path in the prompt box (a row's @, and its menu).
  onAddToPrompt?: (path: string) => void;
  // The opened session's turns and its checkout, for the writing card.
  turns?: Parameters<typeof WritingCard>[0]["turns"];
  cwd?: string | null;
  // The .mystical row's way to its panel, while the panel exists (the experimental switch).
  onOpenMystical?: () => void;
  /** The file on screen in the Main area (a file link pressed in the chat, a tab picked):
   *  its folders unfold and its row is marked and scrolled to. */
  shown?: string | null;
}

const ST_COLOR = (s: string) => (s === "A" || s === "?" ? "var(--ok)" : s === "D" ? "var(--err)" : "var(--warn)");

const IND = 14;   // indent per level; the guide of level i runs down its chevron
const LIVE_BG = "color-mix(in srgb, var(--ok) 9%, transparent)";
const SHOWN_BG = "color-mix(in srgb, var(--acc) 14%, transparent)";
const pulse = <span className="sessdot" data-work="true" style={{ flex: "none", width: 6, height: 6, borderRadius: "50%", background: "var(--ok)" }} />;

/* Placeholder rows while the tree loads: [indent, width%]. Shaped like a tree
   rather than a spinner, so the panel's layout is already there when the real
   rows replace it and nothing jumps. */
const SKEL: [number, number][] = [
  [0, 62], [1, 78], [1, 51], [0, 70], [1, 44], [1, 83], [0, 57], [1, 66], [1, 38], [0, 74], [1, 60], [1, 47],
];

/* How many of `paths` sit under each folder, at every level. */
function countAbove(paths: Iterable<string>): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of paths) {
    const parts = p.split("/");
    let prefix = "";
    for (let i = 0; i < parts.length - 1; i++) {
      prefix = prefix ? `${prefix}/${parts[i]}` : parts[i];
      out.set(prefix, (out.get(prefix) ?? 0) + 1);
    }
  }
  return out;
}

export function FilesPanel({ project, branch, onOpenFile, onOpenSplit, onSendFile, edited, editing, onAddToPrompt, turns, cwd, onOpenMystical, shown }: Props) {
  // The tree a level at a time (useLazyTree): the root's, then each open folder's once its
  // parent's has come back. The folders you leave open are kept per project and branch.
  const treeId = `${project}\n${branch ?? ""}`;
  const lazy = useLazyTree(project, branch);
  const { open, setOpen, levels, rows, ignored, root, ready: treeReady } = lazy;
  const [note, setNote] = useState("");
  const [ctx, setCtx] = useState<{ x: number; y: number; path: string; dir: boolean } | null>(null);
  // A long tree scrolls the top out of reach — hence the back-to-top button.
  const listRef = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const findRef = useRef<HTMLInputElement>(null);
  const [view, setViewState] = useState<FilesView>(readView);
  const setView = (v: FilesView) => { setViewState(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* private mode */ } };
  // The file OUTLINE reads: the last one opened from here, per project, kept across reloads.
  const [last, setLast] = useState<string | null>(() => {
    try { return (JSON.parse(localStorage.getItem(LAST_KEY) || "{}") as Record<string, string>)[project ?? ""] ?? null; } catch { return null; }
  });
  useEffect(() => {
    try { setLast((JSON.parse(localStorage.getItem(LAST_KEY) || "{}") as Record<string, string>)[project ?? ""] ?? null); } catch { setLast(null); }
  }, [project]);
  const openFile = (path: string, isChanged: boolean, line?: number) => {
    setLast(path);
    try {
      const all = JSON.parse(localStorage.getItem(LAST_KEY) || "{}") as Record<string, string>;
      localStorage.setItem(LAST_KEY, JSON.stringify({ ...all, [project ?? ""]: path }));
    } catch { /* private mode */ }
    onOpenFile(path, isChanged, line);
  };

  useEffect(() => {
    const focus = () => { findWanted = false; setViewState("explorer"); requestAnimationFrame(() => { findRef.current?.focus(); findRef.current?.select(); }); };
    if (findWanted) focus();
    window.addEventListener("files:find", focus);
    return () => window.removeEventListener("files:find", focus);
  }, []);

  // Every level read again (the route's every key: the find list's whole tree too).
  const loadTree = () => reread([code.treeLevel.route]);
  // The file on screen: its folders open, once per file shown (closing one again is yours).
  // Set while rendering, so the reads of its folders start in this pass.
  const [unfoldedFor, setUnfoldedFor] = useState("");
  const shownId = shown && project ? `${treeId}\n${shown}` : "";
  if (shownId && unfoldedFor !== shownId) {
    setUnfoldedFor(shownId);
    const above = foldersAbove(shown!);
    if (above.some((d) => !open.has(d))) setOpen((o) => new Set([...o, ...above]));
  }

  // Working-tree status, the GIT tab's read too (lib/queries), on the same cadence as the git badges.
  const gitKey = code.git({ project: project ?? "", branch: branch || undefined });
  const gitQ = useQuery({ ...gitKey, enabled: !!project });
  const files: GitFile[] = (project && !gitQ.isError && gitQ.data?.files) || NO_FILES;
  const loadGit = () => reread(gitKey.queryKey);

  const changed = useMemo(
    () => new Map(files.map((f) => [f.path, f.status])), [files]);

  const isIgnored = useMemo(() => ignoredMatcher(ignored), [ignored]);
  const finding = q.trim() !== "";
  // Finding looks through every path, so the whole tree is read then, and only then.
  const { paths, pending: listing } = useWholeTree(lazy, finding);
  const found = useMemo(() => findFiles(paths, q, 60, isIgnored), [paths, q, isIgnored]);
  // The picked match stays in view while ↑/↓ walk past the list's edge.
  useEffect(() => { listRef.current?.querySelector("[data-sel]")?.scrollIntoView({ block: "nearest" }); }, [sel]);
  // The shown file's row, scrolled to once it is there: its folders' levels may land a beat apart.
  const scrolledFor = useRef("");
  useEffect(() => {
    if (!shownId || scrolledFor.current === shownId || !rows.some((r) => !r.dir && r.path === shown)) return;
    scrolledFor.current = shownId;
    const t = requestAnimationFrame(() => listRef.current?.querySelector("[data-shown]")?.scrollIntoView({ block: "nearest" }));
    return () => cancelAnimationFrame(t);
  }, [shownId, shown, rows]);
  const logical = useMemo(() => statusRows(files), [files]);   // a moved file once, where it is now
  const changedDirs = useMemo(() => countAbove(new Set(logical.map((r) => r.path))), [logical]);
  // Marks only for files the tree may still have: an edit of a since-deleted file has no row.
  const mine = useMemo(() => new Set([...(edited ?? [])].filter((p) => mayExist(levels, p))), [edited, levels]);
  const mineDirs = useMemo(() => countAbove(mine), [mine]);
  const live = editing && mine.has(editing) ? editing : null;
  const liveDirs = useMemo(() => countAbove(live ? [live] : []), [live]);
  const allCollapsed = open.size === 0;

  const toggleDir = (p: string) =>
    setOpen((o) => { const n = new Set(o); if (n.has(p)) n.delete(p); else n.add(p); return n; });

  // Expand only what's needed to show every changed and every edited file.
  const revealChanges = () =>
    setOpen((o) => new Set([...o, ...changedDirs.keys(), ...mineDirs.keys()]));

  async function gitOp(op: "stage" | "unstage" | "discard", paths: string[]) {
    if (!project || !paths.length) return;
    try {
      const r = await api.gitOp(project, op, paths, branch || undefined);
      setNote(r.ok ? "" : r.output || `${op} failed.`);
    } catch (e) { setNote((e as Error).message); }
    void loadGit();
  }

  async function del(path: string) {
    if (!project) return;
    try {
      const r = await api.fileOp(project, "delete", path, undefined, branch || undefined);
      setNote(r.ok ? "" : r.error || "Delete failed.");
    } catch (e) { setNote((e as Error).message); }
    void loadGit();
  }

  const copyPath = (p: string) => {
    try { void navigator.clipboard?.writeText(p); setNote(`Copied ${p}`); } catch { /* ignore */ }
  };

  /* Row menu. A changed file can be staged or discarded from here; the GIT
     tab is where the index is worked in full. */
  function ctxItems(t: NonNullable<typeof ctx>): CtxItem[] {
    const reveal = revealItems(root && `${root}/${t.path}`);
    if (t.dir) return [{ icon: "⧉", label: "Copy Path", onClick: () => copyPath(t.path) }, ...reveal];
    const st = changed.get(t.path);
    // Half a move must not be staged or discarded alone (lib/gitmoves).
    // The old path has a row here too: staging it takes the pair, discarding it only brings it back.
    const rows = statusRows(files, "unstaged");
    const row = rows.find((r) => r.path === t.path), pair = row ?? rows.find((r) => r.old === t.path);
    const paths = (op: "stage" | "discard") => { const r = op === "stage" ? pair : row; return r ? opPaths([r], op) : [t.path]; };
    const items: CtxItem[] = [
      { icon: "▤", label: "Open File", onClick: () => onOpenFile(t.path, false) },
    ];
    if (onOpenSplit) {
      items.push({ icon: "◨", label: "Open to the Side", hint: "split right", onClick: () => onOpenSplit(t.path, "right") });
      items.push({ icon: "⬓", label: "Open Below", hint: "split down", onClick: () => onOpenSplit(t.path, "bottom") });
    }
    if (st) items.push({ icon: "◫", label: "Open Changes", hint: "diff", onClick: () => onOpenFile(t.path, true) });
    if (onAddToPrompt) items.push({ icon: "@", label: "Add to Prompt", onClick: () => onAddToPrompt(t.path) });
    if (st) {
      items.push({ divider: true });
      items.push({ icon: "+", label: "Stage Changes", onClick: () => void gitOp("stage", paths("stage")) });
      items.push({
        icon: "↺", label: row?.old ? "Undo Move" : "Discard Changes", danger: true,
        hint: row?.old ? "the original comes back, this copy goes" : st === "?" ? "never committed — this deletes it" : undefined,
        onClick: () => {
          const { text, ok } = discardAsk(row ?? { key: "", path: t.path, mark: st, add: 0, del: 0 });
          void askConfirm(text, { ok, danger: true }).then((yes) => { if (yes) void gitOp("discard", paths("discard")); });
        },
      });
    }
    items.push({ divider: true });
    // TEAM (bridge/team.py): never a .env file, which the bridge refuses anyway.
    if (onSendFile && !/^\.env/i.test(t.path.split("/").pop() ?? ""))
      items.push({ icon: "➤", label: "Send to teammate…", hint: "through Rivendell", onClick: () => onSendFile(t.path) });
    items.push({ icon: "⧉", label: "Copy Path", onClick: () => copyPath(t.path) }, ...reveal);
    items.push({
      icon: "✕", label: "Delete File", danger: true,
      onClick: () => void askConfirm(deleteAsk(t.path, logical.find((r) => r.path === t.path)?.old), { ok: "Delete", danger: true })
        .then((yes) => { if (yes) void del(t.path); }),
    });
    return items;
  }

  // useLoadingPhase keeps a fast answer (a cached tree) from strobing the
  // placeholder on and off inside one frame budget.
  const skel = useLoadingPhase(!treeReady);

  const tools: { k: string; g: React.ReactNode; t: string; on: () => void; off?: boolean }[] = [
    { k: "chg", g: <Diff size={13} />, t: "open the folders with changes", on: revealChanges },
    { k: "col", g: <FoldVertical size={13} />, t: "collapse all", off: allCollapsed, on: () => setOpen(() => new Set()) },
    { k: "ref", g: <RotateCw size={13} />, t: "refresh", on: () => void loadTree() },
  ];

  /* A file row's right end: its marks, which a hover trades for its actions
     (.trow-act, index.css — CSS, so a hover re-renders nothing). */
  const fileEnd = (path: string, st: string | undefined) => (
    <>
      <span className="trow-mark" style={{ flex: "none", display: "flex", alignItems: "center", gap: 6 }}>
        {path === live ? <>{pulse}<span style={{ fontSize: "var(--t95)", color: "var(--ok)" }}>editing</span></>
          : mine.has(path) && <span title="edited this session" style={{ display: "flex", color: "var(--acc)" }}><Sparkle size={10} strokeWidth={2} /></span>}
        {st && <span style={{ fontSize: "var(--t95)", fontWeight: 700, color: ST_COLOR(st) }}>{st}</span>}
      </span>
      <span className="trow-act">
        {onAddToPrompt && (
          <span role="button" title="Add to prompt" onClick={(e) => { e.stopPropagation(); onAddToPrompt(path); }}><AtSign size={13} strokeWidth={2} /></span>
        )}
        <span role="button" title="Copy path" onClick={(e) => { e.stopPropagation(); copyPath(path); }}><Copy size={12} strokeWidth={2} /></span>
      </span>
    </>
  );

  function onFindKey(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") {
      e.stopPropagation();   // App's Escape would close whatever sits on top
      if (q) setQ(""); else e.currentTarget.blur();
    } else if (e.key === "ArrowDown") { e.preventDefault(); setSel((i) => Math.min(i + 1, found.hits.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setSel((i) => Math.max(i - 1, 0)); }
    else if (e.key === "Enter") {
      const h = found.hits[sel];
      if (h) openFile(h.path, changed.has(h.path));
    }
  }

  const qlen = q.trim().length;
  const results = (
    <div className="swapin">
      <div style={{ display: "flex", gap: 8, padding: "2px 9px 6px", fontSize: "var(--t9)", letterSpacing: ".4px", color: "var(--txd)" }}>
        <span>{listing ? "Reading the file list…" : found.total ? `${found.total} file${found.total === 1 ? "" : "s"}` : "No file matches."}</span>
        <span style={{ flex: 1 }} />
        {found.total > 0 && <span>↵ open · esc clear</span>}
      </div>
      {found.hits.map((h, i) => {
        const st = changed.get(h.path);
        return (
          <button key={h.path} className="trow" data-sel={i === sel ? "" : undefined}
            onPointerDown={(e) => { if (project) itemDrag(e, { kind: "file", project, branch: branch || undefined, path: h.path }, h.name); }}
            onClick={() => openFile(h.path, !!st)} onMouseMove={() => { if (i !== sel) setSel(i); }}
            onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setCtx({ x: e.clientX, y: e.clientY, path: h.path, dir: false }); }}
            title={isIgnored(h.path) ? `${h.path} — git-ignored` : h.path}
            style={{ width: "100%", appearance: "none", border: 0, cursor: "pointer", opacity: isIgnored(h.path) ? 0.5 : 1, display: "flex", alignItems: "center", gap: 6, textAlign: "left", fontFamily: "'JetBrains Mono',monospace", fontSize: "var(--t12)", height: 24, padding: "0 9px",
              background: i === sel ? "color-mix(in srgb, var(--acc) 14%, transparent)" : undefined }}>
            <FileIcon name={h.name} size={15} />
            <span style={{ color: st ? ST_COLOR(st) : "var(--txm)", flex: "none", maxWidth: "62%", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {h.at < 0 ? h.name : (
                <>{h.name.slice(0, h.at)}<b style={{ color: "var(--txb)", fontWeight: 700, textDecoration: "underline", textDecorationColor: "color-mix(in srgb, var(--acc) 70%, transparent)", textUnderlineOffset: 3 }}>{h.name.slice(h.at, h.at + qlen)}</b>{h.name.slice(h.at + qlen)}</>
              )}
            </span>
            <span style={{ flex: 1, minWidth: 0, textAlign: "right", color: "var(--txd)", fontSize: "var(--t95)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{h.dir}</span>
            {fileEnd(h.path, st)}
          </button>
        );
      })}
      {found.total > found.hits.length && (
        <div style={{ padding: "8px 9px", fontSize: "var(--t95)", color: "var(--txd)" }}>{found.total - found.hits.length} more: keep typing</div>
      )}
    </div>
  );

  return (
    <div className="panel gp" style={{ border: "1px solid color-mix(in srgb, var(--acc) 16%, transparent)", background: "color-mix(in srgb, var(--panel) 86%, transparent)", display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
      <TabKick name="FILES"
        chip={branch ? <span className="gp-branch" title={branch}><i>⎇</i><span>{branch}</span></span> : undefined}
        tools={view !== "explorer" ? undefined : tools.map((t) => (
          <button key={t.k} className="gp-ib" onClick={t.on} disabled={t.off} title={t.t} aria-label={t.t}>{t.g}</button>
        ))} />
      {project && (
        <PanelTabs<FilesView> label="Files views" value={view} onPick={setView} tabs={[
          { id: "explorer", label: "Explorer", icon: <Files size={13} strokeWidth={1.8} /> },
          { id: "search", label: "Search", icon: <Search size={13} strokeWidth={1.8} />, title: "Search in files" },
          { id: "changes", label: "Changes", icon: <GitCompare size={13} strokeWidth={1.8} />, count: logical.length },
          { id: "outline", label: "Outline", icon: <ListTree size={13} strokeWidth={1.8} />, title: last ? `Outline of ${last}` : "Outline" },
          { id: "map", label: "Map", icon: <Waypoints size={13} strokeWidth={1.8} />, title: "Project map" },
        ] satisfies PanelTab<FilesView>[]} />
      )}
      {project && view === "search" && <div className="ptab-body"><FileSearch project={project} branch={branch} onOpen={(p, line) => openFile(p, false, line)} /></div>}
      {project && view === "changes" && (
        <div className="ptab-body fv-col">
          <ChangesView list={`changes|${project}|${branch ?? ""}`} branch={branch ?? ""} files={files} loading={gitQ.isPending} edited={edited} open={last}
            onOpen={(p) => openFile(p, true)} chunk={null} onPrev={() => {}} onNext={() => {}} />
        </div>
      )}
      {project && view === "outline" && (
        <div className="ptab-body fv-col">
          <FileOutline project={project} branch={branch} file={last ?? editing ?? null} onJump={(line) => { const f = last ?? editing; if (f) openFile(f, changed.has(f), line); }} />
        </div>
      )}
      {project && view === "map" && <div className="ptab-body fv-map"><MapTab project={project} /></div>}

      {(!project || view === "explorer") && <div className="ptab-body">
      {project && turns && <WritingCard turns={turns} root={cwd} onOpen={(p, line) => openFile(p, false, line)} />}

      {project && (
        // The sidebar's search, so every theme family draws it the same way.
        <div className="sess-search" style={{ display: "flex", alignItems: "center", gap: 10, height: 34, margin: "6px 12px 2px", flex: "none",
                      borderBottom: "1px solid color-mix(in srgb, var(--acc) 9%, transparent)" }}>
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" style={{ flex: "none" }} aria-hidden="true">
            <circle cx="5" cy="5" r="3.6" stroke="var(--txl)" strokeWidth="1.3" />
            <line x1="7.8" y1="7.8" x2="11" y2="11" stroke="var(--txl)" strokeWidth="1.3" strokeLinecap="round" />
          </svg>
          <input ref={findRef} value={q} placeholder="Find a file" aria-label="find a file" spellCheck={false}
            onChange={(e) => { setQ(e.target.value); setSel(0); }} onKeyDown={onFindKey}
            style={{ flex: 1, minWidth: 0, height: "100%", border: 0, outline: "none", background: "transparent", fontFamily: "'JetBrains Mono',monospace", fontSize: "var(--t105)", color: "var(--txb)" }} />
          <span title="⌘P / Ctrl+P jumps here from anywhere" style={{ flex: "none", fontSize: "var(--t9)", color: "var(--txl)" }}>⌘P</span>
        </div>
      )}

      {/* The panel fills the rail; only this list scrolls — the tab is marked
          ownScroll so the rail wrapper doesn't add a second scrollbar. */}
      <div ref={listRef} onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 40)}
        className="mscroll" style={{ padding: "6px 4px 9px", flex: 1, minHeight: 0 }}>
        {note && (
          <div onClick={() => setNote("")} title="dismiss"
            style={{ cursor: "pointer", margin: "0 8px 6px", fontFamily: "'JetBrains Mono',monospace", fontSize: "var(--t95)", color: "var(--txl)", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{note}</div>
        )}
        {!project && <div style={{ fontSize: "var(--t105)", color: "var(--txl)", padding: "8px 9px" }}>No session selected.</div>}
        {project && !finding && !rows.length && (
          skel ? (
            <div className="swapin" style={{ padding: "4px 7px" }} aria-label="Reading the working tree" aria-busy>
              {SKEL.map(([d, w], i) => (
                <Skeleton key={i} className="h-[13px] rounded-none"
                  style={{
                    marginLeft: 9 + d * IND,
                    width: `${w}%`, marginBottom: 11,   // 13 + 11: a row's 24px
                    background: "color-mix(in srgb, var(--acc) 13%, transparent)",
                  }} />
              ))}
            </div>
          ) : treeReady ? (
            <div className="swapin" style={{ fontSize: "var(--t105)", color: "var(--txl)", padding: "8px 9px" }}>
              No files — not a git repo?
            </div>
          ) : null
        )}
        {/* vskip-row: a repo tree is thousands of rows once expanded — off-screen
            ones skip layout and paint (see index.css). */}
        {finding ? results : (
        <div className="vskip-row swapin">
        {rows.map((r) => {
          const st = r.dir ? undefined : changed.get(r.path);
          if (r.loading) return (
            <div key={r.key} aria-busy aria-label={`Reading ${r.path}`} style={{ height: 24, display: "flex", alignItems: "center", paddingLeft: 7 + r.depth * IND + 18 }}>
              <Skeleton className="h-[11px] rounded-none" style={{ width: "40%", background: "color-mix(in srgb, var(--acc) 13%, transparent)" }} />
            </div>
          );
          const isOpen = r.dir && open.has(r.path);
          const nMine = r.dir && !isOpen ? mineDirs.get(r.path) : undefined;
          const nChg = r.dir ? changedDirs.get(r.path) : undefined;
          const row = (
            <button key={r.key} className="trow" onClick={() => (r.dir ? toggleDir(r.path) : openFile(r.path, !!st))}
              // A file dragged into the Main area opens as a pane of the tab there (lib/itemdrag).
              onPointerDown={r.dir || !project ? undefined : (e) => itemDrag(e, { kind: "file", project, branch: branch || undefined, path: r.path }, r.name)}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();   // the dashboard's own right-click menu listens on window
                setCtx({ x: e.clientX, y: e.clientY, path: r.path, dir: r.dir });
              }}
              title={isIgnored(r.path) ? `${r.path} — git-ignored` : r.path}
              data-shown={!r.dir && r.path === shown ? "" : undefined}
              aria-current={!r.dir && r.path === shown ? "true" : undefined}
              style={{ position: "relative", width: "100%", appearance: "none", border: 0, cursor: "pointer", opacity: isIgnored(r.path) ? 0.5 : 1, display: "flex", alignItems: "center", gap: 6, textAlign: "left", fontFamily: "'JetBrains Mono',monospace", fontSize: "var(--t12)", height: 24, padding: "0 8px 0 0", paddingLeft: 7 + r.depth * IND,
                background: r.path === live ? LIVE_BG : !r.dir && r.path === shown ? SHOWN_BG : undefined,
                boxShadow: !r.dir && r.path === shown ? "inset 2px 0 0 var(--acc)" : undefined }}>
              {Array.from({ length: r.depth }, (_, i) => (
                <span key={i} aria-hidden style={{ position: "absolute", left: 12 + i * IND, top: 0, bottom: 0, width: 1, background: "color-mix(in srgb, var(--txl) 18%, transparent)" }} />
              ))}
              {r.dir ? (
                <>
                  <ChevronRight size={12} strokeWidth={2.4} style={{ flex: "none", color: "var(--txl)", transform: isOpen ? "rotate(90deg)" : undefined }} />
                  {isOpen ? <FolderOpen size={15} strokeWidth={1.8} style={{ flex: "none", color: "var(--txm)" }} />
                    : <Folder size={15} strokeWidth={1.8} style={{ flex: "none", color: "var(--txd)" }} />}
                  <span style={{ color: "var(--txh)", fontWeight: 600, flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{r.name}</span>
                  {/* An open folder's files carry their own marks; a closed one counts them. */}
                  {isOpen ? (nChg ? <span style={{ flex: "none", width: 5, height: 5, borderRadius: "50%", background: "var(--warn)", opacity: 0.7 }} /> : null) : (
                    <>
                      {liveDirs.has(r.path) && pulse}
                      {!!nMine && (
                        <span title={`${nMine} edited this session`} style={{ flex: "none", display: "flex", alignItems: "center", gap: 3, fontSize: "var(--t9)", color: "var(--acc)" }}>
                          <Sparkle size={10} strokeWidth={2} />{nMine}
                        </span>
                      )}
                      {!!nChg && (
                        <span title={`${nChg} with uncommitted changes`} style={{ flex: "none", display: "flex", alignItems: "center", gap: 4, fontSize: "var(--t9)", color: "var(--warn)" }}>
                          <span style={{ width: 5, height: 5, borderRadius: "50%", background: "var(--warn)" }} />{nChg}
                        </span>
                      )}
                    </>
                  )}
                </>
              ) : (
                <>
                  <span style={{ width: 12, flex: "none" }} />
                  <FileIcon name={r.name} size={15} />
                  <span style={{ color: st ? ST_COLOR(st) : "var(--txm)", flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{r.name}</span>
                  {fileEnd(r.path, st)}
                </>
              )}
            </button>
          );
          // A sibling of the row, not inside it: a button can't hold a button.
          return r.dir && r.path === ".mystical" && onOpenMystical ? (
            <div key={r.key} className="my-filerow">
              {row}
              <button type="button" className="my-open" title="See .mystical by kind: sizes, previews, what's safe to clear" onClick={onOpenMystical}>PANEL</button>
            </div>
          ) : row;
        })}
        </div>
        )}
      </div>

      {scrolled && view === "explorer" && (
        <button onClick={() => listRef.current?.scrollTo({ top: 0, behavior: "smooth" })}
          title="back to top" aria-label="back to top"
          style={{ position: "absolute", right: 14, bottom: 12, zIndex: 4, appearance: "none", cursor: "pointer", border: "1px solid color-mix(in srgb, var(--acc) 30%, transparent)", background: "color-mix(in srgb, var(--panel2) 94%, transparent)", color: "var(--txm)", fontFamily: "inherit", fontSize: "var(--t95)", letterSpacing: 1.2, padding: "4px 9px" }}>↑ TOP</button>
      )}

      </div>}

      {ctx && (
        <ContextMenu ctx={{ x: ctx.x, y: ctx.y, type: ctx.dir ? "folder" : "file", id: ctx.path, label: ctx.path }}
          items={ctxItems(ctx)} onClose={() => setCtx(null)} />
      )}
    </div>
  );
}
