# Rivendell project tasks on the phone (TEAM-06)

The desktop's Rivendell panel ▸ Tasks: the open board tasks of a chat's project, one task in full, and Work on it. Agents' jobs, TEAM-01 to 05, are `rivendellJobs`.

| Folder | What | Ships |
| --- | --- | --- |
| `shared/rivendellTasks/` | Readers, the client, the words of a draft, and the book that keeps one chat's visit. No React, nothing stored | yes |
| `mobile/src/rivendellTasks/` | `RivendellTasks`, the panel. From the app it uses only `../sidebar` and the shared folders | yes |
| `contract/rivendellTasks/` | The real handlers' answers, the mock, the checks | **never** |

Read from the desktop at `89bc66d1`. No package is needed, and no desktop change.

## Wiring

```tsx
// once, beside the other clients. pins.link is the app's wrapped link: never node.link itself.
const tasks = createTasks({ link: pins.link, desktop: (id) => app.desktop(id) });

// where a desktop is unpaired, paired anew or cleared (App.tsx `fresh`); null is every desktop
tasks.forget(id);
// where the app learns this phone's level on a desktop some other way. Null: it isn't known now
tasks.saw(nodeId, level);

<RivendellTasks book={tasks} machine={at.machine} chatId={at.ref.id}
  readable={mayReadThisChat} draft={draft} onDrafted={backToTheChat} onChat={openChat} />
```

| Prop | From | Left out |
| --- | --- | --- |
| `machine` | The app's own row, `{ id, name, state }`. `"removed"` puts all away | required |
| `readable` | False once this phone may not read the chat | required |
| `draft` | `({ nodeId, chatId, text }) => "placed" \| "occupied" \| "failed"`, synchronous. The same type as #92's | Work on it is explained as steps at the desktop |
| `onDrafted` | Shows the chat after "placed" | Stays on the task |
| `onChat` | `(chatId, nodeId) => void`, as `rivendellJobs`' `onOpenChat`: the shell's own way to open a chat of this desktop, with its own checks | No button |

It fills its parent, so give it a slot with a height, and don't put it in a `ScrollView`. A task is its own full-screen `Modal`, and Android's Back goes one step back in it. Mount it when a person opens it and unmount it when they go elsewhere: closing ends the visit. Don't call `find`, `agree`, `checkBranch` or `refresh` from an effect, a timer or the app's own refresh. The panel calls `tasks.suspend()` on `background`; call it too if the app has its own "left the screen".

```ts
// #62 owns this, and one function can serve #92 and this panel. It looks and fills in ONE synchronous step.
const draft: Draft = ({ nodeId, chatId, text }) => {
  if (s.nodeId !== nodeId || s.chatId !== chatId) return "failed";       // s: the ChatSession on screen
  if (!composerIsFree(s)) return "occupied";
  s.setDraft(text);
  return "placed";
};
```

`composerIsFree` is true only when all of this holds, read at that moment:

- the message box has no words, and no draft key is held for words of before
- no file is staged, being read or uploaded, or left in doubt
- no message is being sent, is waiting in doubt, or has a reply that was lost

Anything unknown counts as occupied. The words must go through the composer's own way to start a draft, so they get their own identity and never take over an earlier message's key. Whether `setDraft` alone does that wasn't looked at here: check it in #66 first, and until then leave `draft` out.

## What the desktop does

| Route under `/node/api/`, all `GET` and `admin` | What it makes the desktop ask |
| --- | --- |
| `rivendell/taskstate` | Rivendell, about this repository only, or nothing when it remembers |
| `rivendell/tasks` | Rivendell, about this repository. **When no project links it: about every project the connections can open**, and all their tasks come back, marked `everywhere` |
| `rivendell/task` | One task by id, and with the desktop's `gh` the first GitHub issue its description links to, in any repository |
| `rivendell/todolist` | One project's todolist |

`answers.json` has it from the real handlers: for `/notes`, which nothing links, the desktop asked for `other/bank` too and sent its task. Nothing in the request prevents that, and no route says beforehand whether a repository is linked: `taskstate` answers null for several reasons. So:

- The first press shows desktop, project, checkout and branch, and asks Rivendell nothing.
- **Every** press that reads the list has a text right above it that says what may be fetched and sent to the phone, because a link that was there a moment ago can be gone. One press lets one list request through.
- An answer about every project is dropped in the reader: no row, name or count of it reaches the screen or the book. It takes the yes with it, so nothing asks again by itself. It did cross to the phone: that can't be prevented here, only said.
- **Only check this branch's task** never leaves the repository and needs no such yes. It and steps for the desktop are what is left where nothing links the repository.

### How far each press reaches

| Press | Reads | Reaches |
| --- | --- | --- |
| See which project this is about | `node/info`, the chat, `git/worktrees` | This desktop. Rivendell isn't asked |
| Only check this branch's task | `taskstate` | This repository, always |
| Ask for this project's tasks, Read again, Work on it, Put it in the message box | `tasks`, once each | This repository. **Every project, when none links it at that moment** |
| Read the whole task; and the two last ones above when it was read | `task` | One listed task, and the first GitHub issue it links to, **in any repository** |
| Use Rivendell's order | `todolist` | The listed Rivendell projects. Ids of tasks that aren't listed are dropped |
| Work on it, Put it in the message box | also this project's `sessions`, and the chat's settings | This project's chats |

The place is looked at before and after each of them. The text above the four, with its own label and reason each (`words.ts` `wideLine`):

> “Read again” fetches the whole list again. If no Rivendell project links this repository any more at that moment, Studio fetches the open tasks of every project its connections can open, clients' projects too, and sends them to this phone. The phone then shows and keeps none of them.

`issueLine` says the same kind of thing about the GitHub issue, above each press that reads a whole task. Keep each text in the same `Told` as its button; a check reads the screens for it.

A desktop change would be better: a way to ask for this repository only. That is for the desktop's owner; nothing here expects it.

Rivendell must be on in Settings, Integrations (404 `not installed` when off). These routes don't depend on Experimental.

### Which name is what

| Shown as | Is |
| --- | --- |
| Project, checkout | The desktop's folder. Its GitHub remotes decide the repository |
| Rivendell project | What links that repository. There can be several |
| Board | Where a task is. The answer doesn't say which Rivendell project a board belongs to, so the phone doesn't either |
| Connection | The desktop's own link to one Rivendell, whose owner "Yours" is about |

A task is told by connection and id together, never by a name or a key: two connections or boards can use the same key, and the desktop's `taskstate` names the first it remembers. So the branch line says which listed tasks have that key, and if there are more, that it can't tell. Two connections with one name get the start of their id with it, as in `rivendellJobs`.

## Work on it, Implement, a new task

| | At the desktop | On the phone |
| --- | --- | --- |
| **Work on it** | A new chat with words in its box. Nothing is sent | The same words, reviewed, in the box of **this** chat, if it is free. No chat is started |
| **Implement** | Rivendell makes a request, and a desktop of the owner's runs an agent on it | **Not offered**, with the reason and the steps |
| **A new task** | An agent's tool, or Rivendell itself | **Not offered**, with where to do it |
| **Not a task** | Answers the desktop's question about a push | **Not offered**: that question is the desktop's |

Why not Implement (`bridge/rivendell.py` `implement`, `_apply_policy`, `_implement`):

- The run has every command allowed, and it starts at once when that desktop is idle.
- The answer to the request doesn't say which machine or checkout takes it, so no review could name them.
- The route takes any task id, no expected state and no key against doubles. After a lost reply nobody could say whether a second try starts a second agent. Looking it up means the list, which can reach other projects.

It could be offered once the desktop answers a review with machine, checkout and mode, and takes a key.

## What it keeps to

- Nothing is asked by itself: not on mount, by the clock, or on coming back.
- Which checkout it is about is looked at before and after each read. When it moved, all that was read is dropped and the visit is over. Where it can't be told, nothing is asked.
- Before the words are handed over, the list, the task, its repository, Rivendell project and connection, the chat, its folder and branch, its agent and its mode are read again. A mode the desktop doesn't tell stops it. Anything different hands over nothing and shows the new review. The callback runs once, with nothing waited for in between.
- A description goes into the words only if it was read here. All of the words are shown, with a note that somebody else wrote them.
- Everything is in memory. Access lost, another machine, or unpairing drops it and any reply still on its way. Silence keeps what is there, marked as the last read. Leaving the app puts it away.
- A connection's own error text isn't shown: it can name hosts. Addresses are text to copy. Nothing opens them.
- The words of a GitHub issue in another repository aren't shown.

