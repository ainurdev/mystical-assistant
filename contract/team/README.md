# A chat's agents on the phone

The Agents tab: AGT-10 to AGT-12 of the capability map. Mystical's helpers, Claude's own sub-agents
and other providers' own agents, what they say to each other, and what a helper gets. Every agent
runs on the paired desktop. The phone reads and asks.

| Folder | What |
|---|---|
| `shared/team` | `createTeamClient` (typed calls over `NodeLink`), `createDesk` (drafts and unanswered sends), the words |
| `mobile/src/team` | `TeamDetail` (the tab) and `TeamStrip` (one line above the message box) |
| `contract/team` | the mock, the real answers and the checks. Development only |

## Wiring

```tsx
// Once in the app, outside every screen.
const teamDesk = createDesk();
// Once for each desktop, kept as long as its DesktopClient is.
const team = createTeamClient({ link: pins.link, desktop: app.desktop(machine.id), guard: blocked, folder, carry });

// Slots: one more tab for DetailFrame, and a line above the message box.
{ key: "team", icon: "puzzle", label: "Agents" }
<TeamDetail client={team} desk={teamDesk} machine={machine} chatId={chatId}
  onOpenChat={openChat} onOpenCard={openCard} onBoard={setBoard} />
<TeamStrip board={board} onOpen={() => showTab("team")} />
```

- **`guard(nodeId, chatId)`** answers at once with a reason in words, or null. Give it every hold the
  app has: the flows' own, the controls' `modes.blocked`, and the profiles' `createHolds().blocked`,
  whose answer is an object and needs words made of it. It is asked for the chat and for each helper a
  message or a release reaches, when the review is made and again right before the one request. For the
  chat, it is also asked before helpers may start without asking and before a limit goes up. A stop, a
  hold and a lower limit never ask it, and a stop only for whom it can start (below).
- **`link`** has to leave `disabled_tools` in: the review names the switched-off tools. A rule is
  free text: also without brackets it can be a key, a path or a client's name (`mcp__acme_payroll`). So only
  Claude's own tools are named (`toolLabels`), "in part" when a rule covers some of one, and the rest is counted:
  "2 rules for MCP servers, 1 other rule". A number says whether any rule changed, and a changed one ends a review.
  Rules that can't be read refuse it, and an agent whose rules aren't told takes the yes of its own.
- **`folder(chatId, queued)`** says why main may not work in its folder, or null. `queued`: main is idle, so
  that desktop starts it through its queue, which names no folder. In the app this is the folder pins'
  `mayQueue`, and `mayRun` otherwise. It is asked for what main gets, and before more helpers may start.
- **`carry(chatIds, act)`** goes round the one request: a change of agent or profile waits for it.
- **`team.end()`** when this phone's access there changed, went, or the desktop was unpaired. Nothing leaves
  by that client any more, also not a yes that is being looked at again. Make a new one, and call
  `teamDesk.leave(nodeId)`, also when the chat is left: words go, and that something was sent stays known.
- **`onOpenCard(chatId)`** opens that chat at its waiting card. "Start 2 helpers" is such a card, in
  main's chat; a helper's own card is in the helper's chat. The app's guarded cards answer it.
  Nothing here can, and nothing here reads consent out of words.
- **`onOpenChat(chatId)`** gets a helper's session id as well. That chat isn't on the desktop's list,
  but `sessions/<id>` answers for it.
- **`onBoard`** gives each board that was read, and null once it may not be shown. Key it by desktop
  and chat, and drop it when either changes.
- **Unpair**: ask `teamDesk.count(nodeId)` before, call `teamDesk.forget(nodeId)` after, and drop the
  client. An answer that comes later is thrown away. Nothing is written to disk.
- The tab reads every 10 seconds while the app is active and the tab is mounted: unmount it when it is
  hidden. It needs `react-native-safe-area-context`, as the sidebar does, and no other package.

## Access

