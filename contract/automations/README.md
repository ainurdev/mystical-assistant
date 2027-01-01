# Automations on the phone

The Automations tab of the sidebar's detail panel: what runs by itself on a paired desktop, chats
that wait there, and what it sends where. The desktop schedules and runs everything. The phone reads, and
asks for one thing at a time.

| Where | What |
|---|---|
| `shared/automations/` | The typed client over the signed `NodeLink`, drafts, the desktop's clock, the words, and `createDesk()` for what outlives a screen |
| `mobile/src/automations/` | The React Native views. They import `react-native`, `react-native-safe-area-context`, `../sidebar` and `shared/automations` |
| `contract/automations/` | Development only: the mock, the real desktop's recorded answers, the checks |

## In the app

`mobile/src/shell/autos.ts` makes one desk for the app and one client for each desktop, over the app's one guarded connection. `shell/AutosTab.tsx` is the tab: the open chat's desktop, narrowed to its project.

1. **What this phone may see** is what any part of the app heard last (`desktops.contact`), not only what these requests heard. A refusal, a desktop that isn't paired, another machine or address, or less than `admin` shuts the client: it asks nothing, and an answer on its way is dropped. A write whose answer was dropped counts as unanswered.
2. **Drafts** go when access is lowered or the phone is taken off the list (`desk.withdraw`). Trouble with the address or the clock only hides them. What is still unanswered stays through both, so it can't be sent twice. Unpairing or pairing anew ends all of it (`forget`).
3. **Folders.** `mayRun` and `mayQueue` of `pinWorktrees` are the second say before a run now, a resume, a schedule or a wait. A run in a chat needs a fresh look that names the same folder as the review. A project without a path is no folder, and nothing starts there.
4. **Holds.** `controls.blocked` counts in the review and once more right before the request. A wait that goes on is sent inside `controls.starting`, so a change of that chat's agent waits for it.
5. **A chat that isn't yours** (a teammate's, a hosted run) shows no automations beside it.
6. `worktree` only draws a warning. Which folder a run gets is always read from the desktop.
7. Signing out or clearing the app asks first when `desk.count()` isn't 0. Drafts live in memory only, so ending the app loses them.
8. **Notices.** The third segment, "What it sends", has the settings of what goes where. `GET notices` answers with the rows too: they are dropped when it is read, and nothing here marks one. A button there opens the sidebar's bell (`contract/notices/README.md`).

No new dependency, native module or permission is needed.

## What it needs on the desktop

Every route here except `projects`, `sessions` and `git/worktrees` needs the level `admin`
("full access"). With less, the client stops after `/node/info` and the panel says so. The
automations themselves also need the desktop's Experimental switch; waits and what it sends don't.
`AUTO_ROUTES` in `wire.ts` has the list.

## Rules it keeps

- `prepare` reads the desktop again and returns a plan: desktop, project, folder and branch, prompt, access, times. `commit` takes the plan and a person's yes, reads once more, and sends one request if nothing it was about has changed. A plan works once.
- The review's sentences are made from the plan's fields. No model writes or answers them, and a prompt that says "approve:" is only shown.
- "Do anything" takes a switch of its own, and so does a waiting chat whose mode this app doesn't know.
- No answer is "not known". Nothing is sent again; `find` looks, and only a person closes it.
- An edit is held to the automation as it was when the form opened. A change there offers to put one's own edits on top, then shows the whole again.
- `save` always sends `enabled: false`. The desktop doesn't read it for one that is there, and one it makes in place of a removed one is then paused.
- "Do anything" is never filled in from a sentence. The desktop answers with it for as little as "don't ask".
- Looking, typing and opening a review send no more than reads and `automations/preview`, which only computes times. "Fill in the form" says first that the sentence can go to a model provider. Checks, single runs and script chats go through the review.

## A schedule and a worktree

An automation has no worktree field. With a new chat each time it runs in its project's main checkout. Continuing one chat, it runs in that chat's folder.

