# The Butler on the phone

`shared/butler` holds the calls, the rules and the state. `mobile/src/butler` draws them.
`contract/butler` is a pretend Butler for development and checks, and never goes in a release.

## Hook it up

**Done in the app** (`mobile/src/shell/App.tsx` and `Chat.tsx`), with four differences from the list below:

- The engine gets `controls.app` and the guarded link, never the bare one, and `starting: controls.starting`: what holds
  a chat's prompts (a change of login under way, a prompt whose fate isn't known) also holds the tasks, recommendations
  and Retros its Butler would start. Answers, cancels and notes go on. The folder of the Butler's own chat holds back none
  of them: the desktop starts a task in the task's project, or a new worktree of it, and a Retro in no project at all.
- A request is the chat's own card (`LiveCard`, sessions/Cards.tsx) with #86's rules, and the desk asks the same rules
  again before anything leaves. It reads the card again only while its explanation is still on the way.
- A pinned Butler is one row in the sidebar, on top. When its own chat waits for you, that row says so.
- A teammate's chat has no board, whatever its row says.

What follows is how it was planned, for a branch that has these folders and not the edits.

1. **The link.** `createMystical` doesn't hand out its `NodeLink`, and the Butler's routes need it.
   Give `Parts` a `link: NodeLink | null` next to `app`: the same object for both.
2. **The engine**, once, outside render:

   ```ts
   const butlers = createButlers({ app, link, madeHere: (nodeId, chatId) => !!desktops.own({ machine: nodeId, id: chatId }) });
   ```

   `madeHere` matters at `run` only: there the desktop won't say whose chat it is, so a chat this
   phone doesn't remember is never asked about.
3. **The provider** above the shell: `<ButlersProvider butlers={butlers}>`. It pauses with the app
   and reads again when it is back.
4. **Tabs.** `useButlerTabs(nav.state.chat, base)` puts the Butler tab first, only while the open
   chat is a Butler. It must run under the provider, so in a component below it. `<SidebarShell details={tabs} …>`.
   With the chat's list row at hand, pass `isButlerRow(row)` as the third argument: false saves
   asking the desktop about every ordinary chat. Null, from an older desktop, asks.
5. **`slots.chat`**: the strip above the chat. It draws nothing on an ordinary chat.

   ```tsx
   <ButlerStrip nodeId={at.ref.machine} chatId={at.ref.id}
     onOpenBoard={() => nav.openDetail(BUTLER_TAB.key)} onOpenChat={nav.openChat} />
   ```

   Two more, both from the list row: `isButler={isButlerRow(row)}` as above, and
   `taskOf={butlerOf(row)}`, so a task's chat leads back also when it wasn't opened from the board.
