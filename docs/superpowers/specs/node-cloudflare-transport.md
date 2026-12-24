# Nodes through Cloudflare Tunnel

A pairing can use Cloudflare Tunnel instead of the local network or Tailscale, when its owner picks that. This is the transport: how the bytes travel, what protects them, how to set it up, and where the rest of Mystical plugs in.

- **Code:** `bridge/node_cloudflare.py` (the node), `bridge/node_cloudflare_client.py` (the device), `bridge/node_cloudflare_ws.py` (the stream both use).
- **Policy:** which device may use it, and what it may do, is `nodes.md`'s. This file adds no permission of its own.
- **Tests:** `tests/test_node_cloudflare.py`, all on loopback.
- **Not tried yet:** a real Cloudflare tunnel, and any phone. See [What is proven](#what-is-proven).

## How it works

Cloudflare ends HTTPS at its edge, so the node's own certificate can't be the one a device sees there. The node's TLS therefore travels whole inside a websocket:

```
device ── HTTPS + websocket ── Cloudflare ── cloudflared ── ingress ── node handler
   └───────────── the node's pinned TLS, unread on the way ─────────────┘
```

| Layer | Ends at | Checked by | Protects |
| --- | --- | --- | --- |
| Outer HTTPS | Cloudflare | System CAs and the hostname | The route token, from the network |
| Inner TLS 1.2 or later | The node | The SHA-256 fingerprint pinned at pairing | Everything else, from Cloudflare too |
| Signature | The node | The pairing's secret, a time within 120 s, a nonce that works once | Who is asking |

The inner layer and the signature are the node port's own code, unchanged. The ingress passes the stream to that handler through an in-process socket pair. It never connects to port 8792 or to any other address, so it can't be used as a relay, and nothing is allowed for coming from loopback.

**What Cloudflare can see:** the hostname, the route token, the device's IP address, the times and the amount of data, and the inner TLS handshake. It can't see the pairing code, the secret, paths, prompts or files. It can drop or delay traffic.

## Routes: who may come this way

Turning Cloudflare on lets nobody in. Each pairing has its own **route**, a random 256-bit token in the address its device gets:

```
https://nodes.example.com/node/cf#<43 characters>
```

A connection without a live route gets a 404 before any of the node's code runs. The token isn't proof of identity, because Cloudflare can read it. Someone holding only the token still needs the pairing code or the pairing's secret.

- **An invite's route** works only while the pairing window it was made with is open, and only for pairing.
- **A pairing's route** works only for that device's signed requests.
- **It ends** when the owner picks another network for the device, makes a new address, removes the device, resets access, or pairs the device again over any network. Open connections are cut as well: at once from Settings, within 2 seconds for a change made in a terminal.
- **Turning Cloudflare off** cuts every connection and keeps the routes for the next time it's on. Stopping Mystical does the same and leaves the setting on.
- **The node keeps the token's hash only**, as `cf_route` in the invitation's or the device's own record in `nodes.json`, beside its network, level and kind. There is no other list of routes. An address is shown once. Losing it means making a new one, not pairing again.
- **The device keeps the token**, as `cf_route` in its record of the node. Neither is ever in an API answer, `mystical access`, a log line or an error.

**What a device may do is its level**, as on any network. Cloudflare neither adds to it nor takes from it. Managing is always its own yes, and Settings asks once more before a device that manages this Mystical goes on Cloudflare.

## Setting it up

In Settings ▸ Nodes ▸ Cloudflare Tunnel, or `mystical cloudflare on`. It is off until someone does that. Only the machine that is reached needs it: a phone or a second desktop needs neither a Cloudflare account nor `cloudflared`, and connecting to a node this way publishes nothing.

| Mode | When | What to do |
| --- | --- | --- |
| `quick` | Trying it, or pairing without a domain | Nothing. `cloudflared` has to be installed |
| `dedicated` | Nodes only, or no Telegram on this machine | `cloudflared tunnel login`, `cloudflared tunnel create mystical-nodes`, `cloudflared tunnel route dns mystical-nodes nodes.example.com`. Then give Mystical the hostname, the tunnel ID and its credentials file |
| `shared` | The Mini App already has a named Cloudflare tunnel | Give the panel's hostname, or route another hostname to the same tunnel. Restart Mystical once: that tunnel reads its rules when it starts, and Settings says so until then |
| `external` | You run `cloudflared` yourself | Route `^/node/cf$` on your hostname to `http://127.0.0.1:8793` |

- **Never run a second `cloudflared` on the Mini App's tunnel** with other rules. Cloudflare spreads requests over both, and each loses some. `configure()` refuses it for the tunnel it knows.
- **A quick tunnel is temporary.** Its hostname is new at every start of Mystical or of `cloudflared`, and Cloudflare offers it [for testing only](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/), with no promise of uptime. Each device then needs the new hostname typed in; its pairing and its route stay. The hostname is never saved as a setting. Until the tunnel is connected and has one, no invitation or address can be made and the ingress answers 404 to everything.
- **Don't put Cloudflare Access or a challenge in front of `/node/cf`.** A device can't answer a login page. [Browser Integrity Check](https://developers.cloudflare.com/waf/tools/browser-integrity-check/) is on by default and may refuse a client that isn't a browser. If it does, skip it for that path only.

## When something changes

| What happens | What the device sees | What to do |
| --- | --- | --- |
| Mystical or the tunnel is off | "the node's tunnel isn't running" | Nothing. It tries again after 1 s, doubling to 60 s |
| The route was ended or replaced | "doesn't accept this address any more". After 4 such answers it stops trying | Enter the new address |
| The hostname changed | The old name stops working. Routes are kept | Type the new hostname under Connection. It is saved only once the paired machine answered there |
| Another machine answers there | Refused: the certificate isn't the pinned one | Nothing was sent. Check the hostname |
| Cloudflare restarts an edge server | The stream drops ([it says so](https://developers.cloudflare.com/network/websockets/)) | A terminal tab offers to reattach, with replay |

There is no fallback. A device whose pairing says Cloudflare never tries another network, and one that says local network never tries Cloudflare.

The device gives an address up after 4 answers that aren't the node's (`STALE`), until someone changes or retries it. The route is private, and an old quick hostname may be someone else's next. Answers that mean "off for now" (429 and 5xx) don't count, except on `trycloudflare.com`.

## How it plugs in

**Device side**, `node_client.py`: `_dial` takes the transport and the route. `cloudflare` goes through `node_cloudflare_client.dial`, everything else to a plain connection, and neither stands in for the other: a remote marked `cloudflare` with no route fails. The inner TLS, the pin and the signature are the same code for both.

**Node side:** `Ingress` runs `node_peer`'s own handler on the inside of the stream and says the route is `cloudflare`. The handler here first checks that the connection's route belongs to the invitation (pairing only) or to the device that signs (everything else). `node_trust` then checks that device's network, level and kind, as for any connection. The node port never answers `cloudflare`, so a code or a device for Cloudflare is refused there.

**Start and stop:** `claude_telegram_bridge.py` starts and stops the service beside `node_peer`. `tunnel._write_config` puts `shared_rules()` straight after `ingress:`, and starts the panel's tunnel whatever goes wrong here. The Mini App's process, failures and retries are its own.

| Where | Call | Does |
| --- | --- | --- |
| `POST /local/nodes` | `cloudflare` with `on`, `mode`, `hostname`, `port`, `tunnel_id`, `credentials_file` | Saves settings, turns it on or off. Refused from a device that itself comes in by Cloudflare |
| | `pairing_open` with `network: "cloudflare"` | An invitation. The answer has `address`, once |
| | `peer_access` with `network: "cloudflare"` | Moves a device here. The answer has `address`, once |
| | `peer_address` with `id` | A new address; the old one ends |
| | `pair` with `host` = the whole address | Pairs with a node there |
| | `remote_connection` with `transport: "cloudflare"` | `host`: the whole address, or just the new hostname. Empty: a node this machine manages makes one |
| | `GET`: `self.cloudflare` | The settings, `state` (`off`, `starting`, `up`, `listening`, `error`), `error`, `hostname`, `streams` |
| `node_cloudflare` | `allow(peer)`, `new_address()`, `prune()` | A device's new address; an address and its hash; cut what isn't allowed any more |

**Lock order:** the service's lock before `node_trust`'s. Nothing here waits for the service while it holds `node_trust`'s.

**Migration:** existing pairings have no route and get none. `node_cloudflare.json` is written when someone sets it up.

**Rollback:** `mystical cloudflare off`, then pick another network for the devices that used it. An older Mystical reads such a device's network as `off`. `node_cloudflare.json`, `node_cloudflare.run.json` and `node_cloudflared.yml` beside `nodes.json` can be deleted.

## Contract for a mobile client

A phone speaks this directly. It runs no `cloudflared` and needs no Cloudflare account, no Tailscale and no earlier contact over the local network.

### First pairing, with Cloudflare only

1. On the node, the owner picks Cloudflare Tunnel in Pair a new device. The screen shows an **address** and a **code**. The phone gets both by scanning or typing. How a QR code packs them isn't decided here.
2. The phone opens the stream to the address, starts the inner TLS and reads the node's certificate. It has no pin yet, so it doesn't trust it yet.
3. Inside, `POST /node/pair/hello` with `{"nonce": N1}`, 16 to 128 characters. The node answers `nonce` (N2), `proof`, `id` and `name`.
4. The phone checks `proof == HMAC-SHA256(code, "node|" + F + "|" + N1 + "|" + N2)`, in lowercase hex. F is the SHA-256 of the certificate **this connection** presented. The code is upper case without dashes. A mismatch means a wrong code or someone in the middle: **stop, and send nothing more**.
5. On a connection with the same F, `POST /node/pair/finish` with `nonce` (N1), `proof` (the same HMAC, with `device` in place of `node`) and `device: {id, name}`. The id is the phone's own, ASCII letters and digits, at most 64.
6. The node answers `secret`, `level`, `network`, `id` and `name`. The phone stores them with F, the hostname and the route token. The secret and the token go in the system's keychain.

This is safe without a local first contact because the code reaches the phone outside Cloudflare, from the screen, and the proof ties that code to the certificate. Cloudflare could present its own certificate inside, but couldn't make the proof for it.

**What the invite is bound to:** one pairing window of 10 minutes, one use, five wrong proofs, the network, the level and the kind. Success turns the invite's route into this device's route, so the address stays the same. It isn't bound to a particular phone before pairing: whoever has both the address and the code first gets it.

### Every request after that

1. Open the stream, start the inner TLS, and compare the certificate's SHA-256 with F **before sending anything**. No CA check and no hostname check apply to this layer.
2. Send HTTP/1.1 with `Host: mystical-node` and `X-Node-Id`, `X-Node-Ts`, `X-Node-Nonce` and `X-Node-Sig`. The signature is HMAC-SHA256 with the secret over `METHOD\npath?query\nts\nnonce\nsha256(body)`, in hex. A new nonce each time.
3. Several requests can use one connection, one after another. The node closes it after 30 seconds without a request.
4. A terminal is a second websocket, inside the inner TLS: a signed `GET /node/term/<id>` upgrade.

### The stream

| | |
| --- | --- |
| Request | `GET /node/cf` over HTTPS, port 443, HTTP/1.1 websocket upgrade, version 13 |
| `Sec-WebSocket-Protocol` | `mystical-node.v1, route.<token>`. The node answers `mystical-node.v1`; check it |
| `Origin` | None, or `https://<the same hostname>` |
| `User-Agent` | Send one that names the app |
| Frames | Binary, up to 256 KiB, no compression. Join the payloads: message boundaries mean nothing |
| Keepalive | Ping every 20 s. The node cuts a stream it hears nothing from for 75 s |
| Limits | 24 streams for one pairing, 64 for the node |
| Refusals | 404: no such route (the reason isn't told). 503: too many streams. Never follow a redirect |
| After a failure | Wait 1 s, doubling to 60 s |

### Limits to plan for

- **The app needs a TLS library that runs over bytes it supplies.** Android's `SSLEngine` is made for that. On iOS, a web socket task doesn't offer it, so expect a library such as SwiftNIO SSL. JavaScript in a web view can't do it. None of this has been tried.
- **Polling, not push.** The node port carries requests and terminals. The dashboard's event streams never cross it, so a turn is followed through `GET /node/api/run/<id>` by cursor. Nothing wakes a sleeping phone.
- **A background phone loses its stream.** Reconnect on return. A terminal replays what it kept.
- **The two clocks must agree within 120 seconds.** The refusal says `why: "clock"`.
- **A new stream costs two TLS handshakes and an upgrade.** Reuse a connection while the app is open.
- **`run` sees only the chats that device started.** `work` adds files, Git and terminals. Working on the owner's other chats needs `admin`, which the owner gives in so many words. No separate grant for chats exists.
- **Changing a phone's network** needs the owner to make a new address on the node, or a saved address for the other network.
- **One endpoint, one policy.** `peers[].network` on the node says which ways in are allowed, and `both` allows two. The device dials the one endpoint it saved (`transport`, `host`, `port`, `cf_route`) and never picks another by itself. Offer a switch, not a fallback.
- **On a quick tunnel the hostname changes.** Let the user type a new one and keep the route and the pin. Save it only after the paired node answered there, and stop retrying an address that keeps answering 404.

## What is proven

| Shown by tests, on one machine | Not tried |
| --- | --- |
| First pairing with no local contact, signed calls, 3 MB each way | A real tunnel, its edge and `cloudflared` carrying the stream |
| Nothing readable at the stand-in edge: no code, secret, path or prompt | Whether Browser Integrity Check lets the client through |
| A device on the local network only beside another on Cloudflare only; a Cloudflare code at the node port; each move and its undo | A quick tunnel from Cloudflare: its log lines are read as documented |
| Wrong code, wrong inner or outer certificate, replay, another device's signature: all refused | How long Cloudflare leaves a quiet stream open. The 20 s ping is meant to cover it |
| A terminal's stream, cut by revoking, turning off or a reset | Any phone, or a TLS library on one |
| `cloudflared` started, watched, retried and stopped, quick and dedicated, using a stand-in script | Speed over the internet, long sessions, many devices |
| `cloudflared` 2026.12.0's offline rule check: only `/node/cf` matches | macOS and WSL |

## Choices, and what they cost

- **A websocket, not a TCP tunnel hostname.** Cloudflare's TCP mode needs `cloudflared access` on every device, which a phone can't run.
- **A route token, not Cloudflare Access.** Access needs an account and a login page, and trusts Cloudflare to say who is asking.
- **The token as a websocket subprotocol, not in the path.** Paths end up in logs, and every websocket library can set a subprotocol.
- **Loopback TCP for `cloudflared`, not a Unix socket.** Another user on the machine can reach the port, and gets what a stranger on the internet gets: a 404.
- **Two threads for each stream.** Fine at the 64-stream limit, and not a design for hundreds.
- **`up` means the tunnel connected since it was started.** `cloudflared` reconnects by itself, and a break it is still repairing doesn't show in `state()`.
- **`cloudflared` runs under a small shell that holds a pipe from the bridge.** When the bridge ends, even killed outright, the pipe closes and the shell ends `cloudflared`. Otherwise its tunnel would go on pointing at a port that any program here could take next.
