# Projects, worktrees and workspaces

The client is [`shared/projects/`](../../shared/projects/index.ts), the screens are `mobile/src/projects/`. This folder has the mock desktops and the checks. **No release build may import `contract/`.**

Matched to `89bc66d19f20123f6aa4c453c54c87c7da88aed9`: `real_answers.py` runs the real gate and handlers in a temporary folder and writes `answers.json`, and the mock and client are held to that file.

```sh
node --test contract/projects/projects.check.ts                       # Node 24
tsc -p contract/projects/tsconfig.json
python3 -B contract/projects/real_answers.py <checkout of 89bc66d1>   # compares; --write records again
```

## Wiring

### The link and the client

```ts
const pins = pinWorktrees(link, AsyncStorage);              // link: the native NodeLink
const app = createMystical({ link: pins.link, pairing });   // everything goes through pins.link
const places = createPlaces();                              // one for the app
const client = createProjectsClient(pins.link, nodeId);     // one for each desktop, kept, not made in a render
// unpaired: await pins.forget(nodeId); places.clear(nodeId);
```

`pinWorktrees` is not optional: see "What the pins protect". `createProjectsClient` takes a third argument, `{ random, safeRemove }`. Leave `safeRemove` out in the app: no desktop has one yet.

### Slots of the sidebar

```tsx
machines: { ...yours, ...sidebarMachine(level, workspaces) }   // canWorktree, workspaces, workspace
projects: sidebarProjects(list, workspaces)                    // workspaces null below admin

detail: (tab, at) => tab === "project" && at.machine && at.project
  ? <ProjectDetail client={client} level={level} machine={at.machine} project={at.project} workspace={name}
      folder={row?.cwd ?? null} chat={at.ref.id} pins={pins}
      onNewChat={(c) => { places.pick(c); nav.openSheet({ k: "new", machine: at.machine.id, project: at.project.id }); }} /> : null
runOptions: (m, p) => m && p ? <WorktreeChoice client={client} level={level} desktop={m.name} project={p} places={places} /> : null
machine: (m) => <DesktopPanel client={client} level={level} desktop={m.name}
  onChoose={(p) => nav.openSheet({ k: "new", machine: m.id, project: p.key })} onChanged={readListsAgain}>{connection}</DesktopPanel>
```

`runOptions` may already hold the permission mode: put both in it. `folder` is the chat row's `cwd`, never guessed from the branch.

### Places to talk

"General chat" and its like are folders under the key the desktop gives as `chats`, with no repository. `ProjectInfo.kind` is `"chat"` for them, by that key and never by a name, and `sidebarProjects` hands it on as `Project.talk`. New chat then offers no worktree, and `desktops.start` asks for none whatever the request says. The desktop starts such a chat as any other: `POST sessions` with the project alone, at `run` too. `answers.json` has the story, and a repository named `general-chat` beside it, which stays a repository.

To see it on a mock desktop: the desktop's page, New project, Place to talk, "General chat". Then New chat, pick it, and Start.

### Starting a chat there

`shared/sessions` makes its chat in `start` with `createChat({ project })`, which is always the main checkout. It needs one additive field in `StartInput`:

```ts
/** Makes the chat when it has to be somewhere else than the main checkout. */
make?: () => Promise<Result<Chat>>;
// in start(): const made = await (input.make ?? (() => client.createChat({ project })))();
```

and `startWith` then takes no worktree decision of its own:

```ts
const placed = await placeStart(client, places, desktopName, r);        // throws the line to show; Start keeps the words
const got = await sessions.start({ nodeId: r.machine, project: r.project, text: r.text, shownMode: shownMode?.(r),
  make: async () => ({ ok: true, value: placed.chat }) });
```

`placeStart` sends no prompt. The rule for the first one stays that of `sessions.start`: it leaves only if the new chat's own `permission_mode` (`placed.mode`) is the one that was shown. Otherwise, or when either is unknown, the chat opens with the words as a draft. A desktop, a project or a profile can each give another mode, so none is assumed from the picks.

