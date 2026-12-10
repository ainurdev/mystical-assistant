// What a turn did with git, one row per action, for the cards that stay in the chat
// (components/GitActs). Pure, for its check (gitacts.check.ts).
//
// Read from the Bash calls and what they printed: the command says what was asked, the
// output says what landed (a commit's `[branch sha] subject`, a push's `a..b  x -> y`).
// Looking things up (status, log, diff, a bare `git branch`, `stash list`) isn't an
// action and draws nothing. Neither does `git add`: staging is on its way to a commit,
// and the commit is the row.
import { bashSegments, unwrap } from "./bashkind.ts";

/** Which colour and icon a row takes. The tone says what kind of thing it was:
 *  acc   writes history here: commit, amend, cherry-pick, tag
 *  blue  talks to a remote: push, pull, fetch, clone
 *  purple moves between lines of work: switch, branch, worktree, merge, rebase
 *  ok    opens something for others: a pull request, a release
 *  warn  sets work aside or undoes it softly: stash, revert, force-push
 *  err   throws something away: reset --hard, discard changes, delete a branch or tag */
export type GitTone = "acc" | "blue" | "purple" | "ok" | "warn" | "err";

export type GitIcon =
  | "commit" | "push" | "pull" | "fetch" | "clone" | "switch" | "branch" | "worktree" | "merge" | "rebase"
  | "pr" | "release" | "stash" | "unstash" | "revert" | "pick" | "tag" | "reset" | "discard" | "delete";

/** ok: it ran clean. failed: git said no. refused: the chat's git level held it, so it never ran.
 *  running: no answer yet. */
export type GitStatus = "ok" | "failed" | "refused" | "running";

export interface GitAct {
  /** The tool event it came from, for the jump back to it. */
  i: number;
  icon: GitIcon;
  tone: GitTone;
  /** Past tense ("Committed") when it landed; what it set out to do ("Commit") when it was
   *  held, failed or hasn't answered yet. */
  label: string;
  /** What it was about: the commit's subject, the branch, the path. */
  subject: string;
  /** Small print: a sha, `origin → main`, `#12`. */
  meta: string;
  /** A link out, a pull request's. */
  url?: string;
  status: GitStatus;
}

type Ev = { type: string; name?: string; summary?: string; detail?: string; id?: string; output?: string; is_error?: boolean };

const pos = (words: string[], takes: RegExp = /^$/) => {
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w === "--") { out.push(...words.slice(i + 1)); break; }
    if (w.startsWith("-")) { if (takes.test(w)) i++; continue; }
    out.push(w);
  }
  return out;
};
const has = (words: string[], ...f: string[]) => words.some((w) => f.includes(w));
const short = (sha: string) => sha.slice(0, 7);
const first = (s: string) => s.split("\n")[0].trim();

/** The git verb past the flags and `-C dir` in front of it. */
function gitVerb(words: string[]): { verb: string; rest: string[] } {
  for (let i = 1; i < words.length; i++) {
    const w = words[i];
    if (w === "-C" || w === "-c" || w === "--git-dir" || w === "--work-tree") { i++; continue; }
    if (w.startsWith("-")) continue;
    return { verb: w, rest: words.slice(i + 1) };
  }
  return { verb: "", rest: [] };
}

const PR_URL = /https?:\/\/[^\s"'<>)]+\/(?:pull|merge_requests)\/(\d+)\b/;
const COMMIT_SAID = /^\[([^\]\s]+)(?: \(root-commit\))? ([0-9a-f]{6,})\] (.*)$/gm;
const PUSH_SAID = /(?:\[new branch\]\s+|\+?[0-9a-f]+\.{2,3}[0-9a-f]+\s+)(\S+)\s+->\s+(\S+)/;

type Row = Omit<GitAct, "i" | "status"> & { landed?: boolean };

