# Phone contract and mock desktop

What the Mystical app may ask a desktop, and a pretend desktop to build and test it against. The client is in [`shared/node/`](../shared/node/index.ts); everything here is for development and tests. **No release build may import `contract/`.**

Matched to the source at `75978168` and the pairing work at `89bc66d19f20123f6aa4c453c54c87c7da88aed9`.

```ts
import { createMystical } from "../shared/node/index.ts";

const app = createMystical({ link, pairing });          // the native module
const app = createMystical(createDemoWorld());          // or the mock, from contract/mock
```

Both give the same `Mystical` object, and screens use nothing else. The mock sits below the client, so a screen that works on it has run the real client code.

## For screens

| Want | Call |
|---|---|
| Pair | `parseAddress`, `parseCode`, then `app.pair` |
| Machines, change address, remove | `app.machines`, `app.move`, `app.forget` |
| Who we are on a desktop | `app.desktop(id).connect()`: level, rights, features. Call it on every return to the app |
| Lists | `projects`, `chats` (needs `work`), `running` (needs `admin`) |
| A chat | `chat(id, {tail: 20})`, older pages with `before: oldest_seq`, news with `cursor`; join pages with `mergeEvents` |
| Write | `createChat`, `send`, `steer`, `stop` |
| Cards | `answerPermission`, `answerQuestion`, only with a card from a run's `pending` |
| Follow and return | `follow`, `resume` |
| A lost reply | `checkSend`, `checkCard` |

Every desktop call resolves to `{ok: true, value}` or `{ok: false, problem}`. Rules a screen must keep:

- **`uncertain` is not a failure.** The write may have been done. Look with `checkSend` or `checkCard`, and let the person decide on any repeat. Only `retryable(problem)` calls may be repeated freely.
- **Erase a desktop's data only on `removedThere(problem)`.** Silence, a 404 over Cloudflare and a network refusal erase nothing.
- **Ask `readOnly(chat, deviceId, rights)`** before showing a composer or card buttons.
- At `run` the desktop refuses the chat list and all history, even for chats the phone made. **The app must keep the ids of its own chats and their last turn itself.**
- An event `isKnown` doesn't know gets a plain line. A card of an unknown kind gets no Allow.
- `stop` means "asked to stop". `exited` on a later read means it has.

## The queue, search, models, files

`app.desktop(id).controls`, in [`shared/node/controls.ts`](../shared/node/controls.ts). Same results as above, with two more problems: `unavailable` (`why`: `desktop`, `experimental_off` or `app`) and `queue` (`why`, and the queue as it is now when the desktop sent it).

| Want | Call | Needs there |
|---|---|---|
| The queue | `queue`, `enqueue`, `editQueued`, `reorderQueued`, `removeQueued`, `steerQueued` | `admin`, for the phone's own chats too |
| Search all chats | `searchChats` (three letters or more) | `admin` |
| Search one chat | `searchChat` | `admin`, and Experimental switched on |
| Every project's chats | `history` | `admin` |
| Models, modes, efforts | `choices`, `profiles`, `choose` | `run` in its own chats |
| Send files | `files` on `send`, `steer`'s third argument, `enqueue` | as those calls |
| Show a sent picture | `file(path)` | `run` in its own chats, and `NodeLink.bytes` |

- **Draw by `controlRights(level)`**, and offer for a queue row only what its `can` lists. Pass the row as the person read it: words changed there since are refused with `changed`.
- **Read `done` and `applied`.** The desktop answers 200 when a remove or a reorder did nothing, and when it cleared an effort it doesn't know.
- **`uncertain` from the queue:** `checkQueued`, with the ids that were there before. The desktop knows no key for a queued prompt, so a second call is a second prompt.
- **A chat made from a phone starts in `bypassPermissions`** when its project has no profile: commands run without a card. Show the mode before the first prompt. Picking a mode in `ASKS_NOTHING` needs `confirmed: true`, because it also allows the cards that wait right now.
- **A search hit's `message`** names desktop, project, chat, turn and event. `messageKey` makes it a string and `pageAt` gives what to ask `chat()` for. `seq: null` is the turn's prompt.
- **Search finds letters outside ASCII only in prompts.** Answers are stored with them escaped, so Persian or "Größe" isn't found there.
- **Files:** 8 of 10 MB each, 64 MB for the whole request, checked before anything leaves. The desktop keeps them about a week. A device can read back pictures and videos sent with a prompt, no other files, and nothing sent by `steer`.
- **Pass the chat row** from `chats` or `createChat`. The one in a `ChatPage` has no `agent` or `mirror`.

## For native: `NodeLink` and `NodePairing`

