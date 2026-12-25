/** What a person reads: problems, what a step would do, what became of it, and drafts for the agent. */
import { inNextCommit, partly, type Doing, type FileRow, type GitProblem, type GitState, type Place, type Review, type Settled } from "./client.ts";
import type { OpenWrite } from "./memory.ts";
import type { AgentLevel, PrWire } from "./wire.ts";

export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const sentence = (s: string): string => { const t = s.trim(); return t ? `${t[0]!.toUpperCase()}${t.slice(1)}${/[.!?…]$/.test(t) ? "" : "."}` : "It gave no reason."; };
/** Git's last words, not the forty lines a hook printed. */
const brief = (s: string): string => { const lines = s.trim().split("\n"); return lines.length > 6 ? ["…", ...lines.slice(-6)].join("\n") : sentence(s); };

export const nameOf = (p: Place): string => (p.main ? `the main checkout, on ${p.branch ?? "no branch"}` : p.branch ?? "a checkout on no branch");

export function sayGitProblem(p: GitProblem, desktop: string): string {
  switch (p.kind) {
    case "unreachable": return `Can't reach ${desktop}. Nothing was changed.`;
    case "uncertain": return `${desktop} didn't say how it ended, so it may or may not have been done.`;
    case "wrong_machine": return `Another machine answers at ${desktop}'s address. Nothing was sent to it.`;
    case "address": return `Check ${desktop}'s address first.`;
    case "not_paired": return `This phone isn't paired with ${desktop}.`;
    case "refused": return p.why === "unpaired" ? `${desktop} removed this phone. Pair it again to go on.`
      : p.why === "network" ? `${desktop} doesn't let this phone in over this network.`
        : p.why === "clock" ? `The clocks of this phone and ${desktop} are too far apart.` : `${desktop} refused this phone's signature.`;
    case "access": return `This phone's access on ${desktop} doesn't include that. Someone can change it there, under Paired devices.`;
    case "unavailable": return `${desktop} runs a Mystical that doesn't have this.`;
    case "off": return `This is switched off on ${desktop}.`;
    case "desktop": return `${desktop} couldn't read that just now.`;
    case "unbound": return `${desktop} can't check that a change is still the one you looked at. Nothing was sent.`;
    case "declined": return `${desktop} said no: ${brief(p.message)}`;
    default: return sentence(p.message);
  }
}

/** The one line over the panel: where this checkout stands, by what was read last. */
export function standing(s: GitState): string {
  const n = s.files.length, conflicts = s.files.filter((f) => f.conflict).length, base = s.ledger?.ref ?? "";
  if (conflicts) return `${plural(conflicts, "file")} with a conflict`;
  if (n) return `${plural(n, "changed file")}, not committed`;
  if (!s.place.branch) return "Nothing changed. On no branch.";
  if (s.ahead && s.behind) return `${s.ahead} here and ${s.behind} on ${s.upstream}: both moved`;
  if (s.behind) return `${s.upstream} has ${plural(s.behind, "new commit")}`;
  if (s.upstream ? s.ahead : s.unpublished) return s.upstream ? `${plural(s.ahead, "commit")} not pushed` : `Not on origin yet, ${plural(s.unpublished!, "commit")}`;
  if (!s.upstream) return s.unpublished === null ? "All committed. No remote here." : "All committed. Not on origin.";
  return base && s.ledger!.ahead ? `Pushed. ${plural(s.ledger!.ahead, "commit")} ahead of ${s.ledger!.base}.` : "All committed and pushed.";
}

/** What to show before a yes. `lines` say what happens, `cares` what can go wrong or can't be taken back. */
export interface Said { title: string; lines: string[]; cares: string[]; yes: string }

/** Before the remote is asked: it leaves that desktop, and it isn't read-only there. */
export const sayFetch = (p: Place, desktop: string): Said => ({
  title: "Ask the remote what is new?",
  lines: [
    `${desktop} contacts this repository's remote over the network, with its own sign-in, and downloads what is new there. Nothing is pushed or merged, and no file changes.`,
    `It moves what ${desktop} remembers of the remote's branches, such as origin/main. All worktrees of ${p.project} share that, so what there is "to bring in" can change in each of them, for whoever works there.`,
  ],
  cares: ["Git settings of that repository count too: they can make it remove remembered branches, or update others."],
  yes: "Ask the remote",
});