/** What it set out to do, for a row that didn't land: "Pushed" → "Push". */
const TRIED: Record<string, string> = {
  Committed: "Commit", Amended: "Amend", Pushed: "Push", "Force-pushed": "Force-push", Pulled: "Pull", Fetched: "Fetch",
  Cloned: "Clone", "Created branch": "Create branch", "Switched to": "Switch to", "Renamed branch": "Rename branch",
  "Deleted branch": "Delete branch", "Deleted remote branch": "Delete remote branch", "Added worktree": "Add worktree",
  "Removed worktree": "Remove worktree", Merged: "Merge", "Rebased onto": "Rebase onto", "Cherry-picked": "Cherry-pick",
  Reverted: "Revert", "Hard reset to": "Hard reset to", "Reset to": "Reset to", "Stashed changes": "Stash changes",
  "Popped stash": "Pop stash", "Applied stash": "Apply stash", "Dropped stash": "Drop stash", Tagged: "Tag",
  "Deleted tag": "Delete tag", "Discarded changes": "Discard changes", "Opened pull request": "Open pull request",
  "Merged pull request": "Merge pull request", Released: "Release", Synced: "Sync",
};

/** The rows one git or gh command makes; none for a look-up. `output` is what the
 *  whole Bash call printed, read only for what this command would print. */