| A chat that | Save or make active | Save while paused | Run now | Let its wait go on | Pause, remove, end a wait |
|---|---|---|---|---|---|
| works in a worktree that is there | no | yes | yes, with a warning | no | yes |
| works in a worktree that is gone, or is gone itself | no | yes | no | no | yes |
| is stored in main, but its agent last worked in a worktree (`work_cwd`) | no | yes | yes, with a warning | no | yes |
| works in the main checkout | yes | yes | yes | yes | yes |
| runs on another machine, or has no folder the desktop names | no | yes | no | no | yes |

When the desktop doesn't answer about the folder, nothing is sent for any of these but pause, remove and ending a wait. For an automation this is the chat it continues; one without a chat yet makes it in main. For a wait it is the chat that waits, never the one it waits for.

Why a worktree that is there isn't enough: the desktop keeps no folder with the schedule and checks none when it starts one. So every desktop there is today gets "no", until one can refuse a run whose folder isn't the one that was agreed to. There is no copy function; a new automation starts without a chat, so its first run makes one in main.

Existing ones are marked in the list and on their page. Nothing is paused or changed for you.

**Reproduced** by `real_answers.py` with the real `save`, `toggle`, `tick`, `fire` and `_finalize_run_context` of 89bc66d1, a stand-in for the agent and a clock moved by hand: a daily run starts in the worktree; the worktree is removed; the next daily run of the same chat starts in the main checkout, ends "done", and the list holds no word of it. Run now does the same. A check runs in the main checkout, never in the worktree. A wait that goes on is put in the queue of the chat that waits, without a folder. Run now on a busy chat is a 400, and nothing is queued. A turn a usage limit stopped in a worktree goes on in the main checkout when the limit resets after the worktree is gone (the real `limits.defer` and `limits._fire`).
**Read in the source, not run:** that the queue then starts the chat through the same folder choice (`queue_manager.py` `_default_run_fn`), that the other triggers use the same `fire`, that a run of an automation is parked by a limit or a server error like any other turn (`_maybe_auto_resume`), that the desktop's own RESUME NOW is the same queueing, and the rule for `work_cwd` when the chat's own folder is gone.

## Now, or later

| Asked for | On the desktop |
|---|---|
| Run now, a draft's one run, a chat for a script | Starts at once, or is refused. Never queued |
| A check's test | Runs at once in the main checkout, for at most 60 seconds, with all the rights of the desktop's owner. The review says both before the yes |
| Let a wait go on | Put in the queue of the chat that waits. It starts when that chat is free and its queue isn't paused |
| Turn on, make active | Starts at its times |

What can start later is asked for only when its chat works in main. For a wait, `prepare` and again `commit` read that chat, its project's checkouts and `mayQueue`, and send nothing on anything but a fresh yes. The panel shows why, keeps "End the wait" on, and says how to go on: open the same chat on the desktop, see that its folder is there, and press RESUME NOW.

What stays open:

- Between the last look and the start, a run now can lose its worktree.
- A run now that a usage limit or a server error stops is gone on with later by the desktop itself, in the main checkout if its worktree went. It starts at once, so it is allowed with that warning, as #70 allows a prompt sent to a worktree's chat, which has the same gap.
- A wait that was let go on in main sits in the queue while its chat is busy. A chat that is moved into a worktree meanwhile runs there.
- Left alone, the desktop wakes a waiting chat by itself when the other one is done, through the same queue. The phone can only end the wait.
- A chat in main can move into a worktree after its schedule was made; the list says so at its next read.

## Times

- Schedules are the desktop's wall clock. The phone sends "09:00", never a moment or an offset. The phone's own zone is only named beside it.
- The offset is measured for today, and for a day further on by itself, so a July time isn't shown by December's offset. The zone's name isn't known.
- When the desktop's clocks change: "once" keeps its wall time, a timer counts minutes that pass, and "times a day" run an hour off on that one day, as they are minutes after midnight (reproduced for spring). The previews show it.
- Quiet hours are only shown here. The one place that switches them and sets their times is that desktop's settings (`contract/settings`), and this page leads there. They hold back no automation and no automation's result.

