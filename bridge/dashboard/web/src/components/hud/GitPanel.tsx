import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ArrowDown, ArrowUp, ArrowUpDown, Check, ChevronDown, ChevronRight, Cloud, Ellipsis, ExternalLink, FileDiff, GitBranch, GitMerge,
  GitPullRequest, Laptop, LoaderCircle, Minus, Plus, RefreshCw, RotateCcw, Send, Sparkles, SquareArrowOutUpRight, SquarePen, TriangleAlert, Undo2, X,
} from "lucide-react";
import { api, type GitStatus, type LedgerCommit } from "../../api";
import { code, queryClient, reread } from "../../lib/queries";
import { CommitGraph } from "../CommitGraph";
import { ContextMenu, type CtxItem } from "./ContextMenu";
import { askConfirm } from "../ui/Ask";
import { FileIcon } from "../../lib/fileicon";
import { Skeleton } from "../ui";
import { useLoadingPhase } from "../../lib/loadingPhase";
import { draftKey, patchDraft, useDraft, watched } from "../../lib/commitdraft";
import { useAiFeatures } from "../../lib/ai";
import { useStickyFlag } from "../../lib/prefs";
import { notify } from "./Notifications";
import { syncOf } from "../../lib/gitsync";
import { gitCard, type Stop } from "../../lib/gitcard";
import { divergedDraft, pushFailedDraft } from "../../lib/pushfailed";
import { ago } from "../../lib/surfaces";
import { TaskLine } from "./TaskChip";
import { TabKick } from "./TabKick";
import { commentsMessage, failureMessage, stateLine } from "../../lib/prchip";
import { diffColor } from "../../lib/resultfields";
import { compareRows, deleteAsk, discardAsk, fileCount, opPaths, statusRows, treeItems, type ChangeRow, type Folder } from "../../lib/changedfiles";
import { useFilesView, useShut } from "../../lib/filesview";
import { ChangedFiles, FileRow, FolderRow, MovedCount, ViewToggle } from "./ChangedFiles";
import { openItemTab } from "../../lib/itemtabs";
import { itemDrag } from "../../lib/itemdrag";

/* GIT — the right rail's one git tab, and the dashboard's only git status: a
   kicker (branch, how fresh, ⟳ fetch), then the STATUS CARD (/design-first
   git-calm, A · PIPE, 2026-11-19): a headline that says the situation, three
   stops (local, committed, origin) with what sits at each, and the one move,
   amber when it needs you (lib/gitcard.ts decides which). The commit message
   sits in the card beside Commit, drafted up front from the diff; Commit and
   Push stay two presses (the user's pick). Under the card, plain lists: CHANGES
   (rows with hover actions and a menu; List or Tree, hud/ChangedFiles), COMING IN, TO PUSH, the PULL REQUEST
   with its checks, and what's in it; then a footer with the base (a menu: the
   branch this one is compared with, BRANCHES' Target) and the graph's link. A
   commit opens in place to its files; the newest unpushed one can be undone.
   It replaces the LEDGER's line and NEXT STEP's glowing card (11-11, 11-12):
   the user wanted the situation at a glance, with less to look at.
   The working tree comes from App's per-worktree status poll (sessionGit), so
   the rail badge and the list read the same answer; an op here bumps that poll
   (onGitChanged) instead of running a second one. The commit box lives outside
   this component (lib/commitdraft.ts): the rail rebuilds the panel on every
   tab/session switch, and a GENERATE in flight outlives that. Styles under
   GIT LEDGER and GIT STATUS CARD in index.css.
   REVIEW (was the COUNCIL tab, spec right-rail-rework) sits right under TO
   PUSH: App hands it in whole (`review`, hud/ReviewSection), with the one line
   the card says when its findings block the push (`reviewWarn`). */

interface Props {
  onInspect?: () => void;
  project: string | null;
  branch?: string;
  // App's status poll for this worktree; null until its first answer.
  git: GitStatus | null;
  // App's auto-fetch of this tree (lib/gitsync needsFetch): busy while it runs,
  // and git's words from a failed one until a fetch after `at` lands.
  autoFetch?: { at: number; busy: boolean; error?: string } | null;
  // Re-read the status now — after a commit, a stage, a push.
  onGitChanged: () => void;
  // `changed` lands a dirty file in the editor's diff view, not the file.
  onOpenFile: (path: string, changed: boolean) => void;
  // Bring this panel back — its session, this tab. What a "commit message
  // ready" notification does when clicked, since by then the panel that asked
  // for the message is gone.
  onReveal?: () => void;
  // HANDLE IN A NEW SESSION: a session on the tree that needs it, the draft
  // (git's refusal, or a diverged branch) unsent. The project is named here,
  // not read at click time: this panel outlives a switch to another session.
  onHandOff?: (project: string, branch: string | null | undefined, draft: string) => void;
  // To this session's chat: the task line's "link one".
  onSend?: (text: string) => void;
  // GIT ▸ Review (hud/ReviewSection), drawn under TO PUSH.
  review?: ReactNode;
  // The card's warning when the review's findings block the push (lib/council blockLine); "" for none.
  reviewWarn?: string;
}

type OpKind = "push" | "publish" | "pull" | "fetch" | "merge";
// The hero's sync op, in flight or just over: done shows a few seconds,
// failed stays with git's own words until dismissed or retried. `push`: a
// failed merge was Merge & push, which its hand-off draft keeps.
type Op = { kind: OpKind; n: number; phase: "busy" }
  | { kind: OpKind; n: number; phase: "done"; text: string }
  | { kind: OpKind; n: number; phase: "failed"; output: string; project: string; branch?: string; push?: boolean };
const FAILED: Record<OpKind, string> = { push: "Push refused", publish: "Publish refused", pull: "Pull failed", fetch: "Fetch failed", merge: "Merge failed" };

const ROWS = 3;      // a list's commits before "N more"
const IN_ROWS = 3;   // origin's incoming stays short: the buttons are the point
// "Local", not "This Mac": the bridge runs on Linux and Windows too, and the card is read from a
// phone. One word, as "This computer" wrapped to two lines at a big font and knocked the stops out of line.
const STOPS = ["Local", "Committed", "Origin"];
const STOP_IC: Record<Stop["icon"], typeof Check> = { laptop: Laptop, check: Check, up: ArrowUp, down: ArrowDown, cloud: Cloud, pr: GitPullRequest };
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const MOD = /Mac|iP/.test(navigator.platform) ? "⌘" : "Ctrl+";
// The file set each tree's message was last drafted for, and the draft itself,
// so a rebuild doesn't draft again and the box can say a draft is untouched.
const DRAFTED = new Map<string, string>();
const AUTO = new Map<string, string>();

/* A switch to another worktree rebuilds this panel (RightPanel's scope), so
   the parts that would jump keep their last size out here, by name: the new
   panel glides from the old one's size to its own instead of snapping, and
   while its tree's first status is on the way it holds that size, so a first
   visit moves once, when the answer lands, not out and back in. */
