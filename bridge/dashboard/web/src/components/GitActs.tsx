import {
  ArrowDownToLine, ArrowRightLeft, ArrowUpFromLine, Archive, ArchiveRestore, Ban, Check, Cherry, Eraser, ExternalLink,
  FolderGit2, GitBranchPlus, GitCommitHorizontal, GitCompareArrows, GitMerge, GitPullRequest, HardDriveDownload,
  LoaderCircle, RefreshCw, Rocket, RotateCcw, Tag, Trash2, Undo2, X, type LucideIcon,
} from "lucide-react";
import type { GitAct, GitIcon, GitStatus } from "../lib/gitacts";

const ICON: Record<GitIcon, LucideIcon> = {
  commit: GitCommitHorizontal, push: ArrowUpFromLine, pull: ArrowDownToLine, fetch: RefreshCw, clone: HardDriveDownload,
  switch: ArrowRightLeft, branch: GitBranchPlus, worktree: FolderGit2, merge: GitMerge, rebase: GitCompareArrows,
  pr: GitPullRequest, release: Rocket, stash: Archive, unstash: ArchiveRestore, revert: Undo2, pick: Cherry,
  tag: Tag, reset: RotateCcw, discard: Eraser, delete: Trash2,
};

const STATUS: Record<GitStatus, { Icon: LucideIcon; word: string; title: string }> = {
  ok: { Icon: Check, word: "", title: "Done" },
  failed: { Icon: X, word: "failed", title: "Git said no: open the step to read why" },
  refused: { Icon: Ban, word: "held", title: "Held before it ran: this chat's git level, or a Deny on its card" },
  running: { Icon: LoaderCircle, word: "", title: "Running" },
};

/** What a turn did with git, one row each: an icon in the action's colour (lib/gitacts' GitTone),
 *  what it was about, and how it went. It sits in the chat, outside the folded WORK, so a commit, a
 *  push or a branch switch is never buried in steps. A row opens the step it came from. */
export function GitActs({ acts, onJump }: { acts: GitAct[]; onJump?: (i: number) => void }) {
  if (!acts.length) return null;
  return (
    <div className="gact" role="list" aria-label="Git actions this turn">
      {acts.map((a, k) => {
        const Icon = ICON[a.icon];
        const s = STATUS[a.status];
        return (
          <div key={`${a.i}-${k}`} role="listitem" className="gact-row" data-tone={a.tone} data-status={a.status}>
            <button type="button" className="gact-main" onClick={onJump ? () => onJump(a.i) : undefined} disabled={!onJump}
              title={onJump ? "Show the command" : undefined}>
              <span className="gact-icon" aria-hidden><Icon size={13} strokeWidth={2.2} /></span>
              <span className="gact-label">{a.label}</span>
              {a.subject ? <span className="gact-subj" title={a.subject}>{a.subject}</span> : null}
              {a.meta ? <span className="gact-meta">{a.meta}</span> : null}
            </button>
            {a.url ? (
              <a className="gact-link" href={a.url} target="_blank" rel="noreferrer" title={a.url} aria-label="Open on the web">
                <ExternalLink size={11} aria-hidden />
              </a>
            ) : null}
            <span className="gact-st" title={s.title} aria-label={s.title}>
              <s.Icon size={12} strokeWidth={2.6} aria-hidden className={a.status === "running" ? "animate-spin" : undefined} />
              {s.word}
            </span>
          </div>
        );
      })}
    </div>
  );
}