| | run | work | admin |
|---|---|---|---|
| See agents, read one of Claude's own up close | no | yes | yes |
| See messages, limits, modes, Git | no | no | yes |
| Write, hold, release, stop, limits | no | no | yes |

With the desktop's Experimental switch off there are no helpers and no messages, and Claude's own
agents still show. The app never turns that switch on.

## What each thing is bound to

| Action | Compared right before it is sent |
|---|---|
| Message to one | the helper's session and name, its mode, login, folder, switched-off tools and Git level, whether it works now, the hold |
| Message to all | the whole team as it was seen, and each of the above |
| Release | each held or waiting message with its words, and whom they start |
| Change or drop a held message | its id and its words |
| Stop one | the id of the turn that ran, and what can start after it |
| Stop everyone | what can start after it. Whoever works then is asked to stop |
| A limit | its value as it was seen, and for "Start without asking" the folder helpers start from |

A release is refused when the 200 messages a phone can read may not be all that is held. A stop and a
hold go out even while an earlier answer on the same thing is missing. Nothing else does.

**A stop can start work.** The desktop reports a stopped helper to main, sends what waits in line, and runs the next
prompt of the stopped agent's own queue, unless messages are on hold or that queue is paused. So a stop reads both, and
each one that can start is checked like a message's: its folder, its copy, its mode, login and tools, and every hold of
the app, again right before it goes. If one may not start, or somebody the person didn't see would, the stop isn't sent
and says what to do first: hold the messages, pause that queue, or stop it on the desktop. Nothing is held or paused by
itself. A stop that starts nobody asks nothing. A queue that can't be read counts as one that goes on. What a helper
that still runs reports later isn't part of a stop of main: that desktop would do it without any stop, and the page
says so apart.

**A chat's own two Stops**, beside the message and at the running row of its queue, ask `stopRoute` first, which reads
anew. A helper's always lead to this review. Main's do when a message waits in line, a helper is at work, its queue goes
on, or any of that can't be read; with messages on hold only its queue counts. Else they stop that one turn as before,
and so does every chat without a team, whose page warns of its queue. A turn that ended meanwhile is never swapped for a
later one. Give the queue `stopRoute`, `ChatExtras.stop` `pressStop`, and `TeamDetail` the ask as `begin`.

What a phone can't be told: at "run" and for a turn on another machine that names no helpers, whether there are any. The
line over Stop says that a helper's message can still start work. At "work" helpers show and messages don't, so main's
Stop is refused where there are helpers. With the Experimental switch off no message goes out, and a chat counts as a
team's only if this app saw its helpers since it was started.

A turn starts in the folder stored with its chat. The one its commands last ran in counts only once that is gone
(`runner._finalize_run_context`), so the review names both and never takes one for the other.

A small gap stays, because these routes take no expected state: what changes there between the last
read and the request is not seen. A message goes by name, so names that the desktop takes for somebody
else ("lead", "all") or that two helpers share are refused here, also among many and in a release. A writer
whose copy is gone gets no new turn: it would work in the project's own folder.

**Merge, discard and undo stay on the desktop.** `POST channel/merge` takes a chat and a helper's
name, makes the patch at that moment, takes no hash, and answers 200 to its own refusals. The panel
says so. A phone could do it once that route takes a hash of the reviewed patch and refuses another.

## What the desktop does that a person wouldn't expect

All of it is in the panel's own words, before the choice it matters for.

- "Ask" isn't always. It counts when the agent tries `delegate`: then no card comes if the person's
  own last prompt has a word such as "helper", "subagent" or "in parallel", also in "don't use a
  helper". A message from this panel isn't that prompt, so it neither skips the card nor takes back an
  earlier prompt that did. "Allow for this chat" on the card turns asking off for that chat.
- A helper on another machine (`spawn_on_node`) has a card of its own under Ask and Auto, whatever the
  prompt says, unless that folder there was allowed in this chat before. Off refuses it.
- An agent's own sub-agents (Claude's, Codex's) aren't covered by the setting at all, also not by Off.
- A helper doesn't get the chat's own Git level, switched-off tools, Agent Tools picks, or a model
  picked by hand. It gets those of the project and its profile.