const SIZES = new Map<string, number>();
function useGlide<T extends HTMLElement>(name: string, axis: "height" | "width", hold: boolean, deps: unknown[]) {
  const ref = useRef<T>(null);
  // Every size the part takes, a glide's frames included, so the next glide
  // starts from what is on screen.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => { if (el.isConnected) SIZES.set(name, el.getBoundingClientRect()[axis]); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [name, axis]);
  const ran = useRef(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Only a panel that replaced another one (RightPanel's data-swap) starts
    // from the last one's size; opened from the rail, it slides in as it is.
    const carry = ran.current || !!el.closest("[data-swap]");
    ran.current = true;
    const running = el.getAnimations();
    const from = running.length ? el.getBoundingClientRect()[axis] : carry ? SIZES.get(name) : undefined;
    for (const a of running) a.cancel();
    el.style[axis] = hold && from !== undefined ? `${from}px` : "";
    el.style.overflow = hold ? "hidden" : "";
    if (hold || from === undefined) return;
    const to = el.getBoundingClientRect()[axis];
    if (Math.abs(to - from) < 1 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    el.style.overflow = "hidden";
    const a = el.animate([{ [axis]: `${from}px` }, { [axis]: `${to}px` }], { duration: 280, easing: "cubic-bezier(.2,.8,.2,1)" });
    a.onfinish = () => { el.style.overflow = ""; };
    // A switch commits a whole transcript in this same task, and WebKit starts
    // the clock before that work is done; start it on the frame that draws it.
    requestAnimationFrame(() => { if (a.playState === "running") a.startTime = document.timeline.currentTime; });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hold, ...deps]);
  return ref;
}

/* A figure that changes rolls to its new value, odometer-style: the old one
   leaves upward as the new one rises into its place. What each slot last
   showed outlives the rebuild too, so a switch rolls from the last tree's
   figures to this one's; null holds that figure while the status loads. */
const SHOWN = new Map<string, string>();
function Roll({ slot, v }: { slot: string; v: string | null }) {
  const ref = useRef<HTMLSpanElement>(null);
  const now = v ?? SHOWN.get(slot) ?? "";
  const [seen, setSeen] = useState<{ now: string; was?: string }>({ now });
  if (seen.now !== now) setSeen({ now, was: seen.now });
  // Mounted by a switch (useGlide's data-swap test): roll from the last tree's figure.
  useLayoutEffect(() => {
    const last = SHOWN.get(slot);
    if (last !== undefined && last !== now && ref.current?.closest("[data-swap]")) setSeen({ now, was: last });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { if (v !== null) SHOWN.set(slot, v); }, [slot, v]);
  const was = seen.was !== now ? seen.was : undefined;
  return (
    <span ref={ref} className="gp-roll">
      {was !== undefined && <span key={`${was}>${now}`} className="gp-roll-o" aria-hidden>{was}</span>}
      <span key={now} className={was !== undefined ? "gp-roll-i" : undefined}>{now}</span>
    </span>
  );
}

/* CHANGES, virtualised: only the rows in view (and a few either side) are in the DOM. With a
   tree of 1,500 changed files every render of the panel rebuilt 1,500 rows, ~80 ms each, and
   the panel renders on every status poll and more: the rail froze with "more than a few"
   files. The list scrolls with the panel's own scroller (no box of its own), so it measures
   where it starts in there (`margin`) and asks the virtualizer for that window, the way the
   sessions sidebar's lanes do. */
type ChangeItem = { k: "group"; key: string; title: string; list: ChangeRow[]; sec: boolean }
  | { k: "folder"; key: string; folder: Folder; list: string }
  | { k: "row"; key: string; r: ChangeRow; sec: boolean; depth?: number };
function ChangeList({ items, render }: { items: ChangeItem[]; render: (it: ChangeItem) => ReactNode }) {
  const listRef = useRef<HTMLDivElement>(null);
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const [margin, setMargin] = useState(0);
  useLayoutEffect(() => {
    const li = listRef.current;
    if (!li) return;
    let p = li.parentElement;
    while (p && !/auto|scroll/.test(getComputedStyle(p).overflowY)) p = p.parentElement;
    if (p !== scroller) setScroller(p);
    if (!p) return;
    const m = li.getBoundingClientRect().top - p.getBoundingClientRect().top + p.scrollTop;
    setMargin((prev) => (Math.abs(prev - m) > 0.5 ? m : prev));
  });
  const v = useVirtualizer<HTMLElement, HTMLDivElement>({
    count: items.length,
    getScrollElement: () => scroller,
    estimateSize: (i) => (items[i].k === "group" ? 24 : 28),
    overscan: 12,
    getItemKey: (i) => items[i].key,   // a poll that adds a row above keeps focus on yours
    scrollMargin: margin,
  });
  return (
    <div ref={listRef} style={{ position: "relative", height: v.getTotalSize() }}>
      {v.getVirtualItems().map((vi) => (
        <div key={vi.key} data-index={vi.index} ref={v.measureElement}
          style={{ position: "absolute", top: 0, left: 0, width: "100%", transform: `translateY(${vi.start - margin}px)` }}>
          {render(items[vi.index])}
        </div>
      ))}
    </div>
  );
}

export function GitPanel({ onInspect, project, branch, git, autoFetch, onGitChanged, onOpenFile, onReveal, onHandOff, onSend, review, reviewWarn }: Props) {
  const files = git?.files ?? [];
  // A file is staged when the index half of porcelain's pair moved, and
  // unstaged when the working-tree half did. An old backend sends neither, so
  // everything reads as unstaged. A partially-staged file is in both lists,
  // because it really is. A moved file is one row (lib/changedfiles), and one in every count here.
  const staged = useMemo(() => statusRows(files, "staged"), [files]);
  const unstaged = useMemo(() => statusRows(files, "unstaged"), [files]);
  const dirty = useMemo(() => fileCount(files), [files]);
  const tree = useFilesView() === "tree";
  const listOf = (sec: boolean) => `${project}|${branch ?? ""}|${sec ? "staged" : "unstaged"}`;
  const shutStaged = useShut(listOf(true)), shutUnstaged = useShut(listOf(false));
  const treeStaged = useMemo(() => (tree ? treeItems(staged, shutStaged) : null), [tree, staged, shutStaged]);
  const treeUnstaged = useMemo(() => (tree ? treeItems(unstaged, shutUnstaged) : null), [tree, unstaged, shutUnstaged]);
  const key = draftKey(project, branch);
  const { msg, gen } = useDraft(key);
  const ai = useAiFeatures();   // GENERATE is hidden while commit messages are off
  const setMsg = (m: string) => patchDraft(key, { msg: m });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [op, setOp] = useState<Op | null>(null);
  // Right-clicked row (`staged` says which half, which decides Stage vs
  // Unstage), or the fold head's ⋯ with no row: the "all" actions alone.
  const [ctx, setCtx] = useState<{ x: number; y: number; row?: ChangeRow; staged: boolean } | null>(null);
  // Folds remember being closed — open is the default, so the flag is inverted.
  const [grOpen, setGrOpen] = useStickyFlag("git-graph-open");   // off by default: the tracker's list is the short answer
  const [branchOnly, setBranchOnly] = useStickyFlag("git-graph-branch-only");
  const ready = git !== null;
  // A clean `git status` answers fast; useLoadingPhase keeps the placeholder
  // from strobing on and off inside one frame budget.
  const skel = useLoadingPhase(!ready);
  const branchName = git?.branch || branch || "";
  const ahead = git?.ahead ?? 0;
  const behind = git?.behind ?? 0;
  const brRef = useGlide<HTMLButtonElement>("branch", "width", false, [branchName]);

  async function commit() {
    if (!project || !msg.trim()) return;
    setBusy(true);
    try {
      const r = await api.gitCommit(project, msg.trim(), undefined, branch || undefined);
      setNote(r.ok ? "Committed." : r.output || "Commit failed.");
      if (r.ok) { setMsg(""); onGitChanged(); }
    } catch (e) { setNote((e as Error).message); }
    finally { setBusy(false); }
  }

  const s = syncOf(git);
  const up = s.kind === "diverged" ? s.ahead : s.kind === "ahead" || s.kind === "publish" ? s.n : 0;
  const down = s.kind === "diverged" ? s.behind : s.kind === "behind" ? s.n : 0;
  // The line under the working tree, asked again when the counts move; the last answer
  // stays up while the next loads, and a switch back to a tree draws its last at once.
  const heads = { project: project ?? "", branch: branch || undefined, at: `${up}|${down}|${git?.upstream ?? ""}` };
  const ledQ = useQuery({ ...code.ledger(heads), enabled: !!project && !!git?.is_repo, placeholderData: keepPreviousData });
  const led = ledQ.data?.local ? ledQ.data : null;
  // The branch's pull request: the chat header's chip reads the same key (PrChip).
  const pr = useQuery({ ...code.pr({ project: project ?? "", branch: branchName }), enabled: !!project && !!branchName && !!git?.upstream }).data ?? null;
  // One commit opened in place: its files, and one file's diff under it.
  const [openSha, setOpenSha] = useState("");
  const [shown, setShown] = useState<{ files: ChangeRow[]; add: number; del: number } | null>(null);
  const [fdiff, setFdiff] = useState<{ name: string; text: string | null } | null>(null);
  function openCommit(sha: string) {
    setFdiff(null); setShown(null);
    if (openSha === sha || !project) { setOpenSha(""); return; }
    setOpenSha(sha);
    void queryClient.fetchQuery(code.show({ project, sha })).then((r) => setShown({ files: compareRows(r.files ?? []), add: r.add ?? 0, del: r.del ?? 0 })).catch(() => setShown({ files: [], add: 0, del: 0 }));
  }
  function openCommitFile(sha: string, name: string) {
    if (fdiff?.name === name || !project) { setFdiff(null); return; }
    setFdiff({ name, text: null });
    void queryClient.fetchQuery(code.show({ project, sha, path: name })).then((r) => setFdiff({ name, text: r.diff ?? "" })).catch(() => setFdiff({ name, text: "" }));
  }
  const [allOf, setAllOf] = useState<Record<string, boolean>>({});   // a stretch showing every commit
  const [baseAt, setBaseAt] = useState<{ x: number; y: number } | null>(null);
  const [prForm, setPrForm] = useState<{ title: string; body: string } | null>(null);
  // COMING IN (origin's commits) and, diverged, the merge's dry run. The last
  // answer stays up while the next loads, so the rows don't blink; its verdict
  // only counts for the heads it was asked about (`key`).
  const ikey = `${project}|${branch}|${heads.at}`;
  const inQ = useQuery({ ...code.incoming(heads), enabled: !!project && !!down, placeholderData: keepPreviousData });
  const incoming = !project || !down ? null : inQ.isError ? { commits: [], clash: null } : inQ.data ?? null;
  // A merge that clashed when it ran (no dry run on this git): its files, until the heads move.
  const [clashSeen, setClashSeen] = useState<{ files: string[]; key: string } | null>(null);
  const [clashAll, setClashAll] = useState(false);
  const clashFiles = clashSeen?.key === ikey ? clashSeen.files : incoming && !inQ.isPlaceholderData ? incoming.clash : undefined;
  useEffect(() => {
    if (op?.phase !== "done") return;
    const t = setTimeout(() => setOp(null), 4000);
    return () => clearTimeout(t);
  }, [op]);

  // The card's sync move: PUSH, PUBLISH (push() adds -u) or PULL (ff-only).
  async function sync(kind: "push" | "publish" | "pull", n: number) {
    if (!project) return;
    const to = s.kind === "ahead" || s.kind === "behind" ? s.upstream : "origin";
    setBusy(true);
    setOp({ kind, n, phase: "busy" });
    try {
      const r = kind === "pull" ? await api.gitPull(project, branch || undefined) : await api.gitPush(project, branch || undefined);
      setOp(r.ok
        ? { kind, n, phase: "done", text: kind === "pull" ? `Pulled ${plural(n, "commit")} from ${to}`
            : kind === "publish" ? `Published ${branchName} to origin` : `Pushed ${plural(n, "commit")} to ${to}` }
        : { kind, n, phase: "failed", output: r.output || `${FAILED[kind]}.`, project, branch });
      // A refused push is most often origin moving on: fetch, so the hero offers the merge.
      if (!r.ok && kind !== "pull") await api.gitFetch(project, branch || undefined).catch(() => undefined);
    } catch (e) { setOp({ kind, n, phase: "failed", output: (e as Error).message, project, branch }); }
    finally { setBusy(false); onGitChanged(); }
  }

  // Merge / Merge & push on a diverged branch, here: a merge commit, never a
  // rebase. A clash changes nothing: its files come back and the two buttons
  // turn into session hand-offs. Pushing happens only for Merge & push.
  async function merge(andPush: boolean) {
    if (!project || s.kind !== "diverged") return;
    const { upstream, ahead, behind } = s;
    let kind: OpKind = "merge";
    setBusy(true);
    setOp({ kind, n: behind, phase: "busy" });
    try {
      const r = await api.gitMergeUpstream(project, branch || undefined);
      if (r.clash?.length) { setClashSeen({ files: r.clash, key: ikey }); setOp(null); return; }
      if (!r.ok) { setOp({ kind, n: behind, phase: "failed", output: r.output || "Merge failed.", project, branch, push: andPush }); return; }
      const merged = `Merged ${plural(behind, "commit")} from ${upstream}`;
      if (!andPush) { setOp({ kind, n: behind, phase: "done", text: merged }); return; }
      kind = "push";
      setOp({ kind, n: ahead + 1, phase: "busy" });
      const p = await api.gitPush(project, branch || undefined);
      setOp(p.ok ? { kind, n: ahead + 1, phase: "done", text: `${merged} and pushed ${plural(ahead + 1, "commit")}` }
        : { kind, n: ahead + 1, phase: "failed", output: p.output || "Push refused.", project, branch });
      if (!p.ok) await api.gitFetch(project, branch || undefined).catch(() => undefined);
    } catch (e) { setOp({ kind, n: kind === "push" ? ahead + 1 : behind, phase: "failed", output: (e as Error).message, project, branch, push: andPush }); }
    finally { setBusy(false); onGitChanged(); }
  }

  // ⟳ fetches first: behind, and the graph's remote rows, as of now.
  async function fetchNow() {
    if (!project) return;
    // No repo, or a bridge not restarted since /local/git/fetch (no fetched_at
    // key): a plain re-read, as ⟳ always was.
    if (s.kind === "none" || git?.fetched_at === undefined) { onGitChanged(); void reread([code.ledger.route]); void reread([code.log.route]); return; }
    setBusy(true);
    setOp({ kind: "fetch", n: 0, phase: "busy" });
    try {
      const r = await api.gitFetch(project, branch || undefined);
      setOp(r.ok ? null : { kind: "fetch", n: 0, phase: "failed", output: r.output || "Fetch failed.", project, branch });
    } catch (e) { setOp({ kind: "fetch", n: 0, phase: "failed", output: (e as Error).message, project, branch }); }
    finally { setBusy(false); onGitChanged(); }
  }

  /** Generate the commit message from what's about to be committed — the
   *  staged set once anything is staged, since that's what COMMIT will take.
   *  Runs to the end whether or not this panel is still on screen: the result
   *  goes to the store, and if nothing is showing this worktree's box by then,
   *  the bell says so and clicking it brings the panel back. */
  async function generate(auto = false) {
    const paths = (staged.length ? staged : unstaged).map((f) => f.path);
    if (!project || !paths.length) return;
    patchDraft(key, { gen: true });
    setNote("");
    let message = "";
    let error = "";
    try {
      const r = await api.commitMessage(project, branch || "", paths);
      message = r.message ?? "";
      if (!message) error = r.error || "Couldn't write a message.";
    } catch (e) { error = (e as Error).message; }
    patchDraft(key, message ? { gen: false, msg: message } : { gen: false });
    if (auto) { if (message) AUTO.set(key, message); return; }   // a draft nobody asked for stays quiet
    if (error) notify("error", `Couldn't write a commit message — ${error}`, onReveal);
    else if (!watched(key)) notify("info", `Commit message ready — ${message.split("\n")[0]}`, onReveal);
  }

  async function gitOp(op: "stage" | "unstage" | "discard", paths: string[]) {
    if (!project || !paths.length) return;
    setBusy(true);
    try {
      const r = await api.gitOp(project, op, paths, branch || undefined);
      setNote(r.ok ? "" : r.output || `${op} failed.`);
    } catch (e) { setNote((e as Error).message); }
    finally { setBusy(false); onGitChanged(); }
  }

  // Discarding an untracked file deletes it: there is no commit to restore from. An unstaged
  // move is undone whole, or the original stays deleted while its only copy goes.
  function discard(r: ChangeRow) {
    const { text, ok } = discardAsk(r);
    void askConfirm(text, { ok, danger: true })
      .then((yes) => { if (yes) void gitOp("discard", opPaths([r], "discard")); });
  }

  async function del(path: string) {
    if (!project) return;
    try {
      const r = await api.fileOp(project, "delete", path, undefined, branch || undefined);
      setNote(r.ok ? "" : r.error || "Delete failed.");
    } catch (e) { setNote((e as Error).message); }
    onGitChanged();
  }

  const copyPath = (p: string) => {
    try { void navigator.clipboard?.writeText(p); setNote(`Copied ${p}`); } catch { /* ignore */ }
  };

  /* Row menu. What's offered follows the half the row was clicked in: a staged
     row can only be unstaged (discarding it would throw away work the index is
     already holding), an unstaged one can be staged or discarded. The "all"
     actions close every menu, and are the whole menu behind the fold's ⋯. */
  function ctxItems(t: NonNullable<typeof ctx>): CtxItem[] {
    const items: CtxItem[] = [];
    const r = t.row;
    if (r) {
      items.push(
        { icon: "▤", label: "Open File", onClick: () => onOpenFile(r.path, false) },
        { icon: "◫", label: "Open Changes", hint: "diff", onClick: () => onOpenFile(r.path, true) },
        { divider: true },
      );
      if (t.staged) {
        items.push({ icon: "−", label: "Unstage Changes", onClick: () => void gitOp("unstage", opPaths([r], "unstage")) });
      } else {
        items.push({ icon: "+", label: "Stage Changes", onClick: () => void gitOp("stage", opPaths([r], "stage")) });
        items.push({
          icon: "↺", label: r.old ? "Undo Move" : "Discard Changes", danger: true,
          hint: r.old ? "the original comes back, this copy goes" : r.mark === "?" ? "never committed — this deletes it" : undefined,
          onClick: () => discard(r),
        });
      }
      items.push(
        { divider: true },
        { icon: "⧉", label: "Copy Path", onClick: () => copyPath(r.path) },
        ...(r.old ? [{ icon: "⧉", label: "Copy Original Path", onClick: () => copyPath(r.old!) }] : []),
        {
          icon: "✕", label: "Delete File", danger: true,
          onClick: () => void askConfirm(deleteAsk(r.path, r.old), { ok: "Delete", danger: true })
            .then((yes) => { if (yes) void del(r.path); }),
        },
      );
      if (staged.length || unstaged.length) items.push({ divider: true });
    }
    if (unstaged.length)
      items.push({ icon: "+", label: `Stage All Changes (${unstaged.length})`,
        onClick: () => void gitOp("stage", opPaths(unstaged, "stage")) });
    if (staged.length)
      items.push({ icon: "−", label: `Unstage All (${staged.length})`,
        onClick: () => void gitOp("unstage", opPaths(staged, "unstage")) });
    if (unstaged.length)
      items.push({
        icon: "↺", label: `Discard All Changes (${unstaged.length})`, danger: true,
        onClick: () => void askConfirm(`Discard every unstaged change in this working tree (${plural(unstaged.length, "file")})?${unstaged.some((r) => r.old) ? " Moved files go back to where they were." : ""} This can't be undone.`, { ok: "Discard all", danger: true })
          .then((yes) => { if (yes) void gitOp("discard", opPaths(unstaged, "discard")); }),
      });
    return items;
  }

  const noCommit = busy || !msg.trim() || !dirty;
  // Draft the message up front: once per set of changes, after they sit still
  // a few seconds, and only into an empty box (a cleared draft stays cleared).
  const sig = files.map((f) => `${f.path}:${f.add}:${f.del}`).join("|");
  useEffect(() => {
    if (!ai.commitmsg || !sig || gen || msg.trim() || DRAFTED.get(key) === sig) return;
    const t = setTimeout(() => { DRAFTED.set(key, sig); void generate(true); }, 4000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, ai.commitmsg, gen, msg, key]);

  /* The hero's inputs: how fresh the status is (`when`), and the moves this
     state allows. Diverged, a pull can't fast-forward: Merge / Merge & push
     run here, or go to a session when the dry run says they'd clash. */
  const fetching = (op?.kind === "fetch" && op.phase === "busy") || !!autoFetch?.busy;
  const t = git?.fetched_at ? ago(git.fetched_at) : "";
  const when = !t ? "" : t === "now" ? "checked just now" : `checked ${t} ago`;
  // An auto-fetch failure no fetch has retired since: one quiet line, not the
  // alert box, which stays for a fetch you asked for.
  const autoErr = !fetching && op?.phase !== "failed" && autoFetch?.error
    && !(git?.fetched_at && git.fetched_at >= autoFetch.at) ? autoFetch.error : "";
  // Never fetched, or the last auto-fetch failed: no "up to date" claim stands.
  const unchecked = !!git?.upstream && (git.fetched_at === null || !!autoErr);
  const msgRef = useRef<HTMLTextAreaElement>(null);
  // A clash never starts here: a new session merges, and its draft says whether to push.
  function mergeAct(andPush: boolean) {
    if (s.kind !== "diverged") return;
    if (clashFiles?.length) {
      if (onHandOff && project) onHandOff(project, branch, divergedDraft(branchName, s.upstream, s.ahead, s.behind,
        { push: andPush, clash: clashFiles, dirty }));
    } else void merge(andPush);
  }
  // Update: the base merged in here. A clash changes nothing and goes to a session, unsent.
  async function updateBase() {
    if (!project || !led?.base) return;
    setBusy(true);
    try {
      const r = await api.gitUpdateBase(project, led.base, branch || undefined);
      if (r.clash?.length && onHandOff) {
        onHandOff(project, branch, `Merge \`${led.ref}\` into \`${branchName}\` (a merge commit, never a rebase) and resolve the conflicts. A dry run says these files clash:\n${r.clash.map((f) => `- ${f}`).join("\n")}\nThen stop: don't push.`);
        setNote(`Merging ${led.base} would clash in ${plural(r.clash.length, "file")}, so nothing changed. The merge is an unsent draft in a new session.`);
      } else setNote(r.ok ? `Merged ${led.base} into ${branchName}.` : r.output || "Update failed.");
    } catch (e) { setNote((e as Error).message); }
    finally { setBusy(false); onGitChanged(); }
  }
  function undoCommit(c: LedgerCommit) {
    void askConfirm(`Undo "${c.subject}"? The commit goes away and its changes stay, staged.`, { ok: "Undo commit" }).then(async (yes) => {
      if (!yes || !project) return;
      setBusy(true);
      try {
        const r = await api.gitUndoCommit(project, branch || undefined);
        setNote(r.ok ? "" : r.output || "Couldn't undo the commit.");
        if (r.ok) setOpenSha("");
      } catch (e) { setNote((e as Error).message); }
      finally { setBusy(false); onGitChanged(); }
    });
  }
  async function setBase(target: string | null) {
    if (!project || !branchName) return;
    try { await api.setBranchTarget(project, branchName, target); } catch (e) { setNote((e as Error).message); }
  }
  async function openPr() {
    if (!project || !led?.base || !prForm?.title.trim()) return;
    setBusy(true);
    try {
      const r = await api.createPr(project, branchName, led.base, prForm.title.trim(), prForm.body);
      setNote(r.ok ? `Opened pull request${r.number ? ` #${r.number}` : ""}.` : r.output || "Couldn't open the pull request.");
      if (r.ok) setPrForm(null);
    } catch (e) { setNote((e as Error).message); }
    finally { setBusy(false); }
  }
  // The kicker's short form of how fresh this is (the full words are in the title).
  const right = fetching ? "checking…" : autoErr ? "offline" : unchecked ? "not checked" : !t ? "" : t === "now" ? "just now" : `${t} ago`;
  // Only a running push or pull locks the hero: Commit just opens the message box, and an auto-fetch is no reason to wait.
  const syncing = op?.phase === "busy" && op.kind !== "fetch";
  const pushy = op?.kind === "push" || op?.kind === "publish";
  // The dry run said the merge would clash: the card shows it when merging is the step, COMING IN otherwise.
  const clash: ReactNode = s.kind === "diverged" && clashFiles?.length ? (
    <div className="gp-clash">
      <div className="gp-clash-h"><TriangleAlert size={12} strokeWidth={2.2} /><span>Would clash</span><em>{plural(clashFiles.length, "file")}</em></div>
      <div className="gp-clash-rows">
        {(clashAll ? clashFiles : clashFiles.slice(0, 3)).map((f) => {
          const cut = f.lastIndexOf("/");
          return (
            <div key={f} className="trow gp-row" role="button" tabIndex={0} title={f}
              onClick={() => onOpenFile(f, false)} onKeyDown={(e) => { if (e.key === "Enter") onOpenFile(f, false); }}>
              <FileIcon name={f} size={14} />
              <span className="gp-name">{cut < 0 ? f : f.slice(cut + 1)}</span>
              <span className="gp-dir" dir="rtl">{cut < 0 ? "" : f.slice(0, cut)}</span>
              <span className="gp-st">!</span>
            </div>
          );
        })}
      </div>
      {clashFiles.length > 3 && !clashAll && <button className="gp-clash-more" onClick={() => setClashAll(true)}>+{clashFiles.length - 3} more</button>}
      <div className="gp-clash-note">Nothing on disk changed. Each merge button opens a <b>new session</b> with the merge as an unsent draft; only <b>Merge &amp; push</b>'s draft ends in a push.</div>
    </div>
  ) : null;
  const act: ReactNode = op?.phase === "failed" ? (
    <div className="gp-fail" role="alert">
      <div className="gp-failh">
        <TriangleAlert size={14} strokeWidth={2} /><b>{FAILED[op.kind]}</b>
        <button className="gp-ib" title="dismiss" onClick={() => setOp(null)}><X size={12} /></button>
      </div>
      <pre>{op.output}</pre>
      <div className="gp-failbtns">
        {/* Not a retry in disguise: the push goes to a new session on the
            branch, which you send yourself (runner._PUSH_NOTE tells agents the same). */}
        {pushy && onHandOff && (
          <button className="gp-pb tint" title="Handle it in a new session on this branch, with git's message as an unsent draft"
            onClick={() => { onHandOff(op.project, op.branch, pushFailedDraft(branchName || op.branch, op.output)); setOp(null); }}>
            <SquarePen size={13} strokeWidth={2} />Handle in a new session
          </button>
        )}
        {/* Nothing changed, so the hero's buttons are the retry; this hands the merge on. */}
        {op.kind === "merge" && onHandOff && s.kind === "diverged" && (
          <button className="gp-pb tint" title="Handle it in a new session on this branch, with the merge as an unsent draft"
            onClick={() => { onHandOff(op.project, op.branch, divergedDraft(branchName, s.upstream, s.ahead, s.behind, { push: !!op.push, dirty })); setOp(null); }}>
            <SquarePen size={13} strokeWidth={2} />Handle in a new session
          </button>
        )}
        {op.kind !== "merge" && (
          <button className={`gp-pb ghost${pushy ? " sq" : ""}`} title="retry" disabled={busy}
            onClick={() => void (op.kind === "fetch" ? fetchNow() : op.kind !== "merge" && sync(op.kind, op.n))}>
            <RotateCcw size={13} strokeWidth={2} />{!pushy && "Retry"}
          </button>
        )}
      </div>
    </div>
  ) : op?.phase === "done" ? (
    <div className="gp-done"><Check size={13} strokeWidth={2.4} /><span>{op.text}</span></div>
  ) : op?.phase === "busy" && op.kind !== "fetch" ? (
    <button className="gp-pb busy" disabled>
      <LoaderCircle size={14} strokeWidth={2.2} />
      {op.kind === "publish" ? "Publishing…" : `${op.kind === "pull" ? "Pulling" : op.kind === "merge" ? "Merging" : "Pushing"} ${plural(op.n, "commit")}…`}
    </button>
  ) : null;

  // The letter is the half's own: a file staged as added and then edited is A above and M
  // below, and saying "M" in both would be a lie about what's about to be committed.
  const row = (r: ChangeRow, sec: boolean, depth?: number) => (
    <FileRow row={r} depth={depth} onOpen={() => onOpenFile(r.path, true)}
      onMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();   // the dashboard's own right-click menu listens on window
        setCtx({ x: e.clientX, y: e.clientY, row: r, staged: sec });
      }}>
      <button className="gp-ib" title="open changes" onClick={(e) => { e.stopPropagation(); onOpenFile(r.path, true); }}><FileDiff size={12} /></button>
      <button className="gp-ib" title={sec ? "unstage" : "stage"} disabled={busy}
        onClick={(e) => { e.stopPropagation(); void gitOp(sec ? "unstage" : "stage", opPaths([r], sec ? "unstage" : "stage")); }}>
        {sec ? <Minus size={12} /> : <Plus size={12} />}
      </button>
      {!sec && (
        <button className="gp-ib" title={r.old ? "undo the move" : "discard changes"} disabled={busy}
          onClick={(e) => { e.stopPropagation(); discard(r); }}><RotateCcw size={12} /></button>
      )}
    </FileRow>
  );
  const lines = (list: ChangeRow[], sec: boolean): ChangeItem[] => {
    const at = sec ? "s:" : "u:";
    return (sec ? treeStaged : treeUnstaged)?.map((i) => (i.kind === "folder"
      ? { k: "folder", key: at + i.key, folder: i, list: listOf(sec) } : { k: "row", key: at + i.key, r: i.row, sec, depth: i.depth }))
      ?? list.map((r) => ({ k: "row", key: at + r.key, r, sec }));
  };

  const group = (title: string, list: ChangeRow[], sec: boolean) => (
    <div className="gp-group">
      {title}<em>{list.length}</em>
      <button className="gp-ib" disabled={busy} title={sec ? "unstage all" : "stage all"}
        onClick={() => void gitOp(sec ? "unstage" : "stage", opPaths(list, sec ? "unstage" : "stage"))}>
        {sec ? <Minus size={12} /> : <Plus size={12} />}
      </button>
    </div>
  );

  const local = led?.local ?? [];
  const localN = up || local.length;
  const prInfo = pr?.pr?.state === "OPEN" ? pr.pr : null;
  const cap = (n: number) => (n > 99 ? "99+" : n);
  // The merge's dry run, said before a press (diverged only).
  const clashN = clashFiles?.length ?? 0;
  const chk = s.kind !== "diverged" ? null
    : clashFiles === undefined ? { tone: "", text: "Testing the merge…" }
    : clashFiles === null ? { tone: "", text: "Couldn't test the merge first; a clash would be undone" }
    : clashN ? { tone: "warn", text: `${plural(clashN, "file")} clash with origin's ${down}` }
    : { tone: "ok", text: dirty ? `Merges cleanly; your ${dirty === 1 ? "edit stays" : `${dirty} edits stay`} put` : "Merges cleanly, nothing clashes" };
  // The status card: the step you're on, said in words, and where the work sits.
  const card = gitCard({ sync: s, dirty, staged: staged.length, up, down, base: led?.base ?? "", shippedN: led?.shipped_n ?? 0, pr: prInfo, canSend: !!onSend, fresh: right });
  const step = card.step;
  const pushKind = s.kind === "publish" ? "publish" : "push";
  const openPrForm = () => led && setPrForm({ title: led.shipped.length === 1 ? led.shipped[0].subject : branchName.replace(/^[a-z]+\//, "").replace(/[-_]/g, " "),
    body: [...led.shipped].reverse().map((c) => `- ${c.subject}`).join("\n") });
  // Built once for the card (filled) and COMING IN (quiet links, when a commit comes first).
  const mergeBtns = (main: string, other: string) => s.kind === "diverged" && (<>
    <button type="button" className={main} disabled={busy || syncing} onClick={() => mergeAct(false)}
      title={clashN ? "Opens a new session with the merge as an unsent draft; it stops before pushing" : `Merge ${s.upstream}'s ${down} into this branch here. Pushing stays a separate step.`}>
      {clashN ? <SquarePen size={13} strokeWidth={2.2} /> : <GitMerge size={13} strokeWidth={2.4} />}Merge {cap(down)}
    </button>
    <button type="button" className={other} disabled={busy || syncing} onClick={() => mergeAct(true)}
      title={clashN ? "Opens a new session with the merge as an unsent draft; it pushes at the end" : `Merge ${s.upstream}'s ${down} in, then push to origin`}>
      {clashN ? <SquarePen size={13} strokeWidth={2.2} /> : <ArrowUpDown size={13} strokeWidth={2.4} />}Merge &amp; push
    </button>
  </>);
  const pullBtn = (cls: string) => (
    <button type="button" className={cls} disabled={busy || syncing} onClick={() => void sync("pull", down)}><ArrowDown size={13} strokeWidth={2.6} />Pull {cap(down)}</button>
  );
  const sendBtn = (cls: string, short = false) => prInfo && onSend && (prInfo.failed > 0
    ? <button type="button" className={cls} onClick={() => onSend(failureMessage(prInfo))}><Send size={13} strokeWidth={2} />{short ? "Send failure" : "Send failure to chat"}</button>
    : prInfo.review ? <button type="button" className={cls} onClick={() => onSend(commentsMessage(prInfo))}><Send size={13} strokeWidth={2} />{short ? "Send comments" : "Send comments to chat"}</button>
    : null);
  const pushBtn = (cls: string) => (
    <button type="button" className={`gs-btn ${cls}`} disabled={busy || syncing} onClick={() => void sync(pushKind, up)}>
      <ArrowUp size={13} strokeWidth={2.6} />{pushKind === "publish" ? "Publish" : "Push"} {cap(up)}
    </button>
  );
  // The card's one move (Commit keeps Push beside it, the user's two presses);
  // a running push or pull shows in its place.
  const buttons: ReactNode = syncing || (prForm && step === "pr") ? null
    : step === "commit" ? (<>
      {/* The label is the promise: with an index, Commit takes only what's in
          it (bridge/git.py commit()), so "all" would be wrong once one file is staged. */}
      <button type="button" className="gs-btn pri" disabled={noCommit} title={msg.trim() ? `${MOD}Enter` : "Write a message first"} onClick={() => void commit()}>
        <Check size={13} strokeWidth={2.6} />{staged.length ? `Commit ${cap(staged.length)} staged` : `Commit ${cap(dirty)}`}
      </button>
      {up > 0 && !down && pushBtn("dark")}
    </>)
    : step === "sync" ? (s.kind === "behind" ? pullBtn("gs-btn ask") : mergeBtns("gs-btn ask", "gs-btn dark"))
    : step === "push" ? pushBtn("pri")
    : step === "pr" && led ? (
      <button type="button" className="gs-btn pri" disabled={busy} onClick={openPrForm}
        title={`Open a pull request into ${led.base}`}><GitPullRequest size={13} strokeWidth={2.2} />Open PR into {led.base}</button>
    )
    : step === "fix" ? sendBtn("gs-btn ask")
    : null;
  const crow = (c: LedgerCommit, undo: boolean) => (
    <Fragment key={c.sha}>
      <div className="gl-crow">
        <button type="button" className="gl-c" aria-expanded={openSha === c.sha} title={c.subject} onClick={() => openCommit(c.sha)}
          onPointerDown={project ? (e) => itemDrag(e, { kind: "commit", project, branch: branch || undefined, sha: c.sha }, c.subject) : undefined}>
          <span>{c.subject}</span><em>{ago(c.ts)}</em>
        </button>
        {project && <button type="button" className="gg-tab" title="Open this commit in a tab" aria-label={`Open ${c.subject} in a tab`}
          onClick={() => openItemTab({ kind: "commit", project, branch: branch || undefined, sha: c.sha }, c.subject)}><SquareArrowOutUpRight size={12} strokeWidth={2.2} /></button>}
      </div>
      {openSha === c.sha && (
        <div className="gl-open">
          <div className="gl-meta">{c.sha}{shown ? ` · ${plural(shown.files.length, "file")} · +${shown.add} −${shown.del}` : " · reading…"}</div>
          {shown && <ChangedFiles rows={shown.files} list={c.sha} onOpen={(name) => openCommitFile(c.sha, name)} open={fdiff?.name ?? null}
            under={<pre className="gg-diff">{!fdiff || fdiff.text === null ? "reading…" : fdiff.text.split("\n").map((l, i) => <div key={i} style={{ color: diffColor(l) }}>{l || " "}</div>)}</pre>} />}
          {undo && (
            <div className="gl-acts">
              <button type="button" className="gl-b ghost err" disabled={busy} title="Take this commit back; its changes stay, staged"
                onClick={() => undoCommit(c)}><Undo2 size={12} strokeWidth={2.2} />Undo commit</button>
            </div>
          )}
        </div>
      )}
    </Fragment>
  );
  // A list's first few commits, then "N more" opens the rest it has; past that, the graph.
  const stretch = (name: string, list: LedgerCommit[], total: number) => (<>
    {(allOf[name] ? list : list.slice(0, ROWS)).map((c, i) => crow(c, name === "local" && i === 0 && !down))}
    {!allOf[name] && list.length > ROWS && <button type="button" className="gl-c more" onClick={() => setAllOf((a) => ({ ...a, [name]: true }))}><span>{Math.min(total, list.length) - ROWS} more</span></button>}
    {(allOf[name] || list.length <= ROWS) && total > list.length && <button type="button" className="gl-c more" onClick={() => setGrOpen(true)}><span>{total - list.length} more in the graph</span></button>}
  </>);
  const sec = (title: string, n: ReactNode, links?: ReactNode) => <div className="gs-sec caps">{title}<em>{n}</em>{links && <span className="gs-lk">{links}</span>}</div>;

  return (
    <div className="panel gp" style={{ border: "1px solid color-mix(in srgb, var(--acc) 16%, transparent)", background: "color-mix(in srgb, var(--panel) 86%, transparent)", display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
      <TabKick name="GIT"
        chip={branchName && (
          <button type="button" ref={brRef} className="gp-branch" title={onInspect ? branchName + " · Inspect worktrees and branches" : branchName}
            disabled={!onInspect} onClick={onInspect} aria-label="Inspect worktrees and branches">
            <i>⎇</i><Roll slot="branch" v={branchName} />{onInspect && <ChevronDown size={11} />}
          </button>
        )}
        tools={<>
          {git?.is_repo && <ViewToggle />}
          {onInspect && !branchName && <button type="button" className="gp-ib" title="Inspect worktrees and branches" aria-label="Inspect worktrees and branches" onClick={onInspect}><GitBranch size={14} /></button>}
          {ready && right && <span className="gt-when" title={when || undefined}>{right}</span>}
          <button className={`gp-ib${fetching ? " spin" : ""}`} disabled={busy || fetching}
            title={s.kind === "none" ? "refresh" : "fetch from origin, then re-read"} onClick={() => void fetchNow()}>
            <RefreshCw size={13} />
          </button>
        </>} />

      <div className="mscroll gl">
        {!project ? <div className="gp-empty">No session selected.</div>
          : !ready ? (skel ? (
            <div className="swapin" style={{ padding: "4px 12px" }} aria-label="Reading the working tree" aria-busy>
              {[62, 78, 51, 70, 44].map((w, i) => (
                <Skeleton key={i} className="h-[13px] rounded-none"
                  style={{ width: `${w}%`, marginBottom: 5, background: "color-mix(in srgb, var(--acc) 13%, transparent)" }} />
              ))}
            </div>
          ) : null)
          : !git.is_repo ? <div className="gp-empty swapin">Not a git repository.</div>
          : (<>
            <div className="gp-rd">
              {autoErr && <div className="gp-roerr" title={autoErr}>{when || "never checked"} · {autoErr.split("\n")[0]}</div>}
              <TaskLine project={project} branch={branchName} onSend={onSend} />
            </div>

            {/* the status card: the situation, the three stops, the one move */}
            <div className={`gs-card${card.amber ? " amb" : ""}`}>
              <div className="gs-hl">{card.head}</div>
              <div className="gs-sub">{card.sub}</div>
              <div className="gs-stn">
                {card.stops.map((st, i) => {
                  const Ic = STOP_IC[st.icon];
                  return (
                    <div key={i}>
                      <span className={`o ${st.tone}`}><Ic size={13} strokeWidth={2.4} /></span>
                      <span className={`l caps ${st.tone}`}>{STOPS[i]}</span>
                      <span className={`v ${st.tone}`}>{st.value}</span>
                    </div>
                  );
                })}
              </div>
              {step === "commit" && (
                <div className="gs-msg">
                  <textarea ref={msgRef} value={msg} onChange={(e) => setMsg(e.target.value)} rows={1}
                    placeholder="Commit message" aria-label="Commit message"
                    title={`${MOD}Enter commits on ${branchName || "this branch"}`}
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && msg.trim() && dirty && !busy) { e.preventDefault(); void commit(); }
                    }} />
                  {ai.commitmsg && (
                    <button type="button" className="gs-draft" disabled={gen || busy || !dirty} title="Write the message from the diff"
                      onClick={() => void generate()}>
                      <Sparkles size={10} strokeWidth={2.2} />{gen ? "writing…" : !!msg && AUTO.get(key) === msg ? "drafted" : "Write it"}
                    </button>
                  )}
                </div>
              )}
              {buttons && <div className="gs-btns">{buttons}</div>}
              {reviewWarn && (localN > 0 || dirty > 0) && <div className="gs-gate"><TriangleAlert size={12} strokeWidth={2.2} /><span title={reviewWarn}>{reviewWarn}</span></div>}
              {step === "sync" && chk && <div className={`gl-chk ${chk.tone}`}>{chk.tone === "ok" ? <Check size={12} strokeWidth={2.4} /> : <TriangleAlert size={12} strokeWidth={2.2} />}<span title={chk.text}>{chk.text}</span></div>}
              {prForm && led?.base && (
                <div className="gl-form gs-form">
                  <input value={prForm.title} placeholder="Title" aria-label="Pull request title" onChange={(e) => setPrForm({ ...prForm, title: e.target.value })} />
                  <textarea value={prForm.body} rows={4} placeholder="What changed" aria-label="Pull request description" onChange={(e) => setPrForm({ ...prForm, body: e.target.value })} />
                  <div className="gs-btns">
                    <button type="button" className="gs-btn pri" disabled={busy || !prForm.title.trim()} onClick={() => void openPr()}><GitPullRequest size={13} strokeWidth={2.2} />Open PR into {led.base}</button>
                    <button type="button" className="gs-btn ghost" onClick={() => setPrForm(null)}>Cancel</button>
                  </div>
                </div>
              )}
              {(act || (step === "sync" && clash)) && <div className="gp-act">{act || clash}</div>}
              {note && <div className="gp-note" onClick={() => setNote("")} title="dismiss">{note}</div>}
            </div>

            {/* plain lists under the card */}
            {dirty > 0 && (<>
              {sec("Changes", <>{dirty}<MovedCount rows={[...staged, ...unstaged]} /></>, <>
                {unstaged.length > 0 && <button className="gp-ib" disabled={busy} title="stage all" onClick={() => void gitOp("stage", opPaths(unstaged, "stage"))}><Plus size={13} /></button>}
                <button className="gp-ib" title="more" onClick={(e) => setCtx({ x: e.clientX, y: e.clientY, staged: false })}><Ellipsis size={13} /></button>
              </>)}
              {/* Groups only once the index holds something; otherwise the rows sit flat. */}
              <ChangeList items={[
                ...(staged.length > 0 ? [{ k: "group" as const, key: "staged", title: "STAGED", list: staged, sec: true }] : []),
                ...lines(staged, true),
                ...(staged.length > 0 && unstaged.length > 0 ? [{ k: "group" as const, key: "unstaged", title: "UNSTAGED", list: unstaged, sec: false }] : []),
                ...lines(unstaged, false),
              ]} render={(it) => (it.k === "group" ? group(it.title, it.list, it.sec)
                : it.k === "folder" ? <FolderRow folder={it.folder} list={it.list} /> : row(it.r, it.sec, it.depth))} />
            </>)}

            {/* what origin has that this branch doesn't; the card moves it unless a commit comes first */}
            {down > 0 && (<>
              {sec("Coming in", down, step !== "sync" && (s.kind === "behind" ? pullBtn("gl-b q") : mergeBtns("gl-b q", "gl-b q")))}
              {incoming?.commits.slice(0, IN_ROWS).map((c) => (
                <div key={c.sha} className="gl-c" title={c.subject}><span>{c.subject}</span><em>{ago(c.ts)}</em></div>
              ))}
              {down > IN_ROWS && <button type="button" className="gl-c more" onClick={() => setGrOpen(true)}><span>{down - IN_ROWS} more in the graph</span></button>}
              {step !== "sync" && clash && <div className="gs-clash-in">{clash}</div>}
              {step !== "sync" && chk && <div className={`gl-chk ${chk.tone}`}>{chk.tone === "ok" ? <Check size={12} strokeWidth={2.4} /> : <TriangleAlert size={12} strokeWidth={2.2} />}<span title={chk.text}>{chk.text}</span></div>}
            </>)}

            {localN > 0 && (<>{sec("To push", localN)}{stretch("local", local, localN)}</>)}
            {review}

            {prInfo && (<>
              {sec("Pull request", `#${prInfo.number}`, <>
                {/* the card holds this move when the PR is the step; otherwise it waits here */}
                {step !== "fix" && sendBtn("gl-b q", true)}
                <a className="gp-ib" href={prInfo.url} target="_blank" rel="noreferrer" title="Open on GitHub"><ExternalLink size={12} strokeWidth={2} /></a>
              </>)}
              <div className="gl-c" title={prInfo.title}><span>{prInfo.title}</span><em>{stateLine(prInfo).toLowerCase()}</em></div>
              {[...prInfo.checks].sort((a, b) => Number(b.state === "fail") - Number(a.state === "fail")).slice(0, 6).map((c) => (
                <div key={c.name + c.workflow} className={`gl-ck ${c.state}`} title={c.workflow}>
                  <i>{c.state === "pass" ? <Check size={9} strokeWidth={3.2} /> : c.state === "fail" ? <X size={9} strokeWidth={3.2} /> : null}</i>
                  <span>{c.name}</span><em>{c.state === "pass" ? "passed" : c.state === "fail" ? "failed" : "running"}</em>
                </div>
              ))}
            </>)}

            {!!led?.base && led.shipped_n > 0 && (<>{sec(prInfo ? "In the PR" : `Not in ${led.base}`, led.shipped_n,
              !prInfo && !prForm && step !== "pr" && (
                <button type="button" className="gl-b q" disabled={busy} onClick={openPrForm}
                  title={up ? "Opens a pull request for what origin has; push first to include the rest" : `Open a pull request into ${led.base}`}>
                  <GitPullRequest size={13} strokeWidth={2.2} />Open PR
                </button>))}{stretch("shipped", led.shipped, led.shipped_n)}</>)}

            {/* the base (a menu: BRANCHES' Target) and whether it moved, then the graph */}
            <div className="gs-foot">
              {!!led?.base && (<>
                vs<button type="button" className="gs-base" title="The branch this one is compared with. Click to change."
                  onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setBaseAt({ x: r.left, y: r.bottom + 4 }); }}>
                  <span>{led.base}</span><ChevronDown size={10} strokeWidth={2.6} />
                </button>
                {led.behind > 0 && <>
                  <em title={`${led.base} has ${led.behind} ${led.behind === 1 ? "commit" : "commits"} this branch doesn't`}>{led.behind} new {led.behind === 1 ? "commit" : "commits"}</em>
                  <button type="button" className="gl-b q" disabled={busy} title={`Merge ${led.ref} into ${branchName} so this branch has them too (a merge commit, never a rebase)`} onClick={() => void updateBase()}>Merge in</button>
                </>}
              </>)}
              <button type="button" className="gs-graph" aria-expanded={grOpen} onClick={() => setGrOpen((v) => !v)}>
                Graph{grOpen ? <ChevronDown size={11} strokeWidth={2.4} /> : <ChevronRight size={11} strokeWidth={2.4} />}
              </button>
            </div>
            {grOpen && (
              <div className="gl-graph">
                <div className="gp-fh">
                  <button type="button" className="gl-gfold" aria-expanded title="Collapse the graph" onClick={() => setGrOpen(false)}>
                    <ChevronDown size={11} strokeWidth={2.4} aria-hidden /><b>Graph</b>
                  </button>
                  <span className="gp-acts">
                    <button className="gp-filter" title={branchOnly ? "showing this branch — click for every branch" : "showing every branch — click for this branch only"}
                      onClick={() => setBranchOnly((v) => !v)}>
                      <span>{branchOnly ? branchName || "this branch" : "all branches"}</span><ChevronDown size={10} strokeWidth={2} />
                    </button>
                  </span>
                </div>
                <CommitGraph project={project} branch={branchOnly ? branchName || undefined : undefined}
                  upstream={git?.upstream} ahead={ahead} behind={behind} />
              </div>
            )}
          </>)}
      </div>

      {ctx && (
        <ContextMenu ctx={{ x: ctx.x, y: ctx.y, type: ctx.row ? "file" : "folder", id: ctx.row?.path ?? "", label: ctx.row?.path ?? "all changes" }}
          items={ctxItems(ctx)} onClose={() => setCtx(null)} />
      )}
      {baseAt && led && (
        <ContextMenu ctx={{ x: baseAt.x, y: baseAt.y, type: "base", id: "base", label: `compare ${branchName} with` }}
          items={[
            ...led.branches.slice(0, 14).map((b): CtxItem => ({ icon: b === led.base ? "✓" : "⎇", label: b, onClick: () => void setBase(b) })),
            { divider: true },
            { icon: "↺", label: "Back to the project's default", onClick: () => void setBase(null) },
          ]} onClose={() => setBaseAt(null)} />
      )}
    </div>
  );
}