export function sayReview(r: Review, desktop: string): Said {
  const { doing: d, state: s, place: p } = r, where = `${desktop}, in ${p.path}`, cares: string[] = [], up = s.upstream || `origin/${p.branch}`;
  const local = p.main ? ["This is the project's main checkout, not a worktree."] : [];
  switch (d.do) {
    case "stage": case "unstage": {
      const both = d.files.filter(partly).map((f) => f.path);
      return { title: `${d.do === "stage" ? "Stage" : "Unstage"} ${plural(d.files.length, "file")}?`, yes: d.do === "stage" ? "Stage" : "Unstage", lines: [`On ${where}.`],
        cares: both.length ? [`${both.join(", ")} ${both.length === 1 ? "has" : "have"} staged and unstaged edits. ${d.do === "stage" ? "The staged version is replaced by the one in the folder." : "The staged version is dropped. The file in the folder stays as it is."}`] : [] };
    }
    case "discard": {
      const f = d.file;
      return { title: f.isNew && !f.from ? `Delete ${f.path}?` : f.from ? `Undo the move of ${f.from}?` : `Throw away the edits in ${f.path}?`, yes: f.isNew && !f.from ? "Delete the file" : "Throw them away",
        lines: [`On ${where}.`, f.from && f.isNew ? `${f.from} comes back as it was, and ${f.path} is deleted with its edits.` : f.isNew ? "Git has no copy of it." : partly(f) ? "Its staged part stays. The edits after that go." : "It goes back to the last version git has."],
        cares: ["This can't be undone, on the phone or the desktop."] };
    }
    case "commit": {
      const both = s.files.filter(partly).map((f) => f.path), left = s.files.filter((f) => !f.staged).length, base = s.ledger?.base === "" && s.ledger.branches.length > 0;
      if (d.what === "staged" && both.length) cares.push(`Only the staged part of ${both.join(", ")} goes in.`);
      if (d.what === "staged" && left) cares.push(`${plural(left, "other file")} ${left === 1 ? "stays" : "stay"} out.`);
      if (base) cares.push(`${p.branch} is the branch others go into.`);
      const n = d.what === "all" ? s.files.length : s.files.filter((f) => f.staged).length;
      return { title: `Commit ${plural(n, "file")} to ${p.branch}?`, yes: "Commit", lines: [`On ${where}. It isn't pushed.`, "The repository's own hooks run there and can refuse it."], cares: [...local, ...cares] };
    }
    case "draft": {
      const files = inNextCommit(s), both = files.filter(partly).map((f) => f.path), whole = files.filter((f) => f.isNew).length;
      if (both.length) cares.push(`${both.join(", ")} ${both.length === 1 ? "is" : "are"} only partly staged. The unstaged edits are sent too, and the message can describe edits this commit leaves out.`);
      if (whole) cares.push(`${plural(whole, "new file")} ${whole === 1 ? "goes" : "go"} whole.`);
      return { title: "Let a model write the message?", yes: "Send and write", cares: [...cares, "Passwords and keys in the changes are not taken out."],
        lines: [`${desktop} sends the changes in ${plural(files.length, "file")} to its Claude account, up to 8,000 characters. This uses that account.`, "The files go as they are at that moment, with an edit someone makes right now.", "The text goes in the message box. Nothing is committed."] };
    }
    case "push": {
      const n = s.upstream ? s.ahead : s.unpublished ?? 0;
      if (s.upstream && s.upstream.split("/").slice(1).join("/") !== p.branch) cares.push(`The branch there has another name: ${s.upstream}.`);
      if (s.files.length) cares.push(`${plural(s.files.length, "changed file")} ${s.files.length === 1 ? "isn't" : "aren't"} committed and ${s.files.length === 1 ? "stays" : "stay"} on ${desktop}.`);
      return { title: s.upstream ? `Push ${plural(n, "commit")} to ${up}?` : `Publish ${p.branch} on origin?`, yes: s.upstream ? "Push" : "Publish",
        lines: [`From ${where}, with that desktop's login.`, s.upstream ? "Whoever can read the remote can read them." : `This makes a new branch there${n ? `, with ${plural(n, "new commit")}` : ""}.`, "It is never forced."], cares };
    }
    case "pull": return { title: `Bring in ${plural(s.behind, "commit")} from ${up}?`, yes: "Pull", lines: [`Files change on ${where}.`, "Exactly the commits listed here. Newer ones wait.", "It only moves forward. If it can't, nothing changes."], cares: [...local, ...busyFolder(s)] };
    case "merge": return { title: `Merge ${up} into ${p.branch}?`, yes: "Merge", lines: [`Files change on ${where}, and a merge commit is made.`, `${plural(s.behind, "commit")} from there, ${plural(s.ahead, "commit")} here. A test merge found no clash.`, "Nothing is pushed."], cares: [...local, ...busyFolder(s)] };
    case "update": return { title: `Bring ${s.ledger!.ref} into ${p.branch}?`, yes: "Merge it in", lines: [`Files change on ${where}, and a merge commit can be made.`, `${plural(s.ledger!.behind, "commit")} from ${s.ledger!.ref}. The desktop tests the merge first. If files clash, nothing changes.`, "Nothing is pushed."], cares: busyFolder(s) };
    case "undo": return { title: "Take back the last commit?", yes: "Take it back", lines: [`"${r.commit!.subject}", on ${where}.`, "Its changes stay, staged."], cares: [`As far as ${desktop} knows, it was never pushed.`] };
    case "pr": {
      if (s.files.length) cares.push(`${plural(s.files.length, "changed file")} ${s.files.length === 1 ? "isn't" : "aren't"} committed and won't be in it.`);
      return { title: `Open a pull request into ${s.ledger!.base}?`, yes: "Push and open it", lines: [`${plural(s.ledger!.ahead, "commit")} from ${p.branch}, from ${where}.`, "The branch is pushed first. Then GitHub makes the pull request, under that desktop's GitHub login.", "Whoever can see the repository can see it and is told as GitHub does."],
        cares: [...cares, "If GitHub refuses, the branch has been pushed all the same."] };
    }
  }
}
const busyFolder = (s: GitState): string[] => (s.files.length ? [`${plural(s.files.length, "file")} there ${s.files.length === 1 ? "has" : "have"} changes that aren't committed. Git stops if they are in the way.`] : []);