## Limits

| Not on the phone | Instead |
| --- | --- |
| Skip and the deck's own order | Rivendell's order, on a press |
| Fix it, for a Sentry issue of the todolist | At the desktop |
| Pull request, time and tokens of a finished run | Open its chat |
| Answering a run's question from the list | Open its chat |
| Test link, connections, tokens | At the desktop: Settings, Integrations |
| Tasks past 500, or a description past 40,000 characters | Said on the page |

An older desktop that answers for every project without marking it is told by its tasks' `project_dir`.

The screens were type checked and never run: SectionList scrolling, the keyboard, TalkBack, VoiceOver and hardware Back are unproven until the steps below.

## Mock, for development builds only

```ts
const world = createMockWorld(withTasks(specs), o);      // three chats more on Studio
addProjects(world);                                       // #70, where it is there. First
addTasks(world);                                          // after it: git/worktrees goes through to the one before
```

`createTasksDemo()` is both with the demo desktops. `MockRivendell` can change things behind the phone's back (`task`, `details`, `trouble`, `connected`, `installed`), step into a request (`before`), and keeps what it was asked (`asked`) and anything that wasn't a read (`writes`, always empty).

With #70 there, its checkouts of `/shop` need the branch of the chat "Bigger baskets", or that chat says its folder can't be told: `places[IDS.studio].repos["/shop"].trees.push(treeOf("/shop", TASK_BRANCH))` before `addProjects`.

With `rivendellJobs` (#99), call `addRivendellJobs(world, demoRivendellJobs(), clock)` before or after `addTasks`: each passes the other's routes on, and no chat id is in both.

For `mobile/scripts/check-production.mjs`, add to `MOCK`: `"MockRivendell"`, `"Bigger baskets"`, `"A task of another project"`. Nothing in `shared/` or `mobile/src/rivendellTasks/` imports this folder.

## Checks

```sh
node --test contract/rivendellTasks/rivendellTasks.check.ts
tsc -p contract/rivendellTasks/tsconfig.json              # shared and the mock
tsc --noEmit && tsc -p tsconfig.checks.json               # in mobile/: the screens, and the check file itself
python3 contract/rivendellTasks/real_answers.py [checkout]   # the recorded answers against a desktop's real handlers
```

Add `tsc -p ../contract/rivendellTasks/tsconfig.json` to `mobile`'s `check`. In `contract/parity/parity.json` (#84), TEAM-06's phone says `missing: no screen`; when the panel is wired it is there in part: tasks and Work on it, without Implement and new tasks.

## On an emulator, with the mock (#62)

1. "Plan the basket" ▸ the panel: nothing is asked. **See which project this is about** shows Studio, `/shop`, its checkout and `main`.
2. **Ask for this project's tasks**: Needs you 1, Moving 2, Yours 2, The team's 1, Agent finished 1, Later 1. Wait a minute: nothing is asked again.
3. **Use Rivendell's order**, then find "voucher": one task. Clear it.
4. Above **Read again**, **Work on it** and **Put it in the message box** stands what each may fetch, before it is pressed. SHOP-12 ▸ **Read the whole task** ▸ **Work on it**: desktop, chat, folder, branch, agent, mode and all of the words. **Put it in the message box**: they stand in that chat's box and nothing was sent.
5. Again with something typed there, with a file staged, and while a message is being sent: refused each time, and what was there is untouched.
6. "Round the totals" ▸ Read the whole task: the issue of another repository is named and not shown. **Open its chat** goes there.
7. "Sort the notes" ▸ ask: no task, steps for the desktop, and nothing about a bank anywhere. The first button is back and asks again only when pressed.
8. "Bigger baskets" ▸ **Only check this branch's task**: it goes with the key SHOP-12, and another board can use the same key.
9. Android's Back from the review: the task, then the list, then out of the panel.
10. With a review open, go to the home screen and back: all is put away, and the message box is empty.
    The same after `tasks.get(IDS.studio)!.boards["sample/shop"] = { projects: [], tasks: [] }` with a review open, then its button: nothing is put in the box, and the tasks go.
11. Unpair Studio with a task open: all of it is gone.
12. Text at 200%, 320 dp wide, a light theme, a hardware keyboard, TalkBack, and iPhone with VoiceOver: the same way through.
