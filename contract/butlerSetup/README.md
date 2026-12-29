# Making a Butler from the phone

BUT-01: a new Butler chat, a chat that is there made a Butler, and an ordinary chat of one again.
The engine is `shared/butlerSetup`, the screens are `mobile/src/butlerSetup`. How they stand in
the app is below.

## Routes and access

At desktop source `89bc66d1`. The desktop lets a phone in at the level under "port". What this app
asks for is under "here".

| Route | For | port | here |
|---|---|---|---|
| `GET butler?session=` with no id | does this desktop know Butlers, and are they on | run | any |
| `POST sessions {project, butler: true}` | the new Butler | run | any, as for a new chat |
| `GET butler?session=<id>` | is it one now, and what is open on its board | run | after a new one; else admin |
| `POST butler/elevate {session_id}` | make this chat a Butler | run | admin |
| `POST butler/step-down {session_id}` | an ordinary chat again | run | admin |
| `GET sessions`, `running`, `queue?session=`, `automations` | what the chat is and is doing | work, admin | admin |
| `GET projects`, `profiles`, `/node/info` | project, agent, login | run | any |

**BUT-F2, exactly.** What the signed port asks of `elevate` and `step-down` at `89bc66d1`: a paired device's
signature, its network, and a level of at least run (`node_peer._handle`, `_RUN`). After that `multi_api.post`
looks the chat up with `_owned`, which means "a chat of this bridge", not "of this device". `_via_owns`, which
`run` and the follow-up routes ask, isn't asked. In `answers.json` one signed device at run is refused a turn in a
teammate's chat (403) and may change that chat's role (200), and so may a guest. Experimental off, an unknown
chat, and making a helper or a Butler's task one are refused at any level. It is a gap in ownership, not in who
is let in: an unpaired device, a wrong signature, another network and a used signature get 401.

So this app asks for full access and reads the chat's row first, at the look and again at the yes. That holds
for this app's own requests and for no other client. The desktop has to mend the rest.

**What a change of role leaves alone.** Both routes write the chat's own `butler` flag and, once it has had a
turn, a note to tell its agent. `real_answers.py` compares every stored row, all Git levels and an open
approval before and after, for a former Butler with a finished, a queued and a running task: nothing else moves.
Two things come after it and aren't part of it. A Git level picked for a Butler goes over its tasks' levels
(#117), and a new task takes over the Butler's mode and level. Step-down also stops a Retro that is being
made, and an open task meets a changed Butler. Those two the phone leaves to the desktop, with the reason.

What a person does on the page is one yes, and one write follows. Before it everything is read again. A change
since the look, the background or an unpairing stops it. A lost answer is looked up and never sent again.
Neither route takes a version, so a change in the few milliseconds between that read and the write isn't seen.

Left to the desktop, with the reason on the page: a copy, a teammate's or another device's chat, one
whose turns run on another machine, helpers, tasks, tickets and jobs, an agent other than Claude and
Codex, open tasks, a Retro being made, a goal, a queue, an automation that writes there, a busy or
waiting chat, and anything that couldn't be read. A Butler can't be made in a worktree here.

## In the app

- `mobile/src/butlerSetup/setup.ts`: one engine for each desktop on the app's guarded link, made once in `shell/App.tsx`.
  `fresh` clears it with every unpairing and pairing. When the lists hear that the desktop removed this phone, that another
  machine answers or that its level went down, the engine is closed: what the page showed goes, its review can't be said yes
  to, a change that had left is "not known", and only a press asks again.
- `shell/Agents.tsx` holds both pages. "Make a Butler instead" is under a new chat's options, whose typed words stay unsent.
  "Make this chat a Butler" and "Stop being a Butler" are in the chat's Session tab, last of its settings, at full access.
  Not on the board: it is rare, and there it took a fixed row from the tasks.
- `shared/sessions` has `remember(nodeId, chat)`. Without it a new Butler at run is gone from the phone's list as soon as it is
  closed, since the desktop lists none there. In the board's `madeHere` it then counts as made here.
- The mock: `addChatManagement` first, then `addButlerSetup(world, { boards })` with the Butlers of `contract/butler`, then
  `demoGitLevels(world, addSettings(world))` last. `addButlerSetup` and `MockSetup` are in `MOCK` of `check-production.mjs`.

## Checks

```sh
tsc -p contract/butlerSetup/tsconfig.json
node --test contract/butlerSetup/*.check.ts
node --import ./shared/themes/extless.mjs --test mobile/src/shell/butlerSetup.check.ts
python3 -B contract/butlerSetup/real_answers.py <source at 89bc66d1> <an empty folder>
```

`answers.json` is what the bridge's own handlers said on invented chats, with no agent and no network. The
first test holds the mock to it.

## On an emulator

The mock forgets on a reload. Studio is at full access, Laptop at work, Attic server a guest.

1. New chat, Studio, Shop, type a line, "Make a Butler instead". Read the page. "Make the Butler", tapped
   twice fast: one new chat, "Butler · shop". "Go to the Butler": empty. Back at New chat the line is still there.
2. The same on Laptop: "Butlers are switched off on Laptop." Nothing was sent.
3. "Tidy the reading list", right panel, Session, "Make this chat a Butler", yes. The row now says "Stop being a Butler". Do that too.
4. The same chat while a turn runs: "Nothing was sent", and why. "Look again" when it is done.
5. Open the page, press Home, come back: it has read anew. Android's Back closes it, except while it is asking.
6. Lose the next reply (development switches), then yes: the page says the answer was lost and what the chat shows. One write.
7. Remove the phone at Studio while the page is open, then yes: it says so, and nothing changed.
8. Largest text, 320 dp wide, a light and a dark theme, TalkBack and a keyboard: every fact and button is reached.
