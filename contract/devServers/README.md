# Dev servers on the phone (PROJ-09)

`shared/devServers/` has the rules and words, `mobile/src/devServers/` the panel and a one-line mark. This folder has made-up data and the checks. **No release build may import `contract/`.**

Read from the bridge at `89bc66d19f20123f6aa4c453c54c87c7da88aed9`. The parts named below read the same in this branch, and check D01 holds them to what is said here.

```sh
node --test contract/devServers/devServers.check.ts      # Node 22.18 or later
tsc -p contract/devServers/tsconfig.json
```

## What the phone can and can't do

| | On the phone | Why |
|---|---|---|
| See what runs | No. The panel says it isn't known | `GET servers`, `GET state` and the answer of `POST server` all carry `cmd` and the last 12 lines of output (`tail`) of **every** server on that desktop (`devserver.py`, `DevServer.state`). There is no route without them, and dropping the fields on the phone is too late |
| See what a chat asked for | Yes, as "last seen", with the time its turn began | From the transcript rows the app already has. The desktop stores no outcome with a Run call, so none is claimed |
| See where one can run | Yes: the project's checkouts and the chats in each | #70's client, and the chat list the app has |
| Start, restart | No | The server inherits the bridge's environment (PRJ-F3), and the saved command can be a guess that replaced yours (PRJ-F4) |
| Stop | No | `stop(cwd)` ends whatever runs in that folder by then. It takes no server id, and a folder the desktop can't resolve falls back to its **active project** (`_server_cwd`). Its answer has the `cmd` and `tail` of all the others |
| Log, page, guessing the command | No | The log can hold secrets, the address is the desktop's own `localhost`, and `preview/detect` saves its guess |

So this code sends **no** request about dev servers, and has no confirmation, retry or "may have been stopped" state: there is no action to confirm. D02 checks that no route, address, link or store is in it.

The handbook's PROJ-09 says a phone at `work` can start, stop, list and tail. The gate does allow that. The four points above are why the app doesn't use it.

### One more fault at the desktop

A chat's Run tool sends its folder only. When that folder is outside every folder a device may work in, `_abs_within` gives nothing, and `_server_cwd` takes the **owner's active project** instead: Run there can start or stop another project's server. That is why the panel never suggests asking a chat in such a folder.

### What would change this

Nothing here depends on these. They are what the desktop needs before a phone can do more:

1. A read for **one** project that gives, for each checkout, its folder, `running` or `exited`, the port, when it started and an id for that start. No `cmd`, `tail` or `pid`.
2. A stop that takes that id and is refused when another server runs there by then, with an answer of the same shape.
3. For a start: the terminals' cleaned environment (`terminals.user_env`), and the exact saved command shown and compared.

When D01 goes red, one of these may be there.

## Wiring for #62

A tab in the right panel: `{ key: "devServers", icon: "server", label: "Dev servers" }`.

```tsx
const client = desktops.projects(at.machine.id);          // #70's ProjectsClient, one per desktop and kept
<DevServersPanel reader={client} level={desktops.level(at.machine.id)} machine={at.machine} project={at.project}
  chat={{ id: at.ref.id, rows: now.rows }}                // the open chat's Snapshot.rows
  chats={rows.map((r) => ({ machine: at.machine.id, id: r.id, title: r.title ?? "", cwd: r.cwd ?? null }))}
  onOpenChat={(ref) => nav.openChat(ref)}
  onTerminals={() => nav.openDetail("terminals")} />          // leave out until #75 is in
```

- `reader` must be the same object on each render: a new one is a new read. It asks `GET git/worktrees` and `GET git/branches`, at `work`, and nothing else.
- `chats` is GET sessions' `cwd`, for that one desktop. Never guess a folder from a branch.
- `DevServerMark` is the session's indicator: `<DevServerMark rows={now.rows} now={useNow()} onPress={openTab} />`, for the Session tab. It draws nothing for a chat that never used Run. Don't turn it into a green light.
- `onOpenChat` only opens. Put no text in its composer.
- Unpaired: drop the desktop from `machines`, as now. A machine in the state `removed` shows only that.
- Android Back and the way back to the chat are the frame's: the panel opens nothing over itself.
- Event rows (#89) stay theirs. If `Row` changes, `RowLike` in `shared/devServers/seen.ts` is all this reads.

For `mobile/package.json`, add `tsc -p ../contract/devServers/tsconfig.json` to `check`. For `check-production.mjs`, once a development build imports this mock, add these marks: `MockDevServers`, `mock-dev-password`. For #84's map, PROJ-09's phone entry: `reduced: checkouts, and what a chat last asked for; status, start, stop and log stay on the desktop`.

## On the emulator

Sample desktops answer the checkouts already (#70's mock). For the "last seen" line, give a sample chat a `tool` event named `mcp__verify__Run` with the summary `action=stop`, or `LOUD` from `mock.ts`.

1. Open that chat, then Details, then **Dev servers**. The top says that what runs now isn't known. No green dot anywhere.
2. "Last seen in this chat" has a time. With `LOUD`, `mock-dev-password` is nowhere on the screen or in the accessibility tree.
3. Open the main checkout, then a worktree. The way to stop differs. **Open** a chat: its composer is empty.
4. Take the desktop offline: the list stays, called old, with its time. Bring it back: it is read again.
5. Lower the access to `run`: the folders go. Remove the phone: only "removed this phone" stays.
6. Home and back while it reads: one new read, and no late answer shows.
7. Text at 200%, 320 dp wide, a light and a dark theme, TalkBack, a hardware keyboard, Android Back.
8. In the mock's traffic: no `servers`, `server`, `state`, `logs` or `preview/detect`.
