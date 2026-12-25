# Next steps on the phone (AUTO-09)

What a paired desktop suggests to do next in one project: read it, or put a suggestion into an empty New chat. It opens from a chat's Project tab. **The phone only reads.** A new look is started on the desktop.

| Folder | What | Ships |
| --- | --- | --- |
| `shared/nextSteps/` | The client and the words. No storage, log or timer | yes |
| `mobile/src/nextSteps/` | `NextStepsRow`, `NextStepsPage`, and when words may go into New chat (`newChat.ts`) | yes |
| `contract/nextSteps/` | Mock, recorder, recorded answers, check, two patches that aren't applied | **never** |

## Which feature this is

Read at `89bc66d1`. **AUTO-09 is the desktop's Next up** (`bridge/nextup.py`), the same one that #113 names. It isn't:

- the flow's next step, AUTO NEXT STEPS (`nextstep`, FLOW), which starts turns by itself;
- NEXT UP in the Rivendell panel (a to-do list of that service) or in the almanac (limit resets);
- a branch row's one next step (GIT).

It has one switch, `nextup` in Settings ▸ AI, off at first. It isn't part of Experimental.

| | Desktop | Phone |
| --- | --- | --- |
| List | Every project used in the last days, ranked together | One project. The desktop's route takes a project, and its look across all fills the same per-project lists |
| Switched off | The page is hidden | Says so and shows nothing, also when an old list is still there |
| Start | Makes a chat and sends at once | Puts the words in New chat. A person sends them |
| Look again | ↻ REFRESH in Next up, from the command palette ("Go to Next up"): each project used in the last week whose Git state moved, up to 6, then a ranking. The Mini App's NEXT UP and the bot's `/next` do the same | **Not offered.** The page says where to do it and why |
| Dismiss | A route, on no screen since the fresh panel lost its board | Not offered: the id is a place in the list, so it can hide another suggestion after the next look, and nothing undoes it |
| Review, Research, Polish | Kinds of the route, on no screen | Not offered |

The bot's `/next` and the Mini App's NEXT UP are untouched.

## Routes

All go through the app's one wrapped, signed link.

| Request | Level | Does |
| --- | --- | --- |
| `GET next?project=<key>&kind=next` | `admin` | Reads one file. No agent, no network |
| `GET projects`, `git/worktrees`, `git/branches` | `run`, `work` | #70's client: which project, which folder, which branch |

**Without a project both `next` routes mean every project**, also in a properly signed request. So the client asks nothing for an empty key, or one that desktop doesn't list right now. An item counts only when its `cwd` is that project's folder; others are counted and not shown.

## Why no look from the phone

`POST next {project, kind}` runs a paid agent. The real handlers of `89bc66d1` were asked with real signatures and invented projects, and no request can say which checkout it is meant for:

- The desktop takes any folder with a repository, also one that is in no list.
- A folder that lost its own repository but lies in a larger one counts as a repository: the agent would run there (read in the source, not run).
- It answers first and starts later, and looks at neither the list nor the access again. Withdrawn access doesn't stop it.
- The agent is told to stay in the project. Nothing holds it there.

The phone's checks before the request close none of these, and a warning doesn't either. It can come to the phone when the desktop takes the reviewed folder and head with the request and refuses anything else at the moment it runs. `answers.json` still has the desktop's answers to `POST next`, and `mock.ts` gives them: they are evidence of what the desktop does, and let a check count runs. Nothing in the app sends one. `next/dismiss` isn't sent either.

## Rules

- **Nothing by itself.** Opening the page reads once. No polling. When the desktop is looking the page says so, and "Read again" tells how it went.
- **Only `GET`.** `client.ts` has one function that asks, and it can't send anything else.
- **A control that outlives its page or review does nothing.** Back, a double tap and a late answer neither.
- **Text is text.** Titles can be an issue's that anybody wrote, or an old prompt. No links, no Markdown. Characters that hide or reorder others are taken out of the list; words with them, or that begin with `/` or `!`, can't be used here.
- **Use a suggestion:** a review with the desktop, project, branch, folder and the exact words. "Put in New chat" reads the list, the folder and its branch again. Changed, gone, switched off, less access, hidden project, other branch: it stops and says why. Then New chat opens at that desktop and project, with the main checkout picked. Nothing was sent.
- **New chat's own words stay.** With words in it, or a start on its way, the suggestion isn't put there. Open chats' drafts, cards, files and unsure sends aren't touched.
- **Two desktops** may have the same project key and the same ids. A client is one desktop's and refuses another's list.
- **Worktrees:** the list is the main checkout's, also from a chat in a worktree. The page says so. Suggestions for a worktree are in the desktop's Next up.
- **Lowered access, unpaired, paired anew, switched off, or the project off the app's list, also while access stays:** what was read goes, an open review too. **Offline:** it stays on the open page, marked, and nothing can be pressed.

## Wiring

`wiring.patch` fits #62 `76429f48`:

```sh
git apply --check contract/nextSteps/wiring.patch && git apply contract/nextSteps/wiring.patch
```

```ts
createNextSteps(link, desktops.projects(id))        // one for each paired desktop, dropped in `fresh`
<ProjectTab extra={<NextStepsRow …/>} />            // new and optional, above Worktrees
<NextStepsPage … listed={…} onWrite={(r) => string | null} />  // in `over`
nav.openSheet({ k: "new", machine, project, words })// `words` fill an empty message only
```