## Changes by two people

- **Caught:** whatever changed before the last read of `commit`: the text, access, schedule, on or off, the chat, the folder or its branch. Nothing is sent.
- **Not caught:** a change between that read and the write. No route takes a version. A save then overwrites it without a trace (reproduced); a run uses the new text, and the outcome page says it changed.

## Left to the desktop

- **Holding a schedule to its worktree**, and starting nothing when it is gone (`runner.py` `_finalize_run_context`).
- A version on `automations/save`, so a later save can be refused.
- Turning an automation off and on, or restarting the desktop, makes it lose track of a run that goes on. A second can start beside it. The review warns.
- Waits for a time, a pull request, a build or a port, and chats parked by a limit, have no route a phone can read.
- The time zone's name. The offset is measured with `automations/preview`.
- Which worktree a new automation runs in, sounds, the quiet hours' times, learning, reports and weather, and the switches for the desktop's AI helpers.
- Push on this phone.

## The mock

`addAutomations(world, specs, clock)` stands in front of each desktop of `contract/mock`; add the
projects and files mocks before or after it, projects before files: the checkouts are those of whichever lists them. In the app's mock the projects mock owns the folders (`cwds: {}, trees: {}`). `createAutomationsDemo()` gives Studio and Laptop, both with "Morning look"
in `/shop` under one id. Laptop is on UTC-5 and lets this phone only work, unless `everywhere`.
No schedule ever fires. `started` and `checked` list what was, `change`, `removeThere`,
`removeTree`, `strayTo`, `moveChat`, `waitOn`, `forgetRuns` and `before` are the desktop's owner at work, `fireDue` is its scheduler, and `world.lose` drops answers.

## Checks

```sh
node --import ./shared/themes/extless.mjs --test contract/automations/automations.check.ts mobile/src/shell/autos.check.ts
<typescript 6.0.3>/tsc -p contract/automations/tsconfig.json   # leaves out the check file, which needs Node's types
<typescript 6.0.3>/tsc -p mobile/tsconfig.checks.json          # in #62's app: every check file, this one too
# The recorded answers, against a checkout of the desktop at 89bc66d1. Temp folder, no network, no agent.
python3 -B contract/automations/real_answers.py <that checkout>
```

## On the emulator

With `createAutomationsDemo()` behind the app's link, on a compact phone (360 dp wide) and a normal one:

1. Shop on Studio, tab Automations. "Watch the stock", Run now: the review names wt/checkout. Android Back returns to the automation, then the list, then the chat.
2. "Test on every push", Run now: the button stays off until the switch is on. Press the button twice quickly: `started` has one more.
3. New automation, a sentence, Fill in the form, a name. Android Back, then "Go on with your draft": all is still there. With the keyboard up, the field in use and Review can both be reached.
4. `world.lose("reply")`, then Pause something: "No answer came", and only looking is offered.
5. `removeTree("/shop", "wt/checkout")`, then run "Watch the stock": nothing starts.
   Before that, edit its name while it is on: it isn't saved, the draft stays, and "Use a new chat each time" shows the main checkout before a save. Paused, its Turn on is off.
6. Waiting: "Split the basket rules" works in a worktree, so "Go on now" is off and the way to go on at the desktop is said. "End the wait" works.
   `waitOn(IDS.shortChat, IDS.longChat, "Split the basket rules")`, Look again: that chat is in main, so "Go on now" opens a review that names /notes and the queue. With that review open, `strayTo(IDS.shortChat, "/x")`, then the button: "This wasn't done", and `started` stays empty.
7. "New automation", a timer with a check, "Look at a test of the check": it names the main checkout and its path, and the owner's rights, before the button.
8. Laptop: it says full access is needed.
9. Font size and display size at their largest, in a light and a dark theme: nothing is cut off, segments stack, and the foot joins the text on a short screen.
10. TalkBack: a new step reads its title, and results are spoken.

Native layout, keyboard, TalkBack and VoiceOver, Android Back and the iPhone have not been tried on a device or an emulator.
