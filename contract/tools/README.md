# Agent tools and plugins, from the phone

The client is [`shared/tools/`](../../shared/tools/index.ts), the screens are `mobile/src/tools/`. This folder has the mock desktops and the checks. **No release build may import `contract/`**: everything in it is development and tests only.

Written against the desktop at `89bc66d19f20123f6aa4c453c54c87c7da88aed9`. The mock was written from reading that source. No bridge handler was run, so nothing here proves that a real desktop answers like the mock. `T01` only compares route, rule and tool names with the source in this checkout.

```sh
node --test contract/tools/tools.check.ts       # Node 24, or 22 with type stripping
tsc -p contract/tools/tsconfig.json
```

The screens import `../sidebar`, `../../../shared/themes`, React Native and `react-native-safe-area-context`, and add no package.

**In the app** the wiring below is `mobile/src/tools/tools.ts`: one client for each desktop on the guarded link, the note in the phone's storage, and what ends when the phone is shut out. The pages open from a desktop's settings and, at full access, from a chat's Session tab. `mobile/src/shell/agentTools.check.ts` runs it together with the rest.

## Wiring

One client for each desktop, kept, not made in a render. It takes the desktop client the app already has.

```tsx
const tools = createToolsClient(link, app.desktop(nodeId), {
  notBefore: await readLock(nodeId),               // a number or null
  onLock: (until) => writeLock(nodeId, until),     // null: remove it
});
const desktop = "Studio (192.168.1.20)";       // with what sets it apart where two share a name: tellApart

<AgentToolsPage client={tools} desktop={desktop} open={open} onClose={close} onPlugins={openPlugins} />
<PluginsPage desktop={desktop} open={open} onClose={close} />       // takes no client: it asks for nothing

// #79's hub: links.more
[{ key: "tools", label: "Agent Tools", sub: "Servers, skills, rules", onOpen: openTools },
 { key: "plugins", label: "Plugins", sub: "Only on the desktop", onOpen: openPlugins }]

// A chat's options: that chat's own rules. `c` is the row of the app's list.
const chat = { id: c.id, title: c.title ?? "", project: c.project, elsewhere: !!c.mirror || !!c.node || (c.origin ?? "").startsWith("mirror:") };
<AgentToolsPage client={tools} desktop={desktop} chat={chat} open={open} onClose={close} onPlugins={openPlugins} />
```

- Mount the pages beside the slots, not inside a sheet. They are modals. Close the settings sheet first, and Agent Tools before Plugins, as an iPhone shows one modal at a time.
- `elsewhere` has to come from the row. No safe route tells it, and a pick made here doesn't go along to another machine.
- On unpair, unmount the pages and drop that client. A page keeps nothing once it is closed, and drops what it shows when a request finds the pairing or access gone. It can't know of an unpair that happens while nothing is asked.
- Keep the client while the desktop is paired: it holds the lock below. Make it only once `notBefore` is read.
- `readLock` and `writeLock` are the app's: one number for each `nodeId`, in its ordinary storage. No server, tool or rule name goes in. `writeLock` has to resolve only when it is saved, and reject when it couldn't be, as nothing is sent then. Leave the number when a desktop is unpaired; it runs out by itself.
- No callback tells of a change: nothing else in the app shows these settings.

**Development only.** `addTools(world)` in `src/dev/mock.tsx`, or `createToolsDemo({ twins })` for a world of its own: Studio (full access, Experimental on), Laptop (work) and Attic server (a guest). Add `"addTools"` and `"MockTools"` to `MOCK` in `mobile/scripts/check-production.mjs`, so a release that holds the mock fails.

## What may be asked

Hiding a field on the phone is too late: it has left the desktop. So `SAFE` in `client.ts` lists every request, and any other stops before the link. Traced in the source at `89bc66d1`, errors included:

| Asked | The whole answer |
|---|---|
| `GET mcp-share` | Per server: name, home, transport, five yes or no, who it is shared with, its tools' names if the desktop has them already |
| `GET skill-share` | Per skill: name, home, yes or no |
| `GET rules`, for the desktop, a project or a chat | The catalogue's text, on or off, who decided, protected paths, a number |
| `GET skills` | Names and descriptions. Only with Experimental off |
| `GET chat-search`, with an empty word | An empty list, or 404 when the chat is gone |
| `POST tool-policy` | ok, or one of three fixed sentences |
| `POST mcp-share` with a tool, `skill-share`, `rules` | ok, and for the last two the list above |

Before these come `GET /node/info` and `GET projects`, which the app has anyway. `projects` tells folders and `owner/name` on GitHub, never an address. A 5xx carries an exception's text; the client doesn't keep it.

| Not asked | What it can send or do |
|---|---|
| `GET plugins`, `POST plugins/*` | Marketplaces as Claude's command prints them, addresses included. **Also after a switch, and when it failed.** Runs that command twice, and it may go online |
| `GET agent-tools` | Deny patterns, which are pieces of command lines. For a chat it can also end in `claude mcp list` |
| `GET session/brief`, `sessions` | Can end in `claude mcp list`, which starts or contacts every MCP server Claude has |
| `GET mcp`, `toolsets`, `hooks`, `rules/log` | Commands, addresses, or parts of them |
| `POST mcp-share/tools`, `/login`, `/logout`, `skills/*`, `hooks`, `tool-policy/patterns` | Starts, signs in, downloads, or saves what decides what runs |

No route lists plugins without the addresses, and none but `agent-tools` tells how a project's or a chat's sharing, or any built-in tool, stands. So those stay on the desktop, and the pages say where.

**Nothing here starts Claude or an MCP server**: not opening a page, moving in it, a review, a yes, or the read after it. The pages have no timer and do nothing when the app comes back to the front. The rest of the app is another matter: its list of chats asks for `sessions`, which a desktop without a saved tool list can answer by running `claude mcp list`. A shared server is started by the desktop later, when the agent uses it, and the review says so.

## By capability

The ids are those of `docs/handbook/domains/tools.md` at `addc3573`.

| | On the phone | Only on the desktop |
|---|---|---|
| TOOL-02 MCP servers in Claude | Which there are, as rows of the sharing list | Add, remove, check, sign in, list tools, which servers a Claude chat loads |
| TOOL-03 Sharing an MCP server | Share or not per agent, for the whole desktop, by the server's name. Hold an allowed tool back again. The vendor, browser and memory warnings | Allowing a held back tool, for one project or chat, clearing a choice, a project's own servers, the sign-in |
| TOOL-04 Skills | Your own: see, share or not. With Experimental off: names and descriptions | A project's, install, update, remove |
| TOOL-05 Plugins | Why not, and where | All of it |
| TOOL-06 Availability | Why not, and where | All of it |
| TOOL-07 Your own hooks | Why not, and where | All of it |
| TOOL-08 Rules | See all, for the desktop, a project or a chat. For the desktop or a project: rules without settings on or off, and a project's follow the desktop. "Stop destructive commands": on, and block | Any rule of a chat. Rules with paths or a number. "Stop destructive commands" off, ask, or cleared. Clearing the desktop's own choice. The record of what rules did |

## What a write replaces

The desktop has no revision to send along and no write for one field of a rule. So what else a write replaces decides whether the phone may send it. Read at `89bc66d1` and tried there with the real functions over invented files:

| Write | Replaces | So from the phone |
|---|---|---|
| `tool-policy`, desktop: a share | One key, under a lock | Yes |
| `mcp-share` with a tool, `skill-share` | One key, under a lock | Yes, and a tool only to hold it back |
| `rules`, desktop or project | **The rule's whole row**: its switch, paths, mode and number. Clearing drops the row. Other rules and projects stay | Only where nothing else is in the row |
| `rules`, chat | **All of the chat's `chat_config`**, as it was read before, without a lock. Its tool choices and deny patterns are in there | No, whichever rule |

`ruleStays` says which rule may be written, and both the client and the screens ask it. The client refuses before the first request when the change alone tells, and after one read when a rule turns out to have a setting this app doesn't know.

"On, and block" for destructive commands does replace the whole row. It is the strictest that row can be, it is what the review says, and it can't undo a stricter choice.