| At Start | What happens |
|---|---|
| A picked checkout | It is looked up again by path and branch, then the chat is made with that `cwd`, and the answer's `cwd` is compared |
| "New worktree", nothing picked | A branch from the message, off the main checkout's branch, then the chat in the folder the desktop named |
| "Main checkout", nothing picked | The project's own folder. The only way there, apart from picking it in the list |
| A picked worktree and "Main checkout" | Refused, with a line asking which |
| The worktree is gone, or on another branch | Refused. No chat. The pick stays until the person clears it |
| The desktop put the chat elsewhere | Refused. The empty chat is there, and nothing was sent in it |
| The worktree was made, the chat wasn't | The worktree becomes the pick, so Start again makes no second one |
| No answer about the worktree | Refused, with "Look at the list". The next Start skips a branch name that is there |

## What the pins protect

Two things are called run. The **level** `run` is the least a paired phone can have. The **endpoint** `POST /node/api/run` sends a prompt, at every level. `Pins.mayRun` is about the endpoint.

What 89bc66d1 does, and `answers.json` under `ran` shows (P33):

- A turn runs in the folder stored with its chat. When that is gone, in the project's own, without a word: `bridge/runner.py:4402-4431`, `_finalize_run_context`.
- `run` answers 410 when the `cwd` it is sent isn't there: `bridge/dashboard/server.py:3276-3285`. It isn't compared with the chat's folder, and the turn doesn't use it.
- A queued prompt names no folder. `bridge/queue_manager.py:702`, `_default_run_fn`, starts it by the first rule.

So before any prompt leaves, the link reads `sessions/<id>?tail=1`, and for a worktree `git/worktrees` too. It compares, and sends the worktree's folder along. A saved pin for the main checkout is compared the same way.

| The chat's worktree | A prompt |
|---|---|
| Is as it was | Goes, with its folder |
| Is gone, or a plain folder stands there now | Stays: `gone` |
| Is on another branch, or on none | Stays: `branch`, with `now` |
| Isn't the chat's any more, somebody moved the chat | Stays: `moved`, with `now` |
| Is where no device may work | Stays: `outside` |
| Can't be read, or the chat runs on a third machine | Stays: `unverified` |
| The read got no answer | Stays: the link throws `not_sent`, which the client calls `unreachable` |

A refusal is a 410 that never left the phone, so `session.send` keeps the draft. Nothing is repeated. `pins.accept(node, chat, now)` is a person's "go on there", and checks again. `ProjectDetail` offers it when it gets `chat` and `pins`.

| The pin is lost | Then |
|---|---|
| Restart, with storage | It is still there |
| Restart without it, a storage error, unreadable storage | Looked up at the next prompt. What the desktop says then is taken as right, so a move or a new branch **from before that** isn't noticed. A folder that is gone is |
| Forgotten and paired again | The same |
| The phone has level `run` | It may not read chats or worktrees. A chat known to be in the main checkout goes on. `basis` is then `"saved"`. Any other stays `unverified`, and a new chat in the main checkout works |

**Not covered:**

- **The gap that stays.** The desktop's 410 check comes before its relevance check (`relevance.gate`, up to 25 seconds, for a prompt of 280 characters or more in a chat with turns, where the owner switched it on). The folder is looked at again only after that. Removed in between, **the prompt runs in the main checkout**. Without that check the gap is the moment between the last read and the start. Moving the chat to the main checkout in that time isn't caught by the desktop at all. Only P5 closes this.
- The same path made again on the same branch looks like the same worktree.
- At `run`, a chat last known in the main checkout can have been moved since. The phone can't see that, and the prompt runs where the chat is now.
- Prompts sent at the desktop, by Telegram or by a Butler, and Butler routes that start turns. They don't pass here.

### Known, or confirmed

