# A chat's background commands on a phone

The client is [`shared/backgroundControls/`](../../shared/backgroundControls/client.ts), the button and page are `mobile/src/backgroundControls/`. This folder has the mock and the checks. **No release build may import `contract/`.**

Matched to `89bc66d19f20123f6aa4c453c54c87c7da88aed9`: `real_answers.py` runs that desktop's own gate, routes and `runner.Job` in a temporary folder with an invented agent program, and writes `answers.json`. The client and the mock are held to that file.

```sh
node --experimental-strip-types --test contract/backgroundControls/backgroundControls.check.ts
tsc -p contract/backgroundControls/tsconfig.json
python3 -B contract/backgroundControls/real_answers.py <checkout of 89bc66d1>   # compares; --write records again
```

## What it does

Desktop capability `SES-09` (events `background`, `background_set`, `background_done`), over the route of `SES-02`: `POST run/<turn>/respond` with `request_id: "bg:<task id>"`. It is no card and is never in `pending`.

| | Sent | What the desktop does |
|---|---|---|
| Stop | `behavior: "deny"` | Asks the agent's program to end that one task. The agent isn't woken. 200 means asked; `background_done` means ended |
| Message on or off | `behavior: "allow"`, `answers: [{header: "notify", labels: ["on"] or []}]` | Keeps it with the command. Nothing happens now |

The client can send these three bodies and nothing else: no words, no start, no answer to a card.

**What the message is.** Once the agent has answered, its turn waits for what still runs, up to 2 hours of silence, or less if the agent said so. Then the desktop stops the command whatever is set. With the message on it also queues one prompt of its own (`mystical:wait`), and **that starts a turn nobody typed**, in the mode, login and folder the chat has then. A command that ends by itself wakes the agent with or without it.

**A finished turn still holds its chat** while it waits: `status: "done"`, `waiting: true`, `exited: false`. It can go back to `running`. Only `exited` ends it. A prompt sent to the chat ends the wait and the command (`replaced`).

## Guards

- **Which command:** desktop, project, chat, turn, place in the turn's list, task id, and a hash of the event. All from ids: `refOf` reads `row.key`, `row.turn` and the event's `id`, never a title or cleaned text. The hash can only make it refuse. An id that came back, a restarted list, another project or an older turn is refused.
- **Whose:** the desktop's own chats need `admin`; at `work` and `run` only chats this phone made. A chat whose turns run on a third machine is refused: that desktop answers 409 also when it lost the reply.
- **Review, yes, send:** `review` reads. `apply` takes that very review once, reads all of it again, sends once, and reads back. Any difference is "stale" and nothing goes. Leaving the page or app before the request drops it.
- **A lost reply** is never repeated. "On its way" is stored before the request; if it can't be, nothing is sent. Without a reply that command takes no other answer for 4 minutes (`MAY_ARRIVE_MS`), also after a restart. A lost message setting doesn't hold up a stop.
- **Shown:** "Background command 2" or "Background monitor 2", how it stands, the times and the chat. Never the command line, the agent's words for it, a path, output or an id, on screen or in a screen reader's label. The number is the same as in #89's row (`commandsOf`).

