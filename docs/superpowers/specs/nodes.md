# Nodes: running a chat on another machine

A *node* is any machine running Mystical. One machine (the one you look at, the
*hub* for that chat) keeps the chat: its transcript, Telegram pings, the Mini App.
A chat's turns can run on a paired node instead, with that node's own logins and
its own copy of the project. You view and answer; the node works.

Example setup this was built for:

- An old laptop becomes a headless home server, reachable **only on the home
  network**, managed entirely from the daily laptop.
- A friend's Mac mini, reached **over Tailscale**, where the friend lets you run
  chats as a guest. Those chats use the friend's own Claude account.
- The daily laptop pairs with both. Every project on every machine shows in its
  sidebar.

## Decisions

| Question | Answer |
| --- | --- |
| Who keeps the chat | The machine you started it on. A node keeps a session of its own per chat, so its agent resumes, but the chat of record is here. |
| Why not the home server | It's reachable only on the local network, so from anywhere else the laptop couldn't reach a hub there. |
| Switching machine | Between turns, from the model menu's DEVICE row. Not mid-turn (dropped). |
| History on a switch | What the target machine hasn't seen goes in front of the prompt as text (`node_run.catch_up`, built from `handoff._turn_block`). It goes both ways: back to this machine too (`node_run.local_prefix`). |
| Whose login | The node's. Credentials never cross the network. On a friend's machine, a guest runs on the friend's account. |
| Security setup | Per device, when you pair it (Settings ▸ Nodes ▸ PAIR A NEW DEVICE, or `mystical pair`): its network, what it may do, and whether it manages this Mystical. The defaults are the safest answers. A machine with no paired device and no open code opens no port. |

## Security

- **Network, per device**: every paired device has its own: `off` / `lan` /
  `tailscale` / `both` / `cloudflare`. The node stores it and enforces it; changing one
  device never touches another. The node port (8792) binds every interface and refuses a
  connection by source address *before* the TLS handshake unless some device or an open
  code uses that route. Pairing, each signed request and each open stream are then
  checked against that device's own network. `lan` means private and link-local
  addresses, never the tailnet's 100.64/10. `tailscale` means the tailnet's ranges only.
  Public addresses and loopback are always refused. The route comes from the listener
  and the socket, never from a header or from what the device says.
- **No fallback**: a device keeps one address and one route per node and never tries
  another by itself. The node's 401 says `network` when the route isn't that device's.
- **Cloudflare**: a policy of its own, never part of `both`, and pickable only while
  Cloudflare Tunnel is on here (off by default) and has a hostname. Its traffic comes in on
  a loopback listener of its own that takes only a device's or an invitation's private
  address, and carries the node's own TLS end to end. Switching a device to it makes that
  address, shown once. See `node-cloudflare-transport.md`.
- **What a source address says**: which network it belongs to, not the path. A device that
  comes through a Tailscale subnet router which puts its own address on the traffic looks
  local, and so needs `lan`. A carrier's or VPN's 100.64/10 address reads as Tailscale.
- **Open streams**: a device's streams are checked again whenever access changes and on
  the supervisor's tick, and closed once its network, level or pairing no longer
  allows them (`node_peer.recheck`). A shell keeps running when its stream closes.
- **Turning off or removing**: turning a device off, or lowering it, closes the door and
  stops no turn. Removing it also stops the running turns in chats it created here. A turn
  it sent in one of the owner's own chats goes on, and so do its shells.
- **TLS**: a self-signed EC certificate made with `openssl` on first use. The
  device pins its SHA-256 at pairing and refuses any other before sending a byte.
- **Pairing**: a 16-character code (80 bits), valid 10 minutes, used once, one at a
  time. The invitation carries the network, level and kind the device will get, and works
  only over that network. Five wrong proofs close it. The code authenticates the certificate the device
  actually reached (HMAC over the fingerprint and both nonces), so a device
  pretending to be the node on the same Wi-Fi fails. Protocol: `bridge/node_trust.py`.
- **Requests**: each one is signed with HMAC(secret, method, path, timestamp,
  nonce, body hash), accepted within 120 s, and each nonce works once.
- **Levels**: `run` (default) starts, follows and answers turns. `work` adds files,
  git, terminals and dev servers. `admin` adds everything else, settings and
  accounts included. The gateway, hook and run-API routes and every stream are
  never forwarded. Allow-list: `node_peer.ALLOW`. A path with a `.`/`..`/empty
  segment, a backslash, a `%`, `#` or `;`, or anything outside printable ASCII is refused
  at every level. `/local/attachment` through the node port serves only that device's
  own chats' uploads.
