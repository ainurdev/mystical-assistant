# Flows, work list, goals and review on the phone

Everything runs on a paired desktop. The phone shows it and asks, one request for one yes. Read from the source at 89bc66d1 and held to its real answers.

| Folder | What | Ships |
|---|---|---|
| `shared/flows/` | Typed client over `NodeLink`, the desk (drafts, unanswered sends), all words | yes |
| `mobile/src/flows/` | `FlowsDetail` (the Work tab) and `FlowStrip` (one line above the message box) | yes |
| `contract/flows/` | Mock, recorded answers, check, this file | **never** |

Nothing in the first two imports from `contract/`. No new dependency.

## Words that are easy to mix up

- **Flow**: a named run of steps in one chat (Design, Build, Refactor, Fix, Ship, Ask, or one a skill declares). `POST run` takes its id as `flow`.
- **`by`**: who picked the flow, `you` or `guess`. The bridge refuses a flow without it. `guess` is the desktop's prompt box, which guesses as somebody types. The phone guesses nothing, so it always sends `you`.
- **Preset**: a flow's own model, mode and effort. The bridge doesn't apply it; the sender adds the fields, with `pick_once` so that they hold for that prompt only. Later steps run in the chat's own mode.
- **Bold**: goes with Design only, and only where the design pack is on (`pack` in `GET flow`).
- **Mode and Git level** are two settings. Bypass lets no agent push, and Ask first stops none that may. The review shows both, apart. The branches and merges that the desktop makes for a flow follow neither.
- **Steps, parts, plan, work list**: a flow has steps, a build has parts, a plan is one agent's own, the work list is the project's.

## In the app

`mobile/src/shell/flowHub.ts` makes one desk for the app and one client for each desktop, over the app's one guarded connection. `shell/Flows.tsx` has the Work tab and the line above the message box. `shell/flows.check.ts` holds all of it together.

1. **What this phone may see** is what any part of the app heard last (`desktops.contact`), and what these requests heard. A refusal, another machine or address, or less than `admin` shuts the tab at once, for good (`latch.ts`): silence after it opens nothing. Once that desktop lets the phone in again the tab offers **Show it again**, and reads nothing before that press. Reviews from before no longer count.
2. **Prompts** (a flow, an offered review) go through `controls.begin`. It refuses whatever the message box refuses, and while another message is on its way. It takes no staged files along, and the review says so.
3. **No answer.** Before the request leaves, `begin` stores that this chat is held (`mystical.starts.1`: chat ids and times, no words), and sends nothing if that fails. Until the end is known the chat's messages, queue and other starts are held, also after the app was closed. Nothing opens it but **I looked. Let messages go**, which counts once the request can't arrive any more. What `find` sees never does. The start takes the chat's own mode when it arrives, so until then no other mode but Plan can be picked there, no profile of that desktop can be changed, and neither an answer to a usage limit nor a background command's stop lets that chat go on (`controls.unsettled`, `shell/holds.check.ts`).
4. **What the desktop starts in this chat itself** (a step, a goal, a council fix, a word about the plan) goes through `controls.starting`: under the chat's holds, and only in the project's main checkout. The desktop falls back to that checkout when a worktree is gone, and nobody would have said yes to it.
5. **The chat's checkout** is asked for when the review opens and again before the yes counts, and the link asks once more. In a worktree the review says that the later steps are the desktop's.
6. `desk.forget`, `flows.forget` and `controls.clear` go with every unpairing. Before it the app says what would be lost.

`FlowStrip` isn't used: it would show a state from whenever the tab was last open.

### The guard

The desktop starts most of this itself: a step, a goal, a council fix, a message about a plan, a task, a spin-off. No prompt of the app's leaves for it, so a guard on the message box alone never sees it. `createFlowsClient` therefore takes `guard`, and asks it for everything that can start or let go an agent: once when the review opens, and again as the last thing before the one request.

```ts
type StartGuard = (s: StartCheck) => string | null;
interface StartCheck { nodeId; chatId: string; act: Ask["do"]; where: "chat" | "new"; projects: readonly string[]; mode: string | null }

const startHold: StartGuard = (s) =>
  !stillPaired(s.nodeId) ? "This phone isn't paired with that desktop any more."
  : modes.blocked(s.nodeId, s.chatId);                   // the chat's hold: mode unread, agent moving
```