| Ask | It means |
|---|---|
| `pins.known(node, chat)` | What the phone last knew, from storage too. Asks nobody. Never show it as where the chat **is** |
| `mayRun` → `ok`, `basis: "fresh"` | The desktop said so for this very answer |
| `mayRun` → `ok`, `basis: "saved"` | The desktop answered that this phone may not look (403, level `run`). Always the main checkout. Say "when this phone last knew", never "confirmed" |
| `mayRun` → not `ok`, with `now` | It is somewhere else. Show `now`, and give it to `accept` on the person's tap |
| `mayRun` → not `ok`, without `now` | Nothing to agree to: look again, or start a new chat |

Only that 403 lets a saved pin stand. No answer, a 404 or a 500 stops the prompt. Once the phone has seen a main checkout's chat elsewhere, its saved pin stops counting, also at a later `run`. `mayQueue` and `accept` are never `"saved"`. A `basis` holds for its own answer: don't store it. The link asks again for each prompt.

### A chat that came back, runs on another machine, or works inside a checkout

`real_placed.py` plays these on a desktop's own code (cc07d702) and keeps them in `placed.json`. `placed.check.ts` holds the phone to it. Give it a checkout of the desktop to compare: `python3 -B contract/projects/real_placed.py <checkout>`.

| The chat, by its page's row | A plain message | The queue |
|---|---|---|
| `node` is JSON with `id: ""`: it came back | goes, as for any chat there | refused, `folder_returned`: it has moved before, and a waiting prompt names no machine (P10) |
| `node.id` is another machine | refused | refused |
| `origin` is `mirror:…`: a copy | refused. The desktop answers 403 too | refused |
| `node` can't be read | refused | refused |
| `cwd` is a folder inside the main checkout or a listed worktree | goes, with that `cwd` | refused |
| Its project is outside the projects folder (`/../…`) | goes, with its `cwd`, while `git/worktrees` still answers for it | as for the main checkout |

- **Why another machine is refused.** The desktop would pass a message on. It reads the machine, project and folder when it starts the turn, after its relevance check, and answers 200 whatever they are by then. `raced` has a message meant for the other machine that ran on the desktop. The same can happen to a chat of the desktop's own that is put on another machine in that moment, which is the gap named above.
- **What does go to a chat on another machine:** words added to the turn that runs (`run/<turn>/steer`). They name that turn, the chat can't change machine under it, and once it is over the answer is 409. A plain send to a busy chat is 409 and queues nothing.
- **The managing desktop's queue.** On its own page a prompt for a busy task waits, one for a busy Butler goes into the running turn, and "Steer" puts a waiting one into it. The waiting row names no machine and no folder. Where the chat's worktree on the other machine is gone by then, and nobody named it, the turn runs in that machine's main checkout (`arrived`).

- **What a named `cwd` doesn't close.** The desktop looks at it when the prompt comes in, then runs its relevance check (up to 25 seconds), and starts the turn in the folder the chat has by then. `raced` has one prompt each: leave for a project outside taken back meanwhile, and it ran there all the same; the chat put in another checkout, or its worktree removed, and it ran in the main checkout; another branch in the same folder, and it ran on that. All 200. The phone's last read can't see any of it. P5 and P10 are the desktop's part.
- **One message now isn't what the desktop starts later.** For a chat that came back, and one inside a checkout, an ok `mayRun` has `later: "returned" | "within"`. Whoever asks the desktop for work that starts by itself afterwards has to read it. The app then starts no flow (the link answers 410 to a `run` with `flow` or `bold`), sends agents no messages, raises none of a team's limits and leaves out Wait at a usage limit. An offered review is one prompt and goes. `laterStarts.check.ts` presses each of them.
- **A refused Wait stops nothing.** Wait only takes the question away. The desktop goes on at the reset with or without it, and only "Keep it stopped" ends that (`waited`).
- **On screen.** `noQueue` of an open chat goes by the same `turnsOn` and `cameBack`, before anything is asked. The Session tab's words are `placeWords`. `placedChat.check.ts` holds both to the recorded rows.