`listed` is whether the app's own list has the project on that desktop now.

`palette.patch` changes one line of #113 (`4da121d7`): Next up stays a desktop entry there, and the line names the Project tab.

### By hand in the shell, for #62

Tried together in one copy: `76429f48`, this, #113 `4da121d7`, #116 `523e1d72`, #119 `771041ee`. The siblings' own patches are made for `b3750f19`, so `git apply` won't do it. None excludes another. Keep every side:

| File | Keep |
| --- | --- |
| `shell/App.tsx` | All imports. In `fresh`: `butlers.forget`, `steps.delete`, `systems.delete`, `marks.forget`, `pins.forget`, and `handoff.forget(id)` after the loop. `ButlersProvider` and `ButlerShell`, with #113's `cleared`, inside #116's `AppearanceProvider` and `TileCtx.Provider`. `ProjectTab` with `extra`, `design` and `appearance` |
| `shell/App.tsx`, #113's `covered` | Add `\|\| (!!next?.on && paired(next.nodeId))` |
| `shell/Chat.tsx`, `projects/ProjectDetail.tsx` | The three props `appearance`, `extra`, `design`, and the Butler imports |
| `dev/mock.tsx` | Every mock on the one line, `addNextSteps` after `addProjects` |
| `package.json`, `scripts/check-production.mjs` | Every `tsc -p` and every word |

With #117 (`3f5dd802`) keep its wrapped pages in `over` and add `NextStepsPage` after them (tried on `b3750f19`). The patches of #103 and #104 weren't tried.

**No overlap** in `shared/node/` or `contract/{*.check.ts,README.md,answers.json,backend_check.py,mock/*}`: neither this, nor #113, #116 or #119 changes them. #62's stay as they are.

## For #84's map

Once wired and driven, `phone`: `reduced: reads what one project was last given and puts a suggestion into New chat; a new look, and the list across projects, stay on the desktop`, with `needs`: `desktop` and

```json
"proof": {"level": "check", "at": "mobile/src/nextSteps/NextSteps.tsx", "check": "contract/nextSteps/nextSteps.check.ts :: a suggestion ends as its exact words and the main checkout, and nothing is sent"}
```

The level goes up once somebody drove it on an emulator. Until then a slice `next-steps` on this branch. `POST next/dismiss` is on no surface at `89bc66d1`. In the handbook, `automations.md` still says that a new chat has a small board with four kinds and dismissing; the source has none.

## Limits

- A failed agent run leaves plain facts in the list, and the desktop doesn't say which it was.
- `generated` is one time for all kinds of a project, so a look at another kind, which no screen starts, makes the list read as newer than it is.
- A project whose folder is reached through a symbolic link can have an empty list here.
- A project without a chat has no Project tab, so no way in. #62 has no project page: a project in the sidebar folds or opens New chat, and one on a desktop's sheet opens New chat. An entry needs a page there first.
- The desktop's REFRESH covers every project used lately. It has no button for one project.
- An open New chat that got a suggestion keeps its words when the project goes afterwards, as any words there do. Start is checked by the app.

## Checks

```sh
TMPDIR=<a new folder> python3 -B contract/nextSteps/real_answers.py <a checkout of 89bc66d1>
cd mobile && node_modules/.bin/tsc --noEmit && node_modules/.bin/tsc -p tsconfig.checks.json && node_modules/.bin/tsc -p ../contract/nextSteps/tsconfig.json
node --import ../shared/themes/extless.mjs --test ../contract/nextSteps/nextSteps.check.ts
```

## On an emulator, for #62

Nothing here was drawn on a device. The wired app was driven in Node on React Native's own renderer with #117's `fabric.ts`: no layout, touch, keyboard or screen reader. With `wiring.patch` and the mock:

1. Studio, "Split the basket rules", About this chat, Project, Next steps: three suggestions, made 3 hours ago, and "A new look" with where to start one. No button for it. "Writes that left this phone" is unchanged to the end of step 8.
2. The third shows `<b>` and the link as plain text, and neither can be followed.
3. Open the second: words, folder and `main`. "Put in New chat", tapped twice quickly: New chat on Studio, Shop, main checkout, with the words. Back returns to the Project tab.
4. With those words left there, use another suggestion: it says that New chat holds words, and they are unchanged.
5. The reading list's project: two suggestions and "1 isn't shown". The first can't be used (`/clear`), the second is for another branch.
6. On a slow connection "Put in New chat", then Back at once: New chat stays closed and empty.
7. "Studio looks at Shop for 15 seconds, as if started there", Read again: it is looking. Wait, Read again: the newer list. Switch Next up off, Read again: the list goes.
8. Send `explain` in the chat, so that a card waits, and change that chat's profile with "Lose the reply to the next change of agent or profile", so that it is held. Use a suggestion: the card, the hold, the draft and the files are as they were.
9. Lower Studio to Work, unpair it, and "Studio doesn't answer", each with a review open: the review goes, or can't be pressed. Laptop lets this phone in at Work: only why not. Give it everything: its own one suggestion.
10. 200% text, 320 wide, a dark and a light theme, landscape. TalkBack: each row reads title, reason, size, branch, evidence; the review's title is read when it opens.
11. `npm run check:production`: `MockNextSteps` and "Invented step of another folder" are in the development build and in no release.