- Null is the only yes, and words are why not. No guard, `undefined`, `true`, a promise or a throw is a no: nothing starts, and "Start a flow" and "Start review" are off.
- It has to be synchronous and answer from what the app holds now.
- With `where: "new"` the work gets chats of its own in `projects`. `chatId` is then the chat it was asked from.
- Access, the desktop's identity, the target and the mode are read again by the client itself, both times.
- What only stops, holds or puts away asks no guard, so a held chat can still be stopped.
- A new `flow` port passes this guard first. It still has to refuse what the message box refuses at that moment, as `promptThrough` does.

### Callback types

```ts
interface SessionPort {
  prompt?(s: PromptSend): Promise<SendOutcome>;          // an offered review
  flow?(s: FlowSend): Promise<SendOutcome>;              // a prompt that starts a flow
}
interface PromptSend { nodeId; chatId; project; prompt: string; mode: string | null }
interface FlowSend extends PromptSend { flow: string; by: "you"; bold?: true; run: { model; mode; effort; trim; style } | null; plainOk?: true }
type SendOutcome = { state: "started"; chatId; turnId? } | { state: "held"; reason } | { state: "not_sent"; message } | { state: "unsure"; message; key? }
```

### Starting a flow, and what became of it

With #68's `flow` on `SendInput`. An older `send` would drop the field and send the words as an ordinary prompt:

```ts
session: { prompt: promptThrough(d, blocked, newKey, place), flow: flowThrough(d, (i) => d.send(i), blocked, newKey) }
```

- **A yes to a flow isn't one to its words alone.** When flows go off between the desktop's check and the start, it runs the words as an ordinary prompt and answers the same. That turn still has the preset's mode, so a chat in Plan can run them in Bypass. `plan.fallback` has the exact words, the mode of that turn and the chat's mode after it, and the review shows all three with what they mean. If the turn may do more than the chat does, or anything at all, `commit` wants `plain: true` beside `free`. Without it nothing is sent, and a new mode, preset or prompt ends the yes. A mode this app has no words for stays with the desktop. `flowThrough` refuses such a send by itself too, unless `plainOk` came along.
- **Nothing to verify by hand after "started".** The client reads `GET flow` once and looks for a flow of that id that began after the one it saw. Without it, `done.notes` says that the words may have run as an ordinary prompt. Show every note, and never read a 200 as "the flow began". A skill's flow is recorded nowhere, which the note says.
- **After "unsure" call `desk.look`, and nothing else.** The panel does it by itself. It only reads. Only the draft's key says "that was this one", and no desktop keeps keys yet. Else it looks at the turns after the last one seen, in that very chat, and at its flow. It says what it finds and stays "unknown": the same words may be somebody else's, and none may still arrive.
- **Don't offer "send again".** #68's `checkSend` may answer `not_seen` or `looks_started`; both are "not known" here. While `flowDesk.act(nodeId, "send:" + chatId)` is `sending` or `unsure`, hold the message box of that chat as well (`controls.begin` does). Once a person puts an unknown one away, the next review for the same thing warns of a second start (`desk.loose`). That memory ends with the app; the stored hold doesn't.
- **The same flow again is refused**, also as `-here`: the desktop would let the words go on with it and start nothing. Another flow ends the open one, and the review says so.
- **A preset holds for one prompt**: model, mode, effort, ponytail and style. Later steps run as the chat does. The review names each, and those the desktop would drop without a word: a style in a chat a phone made, ponytail without its plugin.

### Gaps to close

1. The mode of a chat the desktop makes for a task, a part or a spin-off isn't told by any route when the project has no Claude profile. The review says so and asks for the same yes as Bypass.
2. The text of the parts isn't on any route, only their titles. That is why building them stays on the desktop. A route with their text, and one listing every waiting part and armed task of a desktop, would open what the next table marks as desktop only.

## A suggested command

Work > "Ask for a command". Still no guess of the phone's: a person writes a few words for this alone, reads what goes and where, and presses. `shared/flows/suggest.ts` has the steps, `client.suggest` the one request. It uses the Work tab's own client and access, so the shell needs nothing new.