6. **`slots.detail`**, for `tab === BUTLER_TAB.key`:

   ```tsx
   <ButlerPanel nodeId={at.ref.machine} chatId={at.ref.id} machineName={at.machine?.name}
     onOpenChat={nav.openChat} markdown={(text) => <Markdown text={text} />} />
   ```

   `rowOf={(id) => placed.row(at.ref.machine, id) as Chat | null}`, the desktop's own list row, is for a Butler that runs on
   another machine: only that row can say that its task's chat has a copy here. Without it no copy is offered. The app gives none while the phone
   may not see everything there.

   `drawSent={(part) => <SentText part={part} />}`, with `SentText` from `../butlerActivity`, draws "What was asked" on a task's page as a
   task's own chat has it: Markdown to read, **Original** for the same text, nothing in it to press. `ButlerTab` passes it on. Without it the
   brief is shown as it was written. The board has its first 400 characters, and the page says when that isn't all.

   `markdown` is optional: without it an agent's text shows as it was written. Import `Markdown`
   from `../sessions/Markdown` (its index doesn't export it).
7. **Pins.** Where a desktop's lists are read: `const f = await butlers.find(id)`, then
   `f.state === "listed" ? sidebarPins(id, f.pins, workspaceOf) : []` into `SidebarData.butlers`.
   `not_granted` (below `admin`) sent nothing but `/node/info`. On `failed`, keep the last list only
   when the problem is `unreachable`, and show no error in the sidebar: Experimental is off on most desktops.
   Butlers that aren't pinned are in the chat list, from `work` up: `butlersIn(chats)`.
8. **Unpairing**: `butlers.forget(id)`.

The panel takes over Android's Back while it is one step in, then leaves it to the shell.

### The mock

```ts
import { createButlerDemo } from "../../../contract/butler/index.ts";
const { world, studio } = createButlerDemo({ paired: ["studio", "laptop", "attic"] }); // where createDemoWorld() stood
```

Same options, desktops, codes and chats as `createDemoWorld`, and the world is the same type.
Studio gets the Butler "Harbor release", Laptop a read-only one, "Checkout". To add a Butler to a
world you made yourself, put its chats in the specs and call `attachButlers(world, id, seeds, clock)`.
For switches under Settings: `studio.start(seq, prompt)`, `studio.change(seq, {…})`, `studio.away`,
`world.desktop(IDS.studio).experimental`, and `world.lose("reply", (r) => r.path.endsWith("/respond"))`.

Add `createButlerDemo`, `attachButlers`, `MockButler`, `Harbor release` and `the-desktop-itself` to
`MOCK` in `mobile/scripts/check-production.mjs`.

## Checks

```sh
tsc -p contract/butler/tsconfig.json      # strict, noUncheckedIndexedAccess
node --test contract/butler/butler.check.ts
node --test contract/butler/real.check.ts   # against the bridge's own code, offline; BUTLER_DESKTOP=<checkout> for another one
node --test contract/butler/runReads.check.ts   # what a phone at "run" may read of a Butler elsewhere; for another checkout BUTLER_RUN_READS says "refused" or "read"
```

## On an emulator

The mock forgets on a reload, so each of these starts from a fresh one.

1. **Pin and board.** "Harbor release" is on top of the sidebar with 2 waiting. Open it, tap the
   strip: Needs you 2, In progress 1, Waiting 1, Finished 2.
2. **Approve.** Task #1, Read and answer. The buttons are dead for a moment. Allow once. "Writes that
   left this phone" shows one `run/…/respond`. A second request comes a second later, as a new card.
3. **Question.** Task #2: Send answer is off until an option is picked.
4. **Stale.** Open #1's card, then have the desktop answer it: `world.desktop(IDS.studio).answerThere(BUTLER_IDS.publish, "deny")`. The card goes within four seconds, and no write leaves.
5. **Lost reply.** Lose the next `/respond`, then Allow once. The line says it isn't known, then what
   the chat shows. One write, never two.
6. **Background.** Open a card, press Home, come back. The card is gone, and nothing was sent.
7. **Chat and back.** Task #3, Open its chat, then "Task #3, back to its Butler" leads back.
8. **Task.** Cancel #3: a confirmation first, then Finished. Run #6 again: it waits as Not started.
9. **The rest.** Save an update as a follow-up, resolve one, note and start a recommendation (off
   while the note is unsaved), keep a Retro answer. The Retro's "Task #1 waits" has no buttons.
10. **Access.** Set Studio to `work`: read only, no follow-ups, no overlaps, no pin. Open "Checkout"
    on Laptop from its chat list: the same. Turn Experimental off: the tab says where to turn it on.
11. **Access taken away.** With #1's card open, set Studio to `work`, then Allow once. "Nothing was
    sent", the card goes. Set it to `run`: the whole board goes, the tab with it.
12. **Mode.** With #1's card open, change that task's chat to another permission mode, then Allow
    once. Nothing is sent, and the card has to be read again.
13. **Unpin.** At the end of the board: Unpin, then Unpin it. The Butler and its tasks stay.
14. **Layout.** Largest text size, 320 dp wide: scroll a long command to its last line before Allow.
    Keyboard open on a card's text field and on the last Retro answer, TalkBack through step 2, and
    Back from a card, a task and the panel.
15. **What a task waits for.** `studio.change(5, { state: "running", wait: { kind: "checks", checks: [{ id: "a", command: "npm test" }, { id: "b", command: "npm run build", held_up: "waiting" }], then: "Publish the prices." } })`.
    Task #5 shows both commands under "Waiting for", the second as not started, and "Then: Publish the prices."
16. **History.** Put the first follow-up off with Later, reopen it, then Show the history: "Opened again" above "Put off".
17. **Due.** `studio.seed.due = [{ id: "d1", title: "Close the old pier page?" }]`. Retro shows it as due, with no button of its own.
    With `studio.seed.retro.retro!.state = "dismissed"` the board's Retro row says so as well.
18. **Not begun elsewhere.** `studio.far = "new"`: an empty board, and Pin or Unpin works. `studio.far = "a1".repeat(16)`: the
    tasks are there, and it still works. On a fresh mock, `studio.far = "new"; studio.steppedDown = true`, then Unpin within
    four seconds: nothing is sent, and the board goes. The same with only `steppedDown`: nothing is sent, the board is read only.
19. **Typed words.** #1's card, "Say why, with a Deny", type a reason. `world.lose("request", (r) => r.path.endsWith("/respond"))`, then
    Deny. The line says it isn't known and that the first answer may yet arrive. Read and answer again: the reason is there, the card says
    an earlier answer may still arrive, and "Writes that left this phone" shows one. The same on #2 with an option and own words.
    Then Back and open it again: empty. Again with Home in between, and with Studio set to `work` and back: empty.
20. **A task's chat elsewhere.** `studio.far = "a1".repeat(16)`, task #3: no "Open its chat", but that it is on another machine, and "Runs on: The Butler's own machine", not Studio.
    "Run it again" on #6 and "Start a Retro" say the same place. With `rowOf`
    giving `{ id, origin: "mirror:" + ELSEWHERE, mirror: { node: ELSEWHERE, origin: "dashboard" }, device: null, team: null }` for that chat: "Read the copy of its chat". On a fresh mock: "Open its chat", as in 7.
21. **Lower access.** Studio at `work`, task #1: its request "can't be answered from here", with nothing about access. The board's top still says how to raise it.

22. **Send a Retro.** Keep an answer on "Keep the winter page?", then Send to the Butler: it says 1 answer and 2 left open, then Send it. "Your answers in
    Retro 3 are saved on Studio", that it isn't said whether the message arrived, and one `butler/retro/send`. Type in another item without keeping it first: both buttons are off and say why.
23. **Drop it.** On a fresh mock: Drop this Retro, Drop it. One `butler/retro/drop`, nothing sent.
24. **It moved.** With the send question open, `studio.seed.retro.items[1].reply = "Harbor walks"`, then Send it: nothing is sent, the new
    words are there, and it has to be tapped anew. `studio.seed.retro.items[2]` with `state: "answered", picks: [0]`: no Send, and why.
25. **Lost, untold, older.** `world.lose("reply", (r) => r.path.endsWith("retro/send"))`: not known, then shows as submitted. On a fresh mock `studio.tells = false`:
    saved, but the Butler didn't get it. `studio.exactRetro = false`: neither button, and that it is sent on the desktop.
26. **Pictures.** `studio.seed.retro.items[1].images = ["/invented/1-a.png"]`: the item says it has one, and the send question names the item, left
    open. With the question open, put `2-b.png` there instead, then Send it: nothing is sent. `studio.pictureStates["/invented/2-b.png"]` as
    `"gone"`, `"changed"`, `"unknown"` or `"big"`, or `studio.pictureLimit` below the number of pictures: no Send, the item says why, Keep
    and Drop still work. `studio.pictureLimit = null` (older): no Send with a picture, Send without. `studio.tells = false`: saved, not known to have arrived.
27. **Beyond the desktop, at run on a Butler this phone made.** A failed task and a recommendation with a machine named: no Run it again and no Start
    it, a line that says what it takes, Dismiss still there. At admin both are back. With the Butler itself elsewhere: read only.
28. **Turned down.** With "Cancel the task" open, lower the phone to work and confirm: not done, the board stays and its buttons go. To run: the
    whole Butler goes. Step down instead and confirm "Pin it": not pinned, read only.
29. **Layout.** 320 dp and the largest text: the send question whole above its buttons, TalkBack through both taps, Back out of it.
30. **Pin a copy.** With real desktops, at admin, a copy of another machine's Butler: "Read only" on top and a Pin button at the end, whose question
    says that nothing changes on the Butler's own machine. Pin, look at both desktops, unpin. No other button works. At work there is none.
31. **Pin at run.** A Butler this phone made: Pin names the desktop's sidebar, and the note says "Pinned, on Studio." Another's: no button.
32. **A role change that breaks off.** Send the chat to another machine as the change leaves, and let that machine refuse: the page says that Studio
    answered with an error, that it isn't known, and that part may have been made. Never "Nothing was changed". One write.
33. **What was asked.** `studio.seed.tasks[0].brief = "## Paint\n\nUse **two** coats, says `KEEPER`. [Notes](https://example.com)"`, open #1: no `**`,
    `##` or backticks, the link is words. Original and back. Then 500 characters: the last line says the rest isn't here. Largest text at 320 dp, and TalkBack.
34. **How far a Retro's message got.** `studio.delivery = { state: "waiting", why: "" }`, send as in 22: "waiting to go to the Butler", on top and in the
    notice. Then `state` as `"starting"`, `"delivered"`, `"unsure"`, or `"failed"` with a `why`: both follow within 4 s, and at once on coming
    back to the app. Still one `butler/retro/send`. `studio.delivery = undefined`: "submitted", and that it isn't said. The words must wrap at large text.
    After a lost answer, as in 25, both follow in the same way, under "No answer came back".
35. **A task run again under an open question.** `const attempts = addAttempts(world, IDS.studio)` where the pretend desktops are made. Open #4, tap
    Cancel task, then `attempts.again(studio.task(4).id)`: within about 4 seconds the question closes by itself and nothing was sent. Cancel it anew:
    "#4 cancelled." Without `addAttempts`: none of the three buttons, and a note to use the desktop.
36. **No room.** Largest text, with and without a connection (`world.down.add("lan")` and the same for `"tailscale"`, back with `world.down.clear()`), at 840×1800 and at 320 dp wide.
    Send a Retro with `studio.delivery = { state: "failed", why: <400 characters, the most that is shown> }`, go back to the board, take the connection away. The list keeps
    about two fifths of the panel. The offline line and the notice each scroll to their last word, "Try again" and the cross can be tapped.
    Scroll the list half way: it stays there while it is read again, and as either line comes, goes or
    grows. The same with a request open, with the keyboard up in a Retro's answer, and with TalkBack. At ordinary text size it looks as before.
37. **The role, out of the way.** Harbor release, Butler tab: tasks to the foot of the panel, and no "Stop being a Butler". Session tab, scroll to
    the end of its settings: there it is. Tap it, read, Close: still a Butler, nothing sent, and the Session tab is where it was. With the page
    open wait 10 seconds, then lower Studio's access: it says so and offers no yes. The same on Laptop's Checkout names Laptop. On the Fold at both
    widths, at the largest text and with TalkBack.
38. **Catch up.** "Harbor release", its strip: Needs you with #1 and #2, then Catch up, then the other tasks. "Unread finding" says
    "#1 · Finding: the page has no way back" and opens the two unread findings. Back, then Updates: all four, "Twelve notes read" too. Home
    and back, the connection off and on: still 3 new, and no `butler/read`. Unread finding, Mark these 2 read: "No unread findings.", one
    `butler/read`, and on the board the row is gone and Updates says 1 new, which is there under All and Unread. Studio at `work`: to read, with no button to mark. Largest text at 320 dp.

Seen before that in a browser, with React Native Web and the mock, each in a dark or a light theme.
At 320 px with large text: the board, a task, an approval, updates, follow-ups, recommendations,
Retro and limits. At 390 px with normal text: a question, read only, a refusal, Experimental off, a
card that went, access taken away and unpinning. That says nothing about the keyboard, Back, TalkBack,
native text metrics or the app really going to the background.

## Who may do what

Two different questions. *Is it this Mystical user's chat?* The desktop checks that on every board
route (`multi_api._owned`). *May this paired device have it?* The desktop checks that
(`server._via_owns`) on follow-ups, overlaps, between-turn cards and the calls to a running turn, and
since #180 (`_via_may_act`) on every action of the board: one of the owner's devices at admin, or the
device that made the Butler. It mostly doesn't on reads. That a board can be read is no right to
anything, so the app asks the second question for everything, whatever desktop it is. That guards its
own taps and is no protection for the desktop.

| Phone's level | Sees | May do |
|---|---|---|
| admin | everything below, and the pinned list | everything below |
| work | the board, updates, recommendations, Retro, limits, tasks' chats, and Butlers in the chat list. Follow-ups and overlaps only of a Butler it made | nothing, but for a Butler it made the same as the next row |
| run (a guest always is), a Butler this phone made | that board and all its parts, but not its tasks' chats | done, cancel, run again, recommendations, follow-ups, Retro drafts. Pinning it, on the desktop only: the list of pins stays the desktop's. Not answer a task's request. Not what goes on to another machine (below) |
| run or guest, any other Butler | nothing. It isn't asked about | nothing |
| not paired | nothing | nothing |

A copy of another machine's Butler (`origin: mirror:…`) is read only at every level, but for one thing: at admin it can be pinned, which this desktop keeps in its own row and asks
nobody else for (from #180 on). That takes the desktop's mark on the copy's row (`butler: {since: null, by: "mirror"}`) and a board of a Butler under the copy's own id,
read again right before. Without either there is no button. One that another device made *on this
desktop* (`node:…`) is this desktop's own, and goes by the table. Experimental off: nothing is read, and the tab says where to turn it on.

**What goes on to another machine** goes with the desktop's own access there, so it takes admin, also on a Butler this phone made. When the
Butler's own turns run there, this phone only reads it, and its follow-ups too. When one task's do, or a recommendation is for one, that one
can't be run, ended or started, nor pinned below admin when it is the whole Butler; ending a task that has no chat yet, and dismissing or noting a recommendation, still can.

**Turned down after all that** (404, 403, or 400 "This chat isn't a Butler"): nothing was done and nothing is sent again. The phone reads anew who
it is there, what the chat is and the board, and the buttons follow. When it can't, or may not read the chat any more, all of the Butler goes
from the screen. A pin is said only when the board shows it, since a desktop from before #180 also says yes for a chat that just stopped
being a Butler. A role change that is turned down is looked up too: for a chat sent to another machine meanwhile, half of it can be done.
What proves a role is a board under this chat's own id, or an empty board together with the chat's own row, read after it, that says it is an ordinary chat of this desktop.
Anything else is said to be unknown, and an error that did come is not called a lost answer.

**Before anything is fetched or shown**, and again before each write: the desktop is asked who it is
and what this phone's level is, then for the chat's own row. At `run` there is no row to
read, so a chat this phone remembers making is asked about with `butler/followups`, which the desktop
refuses unless this device owns the chat. A board that names another chat is dropped. When the level
changes, the chat goes, or the app leaves the screen, the board, its parts and the open card are
emptied. Nothing is stored on the phone. Only a lost connection leaves the last board up, marked with
its age, with every button off.

**Before a request is answered**: the card must belong to the newest turn of the task's own chat, that
turn must be running, and the request, its content, the task's attempt and the permission mode must be
what was on screen. A request id alone proves nothing, since they repeat between turns. If one
differs, nothing is sent and the screen says which. An Allow also needs the whole request on screen.
A write whose answer got lost is looked up, never sent again.

**What was typed on a card** that didn't get through is kept by the desk, in memory, and put back into the fields when the same
request is read again: the same task and attempt, chat, turn, request id, kind and whole content. It goes with an answer that was
taken, with Back, when the board no longer lists the request, when the same id asks something else, when the app or the panel is left, when the
access goes, and when another machine answers. It never sends, and a reason in the field keeps Allow off. The card then also
says that an earlier answer may still arrive, if one left and its fate isn't known.

**"No such pending request" (409)** isn't a certain no: for a turn on another machine the desktop says it also when only its
connection to there broke, and the answer may have arrived. So the phone calls it unconfirmed, and looks.

| | Route | The desktop lets | The app asks for |
|---|---|---|---|
| Pinned list | `GET butlers` | admin | admin |
| Pin, unpin | `POST butler/pin` | admin, or made here | admin, a marked copy too, or made here and running there |
| Board, updates, recommendations, Retro, limits | `GET butler`, `/updates`, `/recs`, `/retro` | run | work, or made here |
| Follow-ups, overlaps | `GET butler/followups`, `/overlap` | admin, or made here | the same |
| Done, cancel, run again | `POST butler/task` | admin, or made here | admin, or made here |
| Mark read, start, dismiss, note | `POST butler/read`, `/recs/*` | admin, or made here | admin, or made here |
| Save, resolve, defer, reopen | `POST butler/followup/*` | admin, or made here | the same |
| Start, stop, draft a Retro | `POST butler/retro/start`, `/stop`, `/item` | admin, or made here | admin, or made here |
| Send, drop a Retro | `POST butler/retro/send`, `/drop` | admin, or made here | the same, and `exact` |
| Allow, deny, answer | `GET run/<turn>`, `POST run/<turn>/respond` | the turn's own device, or admin | admin |

**Pinned, hidden, stepped down.** Unpinning takes the card off the top of the sidebar, here and on
the desktop, and nothing else. Hiding a shortcut (`butler/dismiss`, admin) is about the Butler's
project row on the desktop, and ends when somebody writes to it. Stepping down ends the Butler. Only
pinning is here.

**A Retro draft** is kept on the desktop with `retro/item`, which changes that one saved answer and
sends nothing to an agent. After each one the Retro is read again, and anything else that moved is said.

**Sending or dropping a Retro** goes by its exact name: `butler`, `id` and `exact` of `GET butler/retro`, to `butler/retro/send` or
`/drop` (`shared/butler/retro.ts`). `exact` covers every item and draft, and only a desktop that has these routes gives it, to a device
that may use them. Without it, answers stay drafts and the Retro is sent on the desktop: `butler/retro/submit` and `/dismiss` are never
used. The first tap says what will happen, the second does it. The Retro is read again right before, and must be what was on screen.
Anything typed and not kept holds it back. A send whose answer got lost is looked up; a new tap with the same name can't send it twice.

**Pictures in a Retro** are added on the desktop and seen only there: this phone opens none and asks for none. An item says how many it has,
and the first tap names each item that has any, since a send takes those of items set aside or left open too. A desktop with `pictures`
(`{count, limit, ready}` on the Retro, a word for each picture on its item) sends every one as it was added, or nothing. The phone sends only
while that is there, adds up with the items and says that all can go: on screen, and again right before. `ready` isn't in `exact`, so both are
compared. Otherwise each item says what is wrong and what helps. From an older desktop a Retro without pictures still goes, one with any
doesn't. Drafts and dropping need none of this.

**A receipt is held against what was read**: `outcome`, `told`, and how many pictures went from each item. One that contradicts itself or
the Retro proves nothing.

**How far the message got** is `delivery` (`{state, why}`) alone, on the receipt and on `GET butler/retro`, from 0277bfa0 on: waiting, starting
(until the turn says more or ends), delivered, failed with its reason, or unsure. `told` only means that it went into the queue. Only
`delivered` is success, and it is the desktop's report that the agent was handed the message, not that it read it or did anything. It can
fail long after the receipt, so while the Butler is open, and on coming back, the phone reads it again: by the sent Retro's own id, since
without one the desktop answers with the next Retro. Only reads. A late older read is dropped. A desktop that says nothing, or stops
saying it as this phone's access goes down, or says what can't be read, is told so. `place` (409) refuses before anything is taken in: drafts stay.

**A task's request in a Retro.** Once it is answered in there, as the dashboard lets you, a send answers the task too. This phone answers
requests on their own card only, so it doesn't send such a Retro and says to do it on the desktop. It can drop it. A request that is
only listed stays open.

**What isn't known is said so.** The desktop's receipt also names the requests whose answer didn't go through (`missed`), which isn't
that they were answered elsewhere: their task shows that. From
866076cb on it also names those of them (`unsure`) whose answer left and may have arrived: the phone says to look at the task first. A list
that names anything but a request of that Retro, or an unsure one that isn't among the missed, makes the whole receipt prove nothing. A
Retro that merely shows as submitted tells nothing of them. A refusal passed on by another machine comes without its reason, so the phone reads
the Retro again and doesn't claim that nothing went.

**One attempt of a task.** From a00f9003 on each row has `attempt`, another one each time the task is run again, and the same from queued to its end.
Cancel, Mark done and Run again go by `butler/attempt`, which changes that attempt or nothing, and never by `butler/task`, which changes
whatever there is. The question on a task's page is about the attempt it was opened on and goes with it. A row that names none, as from an older
desktop or from an older owner through a new one, has none of the three. A 409 changed nothing. After a 5xx or no answer it isn't known, the
board is read, and nothing goes again. `attempts.ts` puts this over a pretend desktop; without it, that is an older one.

**The chat's prompts and queue** aren't touched here: the Butler's screens send no prompt, so there is no
`pick_once` to pass on, and a Butler's automatic messages show only in the chat.

**A Butler whose turns run on another machine** has nothing there before its first message: the desktop answers every read
with an empty board, which isn't a former Butler's. It answers the same for an ordinary chat over there, and for one that was
stepped down, so the empty board proves nothing: only the chat's own row (`GET sessions/<id>`) says whether it is a Butler. The
row keeps that as JSON text with a `since`, or null (`storedButler`); the chat list has a boolean instead (`isButlerRow`), which
opens a tab and grants nothing. The row is read again before every write, whatever the board. Unless it says Butler, no board,
empty or full, has buttons or sends anything, Pin included. A row that comes in after a newer one is dropped,
and one that can't be read stops the write. From its first turn on, its board carries the id it has over there. The
desktop passes its parts and board writes on, so those work, but not its overlaps (409). Its tasks' chats and turns aren't on
this desktop, so their requests can't be answered from the phone: the board shows them as waiting, and says to answer on
the desktop. The way to such a chat is only offered as a copy, and only where the desktop's list has one of that very machine. Its chats here can only be copies, so none is asked whether a request still waits: the board is.

## What the routes can't do yet

Left to the desktop, and said so on screen:

- **`butler/respond` names a task and a request, not the turn.** Request ids repeat between turns.
  It also doesn't ask whose device it is. It isn't used. So a card of a Butler that runs on a third machine, or at `run`,
  can't be answered on the board. Wanted: `job_id`, a 409 when it isn't that task's newest turn, and `_via_owns`.
- **`butler/tell`** can turn into the answer to a question nobody saw. Wanted: a mode that only messages.
- **`butler/clear`** hides whatever is finished by then. Wanted: the task ids.
- **A Retro with a decided request in it** is sent on the desktop only.
- **Pictures in a Retro.** Passed on by another machine, a refusal has no code, so the phone can't tell that nothing went. It says it isn't known,
  reads again and shows what is wrong by then. Wanted: the code passed on.
- **What a task waits for** comes in detail for checks only. For a pull request, CI, a timer, a port, a lock or another chat the
  board has a label and nothing more, and the label is what shows. Wanted: `wait` for those kinds too.
- **Due Retro items** come as at most 20 titles, without their dates, and only a new Retro takes them up.
- **`butler/locks`** takes no version; **`butler/add`** no key. Designs, `butler/dismiss` (hiding a shortcut) and icons aren't here either.

Open under what is here:

- `butler/task`, `recs/start`, `recs/dismiss`, `followup/*` and `retro/item` take no version. The app
  reads again right before it writes, which leaves a gap of one round trip.
- Most board reads, and before #180 its actions too, check the user, not the paired device ("Who may do what"). The app does.
- `shared/node`'s `Chat` doesn't name the row's `butler`, `butler_name` and `butler_of` yet. `pins.ts` reads them itself.
- At `run` no list is given, so a Butler this phone made is found only by the app's own memory of it.
- A chat whose permission mode comes from a profile or the desktop's fallback has none in its row. The app then says it can't tell.
- `createChat` can't make a Butler. A pin has no workspace.
- A Butler's own quiet turns and between-turn cards (`GET butler?cards=`) belong to its transcript, not here.
- Nothing is pushed. The board is read every 4 seconds while it is open, every 15 under a chat.