## A yes goes by the name

TOOL-F10: a project's `.mcp.json` with a server of the same name is used there instead of yours, with nothing changing at the same time. A yes for the whole desktop covers that one, and whatever replaces yours later. An allowed tool goes by the two names alone, and so does a sign-in.

- **Sharing** says so first, says that it can't see whether a project has such a server, and wants a yes to "any server called …" before the button works. `apply` wants that name as `anyServerNamed`, and sends nothing without it. The definition isn't pinned: what the review shows is compared again only up to the write.
- **Allowing a held back tool** is refused. Who would get it depends on choices of projects and chats, and on their servers of that name, which no safe route tells.
- **Stopping a share, holding a tool back and stopping a skill** ask for no such yes.

## A change, and an unknown result

Review, yes, everything read again, one write, one read. Nothing is sent twice. Who we are there is asked each time, so a lost pairing or access stops it.

When the answer to a write is lost, that setting is locked for `MAY_ARRIVE_MS`, four minutes from when the phone gave up: a desktop takes a signed request within two minutes of its time, on either side of its own clock. **Only time ends the lock.** A look that shows the change doesn't, as somebody there may have made it with ours still on its way. The page says until when, on the phone's own clock. Until then a person can look, change other settings, or change this one at the desktop. After it, one more look shows how it stays.

**Scope of the lock.** It is this client's memory: one desktop, one setting (server and agent, server and tool, skill, or rule and place). It isn't shared with another client, phone or the desktop. A restart forgets which setting it was. `onLock` gives the app one time to keep, and with `notBefore` the new client sends **no change at all** to that desktop until then, at most four minutes from its start. Without them a restart lifts the lock while the message can still arrive. While a write is out the noted time is longer, for an app that dies before the answer. The time is the phone's clock: one set forward by hand ends it early.

What changes at the desktop between the last read and the write isn't stopped, since it checks only the level:

- **It can't reach another agent, project or chat.** The write names them. A chat that is gone is refused there, and nothing wider is set.
- When a server's name means another one by then, or a skill gets to more agents, the read after it says so ("It is about something else now") and to turn it off. It sees agents, home, kind, key and whether it is recognised, and not a changed command behind the same ones.
- The same setting, changed there at that moment, is replaced by what was said yes to. A share, skill or rule somebody just turned off can be on again.
- A project or chat that shares a server by its own choice isn't listed by any safe route. Stopping a share for the desktop doesn't stop those, and the review says so.

## Not checked here

The screens were typed with #62 at `d430716f` and #79's settings at `c2d33369`, and the client and mock run over #68's `efc5c8a6` too. They were looked at as a web page, 360 wide, also at 200% text, with a small stand-in for React Native. The native side is for the emulator, with the demo world:

1. Largest font and display size, 360 dp. Open a server, a review with warnings, Plugins. Nothing is cut, and the last button can be reached.
2. TalkBack: a new step reads its title, a switch reads its agent and state, a warning starts with "Careful", an outcome is read by itself.
3. Android's back: review, item, list, home, then closed. No step is skipped.
4. Turn on "Hide secrets in tool output" for Shop. The whole desktop still says that it is off.
5. `world.lose("request")`, then a yes: "Not known", with a time. The same switch refuses until then, another one works, and `world.traffic` has one write.
6. Open every page, also from a chat, and put the app in the background and back: `trapped` stays empty, and coming back adds no request of these pages.
7. `desktop.setLevel("work")` with a review open, then a yes: nothing is written, and what was shown is gone. The same with `desktop.removeDevice()`.
8. Share a server: the button does nothing until the switch above it is on, and going back and in again turns that switch off. TalkBack reads the switch as one, with its state.
9. "Protect paths", and any rule opened from a chat: no switch, and why. "Stop destructive commands": one button, "Turn on here, and block".
10. `world.lose("request")`, a yes, then stop the app and start it: every change on that desktop refuses until the time shown, a look works, and another desktop is free.
11. `createToolsDemo({ twins: true })`: a change on one Studio doesn't show on the other.