- **What the desktop does** (`POST route`, `bridge/route.py` at 89bc66d1): patterns over the words. No model, no turn, no log of the words, no file written; `real_answers.py` checks the last two. It needs `admin`, as all under this tab.
- **What goes**: `{project, text}`. Never the message box, files, the chat's id, its prompts, status or size, which the desktop's own box sends. So an answer that hangs on them (the step after a flow, inside a grill) isn't given here, and the two can differ.
- **When**: once for each review, after that press. Typing, a pause, a paste, opening the page and the review itself send nothing. Before the words go, the desktop, access and chat are read again; a change means that they don't.
- **What comes back** is cut to plain lines and shown. No button uses it. `auto` is ignored, and "next" isn't an answer to this.
- **`{route: null}` has no reason**: no rule fits, the commands aren't installed, or the rules failed. The page says that nobody knows which.
- Going back, another chat, lost access or leaving the page drops the words and any answer still out. Nothing is stored, and nothing is asked again by itself.

## What starts work, and who starts it

Read at 89bc66d1. Those marked * are in `answers.json`, from the bridge's own code with one part waiting in each of two projects.

| Press | What the desktop then does | From the phone |
|---|---|---|
| Flows on *, a flow's "Build in parts" on * | `tickets.boot` at once, over **every project**: waiting parts start, idle ones are told to go on, merges begin, worktrees of merged parts are cleaned up | Desktop only |
| A flow's "next step by itself" on * | Nothing at once. Later, steps in any chat | Desktop only |
| "Ask me before it builds the parts" off * | Nothing at once. Later sets are built unread | Desktop only |
| Flows, a flow or a switch off * | Stops nothing that runs. Parts that wait stay. A task whose Start was pressed **still starts, without a flow** * | Yes, and it names those on this list |
| A flow offered, a step on or off * | Nothing. Flows under way follow a step switch from their next step | Yes |
| Build, build after all, your part is done, try a part or the merge again | Starts parts, or the merge, in chats of their own | Desktop only |
| Go to the step that builds or merges, or let steps go when that one is next | Builds the parts, unread where the flow doesn't ask | Desktop only |
| Another step, let its steps go, skip the review, put a finding aside, fix, two rounds more, advice, goal, plan message | A prompt in this chat, from the desktop | Yes, reviewed and guarded |
| Task done, edited or put back; a blocker taken off | `worklist.sync` at once: starts each task whose Start was pressed and that waits for nothing * | Yes, with those named |
| The same, or removing it, when **another project's** task waits for it * | Starts that one, on a list the phone can't read | Desktop only |
| Removing a task | Nothing at once. Those behind it go at the next look | Yes, with those named |
| Start a task or spin-off | A chat of its own, now or when what it waits for is done | Yes, reviewed and guarded |
| An offered review, a flow with a prompt | Nothing: the app sends the prompt (`session.prompt`, `session.flow`) | Yes, reviewed and guarded twice |

**Known before the yes:** the desktop, the chat or project, which tasks of this list go, the agent, its profile and login id, the mode and Git level where the desktop says them, whether the parts will be built unread.