| What can start a turn | Fresh folder (#70) | No open change of agent or login (#74) |
|---|---|---|
| Message on | Yes | Yes, and again right before the request |
| Message off | No: it only takes something away | No |
| Stop, whatever the queue says and whatever else runs | Yes | Yes, and again right before the request |

**Why every stop.** When a turn's last command is stopped the turn ends, and then the desktop starts what waits. The phone can't rule that out:

- The queue needs `admin` (403 below it), and the desktop's owner can queue in a chat this phone made. After an access change a queue that was seen isn't any more.
- With an empty queue the next step of a goal, a flow or a review still starts there. It is queued only when the turn has ended.
- Another command that still runs doesn't help. The desktop takes a stop by its id and never looks whether one is left. The other can finish, or be stopped at the desktop or from a second phone, after the last read and before the request.

So a stop is refused, with steps for the desktop, in a chat with its own worktree (`mayQueue` says no) and at `run` (no folder can be read). It works in a chat of the project's main checkout at `work` and `admin`. The queue is still read at `admin`, for the review's words and so that a change makes it stale. The number of others is only for the words.

A guard that is missing or throws counts as a no.

## Wiring

`wiring.patch` goes on #62 `9dc919f6` with #89 `8d948364` and its own `wiring.patch`. It changes five files and adds one check:

- `shared/eventRows/rows.ts`: `"background"` in `SlotKind` and in `SLOTS`. Without it that row's slot is never called.
- `mobile/src/shell/App.tsx`: one client for each desktop, `BackgroundControls` around the chat, and the slot:

```tsx
background: ({ row, event, open, onOpen }) => <>
  <EventRowView row={row} open={open} onOpen={onOpen} />   {/* #89's row, unchanged; no slots, so no loop */}
  <ManageHere row={row} event={event} />
</>
```

- `mobile/src/dev/mock.tsx`, `mobile/scripts/check-production.mjs`, `mobile/package.json`: the mock, its marks, the type check.
- `mobile/src/shell/background.check.ts`: all of it together with #66, #70, #74 and #89.

`createBackgroundClient(link, desktop, options)`: `link` is the app's wrapped one. `deviceId`, `own`, `folder` (`pins.mayQueue`), `held` (`holds.blocked`) and `store` are all needed. **Exactly one client for each desktop.** On unpairing call `forget()` and drop it. It keeps one key, `mystical.background.1.<desktop>`: turn ids, places and times.

## The mock

In `mobile/src/dev/mock.tsx` only, after the parts that add turns: `addBackground(world)`, `demoBackground(…)`. Its marks for `MOCK` in `check-production.mjs`: `"addBackground"`, `"MockBackground"`, `"invented-watch"`.

## Limits

- At `run` a desktop shows no chat, so its folder can't be checked: no message on and no stop. Only message off works.
- In a chat with its own worktree commands can only be stopped on the desktop.
- A turn that ends without a stop from here, as when its commands finish, starts what waits too. That is the desktop's own and no part of this.
- The folder and hold are true when they were read. A folder changed at the desktop while the request is on its way isn't seen. Only a desktop that checks them itself could close that.
- **Ids.** The desktop finds the turn by its own id (a random uuid, also the job's) and the command by the `task_id` of the agent's program, inside that turn only. The same `task_id` in another turn is another command and isn't reached. After a restart the turn's id answers 404. Twice in one turn isn't seen in any of the desktop's code or tests; the desktop takes the id as it comes and would keep the newer one, so the client refuses the older row. Only a reuse between the last read and the request could reach the newer one.
- 409 means "ended" and "couldn't be passed on" alike. The client reads again to tell them apart.
- The message can be turned on for a chat whose agent, login or folder changes later, before the wait runs out. The review says that the turn runs with what the chat has then.

## On an emulator

Not done yet. Android, 360 dp wide, with the mock. Studio, "Tidy the reading list" has two running commands.

1. "Stop or change…" stands under both running rows, once each, and under none that ended. Open and shut the row: the button stays.
2. Largest font and display size, light and dark: page and both reviews scroll to the end, no cut words, Cancel and the yes both reachable.
3. Back from a review goes to the page, from the page to the chat.
4. TalkBack: the button says "Stop or change background command 1", focus goes to each step's title and back to the chat on closing. The same with a keyboard's Tab and Enter.
5. Review a stop, agree with a double tap: one write under "Writes that left this phone". Then "Asked to stop", and the row ends.
6. The page of the second is titled "Background monitor 2", as its row. The agent's words and the command are nowhere, also not read out.
7. Turn the message on, then off. In the review of "on", read that it starts a turn by itself.
8. "Lose the reply to the next answer", then agree: "Not known" or "The reply got lost", and no second answer about it. Close and open the app: still so.
9. "In 15 seconds, one of them ends by itself" with a review open, then agree: "It changed", nothing sent.
10. Go to the home screen with a review open and come back: the review is gone.
11. Lower Studio to Work with the page open: its content goes.
12. Queue a prompt at Studio, then review a stop: it says that the prompt starts by itself.
    In a chat with its own worktree a stop is refused, with the steps for the desktop.
    Lower Studio to Run, in a chat this phone made: the stop's button is off and says why.
13. Unpair with the page open: the page closes.
