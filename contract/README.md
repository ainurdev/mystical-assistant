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
| The queue | `queue`, `enqueue`, `editQueued`, `reorderQueued`, `bumpQueued`, `moveQueued`, `removeQueued`, `steerQueued`, `cancelQueued`, `retryQueued`, `pauseQueue`, `resumeQueue`, `clearFinished` | `admin`, for the phone's own chats too |
| Search all chats | `searchChats` (three letters or more) | `admin` |
| Search one chat | `searchChat` | `admin`, and Experimental switched on |
| Every project's chats | `history` | `admin` |
| Models, modes, efforts | `choices`, `profiles`, `settings`, `choose` | `run` in its own chats |
| Put a chat on a profile | `chooseProfile` | `admin` |
| The same, with a prompt | `profile` on `send` | `run` in its own chats |
| Read any chat there | `chats`, `chat` (archived ones by id) | `work` |
| Send files | `files` on `send`, `enqueue`, `answerPermission` (deny only); the last argument of `steer` and `answerQuestion` | as those calls |
| Show a sent picture | `file(path)` | `run` in its own chats, and `NodeLink.bytes` |

- **Draw by `controlRights(level)`**, and offer for a queue row only what its `can` lists. Pass the row as the person read it: words changed there since are refused with `changed`.
- **A card that starts helpers has rules of its own.** `helperCard(card)` is null for every other card. See [below](#cards-that-start-helpers).
- **`profiles` brings more than its type says.** Each profile's `tools` comes along: deny rules, free text that can hold a command or a key, for every profile and at `run`. Nothing in `shared/node` asks for it by itself. For a mode alone use `settings(chatId)`, which has no rules. No route gives agent and login without rules: a chat's row has them as `disabled_tools`, its profile's included, in `chats`, `history`, `createChat` and `chooseProfile`. So don't keep, log or show those, except where a person opens a profile to read it.
- **`choices` asks the desktop nothing.** For Claude it gives the modes, efforts and model names every desktop takes (`opus`, `sonnet`, `haiku`, `fable`), also while the desktop is away; a chat can be on a model that isn't among them. For another agent, on any account, it is `unavailable` with `app`. The routes that tell more are never asked: `acp/agents` answers with the first three and last four characters of saved API keys and with command lines, `state` with dev servers' command lines and last output, and it may make the desktop call Anthropic. `accounts` has sign-in links. Don't ask them to drop a part afterwards; it needs a narrower route on the desktop.
- **Read `done` and `applied`.** The desktop answers 200 when a remove or a reorder did nothing, and when it cleared an effort it doesn't know.
- **`uncertain` from the queue:** `checkQueued`, with the ids that were there before. The desktop knows no key for a queued prompt, so a second call is a second prompt.
- **A new chat's mode is the desktop's to decide.** On its project's profile, or the desktop's default one, it takes that profile's mode; a profile without one falls back to the desktop's own setting, which this app can't read: `Choices.defaultMode` is always null. With no profile at all it takes the owner's "New session mode", which is `bypassPermissions` unless they changed it. No route tells which beforehand. Read `permission_mode` of what `createChat` returned, and show it before the first prompt. In a `ChatPage` it is null wherever a profile or the fallback decides.
- **`confirmed: true`** is asked for a mode, or a profile whose mode, is in `ASKS_NOTHING`, for a profile that names no mode, and for taking a chat off its profile. In the last two the desktop's fallback may decide, and its owner can set that to Bypass. Never fill in a mode that wasn't said. `profileNeedsWord(profile or null)` gives the sentence to ask with.
- **Bypass picked during a Claude turn** can also allow waiting permission cards: after the agent took the switch, and not the ones Bypass itself still asks about (an ask rule, a safety check, a plan). Questions stay open. Say "may be allowed", then read the turn again.
- **A `send` with `profile` runs in the mode the person read.** The client sends that mode along, so a profile changed since can't loosen it. For one without a mode, give `permissionMode`, or `confirmed` for whatever it turns out to be.
- **`refetchChat` on a send's answer:** the profile is, or may be, on the chat, whatever became of the prompt. Refused or held, the mode didn't come along: the chat then stands in the profile's own, maybe Bypass. Forget the mode shown and any yes to it, call `controls.settings(chatId)` (works at `run`), show that, and ask again. Nothing is put back or sent again by itself. A yes is for one call: don't keep it for the next.
- **`unconfirmedMode` on `chooseProfile`:** done, but the profile turned out to ask nothing and nobody said yes to that. Ask now, or `choose` another mode.
- **A chat's waiting prompts run in the mode it has when they start.** So a profile or mode picked now also holds for its queue, and a prompt moved to another chat runs in that chat's.
- **`pauseQueue` holds what waits.** The running turn goes on, and `send` still starts one. It also holds a Butler's updates, so say so there. **`clearFinished`** takes done, failed and cancelled rows off the list for everybody, the ones to run again too. The turns stay in the chat.
- **A Butler's automatic rows are to look at.** They have `automatic: true` and an empty `can`, and every call on such a row is refused with `automatic`. The desktop's own clear would take ended ones along, so `clearFinished` refuses while one is in the list. Offer `removeQueued` for the person's own ended rows then.
- **What lets a waiting prompt go:** `enqueue` in a free chat, `resumeQueue`, `steerQueued` and `retryQueued` at once. `moveQueued` hands it to another chat, whose checkout and mode it runs in, at once when that one is free. `cancelQueued`, `stop` and any turn that ends let the next one start by itself, with no call from the phone. `bumpQueued` and `reorderQueued` only change which is next. A check made when the prompt was queued says nothing about the moment it runs.
- **`cancelQueued` stops a turn** and the next prompt then starts. `retryQueued` runs one again without its files, which are gone; it wants `withoutFiles` for that. `moveQueued` starts at once in a free chat. After an `uncertain`, read the queue, and for a move both.
- **Files with a card's answer** reach Claude with a deny or a question. With an allow the desktop drops them and still says `noted`, so the client refuses that. `noted: false` with files: other agents may not have got them.
- **A search hit's `message`** names desktop, project, chat, turn and event. `messageKey` makes it a string and `pageAt` gives what to ask `chat()` for. `seq: null` is the turn's prompt.
- **Words outside ASCII are found in prompts, not in answers or steered messages.** Those are stored as escaped JSON, so a search for سبد finds the chat where it was asked and never where it was only answered. The same answer is found by an ASCII word in it, with its Persian in the snippet. A search with `"`, `\` or a curly quote misses answers too. Say "searched prompts" when such a search comes back empty.
- **Files:** 8 of 10 MB each, 64 MB for the whole request, checked before anything leaves. The desktop keeps them about a week. A device can read back pictures and videos sent with a prompt, no other files, and nothing sent by `steer`.
- **Pass the chat row** from `chats` or `createChat`. The one in a `ChatPage` has no `agent` or `mirror`.

## Cards that start helpers

**No Allow for one leaves this app.** `answerPermission` refuses it before the link, whatever else is passed. A Deny goes as for any card. [`shared/node/helpers.ts`](../shared/node/helpers.ts) reads the card, tried in `helpers.check.ts`. In the mock, type `spawn` or `delegate`.

| Card | What it names | What it leaves out |
|---|---|---|
| `spawn_on_node`: on another machine | Its name, the full folder, why that one, how it is used, the start of each task | Which machine of that name. All after 140 characters of a task |
| `delegate`: on the chat's own machine | The start of each task | The folder too, and the desktop compares nothing with the card after a yes |

- **Nothing a phone may read fills that in.** The card has no machine id. Two paired machines of one name give the same card but for its own `request_id` (recorded). The agent's `tool` event has the machine as the agent wrote it and is not tied to a card, `nodes/projects` is empty for a device, and `nodes` answers with pairing codes and addresses, so it isn't asked. No route has the whole tasks. A task of 140 characters and one of 141 look the same; up to 139 all of it is there, on one line.
- **The live card decides, not a copy of it.** The desktop goes by the request's id alone, and takes even a question's answer as a yes to such a card (recorded). So before an Allow or an answer to one of Mystical's own cards (`gw-…`), the client reads the turn once and sends only when the card there has the same words. Pass the card as `run` gave it: a copy that lost fields is refused with `invalid`. Agents' own cards go in one call as before, and a Deny always does.
- **So don't collect a yes to what is missing.** `unsaid` is for telling, never for approving.
- **Draw every field of `helperCard(card).start`**, the folder whole, then `message`, and offer Deny. `start` is null when a part is missing, broken or at odds with another; `bar` says which.
- **On the desktop** the card says no more than here. There a person can look in Settings ▸ Nodes that only one machine is called that, and ask the agent for whole tasks. `message` says so.
- **Bypass is a second way to allow such a card**, on any machine: the desktop answers the waiting cards itself. So `choose` reads the running turn before a mode in `ASKS_NOTHING`, and picks nothing while one waits. Below `work` it can't find the turn: give `turn`, the running turn's id, or null when none runs. A card that comes up between that read and the switch isn't caught.
- **When somebody allows it on the desktop**, "allowed" in the chat isn't "started": it stands there too when the folder had moved and nothing began.
- **What a phone's Allow would need:** a card with the machine's id and each task whole, held to when the yes comes. For `delegate` the folder and login as well.

## A prompt that starts a flow

`send` with `flow`, typed in [`shared/node/flow.ts`](../shared/node/flow.ts). It reads the chat and `GET flow`, then sends one `POST run`. It needs `admin`, for that second read.

```ts
desktop.send({ chatId, project, prompt, key, confirmed,
  flow: { id: "fix", by: "you", run: { model: "opus", mode: "bypassPermissions", effort: "max", trim: "", style: "" } } });
```

| Field | On the wire | Rule |
|---|---|---|
| `id` | `flow` | Up to 12 small letters and digits. Whether it is there and switched on, the desktop says |
| `by` | `by` | `"you"` only. The desktop refuses a flow without it, and starts one for `"guess"` just the same, so a guess isn't sent |
| `bold` | `bold: true` | With `design` only, and only where `GET flow` says `pack` |
| `run.model`, `.mode`, `.effort`, `.trim`, `.style` | `model`, `permission_mode`, `effort`, `ponytail`, `style` | Empty or left out isn't sent and means the chat's own. Any other field is refused |
| always | `pick_once: true` | The run holds for this prompt. Nothing of it is saved on the chat |

- **The desktop adds no preset.** Without `run` the prompt runs as the chat does. For a flow's preset, read its `run` in `GET flows` and pass it on.
- **`confirmed: true`** is asked for a `run.mode` in `ASKS_NOTHING`. An empty mode is the chat's own, as with any prompt. **Later steps of a flow run in the chat's own mode**, model and effort, also when the first was stricter.
- **Not with `profile` or `permissionMode`.** The desktop puts the chat on the profile before it looks at the flow, so a refused flow would leave it there. Use `chooseProfile` first. `permissionMode` without a profile is still refused on an ordinary prompt.
- **Git level and account can't be given.** The desktop would keep `git_level` on the chat for good, and `agent` moves the chat to another login. The flow follows what the chat has. Branches a flow makes there don't ask the Git level.
- **Refused before the write**, as `conflict`, since the desktop would answer 200 and start no such flow: a chat whose turns run on another machine, a flow that is open in this chat already, and Bold without the design pack. An unknown effort or trim is `invalid`; the desktop would drop it without a word.
- **The desktop's own no** comes back in its words as `invalid`: flows off, that flow off, no such flow, another agent than Claude. A busy chat is `conflict`, `held` works as ever. None of them starts anything.
- **Another open flow is ended by a new one.** Say so before.
- **`uncertain`: nothing goes out again by itself.** `checkSend` with the same input, `flow` included: a flow's turn is stored with its step's command in front of the words. `looks_started` tells of a turn, not of a flow. A flow needs words, files alone won't do, since such a turn can't be told from another. Then read `GET flow`.
- **"started" says that the turn began.** If flows were switched off in the moment between the desktop's check and the start, it runs the words as typed, as an ordinary prompt, and answers the same. That one turn still runs in `run.mode`, Bypass included, or in the chat's own mode without one. Say so where the yes is asked, and read `GET flow` after a start. A skill's flow is never recorded there.
- **A style isn't used** in a chat this phone made on the desktop, and none of `trim` where the ponytail plugin is off. The answer doesn't say so.
- **In a chat an editor or a terminal began**, the first turn from here also stores a mode where the chat had none: the owner's "New session mode". Later steps run in that.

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

A prompt's first word picks what the agent does: `approve`, `question`, `long`, `fail`, `unknown`; `held` in a chat with turns asks for confirmation; anything else gets a short answer. `rule` shows a card that Bypass leaves waiting. Cards come whatever mode the chat started in.

Faults: `world.lose("reply")`, `lose("request")`, `lose("reply", "pair")`, `world.down.add("lan")`, `world.impostors.add(id)`. At a desktop: `restart`, `newList`, `setLevel`, `setNetwork`, `removeDevice`, `clockOff`, `answerThere`, `sendThere`, `pauseQueue`, `queueThere`, and the switches `experimental`, `newChatMode`, `fallbackMode`, `refusesBypass`, `deaf` (a turn that takes no steering), `queue.diskFull` and `lacks` (routes an older desktop hasn't got, such as `"queue"`). `createDemoWorld({noBytes: true})` is an app that can't fetch pictures. Studio has Experimental on and an archived chat; Laptop has it off, and starts new chats in `/shop` on a profile that asks first. `world.traffic` and `world.dials` show what left the phone. With `manualClock()` nothing takes real time. State lives in memory, so reloading the app starts over.

`desktop.flows = new FlowStarts()` lets a mock desktop start flows: `on`, `off`, `packs` and `finish(chatId)` set the stage, `open` and `runs` show what came of it. Until then `GET flow` and a prompt with a flow answer 501, so that `contract/flows`, which has all of flows, can stand in front.

## Proposed, on no desktop yet

`createDemoWorld({proposed: ["run_key", "run_wait", "gzip"]})` makes Studio pretend to have the plan's C1, C4, C6 and C8. Their names and shapes were chosen here, in [`proposed.ts`](../shared/node/proposed.ts), and need the desktop side to agree. The client uses one only when `connect()` found it listed. C2, the Chats grant, isn't modelled because it isn't approved.

## Checks

```sh
node --test contract/contract.check.ts contract/controls.check.ts contract/flow.check.ts contract/helpers.check.ts
python3 -B contract/backend_check.py [another checkout]
python3 -B contract/real_answers.py [another checkout] [--write]
bridge/dashboard/web/node_modules/.bin/tsc -p contract/tsconfig.json
```

`real_answers.py` puts requests through the real node port's gate and the dashboard's handlers, in a temp folder with the network cut off and nothing in the agent's place. It compares with [`answers.json`](answers.json), or writes it. `controls.check.ts` plays the client against those answers and holds the mock to their statuses, words and fields.

The first line and the types are part of `npm run check` in `mobile/`. The two Python scripts are run by hand. No git hook and no CI job runs any of them.

## Not covered

- **Real answers** are recorded for the 159 requests in `answers.json`. `projects`, `/node/info` and pairing aren't among them, and no answer crossed a real socket or came from a real agent.
- **TLS, pinning, signing, tunnels, suspension.** The mock has none of them. Compression (C8) is only a name in its list.
- **Event folding** into rows and cards. `wire.ts` types 16 of the 39 events; the rest arrive as `UnknownEvent`.
- **No call for** making or changing profiles, and moving a chat that ran to another agent. The desktop has routes for them, at `admin`; the last one only with Experimental on.
- **A profile for a chat that runs on another machine** is `unavailable`: it needs that machine's profiles, and no call lists them.
- **Routes:** workspaces, background-command buttons, secret cards, project files, Git and worktrees, terminals, Butler. The mock answers 501 to them.
- **A flow in the mock** doesn't go on to its next step, and Build and Design never start on a branch of their own. The recorder starts flows with the bridge's own `paths.start_flow`, not through the runner, and no skill's flow.
- **In the mock:** two cards at once, a turn carried on after a restart, a chat whose turns run on another machine, and waiting between tries over Cloudflare (it does stop after four refusals).