const DONE: Record<Doing["do"], string> = { stage: "Staged.", unstage: "Unstaged.", discard: "Thrown away.", commit: "Committed. Not pushed yet.", draft: "The message is in the box. Read it before you commit.", push: "Pushed.", pull: "Up to date with the remote.", merge: "Merged. Not pushed yet.", update: "Brought in. Not pushed yet.", undo: "Taken back. Its changes are staged.", pr: "The pull request is open." };
export const sayDone = (d: Doing): string => DONE[d.do];
const WHAT: Record<Doing["do"] | "fetch", string> = { fetch: "Asking the remote", stage: "Staging", unstage: "Unstaging", discard: "Throwing edits away", commit: "The commit", draft: "The message", push: "The push", pull: "The pull", merge: "The merge", update: "The merge", undo: "Taking the commit back", pr: "The pull request" };
export const sayOpen = (w: OpenWrite, desktop: string): string => `${WHAT[w.do]} got no answer from ${desktop}. It may have been done. Look before you do anything else here.`;
export const saySettled = (s: Settled, desktop: string): string =>
  s.write.do === "fetch" ? (s.outcome === "unknown" ? `${desktop} has been to the remote since. Whether that was this request, and whether it got all, isn't certain. What it knows now is shown here.`
    : `${desktop} shows no sign of it so far. It may still be running there. Nothing is asked again unless you do.`)
  : s.outcome === "done" ? `It was done. ${DONE[s.write.do]}`
    : s.outcome === "not_seen" ? `${desktop} shows no sign of it so far. It may still be running there, so give it a moment and look again before you repeat it.`
      : "Something changed there, but it isn't certain that this was it. Look at the history before you go on.";

/**
 * Why this phone only looks, on a desktop that can't check a write against what was seen.
 * With the way on: at the desktop, in exactly this folder.
 */
export function sayFinish(s: GitState, desktop: string): { title: string; lines: string[] } {
  const p = s.place, staged = s.files.filter((f) => f.staged).length, todo: string[] = [];
  if (s.files.some((f) => f.conflict)) todo.push("settle the conflicts");
  else if (s.files.length) todo.push(p.branch ? (staged ? `commit the ${plural(staged, "staged file")}` : "stage what you want and commit it") : "switch to a branch before you commit");
  if (p.branch && s.behind) todo.push(`bring in ${plural(s.behind, "commit")} from ${s.upstream}`);
  else if (p.branch && (s.upstream ? s.ahead : s.unpublished)) todo.push("push");
  return { title: `Finish on ${desktop}`, lines: [
    `This phone doesn't stage, commit, push, merge or throw anything away on ${desktop}. That desktop can't check that the branch and the files are still the ones you saw here, and could take others.`,
    ...(todo.length ? [`There, in the Git tab of ${p.path}: ${todo.join(", then ")}.`] : []),
    "What you write here stays while the app is open.",
  ] };
}