- **Whose chats**: through the node port, `/local/run` and a job's
  follow/respond/interrupt reach only sessions that device created there
  (origin `node:<device id>`), never the node owner's own chats
  (`dashboard/server.py` `_via_owns`). The other way too: the owner's bot, or a run
  sent with no session, never lands in one of those chats (`store.latest_session`).
  Only this dashboard's own chats, at admin too: `/local/run` for another owner's chat is refused as one
  that isn't there, before its login, git level or anything else is written, and a chat that goes in
  between is refused too, never swapped for the project's latest. The login and git level are written in the
  step that lets the start in (`_Paired`), unless somebody picked another since the request came in.
  When the chat runs on another machine and that one lost or refuses its session, a paired device's message
  ends there: no new session, and none of the chat's history sent. This machine's own page still makes one.
- **Where a message runs**: `/local/run` starts a turn wherever the chat points by then. A device
  that shows a chat's machine, folder and branch asks `GET /local/send-target?session_id=` and sends
  the `target` back with `POST /local/send`: it runs there or is refused, on each machine by what that
  machine knows, up to the moment its child starts (`bridge/run_target.py`). No path or machine a
  device names counts. Same chats and levels as `run`. An older Mystical has neither route (403 or
  404), and one between them says `unsupported`; `/node/info` lists `run_target` in `features`.
  A refused message changes no setting, a device names no sender, and one at `run` gets no `folder`
  (null). What the message sets going by itself later (a goal's nudge, a check's verdict, a resume)
  keeps that cause whatever runs in between, and is refused once the folder, its branch or the device's
  access changed. The machine at the far end starts nothing by itself for it, as it can't ask about the
  device. A refused one ends no background command or wait of another turn, enters no other turn at work,
  and isn't called received: the reason is in the chat, on its queue row and on that machine's bell.
  Work it gives to other chats is held the same way, to that chat's place too: a helper, what is said
  to one and what it reports, a message to another chat. What can't be held (work for a chat on another machine,
  or for another chat when nobody here can ask about the device) is refused in the tool's answer.
  What a person starts afterwards is theirs and held to nothing.
  An offered review and design feedback can also ask to run only if the chat still is as it was read
  (`send_only_if` in `features`, `bridge/only_if.py`): ask `send-target` with `only_if=1` first, read the
  page after, and send that `only_if` back with the mode shown and, for feedback, the pages' versions. A
  later turn, another mode, model, profile or login, or an edited page is refused. Chats that run on that
  machine only. What such a turn sets going by itself in its chat, a resume above all, keeps those settings
  too: other ones by then are refused with the reason, and a usage limit moves it to no other login.
- **Body before auth**: only a request naming a paired device with a fresh
  timestamp may send a large body; anything else is capped at 16 KB before the
  signature is checked.
- **Kind**: `mine` or `guest`, from the invitation. A guest stays at `run`.
- **Manages this Mystical**: `admin`, given only by an explicit yes (`manage: true`), in
  the dialog, `mystical pair --manage` or the device's row. Being the first device no
  longer gives it. Continuing the owner's own chats needs `mine` and `admin`
  (`node_trust.continues_own_chats`), whatever the network or the device's name.
- **No lock-out**: a network change that arrives through the node port is undone after
  60 s unless that device confirms it. A device can't turn itself off, lower itself or
  remove its own pairing that way. `mystical access off` on the machine turns every
  device off and keeps the pairings. `mystical access reset` forgets every pairing; the
  running bridge then stops the turns those devices had running there
  (`node_peer.Supervisor`).
- **Telegram on a node**: the questionnaire asks, and the default is no, because
  the Mini App's public tunnel would undo a local-network-only answer. Never asked
  (`None`) keeps an existing install's bot. A session that a hub started on a
  node never pings that node's own Telegram.
- **One hop**: a request that arrived through the node port can't go on to the
  nodes *that* machine paired with: not through `/local/nodes/<id>/api/`, not by
  listing their projects, not by moving a chat there (`session_node`).
- **A change made at the machine wins**: an access change made on the node itself
  (its dashboard, `mystical setup`) drops a pending revert from another device.
- **Proxied bytes don't run**: what `/local/nodes/<id>/api/` returns goes out
  sandboxed (CSP `sandbox`, `nosniff`), and an HTML/SVG/XML/script type as text.
  A picture in a chat on another machine is never copied: its path is marked
  `node:<id>:<path there>` and `/local/attachment` fetches it from that machine when it is
  drawn, raster pictures and clips only, typed here by extension
  (`bridge/node_content.py`): an SVG or HTML from there would run on this origin.