function gitRows(words: string[], output: string): Row[] {
  const { verb, rest } = gitVerb(words);
  const p = pos(rest, /^(-m|-b|-B|-c|-C|--message|-F|--file|--set-upstream-to|-o|--onto|--strategy|-s|-X)$/);
  switch (verb) {
    case "commit": {
      if (has(rest, "--dry-run")) return [];
      const amend = has(rest, "--amend");
      const said = [...output.matchAll(COMMIT_SAID)];
      if (said.length) return said.map((m) => ({ icon: "commit", tone: "acc", label: amend ? "Amended" : "Committed", subject: m[3], meta: `${short(m[2])} · ${m[1]}`, landed: true }));
      const m = rest.findIndex((w) => /^-[a-zA-Z]*m$/.test(w) || w === "--message");
      const inline = rest.find((w) => /^-[a-zA-Z]*m./.test(w) && !w.startsWith("--"));
      const subject = m >= 0 && rest[m + 1] ? first(rest[m + 1]) : inline ? first(inline.replace(/^-[a-zA-Z]*m/, "")) : "";
      return [{ icon: "commit", tone: "acc", label: amend ? "Amend" : "Commit", subject, meta: "" }];
    }
    case "push": {
      if (has(rest, "--dry-run")) return [];
      const force = rest.some((w) => w === "-f" || w === "--force" || w.startsWith("--force-with-lease") || /^\+/.test(w));
      const del = has(rest, "--delete", "-d");
      const m = PUSH_SAID.exec(output);
      const remote = p[0] ?? "origin";
      const branch = m?.[2] ?? p[1]?.split(":").pop() ?? "";
      const same = /Everything up-to-date/.test(output);
      if (del) return [{ icon: "delete", tone: "err", label: "Deleted remote branch", subject: p[1] ?? "", meta: remote }];
      return [{ icon: "push", tone: force ? "warn" : "blue", label: same ? "Nothing to push" : force ? "Force-pushed" : "Pushed",
        subject: branch, meta: [remote, m && /\.\./.test(m[0]) ? m[0].trim().split(/\s+/)[0] : /\[new branch\]/.test(output) ? "new branch" : ""].filter(Boolean).join(" · "), landed: !!m || same }];
    }
    case "pull": {
      const how = /Already up.to.date/i.test(output) ? "up to date" : /Fast-forward/.test(output) ? "fast-forward" : has(rest, "--rebase", "-r") ? "rebase" : "";
      const files = /(\d+) files? changed/.exec(output);
      return [{ icon: "pull", tone: "blue", label: "Pulled", subject: [p[0], p[1]].filter(Boolean).join(" ") || "upstream",
        meta: [how, files ? `${files[1]} file${files[1] === "1" ? "" : "s"}` : ""].filter(Boolean).join(" · ") }];
    }
    case "fetch":
      return [{ icon: "fetch", tone: "blue", label: "Fetched", subject: has(rest, "--all") ? "all remotes" : p.join(" ") || "origin", meta: has(rest, "--prune", "-p") ? "pruned" : "" }];
    case "clone":
      return [{ icon: "clone", tone: "blue", label: "Cloned", subject: (p[0] ?? "").replace(/^.*[/:]([^/:]+?)(\.git)?$/, "$1"), meta: p[1] ?? "" }];
    case "switch": {
      const c = rest.findIndex((w) => w === "-c" || w === "-C" || w === "--create");
      if (c >= 0) return [{ icon: "branch", tone: "purple", label: "Created branch", subject: rest[c + 1] ?? "", meta: p[0] ? `from ${p[0]}` : "" }];
      if (has(rest, "--detach", "-d")) return [{ icon: "switch", tone: "purple", label: "Detached at", subject: p[0] ?? "", meta: "" }];
      return p[0] ? [{ icon: "switch", tone: "purple", label: "Switched to", subject: p[0] === "-" ? "previous branch" : p[0], meta: "" }] : [];
    }
    case "checkout": {
      const b = rest.findIndex((w) => w === "-b" || w === "-B");
      if (b >= 0) return [{ icon: "branch", tone: "purple", label: "Created branch", subject: rest[b + 1] ?? "", meta: p[0] ? `from ${p[0]}` : "" }];
      const dashes = rest.indexOf("--");
      // `checkout -- f`, `checkout .`, `checkout main f`, `checkout app.ts`: files, not a branch
      // (a branch can hold a dot, `release/1.2`, but not a lowercase file extension)
      if (dashes >= 0 || p.length > 1 || p[0] === "." || /\.[a-z]{1,5}$/.test(p[0] ?? "")) {
        const files = dashes >= 0 ? rest.slice(dashes + 1) : p.length > 1 ? p.slice(1) : p;
        return [{ icon: "discard", tone: "err", label: "Discarded changes", subject: files.join(" "), meta: "checkout" }];
      }
      return p[0] ? [{ icon: "switch", tone: "purple", label: "Switched to", subject: p[0] === "-" ? "previous branch" : p[0], meta: "" }] : [];
    }
    case "restore":
      if (has(rest, "--staged", "-S") && !has(rest, "--worktree", "-W")) return [];   // unstaging: nothing lost
      return [{ icon: "discard", tone: "err", label: "Discarded changes", subject: p.join(" "), meta: "restore" }];
    case "branch": {
      const d = rest.find((w) => w === "-d" || w === "-D" || w === "--delete");
      if (d) return [{ icon: "delete", tone: "err", label: "Deleted branch", subject: p.join(" "), meta: d === "-D" ? "forced" : "" }];
      if (has(rest, "-m", "-M", "--move")) return [{ icon: "branch", tone: "purple", label: "Renamed branch", subject: p.join(" → "), meta: "" }];
      // a bare `git branch`, `-a`, `--list`, `--show-current`, `-u`: looking, or upstream bookkeeping
      if (!p.length || rest.some((w) => /^(-a|-r|-v|-vv|--list|-l|--show-current|--contains|--merged|--no-merged|-u|--set-upstream-to|--unset-upstream)$/.test(w))) return [];
      return [{ icon: "branch", tone: "purple", label: "Created branch", subject: p[0], meta: p[1] ? `from ${p[1]}` : "" }];
    }
    case "worktree": {
      const [sub, ...wt] = rest;
      const wp = pos(wt, /^(-b|-B)$/);
      const b = wt.findIndex((w) => w === "-b" || w === "-B");
      if (sub === "add") return [{ icon: "worktree", tone: "purple", label: "Added worktree", subject: (wp[0] ?? "").split("/").pop() ?? "", meta: b >= 0 ? `new branch ${wt[b + 1]}` : wp[1] ?? "" }];
      if (sub === "remove") return [{ icon: "delete", tone: "err", label: "Removed worktree", subject: (wp[0] ?? "").split("/").pop() ?? "", meta: "" }];
      return [];
    }
    case "merge":
      if (has(rest, "--abort")) return [{ icon: "merge", tone: "warn", label: "Merge aborted", subject: "", meta: "" }];
      return [{ icon: "merge", tone: "purple", label: "Merged", subject: p.join(" ") || (has(rest, "--continue") ? "(continued)" : ""),
        meta: /Fast-forward/.test(output) ? "fast-forward" : /CONFLICT/.test(output) ? "conflicts" : has(rest, "--squash") ? "squash" : "" }];
    case "rebase":
      if (has(rest, "--abort")) return [{ icon: "rebase", tone: "warn", label: "Rebase aborted", subject: "", meta: "" }];
      return [{ icon: "rebase", tone: "purple", label: has(rest, "--continue") ? "Rebase continued" : "Rebased onto", subject: p[0] ?? "",
        meta: /CONFLICT/.test(output) ? "conflicts" : "" }];
    case "cherry-pick":
      if (has(rest, "--abort")) return [];
      return [{ icon: "pick", tone: "acc", label: "Cherry-picked", subject: p.map(short).join(" "), meta: "" }];
    case "revert":
      if (has(rest, "--abort")) return [];
      return [{ icon: "revert", tone: "warn", label: "Reverted", subject: p.map(short).join(" "), meta: "" }];
    case "reset": {
      const hard = has(rest, "--hard");
      // a mixed reset with no ref, or with paths, only unstages
      if (!hard && !has(rest, "--soft", "--keep", "--merge") && (!p.length || p.length > 1 || rest.includes("--") || /\.[a-z]{1,5}$/.test(p[0]))) return [];
      return [{ icon: "reset", tone: hard ? "err" : "warn", label: hard ? "Hard reset to" : "Reset to", subject: p[0] ?? "HEAD", meta: hard ? "changes discarded" : "" }];
    }
    case "stash": {
      const [sub = "push", ...st] = rest.filter((w) => w !== "--");
      if (sub === "list" || sub === "show") return [];
      if (sub === "pop" || sub === "apply") return [{ icon: "unstash", tone: "warn", label: sub === "pop" ? "Popped stash" : "Applied stash", subject: st.find((w) => !w.startsWith("-")) ?? "", meta: /CONFLICT/.test(output) ? "conflicts" : "" }];
      if (sub === "drop" || sub === "clear") return [{ icon: "delete", tone: "err", label: sub === "clear" ? "Cleared stashes" : "Dropped stash", subject: st.find((w) => !w.startsWith("-")) ?? "", meta: "" }];
      const m = rest.findIndex((w) => w === "-m" || w === "--message");
      const said = /Saved working directory and index state (?:WIP on |On )?([^:]+): (.*)/.exec(output);
      return [{ icon: "stash", tone: "warn", label: /No local changes to save/.test(output) ? "Nothing to stash" : "Stashed changes",
        subject: m >= 0 ? rest[m + 1] ?? "" : said?.[2] ?? "", meta: said?.[1] ?? "" }];
    }
    case "tag": {
      if (has(rest, "-d", "--delete")) return [{ icon: "delete", tone: "err", label: "Deleted tag", subject: p.join(" "), meta: "" }];
      if (!p.length || has(rest, "-l", "--list", "-n", "--contains", "--points-at")) return [];
      return [{ icon: "tag", tone: "acc", label: "Tagged", subject: p[0], meta: p[1] ? short(p[1]) : "" }];
    }
    default:
      return [];
  }
}

