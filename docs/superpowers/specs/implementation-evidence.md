# Screenshots on an implementation's PR and task

R12 of the AI dev workflow benchmark: before a Rivendell implementation hands back, the agent
runs the app and shows the change, so reviewers and clients see it without checking out the
branch. Linear's coding sessions, Devin and Jules do the same.

## What happens

1. `_run_implementation` adds `rivendell_evidence.note()` to a trusted single-task prompt,
   after the goldfish review and before the operator's note. The note says when to take shots
   (only for a change a person can see), how (the session's own tools: `drive_page`, a headless
   browser, a simulator or device run), and where: `<checkout>/.mystical/evidence/<request id>/`,
   named `<view>.before.png` / `<view>.after.png`. The folder is made up front, and
   `.mystical/.gitignore` with it, so the shots never land in a commit.
2. When the run ends well (after the CI fix rounds), `_attach_evidence`:
   - reads the folder: PNG, JPEG, GIF, WebP, AVIF, regular files only, no links, each up to
     10 MB, at most 12;
   - finds the task's board (`GET /task-management/tasks/<task id>`, the id from the job's
     event) and uploads each image (`POST /task-management/projects/<board>/images`), which
     answers with a public link;
   - writes one Markdown section: a Before/After table per view that has both, a lone image
     otherwise, and a "Not attached" line for what was skipped;
   - puts it in the PR description between `<!-- mystical:evidence -->` marks, replacing an
     earlier section rather than stacking another (`gh pr view` / `gh pr edit --body-file`);
   - comments it on the task. If that comment fails, the section goes in the job's result
     instead, which Rivendell also shows on the task.

Any failure is logged and said in the result. It never fails the job.

## Why the bridge uploads, not the agent

The agent reaches Rivendell through its MCP's `write_route`, which carries JSON, not files, and
GitHub has no API that takes an image for a PR body. The bridge holds the token and already
sends a design build's page the same way.

## Left out

- **Recordings.** Rivendell's task images take stills only, and Mystical records webm. A
  recording in the folder is named as not attached; the session's chat still has it. Needs a
  Rivendell route that stores a clip and links it publicly.
- **Batches.** A start-work batch runs Rivendell's step prompts as they are, like the goldfish
  review. One PR for ten tasks wants its own layout.
- **Locked runs.** A run on a client's words has no network or MCP, so it has no app to drive
  and isn't asked.
- **Permissions.** The upload needs the token owner's write on the task's board (description or
  create) and the comment needs write on comments. Someone without them gets the "could not be
  attached" line in the result.