- **Removed**: removing a device (Settings ▸ Nodes ▸ PAIRED DEVICES) also stops the
  turns it has running there (`node_api.stop_device_turns`). On that device the node
  reads "removed this device" rather than "not answering" (the node's 401 says why:
  `unpaired`, `clock` or `signature`), and a turn sent there says to pair again.

## Changing a pairing's network

Both sides change, without pairing again:

- The node's answer decides (`peers[].network`, `level`, `kind` in its `nodes.json`).
  The device stores only the one endpoint it dials (`transport`, `host`, `port`, and for
  Cloudflare `cf_route`) and what the node last told it.
- NODES ▸ CONNECTION on the device tries the new address first. When the node still
  refuses that route and the device is `admin` there, it asks over the old route, switches,
  confirms over the new one, and goes back if that fails. Below `admin` nothing changes and
  it says to change the device's network on the node first. A Cloudflare address is saved
  only once the paired machine answered at it.
- An address that doesn't answer never replaces one that does, and another machine's
  certificate is always refused. While the node answers at neither (asleep, or it moved),
  a local or Tailscale address can still be set: `remotes[].before` keeps the last endpoint
  that worked until the new one answers, the row says it never answered, and GO BACK TO IT
  (`remote_connection` with `back: true`) restores it. Nothing falls back by itself.

## From one reach to a network per device

`nodes.json` used to hold one `access.reach` for the machine. On first read each paired
device gets exactly that value (never Cloudflare); identities, secrets, pins, addresses,
levels, kinds and keys this version doesn't know stay. Reading it again changes nothing.
Codes open at the update are dropped. A network or level this version doesn't know is
kept and lets nothing in.

Going back to the older code works: each save also writes the old keys, with
`access.reach` set to the devices' common direct network, or `off` when they differ. What
the older code then sets applies to every device on the next update (`policy` holds the
value last written, to tell the two apart). An older dashboard that sends the old keys gets
a 409 and changes nothing.

## Platforms

- **macOS**: `/usr/bin/openssl` is LibreSSL; when `req -newkey ec` fails, the key is
  made with `ecparam` first. The Tailscale app puts no CLI on PATH; discovery also
  looks inside `/Applications/Tailscale.app`. With macOS's firewall on, an unsigned
  Python's incoming connections wait on a dialog nobody answers on a headless Mac:
  Settings ▸ Nodes and `mystical setup` say how to allow it (`platform_warning`),
  until `socketfilterfw --listapps` has it allowed. The rule names the program that
  listens, which for a framework Python (Homebrew's, python.org's) is
  `…/Resources/Python.app`, not the `bin/python3.x` in `sys.executable`. While the
  port is open and the Mac is on power, the bridge holds `caffeinate -i` (no idle
  sleep; the lid, the Apple menu and the power button still sleep it).
- **WSL**: under the default NAT networking nothing outside reaches a port in WSL, and
  `netsh portproxy` would make every connection come from the Windows host's private
  address (taken for the local network, so the source check means nothing). A node in
  WSL needs `networkingMode=mirrored` (real source addresses, Windows' Tailscale
  address shared) and the port let through Windows' firewall; LAN discovery needs it
  too (multicast). Discovery finds Tailscale on the Windows side as `tailscale.exe`.
  Settings ▸ Nodes and `mystical setup` say so on WSL.