function ghRows(words: string[], output: string): Row[] {
  const w = unwrap(words);
  const [, what, sub] = w;
  const url = PR_URL.exec(output);
  const p = pos(w.slice(3), /^(-t|--title|-b|--body|-B|--base|-H|--head|-F|--body-file|-R|--repo|-l|--label|-a|--assignee|-r|--reviewer|-m|--milestone|-n|--notes)$/);
  const flag = (...f: string[]) => { const k = w.findIndex((x) => f.includes(x)); return k >= 0 ? w[k + 1] ?? "" : ""; };
  if (what === "pr" && sub === "create") {
    return [{ icon: "pr", tone: "ok", label: "Opened pull request", subject: flag("-t", "--title") || (url ? "" : ""), meta: url ? `#${url[1]}` : flag("-B", "--base") ? `into ${flag("-B", "--base")}` : "", url: url?.[0], landed: !!url }];
  }
  if (what === "pr" && sub === "merge") return [{ icon: "merge", tone: "purple", label: "Merged pull request", subject: p[0] ? `#${p[0].replace(/^.*\//, "")}` : "", meta: has(w, "--squash", "-s") ? "squash" : has(w, "--rebase", "-r") ? "rebase" : "" }];
  if (what === "pr" && sub === "checkout") return [{ icon: "switch", tone: "purple", label: "Checked out pull request", subject: p[0] ? `#${p[0].replace(/^.*\//, "")}` : "", meta: "" }];
  if (what === "pr" && sub === "close") return [{ icon: "delete", tone: "err", label: "Closed pull request", subject: p[0] ? `#${p[0]}` : "", meta: "" }];
  if (what === "release" && sub === "create") return [{ icon: "release", tone: "ok", label: "Released", subject: p[0] ?? "", meta: "", url: /https?:\/\/\S+\/releases\/\S+/.exec(output)?.[0] }];
  if (what === "repo" && sub === "clone") return [{ icon: "clone", tone: "blue", label: "Cloned", subject: (p[0] ?? "").split("/").pop() ?? "", meta: "" }];
  if (what === "repo" && sub === "sync") return [{ icon: "pull", tone: "blue", label: "Synced", subject: p[0] ?? "fork", meta: "" }];
  return [];
}

