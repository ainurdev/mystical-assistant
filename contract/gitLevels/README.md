# Git levels of a chat and of a project on the phone (SEC-03)

Whether agents may commit and push in one chat, or in every chat of one project, of a paired desktop. **It only shows.**
Desktop behaviour is read at `89bc66d1`. The desktop's own level is #79's (`shared/settings`): it is shown here too.

| Folder | What |
|---|---|
| `shared/gitLevels/` | Reads a level. Its words. No React, no storage, and no way to send anything but a GET. |
| `mobile/src/gitLevels/` | `createGitLevels` (one client per desktop) and `GitLevelPage`. |
| `contract/gitLevels/` | Recorder, recorded answers, dev-only mock, checks. |

## Who wins

The chat's own level, else its project's, else the desktop's, else Ask. The nearest one also wins when it allows **more**.
The page shows each of them, what holds now, and what would hold without the chat's or project's own.

## Why nothing is changed from here

A yes on the phone is for one chat or one project. No write at `89bc66d1`, and no taking away, can be held to that.
`real_answers.py` shows each row on the real handlers:

| Change | What it reaches | Can the phone be sure? |
|---|---|---|
| A chat's level, set or taken away | That chat. If it is a Butler, every task's own level too, replaced or taken away. The desktop looks at that after saving | No. Read as an ordinary chat without tasks, it can be a Butler with one at the write, and the answer is the same 200 |
| A retried task's old chat | As above | No. Refused as a Butler while its task has it, not after a retry |
| A helper's chat | As above | No. Refused as a Butler here, but not while it is set to run on another machine, and it stays one when it is back |
| A project's level, on this desktop | Nobody's own level. Chats and tasks without one follow it, which is what a project's level is for | Yes, that part |
| The same, where a chat's turns run elsewhere | Goes along with the next turn as that chat's own, and over its tasks' if it is a Butler there | No. By what it is there and then, days later too. Archived and old chats do this as well, and the project's list leaves them out |

A level that arrives there unchanged replaces nothing. Reading the role before and after the write only narrows this.
The two parts of a project's write can't be asked for one without the other, so it isn't offered either.

**What a desktop would have to offer first** (nothing of it is assumed here): a write that names its one scope and is refused,
in the same step as the save, when it would replace another chat's own level. And a turn's level that is kept apart from a chat's own
pick on the machine it arrives at, and never goes over tasks there.

**The desktop's own switch does the same as described above.** It isn't safer by itself. But a person there sees the board
and the other machines. So each page says what to look at before changing it there.

## Routes

| Route | Needs | Used for |
|---|---|---|
| `GET /node/info` | paired | The right desktop, and `admin`. Before everything else |
| `GET session/brief?session=` | admin | One chat's row: whose it is, its project, agent, whether it is a Butler or a task, and where its turns run. No messages |
| `GET projects` | run | That the project's exact key is there |
| `GET git-level?session=` or `?project=` | admin | The three picks |

A guest is always `run`, so `admin` means one of the owner's own devices. Below it the page says Unknown and points to the desktop.

## What is unknown

A copy of another machine's chat (for a phone's request the desktop answers with **its own** level), a teammate's chat or hosted
run (without its title), an origin or role this app doesn't know, and a project on another machine (`@…`).

- **Other agents.** Claude and Codex are checked before each command. Any other is held by Never only, and by Git's own hooks:
  `--no-verify`, or a command that runs none of them, gets through. The page says it on every level but the freest.
- **A damaged file of levels** reads like one with nothing in it. The page says so under "nobody picked one".
- It isn't a sandbox, and it doesn't hold a person's own commits.

## How the app uses it

`mobile/src/shell/App.tsx` makes one `createGitLevels` over the guarded link. The way in is "May agents commit and push?" on a chat's
Session tab, beside "Manage chat". A teammate's chat, or one nobody can place, has no such row.

- `target` is `{ scope: "chat", chatId }` or `{ scope: "project", key }`. From a chat the page has a button to its project's
  level, and Back returns to the chat. A project's own entry can be added where one is wanted.
- **The desktop's level** is a page of #79's settings: this page closes first, then the settings sheet opens at it. iOS shows one modal.
- **What the lists hear goes for this too** (`mobile/src/shell/standing.ts`): when a desktop removed this phone, lowered its access, or
  another machine answers at its address, `deny` closes the client and takes what is shown off the page. It stays off through later
  silence, and also when access is given back, until "Look again".
- `review` and `confirm` always answer "held", without asking the desktop anything. The app's link refuses every write of a
  level as well (`mobile/src/data/quiet.ts`), whoever asks.
- **Mock:** `demoGitLevels(world, addSettings(world))` in `src/dev/mock.tsx`, after every other part: a Butler made by #118 is one
  here too, and #73's mock answers each read of a level by itself, which would hide #79's and this one's. A real desktop has one
  `git-level` route. `check-production.mjs` looks for `MockGitLevels` and "Count the seed packets" in a release.

## Checks

```sh
node --test contract/gitLevels/gitLevels.check.ts
tsc -p contract/gitLevels/tsconfig.json
python3 -B contract/gitLevels/real_answers.py <a checkout of 89bc66d1> <an empty folder>
```

The last runs the real gate and handlers on invented chats, with network and processes cut off, and leaves its folder behind.
The signature, certificate and the hooks that enforce a level aren't covered here (`tests/test_gitlevel.py` has the hooks).

## On the emulator

1. Studio, "Tidy the reading list", Session tab, "May agents commit and push?": Never, set for its project. No level can be tapped,
   and "To change it" says why and where.
2. "The project's level", then Back: the chat again.
3. "Butler for the seed shop", its task "Count the seed packets", "Label the seed drawers" (runs elsewhere): each with its own reason.
   "Weigh the seed bags": the note about Kimi Code. A copy and a teammate's chat: Unknown.
4. "Make this chat a Butler" (#118), then "Look again" here: the reason is a Butler's now.
5. Change the desktop's level (#79) and open this again: it shows the new one.
6. Set Studio's access to work: Unknown. Leave the app and come back: it reads anew. Unpair with the page open: it closes.
7. Laptop, with the same chat id: Unknown at work, and nothing of Studio's.
8. Android Back on both pages. Text at 200% on 320 dp, a hardware keyboard, TalkBack: the title, and each fact read as one. Light and dark themes.
