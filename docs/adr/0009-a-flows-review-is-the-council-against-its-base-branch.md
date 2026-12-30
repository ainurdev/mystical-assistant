# A Flow's review is the Council, read against its Base branch

A **Flow**'s review **Step** is always the **Council**, on every path that has one: after MERGE (as before), and now on the here paths and FIX too, where it used to be `/ponytail-review` run in the chat that built the change. It reads the work since the **Feature branch**'s **Base branch**, the branch it was created from, not since the repo's default branch, and every council prompt carries the repo's CODING_STANDARDS.md when the repo has one. In apex on 2026-11-30, the old step had the author review their own work right after a compaction, named a base 1,896 commits away instead of the 1-commit `release/dashboard-v1`, and started a helper for a second read that the user waited half an hour for. Decided 2026-11-30 in the w11 grill.

## Considered Options

- **A fresh session running /ponytail-review** (not picked): this keeps ponytail's review skill, but it needs new plumbing to start the session, wait for it and carry its report back. The Council already starts fresh reviewers with the diff and loops the fixes back to the author.
- **Base = nearest branch only** (not picked): it is simpler, but it can pick a sibling feature branch cut from the same point. The order is: the base the Flow recorded when it made the branch, then git's reflog "Created from", then the nearest merge-base among local branches, then the default branch.

## Consequences

- The here paths' REVIEW follows the Flow's REVIEW chip alone and no longer depends on the PONYTAIL switch. AUDIT stays ponytail's.
- With no Reviewer switched on, or nothing to read, the step is passed over with one line in the chat saying so.
- Work that is on its Base branch already (live from the build, or its pull request merged with a merge commit) is still read: the base is taken as it stood before it held any of the build's commits, which the reflogs tell (`git.work_start`).
- The COUNCIL tab's push review keeps its own base (the upstream, then the default branch): what a push would send is a different question from what this branch changed.
- A ticket session still reviews its own diff with ponytail before its StepDone. The council after MERGE is the fresh read for ticket paths.