- A writer's copy has the ignored `.env` files at the top of the repository copied into it, and shares folders such as
  `node_modules`. "Read only" is an instruction to agents that have no such mode.
- A stopped helper is reported to main, and that can start main again. Hold first: then the report
  waits, and a release sends it. A prompt in the stopped agent's own queue starts next either way.
- A hold stops neither turns that run, nor a new helper, nor what the person sends. If an agent can't
  take the person's message then, it waits until the release.
- A release past the limit of messages holds again with the next one, until the person writes.
- `channel/send` answers before it knows, always with "queued". The panel reads the message once after
  it and says handed over, waiting, dropped or not known. "delivered" isn't "read".
- Two equal messages of the person both go out. An agent's second one within two minutes is dropped.
- `all` reaches helpers that are done, and gives each a turn.

The defaults at 89bc66d1 are Ask, 5 at once, 3 on one login, 20 messages. The panel shows what holds in
the chat and never assumes another desktop's.

## Before a phone answers these cards

The app's guarded cards answer "Start 2 helpers", and nothing here does. `delegationCard(tool)` gives
the words to put beside their buttons, and what each scope really reaches.

- **Show the whole card.** For `spawn_on_node` that is `target`: machine, full folder, why that one, how
  it is used, and the tasks. `shared/node`'s `Card` has no such field yet. Without it, offer no Allow.
- **Each task is cut after 140 characters**, in both cards, and no field has the rest. Say so.
- **Offer "Allow" for this call alone by default.** "This turn" starts any later helper of that turn, and
  "this chat" turns on Auto. For another machine, "this chat" is that folder on that machine.
- **What the desktop starts isn't compared with the card** for `delegate`: it plans again after the
  Allow. For `spawn_on_node` it does compare, and refuses another folder, machine or task.
- Ask every hold of the app at the press, as for any other card, and never send an answer twice.

## Mock

`addTeam(world, specs?, clock?)` stands in front of each mock desktop, so it goes with the other mocks.
**Add it last**: it knows the helpers' sessions, and keeps what a mock before it answers about a chat.
Docs waits with an ordinary command of its own, which the app's guarded cards answer in Docs' chat.
`createTeamWorld()` is the demo world with it. No agent works in it.

`deaf` and `dropNext` make an agent that takes nothing now, and a message that is dropped.

Words for the release check's `MOCK` list (`mobile/scripts/check-production.mjs`), which are in the
mock only: `MockTeam`, `createTeamWorld`, `Find every use of applyDiscount`.

## Checks

```sh
tsc -p contract/team/tsconfig.json                  # the checks' own types too
node --test contract/team/team.check.ts
python3 -B contract/team/real_answers.py <a checkout of 89bc66d1>
```

## On an emulator, with the mocks

1. Studio, "Split the basket rules", Agents. Four helpers and three of Claude's own. Docs waits: its
   row opens Docs' chat at its card, and nothing is answered by the press.
2. Write to Tests. The review says it gets it into its running turn. Send, and see it under Messages.
3. Write to Prices. Bypass takes its own yes, and Send stays off until then.
4. Message everyone. The review names who is idle and starts again.
5. "Tidy the reading list", Messages. Change one held message, drop the other, release. Tables works.
6. `world.lose("reply")` before a send. "No answer came", one look by itself, and no second message.
7. Stop Tests, then Stop everyone. The page says that main may start again.
8. Rules. Set "Starting helpers" to "Start without asking": it takes a yes of its own.
9. Set the phone to "work" there: messages, limits and buttons go, and so does an open review. "run":
   nothing is left. Unpair: nothing comes back.
10. Laptop, any chat: helpers are off there, said as such. "Listed from another machine": a copy, and
    not "no agents".
11. Text at 200%, 320 wide, light and dark, TalkBack: each row reads its name, state and kind; Back
    goes one step back and keeps the words typed.
12. Leave the app for a minute and come back: it reads at once, and not in between.
