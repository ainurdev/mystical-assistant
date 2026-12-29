# Rivendell jobs on the phone (TEAM-01 to TEAM-05)

What a paired desktop's queue holds and how its jobs ended, for one desktop at a time. **It only reads.** The way on is
the job's own chat, where questions and approvals have their cards. Checked against desktop `89bc66d1`.

Not here: a project's tasks (TEAM-06, `rivendellTasks`), the team in a chat, Butler, the chat screen.

| Part | What it is |
|---|---|
| `shared/rivendellJobs/` | reader, states, words. No React, no clock, no storage |
| `mobile/src/rivendellJobs/` | the native panel |
| `contract/rivendellJobs/real_answers.py` | runs the bridge's own code on invented jobs, writes or compares `answers.json` |
| `contract/rivendellJobs/mock.ts` | jobs for the mock desktops, development only |
| `contract/rivendellJobs/rivendellJobs.check.ts` | the reader against the recorded answers, the mock against them too |

## What it asks

`GET /node/info`, `rivendell/queue`, `sessions`, `running`; and, at a press on the chat's button,
`GET /node/info` again and `sessions/<id>?tail=1`. Opening the panel, coming back and every 15 seconds are the first
four, in that order. All go over the app's own signed, pinned link; the desktop checks the phone's access on each. The
queue and `running` need full access (`admin`). With `work` a phone sees only the jobs that have a chat, and the panel
says so. With `run` it sees nothing.

`GET rivendell` isn't read: it carries addresses, folders and masked tokens, and its status text can quote an address
with a token in it. So the panel can't say whether a connection is up, and says that.

## What lets a chat open

The reply of that press, and only while the page is still open on the same job. The desktop has to be this one, the phone
still let in, and the chat's origin and the connection, kind and request on its record the same as when the job was
shown. A later round keeps its first round's chat, so the record is compared with the record, not with the row. If any
of it differs or can't be read, nothing opens and the page says so. If the access ended, the jobs go from the screen.

## Why there is no accept or reject

`POST rivendell/queue` takes `{op, instance_id, key}`. That isn't enough to agree to something safely:

- The row doesn't say who asked, which checkout is used, or whether the run would be locked. The desktop learns the last
  one only when it claims the job.
- No field ties a yes to what was on the screen.
- `{ok: true}` comes before the claim. When another bridge already has the job the answer is the same, nothing runs and
  nothing says why.
- Two devices: the first answer counts, the second gets `{ok: false}`, which doesn't say what the first one was.
- A yes starts an agent that may use every tool without asking, with the desktop's own logins.

So the job's page says where to decide: Plugins on the desktop, under QUEUE, or its Telegram. A phone could offer it once
the desktop's row names those facts and its route takes a one-time id for that offer and reports the claim.

## How a state is told

| Shown | From |
|---|---|
| A teammate's job, runs only after a yes | held, `offered: true` |
| Waits its turn, starts by itself | held, `offered: false`. Idle is per connection |
| Question, approval, at work, taken but not finished | running, with what `running` says of its chat |
| No longer waiting, not known why | was held at the last look, on no list now |
| Rivendell has the answer / failed / never got the answer | the chat's `job.outcome` |
| Failed, needs a person | the desktop's fixed sentence about red checks, for an implementation only |
| No end on record | a chat without an outcome |

A failure's text can hold log lines, so it is matched on its known openings and never shown.

## Wiring (#62)

```tsx
import { RivendellJobs } from "../rivendellJobs";
import { createRivendellJobsClient } from "../../../shared/rivendellJobs/index.ts";

// One for each paired desktop, kept while it is paired, over the app's own link and client.
const jobs = useMemo(() => createRivendellJobsClient(link, desktopClient), [link, desktopClient]);
<RivendellJobs client={jobs} machine={machine} onOpenChat={(chatId, nodeId) => openChat(nodeId, chatId)} />
```

- It fills its parent and scrolls itself. The shell draws the head and keeps Android's Back for it; the job's page is a
  Modal with its own Back.
- `onOpenChat` must open the chat **of that machine**. Without it no button is offered.
- Unmount it when it isn't on screen: it asks every 15 seconds while the app isn't in the background.
- `waitingOn(board)` counts what needs a person, for a badge.

In `src/dev/mock.tsx`, after `addProjects` and `addProfiles`:

```ts
import { addRivendellJobs, demoRivendellJobs } from "../../../contract/rivendellJobs/mock.ts";
const jobs = addRivendellJobs(world, demoRivendellJobs());
```

Add `"MockRivendellJobs"` and `"Free delivery bar in the basket"` to `MOCK` in `scripts/check-production.mjs`, so a
release that holds this mock fails. Add `tsc -p ../contract/rivendellJobs/tsconfig.json` to `check`.

## On the emulator (#62)

1. Studio: five groups. Under Needs you, one question and one teammate's job.
2. Open the row "sample/shop" (Review): where to decide, and no accept button. Android Back returns to the list.
3. Open "Free delivery bar in the basket", tap its button twice fast: one chat opens, on Studio.
4. "Move the search to the header" says it needs a person. No link and no log line is on the page.
5. Laptop: only one job, and the note about full access.
6. With the page of "Show the stock on the product page" open: `jobs.get(IDS.studio)!.refile(JOBS.sent, { request: "x" })`,
   then its button. It refuses and stays. The same with `world.desktop(IDS.studio).setLevel("run")`: the jobs go.
7. Go to the background and back: the list is asked again. Lose the connection: the list stays, with its age.
   Remove the phone at the desktop: the list goes, also from an open page.
8. Largest text at 320 dp, light and dark, TalkBack: the title is read when a page opens, each row says its state in words.

## Limits

- After a yes on the desktop a job is on no list until its chat exists.
- Right after a desktop restart the chats come from a saved list. The panel says so.
- "No longer waiting" is known only while the panel stays open; leaving the app forgets it.
- Names of clients, tasks, files and pull requests are shown as plain text, with addresses taken out. A secret that
  somebody typed into such a name would show. A chat's own title isn't used: it can be made from the prompt.
- Nothing is stored or put on the clipboard, and no text can be selected. A screen reader says what is drawn, no more.
- The answers do carry links, failure text and, at a press, the chat's last turn. They are dropped as they are read.