- **No IPv6**: where binding `::` fails (IPv6 turned off), the port binds IPv4 only.
- **A laptop as a home server**: closing the lid sleeps it unless told not to
  (`HandleLidSwitch=ignore` in logind.conf; on a MacBook, an external display on power
  or `sudo pmset -a disablesleep 1`, which Settings ▸ Nodes names while the lid would
  sleep it: no sleep assertion survives a lid close). A turn here
  waits out a sleep of up to 5 minutes; a longer one ends it here as an error. A new
  local address after waking: NODES ▸ CONNECTION on the device (the pinned certificate
  still has to match, so a new address can't swap the machine).

## Pieces

| Module | Role |
| --- | --- |
| `bridge/node_trust.py` | identity, access answers, certificate, pairing, peers/remotes, signing, networks and routes, migration, prefs, revert |
| `bridge/node_peer.py` | the node port: TLS server, supervisor that follows `nodes.json`, forward to the local dashboard by level |
| `bridge/node_client.py` | the hub side: pairing, pinned and signed calls |
| `bridge/node_discovery.py` | mDNS on the LAN (announced only while a code for the local network is open), Tailscale peer probe |
| `bridge/node_api.py` | `/local/nodes*` routes, remote session creation, proxy |
| `bridge/node_run.py` | a turn on a node: `RemoteJob`, mirroring events and cards, catch-up text |
| `bridge/node_setup.py` | `mystical setup`, `mystical pair [--network] [--level] [--manage] [--guest]`, `mystical access [set <device> … \| off \| reset]`, `mystical cloudflare [on … \| off]` |
| `bridge/node_cloudflare*.py` | the way in through Cloudflare Tunnel, and the device's side of it |
| `bridge/node_mirror.py` | another machine's chats listed here (mirrors) |
| `bridge/node_content.py` | pictures in a chat on another machine, drawn from there |
| `web/src/lib/nodes.ts` | settings switcher routing, project merge, default device |
| `web/src/lib/machine.ts` | the right sidebar's reads for a chat on another machine, through the node proxy |
| `web/src/lib/nodescope.ts` | the sidebar's machine (All, this one, a node) and what it lists on each |
| `web/src/components/hud/NodeScopeRow.tsx` | the machine row above the sidebar's cap |
| `web/src/components/hud/NodesPanel.tsx` | Settings ▸ Nodes |
| `web/src/components/hud/PairDevice.tsx` | the PAIR A NEW DEVICE dialog |
| `web/src/components/hud/CopyOnce.tsx` | a Cloudflare address, shown once |

The dashboard pieces:

- the MACHINE menu above the settings rail, shown when a node gave you admin
- the DEVICE row in the composer's model menu, and the device on its trigger (an
  icon only when the box is narrow)
- the DEVICE row in NEW SESSION, with "always"
- remote-only projects in the sidebar as "name · node", with the node's own names and logos
- the machine row above the sidebar's cap (below)
- a turn that ran on a node reads "On <node>" in the transcript (`runtimeBadge`)

## Projects across machines

A project on two machines is one row, matched by its GitHub remote (case-blind),
else by its path when neither has a remote. A project that only a node has gets
the key `@<node id>/<path there>`. The session row's `node` column holds
`{id, project: {node: path}, remote: {node: its session id}}`.

## Another machine's chats, here (mirrors)

Added 2026-12-06 (MYS-1): pairing a second laptop with the first left every chat the
first one had, and every chat it keeps starting by itself (automations, Rivendell
jobs, `mystical run` from other tools, Telegram), out of the second one's lists.

| Question | Answer |
| --- | --- |
| Which chats | Every chat of a node that gave this machine `admin`, in this machine's list, with the node's session id as its own and origin `mirror:<node>`. Not the chats this machine runs there (`node:<this machine>`), not the node's own mirrors (one hop). |
| Where it goes | Under the project matched the sidebar's way (GitHub remote, else the same path when neither has one), else `@<node>/<path>`. Only paths under the node's projects root ("/…") match; its labels for a folder outside it ("~", "~/x") are kept as they are, so such a chat lists under Outside projects the way it does there. The brief's `mirror` carries the node, the origin the chat has there and its project there. |
| Titles | The node's. A terminal chat started outside the node's projects root is titled there from its first prompt (`native._running_title`, `_title_outside`); before that it listed as "untitled session" on every machine. |
| History | Copied on opening, then only what's new (`mirror.cursor`); a turn still running there is followed until it ends. |
| A turn from here | Runs on the node in the node's own session (the row's `node` names it), through `node_run`. The node lets only one of its owner's own devices at admin do that (`_via_owns`). The node's copy of that turn is skipped (`mirror.linked`). |
| Who can | A device paired as `mine` at `admin`. A guest, or a device left at run or work, lists nothing and runs nothing in the owner's chats. |

Module: `bridge/node_mirror.py`; its docstring lists what it leaves out (renames and
deletes stay on this machine, search
covers only opened chats, a turn sent from another device may ping both machines'
Telegram when both run a bot).

## The machine row (sidebar)