[`shared/node/link.ts`](../shared/node/link.ts) has both interfaces, the error codes and what native has to guarantee. In short: `request({nodeId, method, path, body?})` resolves to `{status, body}` for every HTTP answer, and rejects with a `code` when there was none. Reject with `not_sent` only when no byte left; otherwise `no_reply`. Never repeat a request.

- **Proofs and signatures:** test Kotlin and Swift against [`vectors.json`](vectors.json).
- **Timeouts:** `POST run` can wait for a model, and the node port itself waits up to 120 s for its dashboard. Allow at least that for a write. With C6, a read can be held for 25 s.
- **`NodePairing` is this branch's proposal.** Only `NodeLink.request` was agreed beforehand.
- **`bytes` is optional:** a GET whose answer is a picture, as base64 with its content type. Over `maxBytes`, stop reading and resolve `{status: 413, body: null}`. Without it `controls.file` says `unavailable`.
- `pair` sends the final proof once. If that reply is lost, reject with `unknown`.

## The mock

`createDemoWorld()` has four desktops. Pair with these; the codes work again and again, which real ones don't.

| Desktop | Address | Code | Grants |
|---|---|---|---|
| Studio (paired) | `192.168.1.20` | `STUD-ABCD-EFGH-JKLM` | Local network and Tailscale, `admin`. Holds the 2,600-event chat |
| Laptop (paired) | `100.101.4.7` | `LAPT-ABCD-EFGH-JKLM` | Tailscale, `work`: reads the owner's chats |
| Attic server | `https://attic.example.com/node/cf#mock-route-token___________________________` | `ATTC-ABCD-EFGH-JKLM` | Cloudflare, guest at `run` |
| Old tower | `192.168.1.31` | `TWER-ABCD-EFGH-JKLM` | Local network, `admin`, a desktop from before per-device access |

A prompt's first word picks what the agent does: `approve`, `question`, `long`, `fail`, `unknown`; `held` in a chat with turns asks for confirmation; anything else gets a short answer.

Faults: `world.lose("reply")`, `lose("request")`, `lose("reply", "pair")`, `world.down.add("lan")`, `world.impostors.add(id)`. At a desktop: `restart`, `newList`, `setLevel`, `setNetwork`, `removeDevice`, `clockOff`, `answerThere`, `sendThere`, `pauseQueue`, `queueThere`, and the switches `experimental`, `deaf` (a turn that takes no steering), `queue.diskFull` and `lacks` (routes an older desktop hasn't got, such as `"queue"`). `createDemoWorld({noBytes: true})` is an app that can't fetch pictures. Studio has Experimental on and an archived chat; Laptop has it off. `world.traffic` and `world.dials` show what left the phone. With `manualClock()` nothing takes real time. State lives in memory, so reloading the app starts over.

## Proposed, on no desktop yet

`createDemoWorld({proposed: ["run_key", "run_wait", "gzip"]})` makes Studio pretend to have the plan's C1, C4, C6 and C8. Their names and shapes were chosen here, in [`proposed.ts`](../shared/node/proposed.ts), and need the desktop side to agree. The client uses one only when `connect()` found it listed. C2, the Chats grant, isn't modelled because it isn't approved.

## Checks

```sh
node --test contract/contract.check.ts contract/controls.check.ts
python3 -B contract/backend_check.py [another checkout]
python3 -B contract/real_answers.py [another checkout] [--write]
bridge/dashboard/web/node_modules/.bin/tsc -p contract/tsconfig.json
```

`real_answers.py` puts requests through the real node port's gate and the dashboard's handlers, in a temp folder with the network cut off and nothing in the agent's place. It compares with [`answers.json`](answers.json), or writes it. `controls.check.ts` plays the client against those answers and holds the mock to their statuses, words and fields.

None of them runs in the pre-push hook or `npm run check` yet.

## Not covered

- **Real answers** are recorded for the 72 requests in `answers.json`. `projects`, `/node/info` and pairing aren't among them, and no answer crossed a real socket or came from a real agent.
- **TLS, pinning, signing, tunnels, suspension.** The mock has none of them. Compression (C8) is only a name in its list.
- **Event folding** into rows and cards. `wire.ts` types 16 of the 39 events; the rest arrive as `UnknownEvent`.
- **Queue operations:** `bump`, `move`, `cancel`, `retry`, clearing, and pausing or resuming. A phone sees that a queue is paused and can't resume it. Neither switching a profile nor files on a card's answer has a call.
- **Routes:** workspaces, background-command buttons, secret cards, project files, Git and worktrees, terminals, Butler. The mock answers 501 to them.
- **In the mock:** two cards at once, a turn carried on after a restart, a chat whose turns run on another machine, and waiting between tries over Cloudflare (it does stop after four refusals).