/** The rows a command makes, in the order it runs them; `sh -c "…"` read through. */
export function rowsOfCommand(command: string, output = ""): Row[] {
  const out: Row[] = [];
  for (const words of bashSegments(command)) {
    const w = unwrap(words);
    const head = (w[0] ?? "").split("/").pop();
    if ((head === "bash" || head === "sh" || head === "zsh") && w.some((x) => /^-[a-z]*c$/.test(x))) {
      out.push(...rowsOfCommand(w[w.findIndex((x) => /^-[a-z]*c$/.test(x)) + 1] ?? "", output));
    } else if (head === "git") out.push(...gitRows(w, output));
    else if (head === "gh") out.push(...ghRows(w, output));
  }
  return out;
}

/** Held before it ran: the git level refused it (the Bash hook, or git's own hook on OFF),
 *  or you answered Deny on its card. */
export const refusedBy = (output: string): boolean =>
  /Mystical refused|git level is OFF|doesn't want to proceed with this tool use/i.test(output);

/** Every git action the turn's Bash calls took, in order. `ended`: a call with no
 *  answer in a finished turn ran on a recording from before answers were kept. */
export function gitActsOf(events: readonly Ev[], ended = false): GitAct[] {
  const done = new Map<string, Ev>();
  for (const e of events) if (e.type === "tool_done" && e.id) done.set(e.id, e);
  const acts: GitAct[] = [];
  events.forEach((e, i) => {
    if (e.type !== "tool" || e.name !== "Bash") return;
    const cmd = e.detail ?? e.summary ?? "";
    if (!/\b(git|gh)\b/.test(cmd)) return;
    const d = e.id ? done.get(e.id) : undefined;
    const output = d?.output ?? "";
    const rows = rowsOfCommand(cmd, output);
    const refused = !!d?.is_error && refusedBy(output);
    // A chain that failed: what printed its own proof of landing landed; the first one that
    // didn't is the one that failed, and what comes after it never ran, so it isn't shown.
    let broke = false;
    for (const { landed, ...r } of rows) {
      if (broke) break;
      const status: GitStatus = !d ? (ended ? "ok" : "running") : refused ? "refused" : !d.is_error || landed ? "ok" : "failed";
      if (status === "failed") broke = true;
      acts.push({ ...r, label: status === "ok" ? r.label : TRIED[r.label] ?? r.label, i, status });
    }
  });
  return acts;
}