**Not known, and said so:** the mode of a new chat in a project without a Claude profile (the desktop's default is Bypass), what parts say, waiting parts and steps of other chats, other projects' lists, the login a small model or an outside reviewer uses, a switch to another login when one runs out.

## What is guarded

`prepare` reads the desktop again, compares the thing with what was on screen, and makes a plan: what starts, where, in which mode and Git level, what else it lets go. `commit` prepares once more, and sends one request only when nothing changed. A plan works once.

- An item that was replaced is `changed`, also when its id is the same: a flow by its start time, a finding by its title, a set by its flow, a task by its text, state and blockers.
- What it would run under is part of the yes: a new mode, profile, login, Git level or "build without asking" makes the plan `changed`.
- **An edit can start an agent.** After each change the desktop starts every task whose Start was pressed before and whose blockers are done. The review names them, and they take the same yes.
- `tickets/decline` answers 200 to a refusal, in words. Only its own word for yes counts.
- A lost answer is "not known". Nothing goes out again for that thing until a person has looked. `find` only reads.
- Adding, plainly editing and moving a task skip the second page: they start nothing. Everything else is reviewed.
- A desktop shows with the start of its id, since two can share a name.
- Start is off while that flow is switched off there. The desktop would open the chat without a flow, and the task would stay at "Starting".
- A chat whose turns run on another machine is left alone.

## Coverage of docs/handbook/domains/flows.md

| Area | On the phone |
|---|---|
| Start a flow, its preset, Bold | Yes |
| Steps, go to a step, skip, hold or let go, skip the review | Yes |
| Parts: see them, open their chats, not now | Yes. Building, trying again, merging and “yours is done”: on the desktop |
| Council: run, stop, two rounds more, put aside, fix, send advice | Yes |
| Offered review | Yes, as an ordinary prompt |
| Goal: set, change, met, keep going, clear | Yes |
| The agent's plan: say, ask, sooner, skip, copy to the list | Yes. Rewriting a step's fields: no |
| Work list: add, edit, blockers, order, state, remove, Start as Build, Fix or Design, refine | Yes |
| Spin-offs: start, park, follow | Yes. Cloning, or picking another project or flow: no |
| Flow settings: offered, steps, and the others in the direction that starts nothing | Yes. Presets and reset: no |
| A suggested command | Yes, for words written for it, on a press |
| Guessing a flow as you type, council settings, clean-up of parts, Butler's board | No, on the desktop |

All of it needs full access (`admin`). The work list, plan and spin-offs also need Experimental.

## Checks

```sh
tsc -p contract/flows/tsconfig.json
node --test contract/flows/flows.check.ts
python3 -B contract/flows/real_answers.py <a checkout of 89bc66d1>      # compares, --write records
```

## Walkthrough on the emulator

In the development entry: `import { createFlowsWorld } from "../../../contract/flows/mock.ts"`, or `addFlows(world)` on a world that is there already. It stands beside the other mocks. Pair Studio.

1. "Split the basket rules" > Work: Build waits at step 3. Its parts say that they are built on Studio, and only **Not now** is there.
2. Work list > "The basket forgets its coupon" > Fix > **Start**: the mode isn't known, so the button waits for the switch. Then try "Show the discount on the receipt": its Start was pressed before, so there is no second one.
3. Work list > Add a task: it is there without a second page.
4. "Fix the wind arrow" > Work: open a finding, **Put aside**, then **Skip the review**. The goal asks something: **Keep going**.
5. "Tidy the reading list" > Work: the offered review. After any later prompt it is gone.
6. `world.lose("reply", (r) => r.path.endsWith("worklist/start"))`, then Start: "No answer came", it looks by itself, and says it looks done. With `"request"` it says that nothing shows.
7. While a review is open: `world.flows(IDS.studio).replaceFlow(IDS.longChat)`, then press: nothing is sent.
8. `world.desktop(IDS.studio).setLevel("work")`: the panel empties and says what it needs. `.experimental = false`: only the lists go.
9. At 200% text and 320 wide, in a light and a dark theme, and with TalkBack: titles take focus, rows read as one, and no switch or button is cut.
10. Work > Flows: "Ask me before it builds the parts" is off, with why. Switch **Flows** off: the review names the task that still starts. After it, **Flows** can't be switched on again here.
11. While a Start is under review, make the guard say no (move the chat to another agent): the press sends nothing and says why.
12. Put "Tidy the reading list" in Plan and review a Fix with its own settings: "Start it" stays off until both switches are on. Leave the page and come back: both are off again. With `world.flows(IDS.studio).offMidStart = true`, start it: "Look at this" says that it may have run as an ordinary prompt.
13. `world.lose("reply", (r) => r.path.endsWith("/run"))` and start one: it stays unknown, and says that a turn with these words began. With `"request"` nothing new shows. Put it away, start again, and the review warns.
14. "Tidy the reading list" > Work > **Ask for a command**: write "Add a filter for authors", **Look before you ask**, then **Ask Studio**: `/mattpocock-skills:grill-with-docs`, and the message box is as it was. "Good morning" finds none. With `world.lose("reply", (r) => r.path.endsWith("/route"))` it says that no answer came.
    Driven in the combined app at `6c63db29`, the lost reply too, and the rest here at `c826be8c`, which changes the mock alone. With Studio lowered to Work while the question is out, the page says what it needs and the late answer shows nowhere. A letter was corrected before the review, with a draft in the chat: both stayed.
    Type it word by word from a script: in the mock, a debug build, two R keys within 200 ms reload React Native when the field is in a Modal, and the page starts over. That is React Native's own shortcut, off in a release by its source.
15. Unpair with a half-written task: `count` is 1 before, and nothing is left after.
