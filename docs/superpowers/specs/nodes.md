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
| Security setup | A questionnaire (`mystical setup`, or Settings ▸ Nodes) where every default is the safest answer. A machine nobody set up opens no port. |

## Security

- **Reach**: `off` (default) / `lan` / `tailscale` / `both`. The node port (8792)
  binds every interface and filters each connection by source address *before*
  the TLS handshake. `lan` means private and link-local addresses, never the
  tailnet's 100.64/10. `tailscale` means the tailnet's ranges only. Public
  addresses and loopback are always refused.
- **TLS**: a self-signed EC certificate made with `openssl` on first use. The
  device pins its SHA-256 at pairing and refuses any other before sending a byte.
- **Pairing**: a 16-character code (80 bits), valid 10 minutes, used once. Five
  wrong proofs close the window. The code authenticates the certificate the device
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
- **Body before auth**: only a request naming a paired device with a fresh
  timestamp may send a large body; anything else is capped at 16 KB before the
  signature is checked.
- **Who**: `mine` (default) or `invited`. A guest is paired from a separate
  "guest" pairing window and stays at `run`, whatever else is answered.
- **Managed**: for a headless machine. The first of your devices to pair gets
  `admin`.
- **No lock-out**: an access change that arrives through the node port is undone
  after 60 s unless that device confirms it. `mystical access reset` on the
  machine itself closes everything and forgets every pairing; the running bridge
  then stops the turns those devices had running there (`node_peer.Supervisor`).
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
  A picture a node's turn returned is copied here only as a raster image
  (`node_run._fetch_image`): an SVG or HTML copy would be served from this origin.

- **Removed**: removing a device (Settings ▸ Nodes ▸ PAIRED DEVICES) also stops the
  turns it has running there (`node_api.stop_device_turns`). On that device the node
  reads "removed this device" rather than "not answering" (the node's 401 says why:
  `unpaired`, `clock` or `signature`), and a turn sent there says to pair again.

## Platforms

- **macOS**: `/usr/bin/openssl` is LibreSSL; when `req -newkey ec` fails, the key is
  made with `ecparam` first. The Tailscale app puts no CLI on PATH; discovery also
  looks inside `/Applications/Tailscale.app`. With macOS's firewall on, an unsigned
  Python's incoming connections wait on a dialog nobody answers on a headless Mac:
  Settings ▸ Nodes and `mystical setup` say how to allow it (`platform_warning`).
- **WSL**: under the default NAT networking nothing outside reaches a port in WSL, and
  `netsh portproxy` would make every connection come from the Windows host's private
  address (taken for the local network, so the source check means nothing). A node in
  WSL needs `networkingMode=mirrored` (real source addresses, Windows' Tailscale
  address shared) and the port let through Windows' firewall; LAN discovery needs it
  too (multicast). Discovery finds Tailscale on the Windows side as `tailscale.exe`.
  Settings ▸ Nodes and `mystical setup` say so on WSL.
- **No IPv6**: where binding `::` fails (IPv6 turned off), the port binds IPv4 only.
- **A laptop as a home server**: closing the lid sleeps it unless told not to
  (`HandleLidSwitch=ignore` in logind.conf, or the OS's power settings). A turn here
  waits out a sleep of up to 5 minutes; a longer one ends it here as an error. A new
  local address after waking: NODES ▸ ADDRESS on the device (the pinned certificate
  still has to match, so a new address can't swap the machine).

## Pieces

| Module | Role |
| --- | --- |
| `bridge/node_trust.py` | identity, access answers, certificate, pairing, peers/remotes, signing, source check, prefs, revert |
| `bridge/node_peer.py` | the node port: TLS server, supervisor that follows `nodes.json`, forward to the local dashboard by level |
| `bridge/node_client.py` | the hub side: pairing, pinned and signed calls |
| `bridge/node_discovery.py` | mDNS on the LAN (announced only while pairing is open), Tailscale peer probe |
| `bridge/node_api.py` | `/local/nodes*` routes, remote session creation, proxy |
| `bridge/node_run.py` | a turn on a node: `RemoteJob`, mirroring events and cards, catch-up text |
| `bridge/node_setup.py` | `mystical setup`, `mystical pair [--guest]`, `mystical access [reset]` |
| `web/src/lib/nodes.ts` | settings switcher routing, project merge, default device |
| `web/src/components/hud/NodesPanel.tsx` | Settings ▸ Nodes |

The dashboard pieces:

- the MACHINE menu above the settings rail, shown when a node gave you admin
- the DEVICE row in the composer's model menu, and the device on its trigger (an
  icon only when the box is narrow)
- the DEVICE row in NEW SESSION, with "always"
- remote-only projects in the sidebar as "name · node"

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
| Where it goes | Under the project matched the sidebar's way (GitHub remote, else the same path when neither has one), else `@<node>/<path>`. |
| History | Copied on opening, then only what's new (`mirror.cursor`); a turn still running there is followed until it ends. |
| A turn from here | Runs on the node in the node's own session (the row's `node` names it), through `node_run`. The node lets only one of its owner's own devices at admin do that (`_via_owns`). The node's copy of that turn is skipped (`mirror.linked`). |
| Who can | A device paired as `mine` at `admin`. A guest, or a device left at run or work, lists nothing and runs nothing in the owner's chats. |

Module: `bridge/node_mirror.py`; its docstring lists what it leaves out (renames and
deletes stay on this machine, pictures in copied history stay on the node, search
covers only opened chats, a turn sent from another device may ping both machines'
Telegram when both run a bot).

## Limits (shortcut)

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