/** What the agent may do by itself. A person's own buttons are never held by it, here or on the desktop. */
export const AGENT_LEVEL: Record<AgentLevel, { label: string; text: string }> = {
  off: { label: "Off", text: "The agent can't commit or push" },
  ask: { label: "Ask", text: "A commit or push asks you first" },
  commit: { label: "Commit", text: "It commits by itself. A push asks you first" },
  push: { label: "Push", text: "It commits and pushes by itself" },
};

export function sayPr(pr: PrWire): { text: string; tone: "ok" | "bad" | "care" | "quiet" } {
  switch (pr.status) {
    case "merged": return { text: `Merged into ${pr.base}`, tone: "quiet" };
    case "closed": return { text: "Closed", tone: "quiet" };
    case "conflicts": return { text: `Conflicts with ${pr.base}`, tone: "bad" };
    case "failing": return { text: plural(pr.failed, "check failed", "checks failed"), tone: "bad" };
    case "changes": return { text: `${pr.review?.by || "A reviewer"} asked for changes`, tone: "care" };
    case "running": return { text: `${plural(pr.running, "check")} running`, tone: "quiet" };
    case "ready": return { text: "Ready to merge on GitHub", tone: "ok" };
    default: return { text: pr.draft ? "Draft" : "Waiting for a review", tone: "quiet" };
  }
}
/** Only a page on github.com is opened from an answer. */
export const webUrl = (url: string): string | null => (/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+(\/[\w./?=&#%-]*)?$/.test(url) ? url : null);

// ── Drafts for the chat. They go in the composer; a person reads and sends them. ──

/** The failing checks with the end of their logs, as the dashboard writes it (lib/prchip.ts failureMessage). */
export function failureDraft(pr: PrWire): string {
  const bad = pr.checks.filter((c) => c.state === "fail"), out = [`Checks failed on PR #${pr.number}, branch ${pr.head} (${bad.length}): ${pr.url}`];
  for (const c of bad) out.push("", `${c.name}${c.url ? `: ${c.url}` : ""}`, c.log ? `\`\`\`\n${c.log}\n\`\`\`` : "(no log here, open the link)");
  return out.join("\n");
}
export function reviewDraft(pr: PrWire): string {
  const r = pr.review;
  if (!r) return "";
  return [`${r.by || "A reviewer"} asked for changes on PR #${pr.number}, branch ${pr.head}: ${pr.url}`, ...(r.body ? ["", r.body] : []), ...r.comments.map((c) => `\n${c.path}${c.line ? `:${c.line}` : ""}\n${c.body}`)].join("\n");
}
export const issueDraft = (i: { number: number; title: string; url: string; body: string }): string => [`Issue #${i.number}: ${i.title}`, i.url, ...(i.body.trim() ? ["", i.body.trim()] : [])].join("\n");
export function clashDraft(p: Place, from: string, files: string[]): string {
  return [`Merging ${from} into ${p.branch} would clash in:`, ...files.map((f) => `- ${f}`), "", `Merge it in ${p.path} and settle the conflicts. Don't push.`].join("\n");
}

export const fileSays = (f: FileRow): string => [f.conflict ? "conflict" : f.isNew ? (f.from ? "moved" : "new") : f.status === "D" ? "deleted" : f.from ? "moved" : f.status === "A" ? "new" : "changed",
  partly(f) ? "partly staged" : "", f.from ? `from ${f.from}` : ""].filter(Boolean).join(", ");

/** A request for the chat's agent, with what it has to find there first. It asks for a commit or push as that desktop's level says. */
export function askAgentDraft(s: GitState, d: { do: "commit"; message: string } | { do: "push" } | { do: "pr"; title: string; body: string }): string {
  const p = s.place, staged = s.files.filter((f) => f.staged), files = staged.length ? staged : s.files;
  const first = `Work only in ${p.path}. First check that it is on ${p.branch} at commit ${p.head}. If it isn't, change nothing and tell me.`;
  if (d.do === "commit") return [first, "", staged.length ? "Then check that exactly these files are staged, and commit only what is staged:" : "Then check that exactly these files have changed, and commit them:", ...files.map((f) => `- ${f.path}${partly(f) ? " (only its staged part)" : ""}`), "", "Message:", d.message.trim(), "", "If the files differ, change nothing and tell me. Don't push."].join("\n");
  if (d.do === "push") return [first, "", `Then push ${p.branch}, up to exactly that commit. Don't force, and don't push another branch.`].join("\n");
  return [first, "", `Then push ${p.branch} up to exactly that commit and open a pull request into ${s.ledger?.base ?? "its base"}.`, "", `Title: ${d.title.trim()}`, ...(d.body.trim() ? ["", d.body.trim()] : [])].join("\n");
}