Added 2026-12-06 (MYS-1). With a node paired, a row above the logo and workspaces:
**All** (the default), this machine, then each node, by the name it gives itself (Settings ▸
Nodes ▸ NAME there). Each machine leads with a ring that fills with how **Busy** it is; one
that doesn't answer has a red ring with a cross. Hovering, focusing or tapping one opens its
card (CPU, memory, disk, temperature), and All opens a table of every machine
(`NodeVitals.tsx`, `lib/nodevitals.ts`; the numbers are `bridge/sysinfo.py`'s).
Where the temperature comes from: a Mac's through `bridge/mac_temp.py`, a Linux's from its
processor's own sensor, and a Mystical in WSL, whose kernel has no sensors, from Windows' thermal
zone (`bridge/wsl.py`; the hottest zone, which sits near the processor and can read a few degrees
off its own). The last good reading stays up to a minute when one look finds nothing. A machine
with none shows "No sensor".
Which one a window is on is that window's (`localStorage` `hud-node-scope`), like its
workspace.

| Pick | The sidebar lists |
| --- | --- |
| All | Every machine's chats in one tree; a project two machines have, once. This machine's workspaces. |
| This machine | Its own chats and projects. Another machine's chats (mirrors) are out; this machine's chats that run on a node stay in. |
| A node | As if you were using Mystical there: its projects (all of them, with or without chats), its names, logos and hidden list, its workspaces (switched here, kept per node in `hud-workspace@<node>`, managed on that machine), its chats and this machine's chats that run on it. |

Every list keeps one key per project on this machine: `@<node>/<path there>` for a
node's project. On a node's row the key turns back into that node's own path where its
maps are keyed by it (`keyThere`): which workspace holds it, whether it is hidden.
Opening a chat the row doesn't list (a notification, a link) moves the row to All.

A node's pictures (project logos, workspace pictures) come through
`GET /local/nodes/<id>/image/(project-mark/logo|workspaces/image)/<hash>.<ext>`: only
those two routes, only a stored picture's name, and the type comes from the name.
`/local/nodes/projects` carries each node's `hidden` list and `marks`.

## The right sidebar follows the chat's machine

A chat on another machine (a mirror, or one of this machine's that runs on a node) has
`node`, `node_project` and, once it has run there, `node_session` in its brief. App
hands the right sidebar the key `@<node>/<node_project>`, and `lib/machine.ts`
rewrites, in `req` (every read and write), what that key reaches into the node proxy
with the node's own path:

- by project: FILES, GIT, BRANCHES, GitHub, completions, commands, skills, project
  settings; the fresh screen's git facts and the task and PR chips too
- by chat id (`setChatRoute`, the brief's `node_session`): DOCS, DESIGN, VIEWS, WORK,
  COUNCIL, the SESSION meter

The transcript, the session list and the composer's run stay this machine's. A node
that gave this machine `work` answers FILES, GIT, BRANCHES, GitHub and completions
(`node_peer.ALLOW`); the rest needs `admin`.

## Limits (shortcut)

- Terminals and dev-server logs of a project on another machine stay there: they are
  a WebSocket and an event stream, which the node port never forwards. The terminal
  drawer says so; the fresh screen offers no RUN for it.
- MAP isn't offered for a project on another machine: its page is a frame of this
  machine's.
- A worktree is cut on this machine only; a new project from a node's row isn't offered.
- A node's workspaces are switched here and managed on that machine.

- A hub restart in the middle of a remote turn marks that turn as an error here.
  The node finishes it, and the next turn there resumes its session.
- A node that doesn't answer for 5 minutes ends the turn here as an error.
- A turn waiting on the node for a background command reads done here and is still
  followed; a new prompt here ends that wait on the node (`RemoteJob.end_wait`).
- Recordings (`clip`) stay on the node. Pictures are copied here.
- While Settings' MACHINE menu is on a node, reads the main page shares with
  Settings (accounts, profiles) show that node's data until the dialog closes.
- The node port binds every interface and relies on the source check. Binding
  only the matching interfaces would need a re-bind on every address change.
- A remote turn's model list is the node's (`/local/state` there). Its agent is the
  node project's default profile.

## What a chat on another machine shows

Added 2026-12-06 (MYS-1). A chat on another machine (a mirror, or one of this machine's that
runs on a node) shows what its turns showed as that machine's files. None is copied here.

| What | How |
| --- | --- |
| Pictures a turn showed (show_image, a tool's screenshot, an attachment) | Marked `node:<id>:<path>` (node_run as they arrive, a mirror's history when it is read); `/local/attachment` fetches them from there (`bridge/node_content.py`). The node serves a finished turn's uploads by the turn's id (`store.turn_session`). |
| A picture named in prose | `chat-images/file` goes to the node by its id there (`lib/machine` CHAT_ROUTE). |
| File names in messages | `chat/file-refs` goes to the node. A press opens the file in a Main-area tab read from there; FILES unfolds to it and marks it. A file in another of the node's projects (`elsewhere`) opens as that project's. **Open on computer** is greyed out: it would open on this desktop. |
| Charts (show_data) | Already drew: a view travels in the event. |