### The queue

`queueStartsIn(op, body)` names the chat whose folder a call can start a prompt in, or null. The link asks `mayQueue` for it, each time, and answers 409 with `why: "folder_…"` unless that chat works in the main checkout.

| Call | In the main checkout | A worktree, a lost or unknown one |
|---|---|---|
| `enqueue`, `resume`, `retry`, `steer` with an item | goes | refused, unsent |
| `move` | judged by the chat it goes **to** | refused, unsent |
| A name nobody knows yet | goes | refused, unsent |
| `remove`, `rewrite`, `bump`, `reorder`, `pause`, `cancel`, `clear-done`, `steer` with words only, reading | goes | goes |
| `run/<id>/steer`, `/respond`, `/interrupt` | goes | goes: that turn keeps its folder |

`mayQueue` covers the folder only. The mode a moved prompt runs in is the destination chat's, and is for the queue's screen to show.

**What already waits isn't protected.** The desktop took it, and starts it itself: when a turn ends, after `cancel` or Stop, after a restart (`queue_manager.py:364`, `kick`), with no call from the phone. With the worktree gone it runs in the main checkout. The same holds for a prompt queued in the main checkout's chat that somebody moves later. Stop always works. Beside it, in a chat with waiting prompts, say: "The next waiting prompt starts by itself after this." To prevent that, pause the queue or remove the prompts first; both pass. A resume for a worktree chat is refused here, so it has to be done at the desktop, and the screen should say so before pausing.

For #69: hide what `mayQueue` refuses, and offer to send when the turn has ended. `controls` gives `{ kind: "queue", why: "folder_queue", message }`. Turn that into a plain refusal that keeps the words, not into "unsure".

### A message held to its place

A typed message to a chat that is there already goes by `GET send-target` and `POST send` (`shared/node/target.ts`, `bridge/run_target.py`), and never by `run`. The node port checks the signature and the level, and passes `/node/api/<x>` on as `/local/<x>`: that is all the mapping there is. The line over the message box says machine, project, branch and folder. `Snapshot.place.key` goes back with the tap, and the desktop's own target with the message.

- Nothing goes without a place on screen. It is forgotten on a pause, a lost link, a change of access and every new read of the chat.
- Support is what `send-target` answers for that chat. `run_target` on `/node/info` only picks the words of a refusal. An older desktop answers 403 or 404 there, so its chats say "Update Mystical on …" before anything is typed, and take no typed message from here. Only the first message of a chat this phone just made still goes by `run`, as do the flows, offered reviews and design reviews, with the checks above and the gap they always had: `run` goes wherever the chat points once the desktop gets to it.
- Only the words, files and "here anyway" go along. The desktop refuses any setting, sender or `auto` beside them.
- A phone at `run` isn't told the folder: the line says so, and nothing is filled in from memory. The target holds to the folder all the same.
- A machine behind the desktop starts nothing by itself for a passed-on message. The line of a Butler there says it, the Session tab for any chat there, and a turn that was held back for it ends in "Waits for you".
- `started: false` is neither sent nor refused: the words stay until that very turn has worked. A lost answer is asked after, never sent again by itself. A turn with the same words is no proof that it is yours, so it doesn't clear them.

`sendPlace.check.ts` runs all of it against desktops of the real code (`real_send.py`): this checkout's own bridge, or `MYSTICAL_DESKTOP=<another>`. P00 fails when that one has no half of this. Two older ones are compared when named: `MYSTICAL_DESKTOP_BEFORE=<one with run_target alone>` and `MYSTICAL_DESKTOP_OLD=<cdd5ba9f, with neither>`. `tests/test_phone_send.py` runs the main cases with the backend's tests, so a push does too.

Queue is a button only where that desktop's queue can keep the folder. Elsewhere a line says why before any tap (`no-queue`), and Add and Stop stay.

