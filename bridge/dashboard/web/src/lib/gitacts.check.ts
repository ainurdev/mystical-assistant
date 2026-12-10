// Run: node bridge/dashboard/web/src/lib/gitacts.check.ts
// The git cards' reading: which commands are actions, what each row says, and its status.
import { gitActsOf, rowsOfCommand } from "./gitacts.ts";

const ok = (cond: boolean, what: string) => {
  if (!cond) throw new Error(`FAIL: ${what}`);
  console.log(`ok - ${what}`);
};
const eq = (got: unknown, want: unknown, what: string) =>
  ok(JSON.stringify(got) === JSON.stringify(want), `${what} — got ${JSON.stringify(got)}`);
const icons = (cmd: string, out = "") => rowsOfCommand(cmd, out).map((r) => r.icon);
const one = (cmd: string, out = "") => rowsOfCommand(cmd, out)[0];

// looking isn't doing
for (const c of ["git status", "git log --oneline | head", "git diff HEAD~1", "git branch", "git branch -a", "git stash list",
  "git worktree list", "git tag", "git add -A", "git restore --staged x.ts", "git reset", "git reset HEAD f.ts", "gh pr view 3", "grep -rn 'git push' docs/"]) {
  eq(icons(c), [], `"${c}" draws nothing`);
}

eq(icons("cd sub && git add . && git commit -m wip && git push -u origin feat/x"), ["commit", "push"], "a chain: one row per action, staging left out");
eq(one("git commit -m 'Fix it\n\nbody'"), { icon: "commit", tone: "acc", label: "Commit", subject: "Fix it", meta: "" }, "a commit not yet answered: its -m's first line");
const c = one("git commit -m x", "[feat/x 1a2b3c4d] Fix the thing\n 2 files changed");
eq([c.label, c.subject, c.meta], ["Committed", "Fix the thing", "1a2b3c4 · feat/x"], "a commit that landed reads git's own line");
eq(one("git commit --amend --no-edit", "[main abc1234] Old subject").label, "Amended", "an amend says so");

const p = one("git push origin main", "To github.com:me/x.git\n   88dcf21..b6a58cc  main -> main");
eq([p.tone, p.label, p.subject, p.meta], ["blue", "Pushed", "main", "origin · 88dcf21..b6a58cc"], "a push: branch, remote and range");
eq([one("git push --force-with-lease").tone, one("git push -f").label], ["warn", "Force-pushed"], "a force push is amber");
eq(one("git push", "Everything up-to-date").label, "Nothing to push", "an up-to-date push");
eq(one("git push origin --delete old").icon, "delete", "deleting a remote branch is a delete");

eq([one("git pull", "Updating a..b\nFast-forward\n 3 files changed").meta, one("git pull --rebase origin main").subject],
  ["fast-forward · 3 files", "origin main"], "a pull: how, and what");
eq(one("git fetch --all --prune").subject, "all remotes", "fetch all");

eq([one("git switch -c feat/x").label, one("git switch -c feat/x").subject], ["Created branch", "feat/x"], "switch -c makes a branch");
eq([one("git checkout -b feat/y main").label, one("git checkout -b feat/y main").meta], ["Created branch", "from main"], "checkout -b, and where from");
eq([one("git checkout main").label, one("git checkout release/1.2").subject], ["Switched to", "release/1.2"], "checkout of a branch is a switch");
eq([one("git checkout -- app.ts").tone, one("git checkout .").label, one("git checkout src/app.ts").icon], ["err", "Discarded changes", "discard"],
  "checkout of files throws changes away, in red");
eq(one("git branch feat/z").label, "Created branch", "git branch NAME");
eq([one("git branch -D old").tone, one("git branch -D old").meta], ["err", "forced"], "git branch -D");
eq([one("git worktree add ../wt/feat -b feat/q").subject, one("git worktree add ../wt/feat -b feat/q").meta], ["feat", "new branch feat/q"], "a worktree");

eq(icons("git stash && git pull && git stash pop"), ["stash", "pull", "unstash"], "stash around a pull");
eq(one("git stash push -m 'wip x'").subject, "wip x", "a stash's message");
eq(one("git reset --hard origin/main").tone, "err", "reset --hard is red");
eq(one("git reset --soft HEAD~1").tone, "warn", "reset --soft is amber");
eq(one("git merge feat/x", "Updating a..b\nFast-forward").meta, "fast-forward", "a merge");
eq(one("git rebase main", "CONFLICT (content): x").meta, "conflicts", "a rebase that stopped on conflicts");
eq(one("git tag v1.2.0").subject, "v1.2.0", "a tag");
eq(icons("bash -c 'git commit -m x && git push'"), ["commit", "push"], "read through sh -c");
eq(icons("GIT_EDITOR=true /usr/bin/git -C repo rebase --continue"), ["rebase"], "env and a full path and -C");

const pr = one("gh pr create --title 'Add cards' --base main", "https://github.com/me/x/pull/42\n");
eq([pr.icon, pr.tone, pr.subject, pr.meta, pr.url], ["pr", "ok", "Add cards", "#42", "https://github.com/me/x/pull/42"], "a PR, its number and link");
eq(one("gh pr merge 42 --squash").label, "Merged pull request", "gh pr merge");

// status
const ev = (cmd: string, done?: { output?: string; is_error?: boolean }) => {
  const out: { type: string; name?: string; summary?: string; id?: string; output?: string; is_error?: boolean }[] =
    [{ type: "tool", name: "Bash", summary: cmd, id: "t1" }];
  if (done) out.push({ type: "tool_done", id: "t1", ...done });
  return out;
};
eq(gitActsOf(ev("git commit -m x")).map((a) => a.status), ["running"], "no answer yet: running");
eq(gitActsOf(ev("git commit -m x"), true).map((a) => a.status), ["ok"], "an old recording with no answer: ok");
eq(gitActsOf(ev("git commit -m x && git push", { is_error: true, output: "Mystical refused this commit: this chat's git level is OFF" })).map((a) => a.status),
  ["refused", "refused"], "a refusal holds the whole command");
eq(gitActsOf(ev("git commit -m x && git push", { is_error: true, output: "[main 1234567] x\nerror: failed to push some refs" })).map((a) => a.status),
  ["ok", "failed"], "a chain that broke: what landed landed, the push failed");
eq(gitActsOf(ev("git pull && git switch -c x", { is_error: true, output: "fatal: Need to specify how to reconcile divergent branches." })).map((a) => a.status),
  ["failed"], "what comes after the step that failed never ran, so isn't shown");
eq(gitActsOf(ev("git push", { is_error: true, output: "The user doesn't want to proceed with this tool use." })).map((a) => a.status),
  ["refused"], "a Deny on the card is a refusal");
eq(gitActsOf([{ type: "tool", name: "Read", summary: "git.ts", id: "a" }, { type: "text" }, ...ev("git status", { output: "" })]), [], "nothing git-ish: no rows");
eq(gitActsOf([{ type: "text" }, ...ev("git push", { output: "" })])[0].i, 1, "a row points at its tool event");

eq(gitActsOf(ev("git push origin master", { is_error: true, output: "Mystical refused this push" }))[0].label, "Push", "a held push says Push, not Pushed");
eq(gitActsOf(ev("git commit -m x"))[0].label, "Commit", "a commit still running says Commit");
eq(gitActsOf(ev("git push -u origin feat/x", { output: "" }))[0].label, "Pushed", "one that landed is past tense");
const u = one("git push -u origin fix/x", " * [new branch]      fix/x -> fix/x");
eq([u.subject, u.meta], ["fix/x", "origin · new branch"], "push -u: -u is a flag, origin the remote");
