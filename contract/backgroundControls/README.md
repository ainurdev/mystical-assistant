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
- **Shown:** never the command line, a path, output or an id. The agent's name for the command is shown only when it is plain words; otherwise "Background command 2".

| What can start a turn | Fresh folder (#70) | No open change of agent or login (#74) |
|---|---|---|
| Message on | Yes | Yes, and again right before the request |
| Message off | No: it only takes something away | No |
| Stop, nothing queued or the queue is paused | No | No |
| Stop, a prompt waits | Yes: the chat gets free and that prompt starts | Yes |
| Stop, the queue can't be read (below `admin`) | No, the review says it isn't known | Yes |

A guard that is missing or throws counts as a no.

## Wiring

`wiring.patch` goes on #62 `9dc919f6` with #89 `205b79bf` and its own `wiring.patch`. It changes five files and adds one check:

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

- At `run` a desktop shows no chat, so the message can't be turned on there: its folder can't be checked. Stop and message off work.
- Between the last read and the request something can still change there. The request names the turn and the task id only, so an id given to a newer command in that moment would be reached. A desktop would need to take the event's place, or a start id, to close that.
- 409 means "ended" and "couldn't be passed on" alike. The client reads again to tell them apart.
- The message can be turned on for a chat whose agent, login or folder changes later, before the wait runs out. The review says that the turn runs with what the chat has then.
- #89's opened row shows the command line and the agent's own description. This part doesn't.

## On an emulator

Not done yet. Android, 360 dp wide, with the mock. Studio, "Tidy the reading list" has two running commands.

1. "Stop or change…" stands under both running rows, once each, and under none that ended. Open and shut the row: the button stays.
2. Largest font and display size, light and dark: page and both reviews scroll to the end, no cut words, Cancel and the yes both reachable.
3. Back from a review goes to the page, from the page to the chat.
4. TalkBack: the button says which command, focus goes to each step's title and back to the chat on closing. The same with a keyboard's Tab and Enter.
5. Review a stop, agree with a double tap: one write under "Writes that left this phone". Then "Asked to stop", and the row ends.
6. The second one has no plain name: "Background monitor 2", and its command is nowhere on the page.
7. Turn the message on, then off. In the review of "on", read that it starts a turn by itself.
8. "Lose the reply to the next answer", then agree: "Not known" or "The reply got lost", and no second answer about it. Close and open the app: still so.
9. "In 15 seconds, one of them ends by itself" with a review open, then agree: "It changed", nothing sent.
10. Go to the home screen with a review open and come back: the review is gone.
11. Lower Studio to Work with the page open: its content goes.
12. Queue a prompt at Studio, then review a stop: it says that the prompt starts by itself.
13. Unpair with the page open: the page closes.
