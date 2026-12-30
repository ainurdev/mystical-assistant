# A phone chat at a usage limit

The client is [`shared/limitRecovery/`](../../shared/limitRecovery/client.ts), the row and page are `mobile/src/limitRecovery/`. This folder has the mock and the checks. **No release build may import `contract/`.**

Matched to `89bc66d19f20123f6aa4c453c54c87c7da88aed9`, and `offline` to the change that added it: `real_answers.py` runs that desktop's own gate and handlers in a temporary folder with invented data and writes `answers.json`. The mock and the client are held to that file.

```sh
node --experimental-strip-types --test contract/limitRecovery/limitRecovery.check.ts
node --import ./shared/themes/extless.mjs --test mobile/src/shell/limits.check.ts
tsc -p contract/limitRecovery/tsconfig.json
python3 -B contract/limitRecovery/real_answers.py <a checkout>   # compares; --write records again
```

## What can be done from the phone

| | What the desktop gets | What it changes |
|---|---|---|
| Wait for the reset | `notices {op: "limit", session}` | It stops asking. The chat goes on after the reset, as it would have without an answer |
| Keep it stopped | `notices {op: "unpark", session}` | The chat doesn't go on by itself. Somebody has to write in it |
| Next limit: Ask, or Only wait | `sessions/<id>/policy` | Only that chat's setting |
| Go on now with another login | Nothing | Steps for the desktop, and a door to #74's reviewed change of login, which starts nothing |

All three need Full access (`admin`). None starts a turn, picks a login, moves a folder or releases a queued prompt. With less access the page gives words and no buttons.