**An offered review and feedback on a design** (P18, P19, P21) are messages to an existing chat too, and went by `run`: moved, sent out, on another branch or shut out while on its way, each ran somewhere else and answered 200. Both go by `send` now, with the target of the place their own page shows, asked again at the yes. Feedback keeps its reviewed mode and its reference: no desktop here keeps a `key`, so a lost one is looked up by that reference, and a turn counts only once it has worked.

**Both also depend on what was reviewed** (P26 to P33), on a desktop that lists `send_only_if` beside `run_target` (`bridge/only_if.py`). Before anything on their page is read, the phone asks `send-target?session_id=…&only_if=1` and keeps that first word: the chat's newest turn (null when it has none, which isn't the same as none said) and the desktop's seals of that turn and of how the next one runs, its login too. The yes sends that word back with the mode on the page and `pick_once`, and for feedback the board and the name, version and hash of each page it is about. Everything is asked again at the yes, and a difference only stops it. Then the desktop compares, up to the first start of the turn. Nothing is saved on the chat.

- **Refused, with nothing sent:** a desktop that doesn't list both or answers anything but exactly that word (P25, P28), a chat on another machine, another agent's, an editor's, or one whose login has no address, a page at an address or one that can't be read, and any chosen drawing, with words or without (P32): the message only points to its marks, which can change. A drawing that isn't chosen stops nothing, and into a running turn or as an answer one goes as before. The page says to do it on the desktop. Comments are on its board. What was added on the phone isn't, and the line says so.
- **Frozen:** the words of the message, and in them those of the chosen comments and where they are. A comment changed after the last look isn't in them: the reviewed words go, and the changed comment stays open (P29).
- **Not held:** a picture, stylesheet or script a page points to (P29 shows it), the comments as the board has them by then, and for an offered review every file: the agent reads them as they are when it starts. Both pages say so before the yes, and the review's shows every word the agent gets (P33). The model isn't on the page, though a changed one is refused, and so is a changed default mode in a chat with none of its own (P31).
- **What such a turn sets going later** (a resume, a check's end) is that desktop's to hold. Nothing here checks it.
- **An editor's chat** (P30): the desktop's reader of its transcript has no offers, so none shows. One that did is refused like its feedback.
- **Refused at the last moment:** the desktop has taken it by then, so the chat can show a turn that ended with why. The phone says that it doesn't know, looks that very turn up, and never sends again by itself. That turn is the chat's newest then, so the offer is gone from the phone.

**Before that** (P23, P24, comparison only, on `MYSTICAL_DESKTOP_BEFORE`): `send` with no mode runs in whatever the chat is in by then, also in a looser one than the page said, and with a mode over a tighter one set meanwhile. A turn that came and went, another model and another page aren't noticed.

**A flow's start still goes by `run`** (P20 shows the gap): `send` refuses `flow`, `by` and `bold` with `not_plain`. It would need a start held to a target that also says which flow it replaces, for its first turn and for each step it starts later.

**For the shared mock:** `addSendTargets(world)` in `sendMock.ts`, once per world and after `addProjects` and every other `add…(world)` that stands in front of `handle`: it reads the chat's folder and starts the turn through them. In `createDemoWorld`, `twinWorld` and `mobile/src/dev/mock.tsx`. Until a mock has it, a check that writes in an existing chat finds "It isn't known where this chat runs" and nothing sent, as the mock answers 501. A check that counts `run` for such a message counts `send` then. `older = "paired"` and `"behind"` are the older ones.

**A reply to prose** (`session.reply`, not in this tree): it is an ordinary message, so it takes the same way. `AskedInAnswer` passes `place` from `now.place` as the composer does, and has its replies off until that is known. In `reply`, between `stillAsked` and `putDraft`:

```ts
busy = null;
if (placed() && !sameplace(how.place)) return false;   // before its words are put in the box
```

with `place?: string | null` in its options, which `send(how)` then gets. P12 has the reply that goes, the one without a place, and the stale one. Card answers name their request and stay as they are. `paired(other)` calls `unplace()` and `void seek()` when `turnsOn(chat, client.nodeId) !== "here"`, as the pairing is part of the target.

### Order of putting it together

1. #68 at `73070bfb`, then these three folders.
2. Native's link, `bytes` and all, into `pinWorktrees`, before any client is made. Nothing keeps the bare link.
3. `make` in `StartInput`, then `placeStart`.
4. Map `why: "folder_…"` in #66's queue adapter.
5. Only then the queue's screen of #69.

`pick_once` and every other field of a prompt pass untouched. After a refusal here a send that named a profile still says `refetchChat`; the profile didn't change, and reading it again does no harm.

## A queue that holds its place (`queue_rows`)

Matched to desktop `8cab93a0`, a candidate. `mobile/src/controls/rows.ts` is used only when that desktop lists both `run_target` and `queue_rows` and this phone has full access. `queue_target` alone changes nothing. On any other desktop this phone makes nothing run through the queue: there `queue/enqueue` puts words into a Butler's running turn, in that turn's mode, and a row starts wherever its chat is by then (cc07d702, Q09 and Q13). Queue, Edit, Send now, Run again, Move and Resume say to update Mystical there: new words for a row go where the row goes (Q15). Reading, order, Remove, Pause and Stop go on, and so do Add and a card's answer, which never use the queue. `pinWorktrees` refuses the same at the link, after asking `/node/info` anew; `mayQueue` still means the folder alone, for its other users.

| On the phone | Route |
|---|---|
| Queue, worktrees too. Files go along | `POST send/queue` with the target of the place in the line above the box, and a `request_id` new for every tap |
| Edit, Remove, Move to another chat, Run again, Send now, on this phone's own rows | `POST send/queue/{rewrite,remove,move,retry,steer}` with the row's `rev`, and only what its `can` lists |
| The whole list | `GET queue?session=`, with this phone's own rows from `GET send/queue?session_id=` laid over it by id |
| Pause and Resume | `queue/pause`, `queue/resume`, as before. Resume still refuses a worktree, since it can start rows that name no folder |

- Left out: order, "Make it the first" and Stop on a row (no such route; Stop beside the message stops the turn), a model or mode of a message's own, changing rows the phone didn't queue, and chats on another machine or back from one.
- Send now names `turn: null`, so it only starts a turn where none is up. While one is up it isn't offered.
- No answer to Queue: the draft stays in doubt until its words are changed. Queue, Send and Add all refuse it. The same words in the chat, a missing row or a later no never settle it.
- After any no, the list is read again and nothing is tried again. An edit that met a changed row keeps the typed words in the editor.
- `queue.clear()` empties it when this phone's access or pairing goes. An answer from before that is thrown away.

**Wiring:** none beyond `createPhoneControls` and `chatExtras`. The queue goes through `Queue.saw(key)`, which `QueueLine` calls after it drew `view.to`. A screen of your own that offers Queue has to do the same, or every `put` is refused.

**For a mock:** list `queue_rows` in `/node/info` beside `run_target`; answer `send-target`; keep rows with `id`, `rev` (new after every change), `can`, `automatic`; answer `GET send/queue` with `{session_id, seq, paused, items, turn}`, own rows only and `turn` null when idle; give `queue?session=` the same `seq`. A reply that lacks `turn` or a `rev` is refused. The shared mock lists no `queue_rows`, so it shows an older desktop: its queue can be read, and Queue isn't offered.

**Scenarios to look at in the app:** busy worktree chat, Queue, turn ends, runs once; Send now absent while busy; an edit against a changed row; a lost answer to Queue and what Send says then; a row of a Butler's beside your own; access lowered with the list open; the place line on a narrow screen and with large text.

`queueRows.check.ts` runs it against the desktop's own code: `MYSTICAL_DESKTOP_ROWS=<a checkout with queue_rows>` `MYSTICAL_DESKTOP_BEFORE=<one with run_target alone>` `MYSTICAL_DESKTOP_OLD=<cc07d702>` and `MYSTICAL_DESKTOP_TARGET=<ecfafdb2, which lists queue_target>`.

## What each level gets

| | run | work | admin |
|---|---|---|---|
| See projects, look through folders | yes | yes | yes |
| Chat in the main checkout | yes | yes | yes |
| Worktrees: list, make; a chat in one | no | yes | yes |
| Remove a worktree | no | no | no |
| New project | no | yes | yes |
| Workspaces: list, make, choose where the desktop opens | no | no | yes |

At `run` the desktop would take a chat with a known `cwd`, but it won't list the worktrees, so there is nothing to pick from. Below `admin` every project lists in Default.

## Rules the client keeps

- A record of one desktop or project is refused by the client of another, unsent.
- Each write leaves once for one tap. `uncertain` means it may have been done: read the list again. Nothing changes networks.
- **No worktree is removed from the phone.** The desktop always uses `--force`: `worktree_remove` has a switch for it (`bridge/git.py:1821`), and the route (`server.py:3030`) neither takes nor passes it, and a file saved after the last read would be lost (P23). The client refuses with `kept`, `forced`, and the link refuses the route for anyone. The review still works and says what holds a worktree.
- The workspace the phone shows is `SidebarPrefs`. `openDesktopOn` and `createWorkspace` change the desktop, and ask first.

## What the desktop can't do yet

None of this is built, and no code here pretends it is.

| | Missing | Until then |
|---|---|---|
| P1 | One removal that checks and removes in a single step: takes `path`, `branch` and `head` as reviewed, refuses when any differs, a file isn't committed or a turn works there, and runs `git worktree remove` **without** `--force` | Not offered. Pass it as `safeRemove` once it is real; the screens are ready |
| P2 | The state of a checkout by its path, also on no branch | One on no branch can't be removed from the phone |
| P3 | `git/worktree` that refuses a branch that is open, with a key for a repeated request | The list is read first, and an old path in the answer is refused |
| P4 | Adding one workspace, and moving one project, without sending the whole set | Compared right before saving. Two changes in the same instant can still overwrite one another. Moving and renaming aren't offered |
| P5 | The folder and branch on `run` and on every queued prompt, checked where the turn starts (`_finalize_run_context`), and a refusal there in place of the main checkout | The pins, with the gap above. No queue for a worktree |
| P6 | Workspaces to read below `admin` | Everything lists in Default |
| P7 | A clone that reports back after two minutes | It ends as `uncertain`, and the project turns up in the list |
| P8 | Removing or hiding a project | Not offered |
| P9 | In the sidebar's New chat: "Where it edits" that shows a picked worktree | The pick stands beside Start as "Instead, works in …" |
| P10 | `run` and `queue/enqueue` take `target: {node, project, folder, branch}`, kept on the queued row. Compared with the chat under its run slot, after the relevance check, and passed on: the machine that runs the turn compares the folder and branch with its own session's right before the start. Any difference is a 409 `target_changed`, nothing starts, and a queued row stays, held. Never another folder. Said in `/node/info` as a feature, `run_target` | No plain message and no queue for a chat on another machine, and no queue for one that came back |

## The mock

```ts
const { world, projects } = createProjectsDemo();         // contract/mock's demo, with projects
const projects = addProjects(createDemoWorld(), specs);   // or on a world of your own
createMystical(world);
projects.get(IDS.studio)!.tree("/shop", "wt/checkout").files.push("x.ts");   // somebody edits there
```

It stands in front of each desktop's `handle`, so `world.lose`, `world.down` and `setLevel` work on these routes too. Studio and Laptop both have `/shop` with `wt/checkout`. `ranIn` lists the folder each turn ran in, `atRemoval` runs at the moment of a removal, `moveChat` puts a chat elsewhere. `mockSafeRemove(link, id)` is P1 as proposed, for the checks and a demo. It answers on no real desktop.