Reads: `hello`, `running`, the chat with its last turn, `sessions` (only for the agent and login, and only when its profile matches the chat's), the queue. Never `accounts`, `state`, `acp/agents` or `profiles`. No read makes the desktop ask a provider.

An answer is read, reviewed, read again and sent once. Any difference is "stale" and nothing goes. Leaving the app drops a review.

### What has to hold before one leaves

| | Fresh folder (#70) | No open change of login or agent (#74) | Stored that it is on its way |
|---|---|---|---|
| Wait | Yes | Yes, at the review, at the last read and right before the request | Yes |
| Next limit | No, it is only a setting | Yes, the same | Yes |
| Keep it stopped | No: it only takes a wait away, and has to work when the folder is gone | Said in the review, no bar | Yes |

A guard that is missing, throws, or gives a folder that was only saved counts as a no.

### What Wait writes

`limits.offer(session, None)`: it clears `offer` and `why` of that chat's entry in `limit_resume.json`, and adds one "waiting" line to the desktop's bell. Not the time, login, tries, policy, folder or queue. It starts nothing.

- **Late, on a newer limit:** that one's question goes away too, and the chat waits, as without an answer. The page says so before the yes. Read back, it is "The chat had moved on", never "done".
- **Late, in a chat that was stopped:** nothing comes back to life. The desktop still answers `ok` and adds the line to its bell.
- **"Keep it stopped", late:** it ends the newer wait. The desktop's answer doesn't tell which wait it was, so that can read as done. The review says it beforehand.

A newer limit **before** the last read makes the review stale. After it nothing on the phone can: the request names only the chat.

### A lost reply

"On its way" is stored before the last read and the request. If that can't be stored, nothing is sent. A reply clears it. Without one, that chat takes no other answer for `MAY_ARRIVE_MS` (4 minutes: the desktop takes a signature up to 120 s off its own clock, either way), counted from when the request failed. Seeing the wanted state doesn't end it, since somebody at the desktop can have done the same.

After a restart, one that was still on its way waits the full 4 minutes from that start, once. If the storage can't be read, every chat of that desktop waits them. A clock put back can't make it longer. A phone clock put **forward** meanwhile ends it early, as with #74's holds.

## Why no handover, and no Auto

`op: "limit"` with a `slot` starts a turn at once and leaves the chat on that login. At `89bc66d1` it:

- takes any number, also of a login that is off or doesn't exist;
- doesn't look whether the chat still waits, so a late or second request starts another turn;
- can't tell a phone whose login it is. Only `GET accounts` does, with sign-in links, and that asks the providers.

A safe one needs from the desktop:

1. the stop it answers (`since` or an id), refused when that is no longer the one that waits;
2. a check that the login exists, is on, and is the one that was shown;
3. the folder that was shown, refused when it changed or is gone;
4. a request id, so a repeat gives the first answer;
5. a narrow read of the logins' names and state, and of the desktop's default policy, that asks nobody.

Auto lets the desktop do the same unasked, so it can be seen here but not set.

## What a desktop does by itself

- Only **Claude** chats wait. Another agent's chat stops.
- **A chat made from a paired device never waits**, nor does a copy of one. `_maybe_auto_resume` reads the chat's stored `origin` (`node:<device>`), though its comment speaks of a turn a device sent. Who sent the prompt doesn't count:

  | Chat made | Prompt sent | `origin` | Waits |
  |---|---|---|---|
  | On the desktop | From a phone | `dashboard` | Yes |
  | From a phone | On the desktop | `node:…` | No |

  A turn row doesn't say which device sent it, so nobody could go by that. The desktop's own text on such a turn still says "A parked session resumes itself at the reset". The page doesn't repeat that. The setting for the next limit counts for nothing there, so it isn't offered.
- With `AUTO_RESUME` off no new limit waits, but **a chat that waits already goes on all the same**. No route tells a phone that switch.
- The turn that hits a limit lets the next prompt in the queue start at once, in either kind of chat. Automations can start one too. So the page speaks of the reset only, never of "nothing".
- At the reset it runs on the login it stopped on, also if that was turned off meanwhile, or on the one its profile names now.
- If the chat's worktree is gone it goes on in the project's main checkout. Hand in `folder` and a review refuses Wait then.
- A queued prompt can carry another login and move the chat to it. The queue doesn't say which, so the page says it isn't known.
- `fallback_policy: null` is the desktop's default. Which one that is, no route for a phone tells.

## Wiring

In the app since `feat/mobile-join-limits`. `mobile/src/shell/limits.check.ts` runs it over the app's own link, with the real #70 pins and #74 holds and a storage of its own.

```tsx
const limits = createLimits({
  link,                          // the app's guarded one, pins.link inside
  locked: access.locked, barred: access.barred,   // followAccess: no request while shut out, no write below Full access
  folder: pins.mayRun,           // #70
  held: waits.limit,             // shell/waits.ts: #74's holds.blocked, or a login's change (#83) that isn't settled
  store: storage,                // AsyncStorage. Not a memory: it has to outlive the app
});
```

- **`createLimits`** (`mobile/src/limitRecovery/limits.ts`) keeps one client for each desktop, and one reading for each chat, which the row and the page share. `followAccess` calls `shut` and `saw`; `fresh` calls `forget`, with every unpairing and new pairing.
- **`WithLimit`** (`mobile/src/shell/Limits.tsx`) stands round the chat. It asks only when `Snapshot.limit` or `desktops.limited` says that a limit is there, once for each news of it. The row goes in `extras.above`, and `extras.limitRow` takes the advice off the turn's own end (#104) only while that row says what happens.
- **`Snapshot.limit`** is worked out in the session from the turn's row, or at `run` from the form of what the phone's own turn ended with. The error's words stay in there: the client gets `OWN_LIMIT` for them. A teammate's chat has none (#102).
- **The page** opens from the row, from the Session tab and from the Usage tab. Doors: #74's AgentPage, the chat's queue, the Usage tab, and at full access Providers and accounts (#83) and the Automations tab (#124).
- **Exactly one client for each desktop** at a time. Two would overwrite each other's key, and one wouldn't know what the other sent. One that was forgotten writes nothing more.

### Shut out, and back

| | Requests | On screen | Afterwards |
|---|---|---|---|
| Refused, removed, another machine | None, a tap included | The reading and reviews go; the page says why | A tap reads. A review from before is void |
| Access lowered or raised | None by itself | The same | The same |
| Silence after one of these | None | As it was | It isn't "back" |
| Silence alone | As always | The last reading stays, with its time | Read again by itself |

An answer that had left when that happened stays in doubt for its 4 minutes.

## The mock

In `mobile/src/dev/mock.tsx` only, before `addUsage` and `sameFigures`, which read the chats as the others left them:

```ts
studioSpec.chats.push(...limitChats(nowS));     // before the world is made: four chats of their own
const limits = addLimits(world);
stopLimitChats(limits, nowS);
limits.get(IDS.studio)!.reset(LIMIT_CHATS.asks);     // the desktop goes on
limits.get(IDS.studio)!.meanwhile = () => {};        // what happens there between a write and its reply
```

"Press the early apples" asks and works in a worktree, "Stack the apple crates" waits, "Label the apple crates" was made on a device, "Weigh the apple crates" runs on Codex. `MOCK` in `mobile/scripts/check-production.mjs` has their marks.

## On an emulator

Not done yet. Android, 360 dp wide, with the mock:

1. Largest font and display size, dark and light. Open the row, scroll the page and a review to the end. No cut words, both buttons reachable.
2. Android Back from a review goes to the page, from the page to the chat. On "sending", Back doesn't send again.
3. TalkBack: the row reads title and line, focus goes into the page and comes back to the row. The same with a keyboard's Tab and Enter.
4. Open a review, go to the home screen, come back: the review is gone and nothing was sent (`taken` is empty).
5. Lose the reply to "Wait for the reset": the page says that it isn't sure, and no second answer can be given. Close and open the app: still so.
6. With a review open, let the chat change (`reset`), then agree: "changed", nothing sent.
7. Unpair with the page open: the page's content goes.
8. A Codex chat and a chat made on the phone: no Wait and no Keep stopped. The phone's chat has no setting for the next limit either.
9. Kill the app while an answer is on its way (the mock's `latencyMs`), open it again: that chat takes no answer for 4 minutes, another one does.
10. In "Press the early apples", lower Studio to Work and put it back to Everything: the row says that nothing was read since. Only a tap brings the reading back. The same with the page open, and with a review open.
11. With the row there, open and close the keyboard, and let a card come and go: no "Asking" flashes.
12. From the page: Queue, Usage, and "Another login or agent". The page closes before each opens, on iPhone too, where only one modal shows at a time.
13. The real AsyncStorage: 5 and 9 after a force stop.
